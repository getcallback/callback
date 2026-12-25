import assert from 'assert/strict';
import { atsVendorOf } from '../engine/ats-vendor.mjs';
import { knownAtsVendorOf } from '../engine/analyze-patterns.mjs';
import { atsBoardUrlOf } from '../engine/lib/board-of-link.mjs';
import { pass, fail } from './helpers.mjs';

console.log('\nFrom a link to one job to the board it belongs to');

try {
  const cases = [
    ['https://job-boards.eu.greenhouse.io/acme/jobs/1', 'greenhouse'],
    ['https://jobs.lever.co/acme/id', 'lever'],
    ['https://jobs.ashbyhq.com/acme/id', 'ashby'],
    ['https://acme.wd5.myworkdayjobs.com/Careers/job/X/R1', 'workday'],
    ['https://careers-acme.icims.com/jobs/1/x', 'icims'],
    ['https://acme.successfactors.eu/job/X/1', 'successfactors'],
    ['https://jobs.dayforcehcm.com/en-US/acme/jobs/1', 'dayforce'],
    ['https://recruiting.ultipro.com/ACM1000/jobs/1', 'ultipro'],
    ['https://acme.taleo.net/careersection/jobdetail.ftl', 'taleo'],
    ['https://acme.hirehive.com/backend-engineer-berlin-Ab12Cd', 'hirehive'],
    ['https://acme.hirehive.com.evil.example/backend-engineer-Ab12Cd', 'acme.hirehive.com.evil.example'],
    ['https://acme-641e1b39232b.careers.hibob.com/jobs/0b1c2d3e/apply', 'hibob'],
    ['https://careers.hibob.com.evil.example/jobs/1', 'careers.hibob.com.evil.example'],
    ['https://acme.recruitmentplatform.com/details.html?jobId=4001', 'talentlink'],
    ['https://acme.recruitmentplatform.com.evil.example/details.html', 'acme.recruitmentplatform.com.evil.example'],
    ['https://careers.example.com/jobs/1', 'careers.example.com'],
    ['https://evil.example/https://jobs.lever.co/acme', 'evil.example'],
    // Shared hosts of the other zero-auth providers. Tenant-subdomain vendors
    // match by suffix; vendors whose provider pins hosts match those exactly.
    ['https://acme.applicantpro.com/jobs/12345.html', 'applicantpro'],
    ['https://acme.applytojob.com/apply/AbC123/Backend', 'jazzhr'],
    ['https://acme.breezy.hr/p/abc123-backend', 'breezy'],
    ['https://acme.hire.trakstar.com/jobs/fk0abc', 'trakstar'],
    ['https://acme.homerun.co/backend-engineer', 'homerun'],
    ['https://acme.jobs.personio.com/job/7001', 'personio'],
    ['https://acme.jobs.personio.de/job/7001', 'personio'],
    ['https://acme.keka.com/careers/jobdetails/123', 'keka'],
    ['https://acme.pinpointhq.com/en/postings/1234', 'pinpoint'],
    ['https://acme.prevueaps.ca/jobs/123', 'prevueaps'],
    ['https://acme.recruitee.com/o/backend-engineer', 'recruitee'],
    ['https://acme.recruiterbox.com/jobs/fk0abc', 'trakstar'],
    ['https://acme.schoolspring.com/?jobid=1', 'schoolspring'],
    ['https://acme.taleez.com/offres/123', 'taleez'],
    ['https://acme.teamtailor.com/jobs/123-backend', 'teamtailor'],
    ['https://acme.turbohire.co/job/123', 'turbohire'],
    ['https://acme.zohorecruit.com.au/jobs/Careers/123', 'zoho-recruit'],
    ['https://acme.zohorecruit.com/jobs/Careers/123', 'zoho-recruit'],
    ['https://acme.zohorecruit.eu/jobs/Careers/123', 'zoho-recruit'],
    ['https://app.jobvite.com/CompanyJobs/Xml.aspx?c=qAB', 'jobvite'],
    ['https://app.mokahr.com/social-recruitment/acme/12345#/job/1', 'mokahr'],
    ['https://apply.workable.com/acme/j/ABC123/', 'workable'],
    ['https://ats.rippling.com/acme/jobs/1b2c3d4e', 'rippling'],
    ['https://feed.homerun.co/acme', 'homerun'],
    ['https://hire-r1.mokahr.com/apply/acme/12345#/job/1', 'mokahr'],
    ['https://jobs.gem.com/acme/am9icG9zdDox', 'gem'],
    ['https://jobs.jobvite.com/acme/job/oABC123', 'jobvite'],
    ['https://jobs.polymer.co/acme/12345', 'polymer'],
    ['https://join.com/companies/acme/12345-backend', 'join'],
    ['https://recruiting.paylocity.com/Recruiting/Jobs/Details/123', 'paylocity'],
    ['https://workforcenow.adp.com/mascsr/default/mdf/recruitment/recruitment.html?cid=c1&ccId=c2', 'adp-workforcenow'],
    ['https://www.comeet.co/careers-api/2.0/company/12.345/positions', 'comeet'],
    ['https://www.comeet.com/jobs/acme/12.345/backend/67.890', 'comeet'],
    // A vendor domain inside a longer host is not that vendor.
    ['https://acme.breezy.hr.evil.example/p/1', 'acme.breezy.hr.evil.example'],
    ['https://acme.recruitee.com.evil.example/o/1', 'acme.recruitee.com.evil.example'],
    ['https://acme.zohorecruit.com.evil.example/jobs/1', 'acme.zohorecruit.com.evil.example'],
    ['https://evilbreezy.hr/p/1', 'evilbreezy.hr'],
    // Off the pinned hosts, the vendor's domain is its own site or another product.
    ['https://careers.jobvite.com/jobs', 'careers.jobvite.com'],
    ['https://jobs.adp.com/job/1', 'jobs.adp.com'],
    ['https://myjobs.adp.com/acme/cx/job-details?reqId=1', 'adp-myjobs'],
    ['https://www.gem.com/careers', 'www.gem.com'],
    ['https://www.paylocity.com/careers', 'www.paylocity.com'],
    ['https://www.rippling.com/careers', 'www.rippling.com'],
    ['https://www.workable.com/careers', 'www.workable.com'],
    // A fully-qualified host with the root-label dot is the same host, so it
    // still routes to its provider (and an unknown host keeps that dot off the
    // label). A doubled trailing dot is not an alias and stays in the long tail.
    ['https://jobs.lever.co./acme/id', 'lever'],
    ['https://acme.wd5.myworkdayjobs.com./Careers/job/X/R1', 'workday'],
    ['https://careers.example.com./jobs/1', 'careers.example.com'],
    ['https://jobs.lever.co../acme/id', 'jobs.lever.co.'],
  ];
  for (const [url, expected] of cases) assert.equal(atsVendorOf(url), expected, url);
  // The adp-workforcenow rule pins its own host: ADP's myjobs board is the other product.
  assert.notEqual(atsVendorOf('https://myjobs.adp.com/acme/cx/job-details?reqId=1'), 'adp-workforcenow');
  for (const invalid of ['', null, 'not a url', 'file:///tmp/jobs']) assert.equal(atsVendorOf(invalid), null);
  pass('atsVendorOf identifies known ATS hosts, rejects spoofing, and preserves an unknown hostname');

  assert.equal(knownAtsVendorOf('https://jobs.lever.co/acme/id'), 'lever');
  assert.equal(knownAtsVendorOf('https://jobs.dayforcehcm.com/en-US/acme/jobs/1'), null);
  assert.equal(knownAtsVendorOf('https://careers.bigco.com/jobs/1'), null);
  assert.equal(knownAtsVendorOf('not a url'), null);
  pass('analyze-patterns keeps only known ATS vendors and drops employer hostnames');

  assert.equal(
    atsBoardUrlOf('https://boards.greenhouse.io/acme/jobs/123?gh_src=history', 'greenhouse'),
    'https://job-boards.greenhouse.io/acme',
  );
  assert.equal(
    atsBoardUrlOf('https://job-boards.eu.greenhouse.io/acme/jobs/123', 'greenhouse'),
    'https://job-boards.eu.greenhouse.io/acme',
  );
  pass('legacy Greenhouse URLs normalize to the host detected by the provider');

  assert.equal(
    atsBoardUrlOf('https://jobs.lever.co/acme/role-id?lever-source=x', 'lever'),
    'https://jobs.lever.co/acme',
  );
  assert.equal(
    atsBoardUrlOf('https://jobs.lever.co./acme/role-id?lever-source=x', 'lever'),
    'https://jobs.lever.co/acme',
  );
  assert.equal(
    atsBoardUrlOf('https://acme.wd5.myworkdayjobs.com/en-US/Careers/job/Toronto/Role_R1', 'workday'),
    'https://acme.wd5.myworkdayjobs.com/Careers',
  );
  assert.equal(
    atsBoardUrlOf('https://acme.successfactors.eu/Brand/job/Toronto/Role/1/', 'successfactors'),
    'https://acme.successfactors.eu/Brand',
  );
  for (const posting of [
    'https://acme.hirehive.com/backend-engineer-berlin-Ab12Cd?source=x',
    'https://acme.hirehive.com/job/214176/backend-engineer',
  ]) {
    assert.equal(atsBoardUrlOf(posting, 'hirehive'), 'https://acme.hirehive.com', posting);
  }
  for (const refused of [
    'http://acme.hirehive.com/backend-engineer-berlin-Ab12Cd',
    'https://apply.hirehive.com/214176/apply',
    'https://www.hirehive.com/pricing-plans',
    'https://a.b.hirehive.com/backend-engineer-Ab12Cd',
  ]) {
    assert.equal(atsBoardUrlOf(refused, 'hirehive'), null, refused);
  }
  assert.equal(
    atsBoardUrlOf('https://acme.careers.hibob.com/jobs/0b1c2d3e-0000-4000-8000-000000000001/apply', 'hibob'),
    'https://acme.careers.hibob.com',
  );
  assert.equal(
    atsBoardUrlOf('https://acme.careers.hibob.com./jobs/0b1c2d3e-0000-4000-8000-000000000001/apply', 'hibob'),
    'https://acme.careers.hibob.com',
  );
  for (const refused of [
    'http://acme.careers.hibob.com/jobs/1',
    'https://careers.hibob.com/jobs/1',
    'https://a.b.careers.hibob.com/jobs/1',
  ]) {
    assert.equal(atsBoardUrlOf(refused, 'hibob'), null, refused);
  }
  assert.equal(
    atsBoardUrlOf('https://acme.recruitmentplatform.com/internal/details.html?jobId=4001&jobTitle=Role', 'talentlink'),
    'https://acme.recruitmentplatform.com/internal',
  );
  assert.equal(
    atsBoardUrlOf('https://acme.recruitmentplatform.com./internal/details.html?jobId=4001&jobTitle=Role', 'talentlink'),
    'https://acme.recruitmentplatform.com/internal',
  );
  assert.equal(
    atsBoardUrlOf('https://acme.recruitmentplatform.com/FO/ABC123/components/details.html?jobId=4001', 'talentlink'),
    'https://acme.recruitmentplatform.com/FO/ABC123/components',
  );
  assert.equal(
    atsBoardUrlOf('https://acme.recruitmentplatform.com/details.html?jobId=4001', 'talentlink'),
    'https://acme.recruitmentplatform.com',
  );
  for (const refused of [
    'http://acme.recruitmentplatform.com/details.html?jobId=4001',
    'https://recruitmentplatform.com/details.html?jobId=4001',
    'https://a.b.recruitmentplatform.com/details.html?jobId=4001',
    'https://emea3.recruitmentplatform.com/syndicated/lay/jsoutputinitrapido.cfm?component=lay9999_lst',
  ]) {
    assert.equal(atsBoardUrlOf(refused, 'talentlink'), null, refused);
  }
  pass('posting URLs collapse to provider-compatible board URLs without query or fragment data');

  // Two postings on one board give one board URL, and the provider whose id
  // the vendor label names accepts that URL.
  const sharedBoards = [
    ['adp-workforcenow',
      'https://workforcenow.adp.com/mascsr/default/mdf/recruitment/recruitment.html?cid=c1&ccId=19000101_000001&jobId=55&lang=en_CA',
      'https://workforcenow.adp.com/mascsr/default/mdf/recruitment/recruitment.html?lang=en_CA&jobId=66&ccId=19000101_000001&cid=c1',
      'https://workforcenow.adp.com/mascsr/default/mdf/recruitment/recruitment.html?cid=c1&ccId=19000101_000001&lang=en_CA'],
    ['applicantpro', 'https://acme.applicantpro.com/jobs/12345.html', 'https://www.applicantpro.com/openings/acme/jobs/67890', 'https://acme.applicantpro.com'],
    ['comeet', 'https://www.comeet.com/jobs/acme/12.345/backend/67.890', 'https://www.comeet.com/jobs/acme/12.345/frontend/AB.CDE', 'https://www.comeet.com/jobs/acme/12.345'],
    ['comeet', 'https://www.comeet.co/jobs/acme/12.345/backend/67.890', 'https://www.comeet.com/jobs/acme/12.345/frontend/AB.CDE', 'https://www.comeet.com/jobs/acme/12.345'],
    ['csod',
      'https://acme.csod.com/ux/ats/careersite/6/home/requisition/4504?c=acme-corp',
      'https://acme.csod.com/ux/ats/careersite/6/home/requisition/4532?c=acme-corp#top',
      'https://acme.csod.com/ux/ats/careersite/6/home?c=acme-corp'],
    ['oraclecloud',
      'https://acme.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_2001/job/24983',
      'https://acme.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_2001/job/3507/?utm_medium=jobshare',
      'https://acme.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_2001'],
    ['breezy', 'https://acme.breezy.hr/p/abc123-backend', 'https://acme.breezy.hr/p/def456-frontend', 'https://acme.breezy.hr'],
    ['gem', 'https://jobs.gem.com/acme/am9icG9zdDox', 'https://jobs.gem.com/acme/am9icG9zdDoy', 'https://jobs.gem.com/acme'],
    ['homerun', 'https://acme.homerun.co/backend-engineer', 'https://feed.homerun.co/Acme', 'https://feed.homerun.co/acme'],
    ['jazzhr', 'https://acme.applytojob.com/apply/AbC123/Backend', 'https://acme.applytojob.com/apply/XyZ/Frontend', 'https://acme.applytojob.com'],
    ['jobvite', 'https://jobs.jobvite.com/acme/job/oABC123', 'https://jobs.jobvite.com/acme/job/oDEF456', 'https://jobs.jobvite.com/acme'],
    ['join', 'https://join.com/companies/acme/12345-backend', 'https://join.com/companies/acme/67890-frontend', 'https://join.com/companies/acme'],
    ['keka', 'https://acme.keka.com/careers/jobdetails/123', 'https://acme.keka.com/careers/jobdetails/456', 'https://acme.keka.com'],
    ['personio', 'https://acme.jobs.personio.de/job/7001?language=en', 'https://acme.jobs.personio.de/job/7002', 'https://acme.jobs.personio.de'],
    ['polymer', 'https://jobs.polymer.co/acme/12345', 'https://jobs.polymer.co/acme/67890', 'https://jobs.polymer.co/acme'],
    ['recruitee', 'https://acme.recruitee.com/o/backend', 'https://acme.recruitee.com/o/frontend?lang=en', 'https://acme.recruitee.com'],
    ['taleez', 'https://acme.taleez.com/offres/123', 'https://acme.taleez.com/offres/456', 'https://acme.taleez.com'],
    ['teamtailor', 'https://acme.teamtailor.com/jobs/123-backend', 'https://acme.teamtailor.com/jobs/456-frontend', 'https://acme.teamtailor.com'],
    ['trakstar', 'https://acme.hire.trakstar.com/jobs/fk0abc', 'https://acme.hire.trakstar.com/jobs/fk0def', 'https://acme.hire.trakstar.com'],
    ['trakstar', 'https://acme.recruiterbox.com/jobs/fk0abc', 'https://acme.hire.trakstar.com/jobs/fk0def', 'https://acme.hire.trakstar.com'],
    ['trakstar', 'https://jsapi.recruiterbox.com/v1/openings?client_name=Acme&limit=50', 'https://jsapi.recruiterbox.com/v1/openings/?offset=100&client_name=acme', 'https://acme.hire.trakstar.com'],
    ['workable', 'https://apply.workable.com/acme/j/ABC123/', 'https://apply.workable.com/acme/', 'https://apply.workable.com/acme'],
    ['zoho-recruit', 'https://acme.zohorecruit.com/jobs/Careers/123/Backend', 'https://acme.zohorecruit.com/jobs/Careers/456', 'https://acme.zohorecruit.com'],
  ];
  for (const [vendor, first, second, board] of sharedBoards) {
    assert.equal(atsBoardUrlOf(first), board, first);
    assert.equal(atsBoardUrlOf(second), board, second);
    const { default: provider } = await import(`../engine/providers/${vendor}.mjs`);
    assert.equal(provider.id, vendor);
    assert.ok(provider.detect({ name: 'Acme', careers_url: board, provider: vendor }), `${vendor} detect() accepts ${board}`);
  }
  for (const refused of [
    'https://api.gem.com/job_board/v0/acme',
    'https://app.jobvite.com/CompanyJobs/Xml.aspx?c=qAB',
    'https://apply.workable.com/',
    'https://apply.workable.com/j/ABC123',
    'https://jobs.gem.com/',
    'https://jobs.jobvite.com/',
    'https://jobs.jobvite.com/api/x',
    'https://jobs.lever.co/',
    'https://join.com/acme',
    'https://jsapi.recruiterbox.com/v1/openings',
    'https://jsapi.recruiterbox.com/v1/openings?client_name=a.b',
    'https://jsapi.recruiterbox.com/v1/openings?client_name=api',
    'https://jsapi.recruiterbox.com/v1/other?client_name=acme',
    'https://workforcenow.adp.com/mascsr/default/mdf/recruitment/recruitment.html?jobId=1',
    'https://www.applicantpro.com/pricing',
    'https://www.comeet.co/careers-api/2.0/company/12.345/positions?token=ABC',
    'https://acme.csod.com/ux/ats/requisition/4504',
    'https://www.oraclecloud.com/careers/job/1',
  ]) {
    assert.equal(atsBoardUrlOf(refused), null, refused);
  }
  // These providers read only HTTPS boards, so an http:// posting link is
  // upgraded rather than kept as a board detect() refuses.
  for (const [vendor, , , board] of sharedBoards) {
    const http = board.replace(/^https:/, 'http:');
    assert.equal(atsBoardUrlOf(http, vendor), board, http);
  }
  assert.equal(atsBoardUrlOf('http://jobs.jobvite.com/acme/job/123'), 'https://jobs.jobvite.com/acme');
  pass('postings on the newly known shared ATS hosts reduce to one board their provider detects');
} catch (error) {
  fail(`board of a link: ${error.stack || error.message}`);
}
