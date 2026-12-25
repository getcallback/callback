// tests/parse-board-url.test.mjs: parseBoardUrl() reads a URL back to its board, the reverse of the builders in
// engine/lib/ats-board-url.mjs. Job links, legacy hosts and locale prefixes name the same board as the canonical URL, and a URL
// that names no board is refused with a reason.
//
// Run:  node --test tests/parse-board-url.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BOARD_ATS, buildBoardUrl } from '../engine/lib/ats-board-url.mjs';
import { parseBoardUrl } from '../engine/lib/parse-board-url.mjs';
import applicantpro from '../engine/providers/applicantpro.mjs';
import homerun from '../engine/providers/homerun.mjs';

test('every ATS, region and Workday host form round-trips through its builder', () => {
  const samples = [
    { ats: 'greenhouse', region: 'us', board: 'acme' },
    { ats: 'greenhouse', region: 'eu', board: 'acme' },
    { ats: 'lever', region: 'us', board: 'acme' },
    { ats: 'lever', region: 'eu', board: 'acme' },
    { ats: 'ashby', board: 'AcmeLabs' },
    { ats: 'workable', board: 'acme_co' },
    { ats: 'smartrecruiters', board: 'AcmeGroup' },
    { ats: 'rippling', board: 'acme-inc' },
    { ats: 'join', board: 'acme' },
    { ats: 'recruitee', board: 'acme' },
    { ats: 'breezy', board: 'acme' },
    { ats: 'bamboohr', board: 'acme' },
    { ats: 'pinpoint', board: 'acme' },
    { ats: 'applicantpro', board: 'acme' },
    { ats: 'hibob', board: 'acme-641e1b39232b' },
    { ats: 'hirehive', board: 'acme' },
    { ats: 'homerun', board: 'acme' },
    { ats: 'jazzhr', board: 'acme' },
    { ats: 'keka', board: 'acme' },
    { ats: 'personio', board: 'acme-gmbh' },
    { ats: 'personio', region: 'com', board: 'acme-gmbh' },
    { ats: 'taleez', board: 'acme' },
    { ats: 'teamtailor', board: 'acme' },
    { ats: 'trakstar', board: 'acme' },
    { ats: 'varbi', board: 'acme' },
    { ats: 'zoho-recruit', board: 'acme' },
    { ats: 'zoho-recruit', region: 'au', board: 'acme' },
    { ats: 'zoho-recruit', region: 'ca', board: 'acme' },
    { ats: 'zoho-recruit', region: 'cn', board: 'acme' },
    { ats: 'zoho-recruit', region: 'eu', board: 'acme' },
    { ats: 'zoho-recruit', region: 'in', board: 'acme' },
    { ats: 'zoho-recruit', region: 'jp', board: 'acme' },
    { ats: 'zoho-recruit', region: 'sa', board: 'acme' },
    { ats: 'avature', board: 'acme' },
    { ats: 'jobvite', board: 'acme' },
    { ats: 'eightfold', board: 'acme' },
    { ats: 'adp-myjobs', board: 'AcmeCareerSite' },
    { ats: 'successfactors-classic', board: 'career5/eu/ACME001' },
    { ats: 'successfactors-classic', board: 'career8/com/acme-01' },
    { ats: 'oraclecloud', board: 'acme.fa.em2.oraclecloud.com/CX_2' },
    { ats: 'oraclecloud', board: 'acme.fa.us2.oraclecloud26.com/WMCareers' },
    { ats: 'csod', board: 'acme/4/acme' },
    { ats: 'workday', board: 'acme/wd5/External_Careers', workday_host: 'jobs' },
    { ats: 'workday', board: 'acme/wd103/Careers', workday_host: 'site' },
  ];
  assert.deepEqual([...new Set(samples.map((s) => s.ats))].sort(), [...BOARD_ATS].sort(), 'one sample per ATS at least');
  for (const c of samples) {
    const url = buildBoardUrl(c);
    assert.deepEqual(parseBoardUrl(url), { ...c, careers_url: url }, url);
  }
});

const VARIANTS = [
  // Workday
  ['https://nvidia.wd5.myworkdayjobs.com/en-US/NVIDIAExternalCareerSite/job/US-CA-Santa-Clara/Engineer_JR1', { ats: 'workday', board: 'nvidia/wd5/NVIDIAExternalCareerSite', workday_host: 'jobs' }],
  ['https://nvidia.wd5.myworkdayjobs.com/wday/cxs/nvidia/NVIDIAExternalCareerSite/jobs', { ats: 'workday', board: 'nvidia/wd5/NVIDIAExternalCareerSite', workday_host: 'jobs' }],
  ['https://CrowdStrike.wd5.myworkdayjobs.com/crowdstrikecareers?q=x', { ats: 'workday', board: 'crowdstrike/wd5/crowdstrikecareers', workday_host: 'jobs' }],
  ['https://wd5.myworkdaysite.com/en-US/recruiting/Guidewire/external/job/Remote/Engineer_R1', { ats: 'workday', board: 'guidewire/wd5/external', workday_host: 'site' }],
  // Greenhouse
  ['https://boards.greenhouse.io/anthropic/jobs/4020305008', { ats: 'greenhouse', region: 'us', board: 'anthropic' }],
  ['https://boards.greenhouse.io/embed/job_board?for=vercel', { ats: 'greenhouse', region: 'us', board: 'vercel' }],
  ['http://job-boards.greenhouse.io/airtable/', { ats: 'greenhouse', region: 'us', board: 'airtable' }],
  ['https://boards.eu.greenhouse.io/eucorp', { ats: 'greenhouse', region: 'eu', board: 'eucorp' }],
  ['job-boards.greenhouse.io/stripe#app', { ats: 'greenhouse', region: 'us', board: 'stripe' }],
  // Lever
  ['https://jobs.lever.co/palantir/1d2c3b4a-aaaa-bbbb-cccc-1234567890ab/apply', { ats: 'lever', region: 'us', board: 'palantir' }],
  ['https://jobs.eu.lever.co/eurocorp?team=Eng', { ats: 'lever', region: 'eu', board: 'eurocorp' }],
  // Ashby
  ['https://jobs.ashbyhq.com/DeepL/8e2a-uuid', { ats: 'ashby', board: 'DeepL' }],
  ['jobs.ashbyhq.com/linear', { ats: 'ashby', board: 'linear' }],
  // The rest
  ['https://apply.workable.com/huggingface/j/ABC123/', { ats: 'workable', board: 'huggingface' }],
  ['https://jobs.smartrecruiters.com/Foo/7430000-engineer', { ats: 'smartrecruiters', board: 'Foo' }],
  ['https://ats.rippling.com/acme-inc/jobs/123', { ats: 'rippling', board: 'acme-inc' }],
  ['https://ats.rippling.com/en-GB/acme-inc/jobs', { ats: 'rippling', board: 'acme-inc' }],
  ['https://ats.rippling.com/embed/acme-inc/jobs', { ats: 'rippling', board: 'acme-inc' }],
  ['https://ats.rippling.com/en-US/embed/acme-inc/jobs/123', { ats: 'rippling', board: 'acme-inc' }],
  ['https://join.com/companies/acme/123-dev', { ats: 'join', board: 'acme' }],
  ['https://Acme.Recruitee.com/o/dev', { ats: 'recruitee', board: 'acme' }],
  ['https://acme.breezy.hr/p/abc', { ats: 'breezy', board: 'acme' }],
  ['https://acme.bamboohr.com/careers/12', { ats: 'bamboohr', board: 'acme' }],
  ['https://acme.pinpointhq.com/postings/1', { ats: 'pinpoint', board: 'acme' }],
  ['https://acme.applicantpro.com/jobs/3456789', { ats: 'applicantpro', board: 'acme' }],
  ['https://www.applicantpro.com/openings/acme/jobs/3456789', { ats: 'applicantpro', board: 'acme' }],
  ['https://www.applicantpro.com/OPENINGS/Acme/jobs/3456789', { ats: 'applicantpro', board: 'acme' }],
  ['https://acme-641e1b39232b.careers.hibob.com/jobs/2f9c1d1e-0000-4000-8000-000000000000/apply', { ats: 'hibob', board: 'acme-641e1b39232b' }],
  ['https://acme.hirehive.com/backend-engineer-x1y2z3', { ats: 'hirehive', board: 'acme' }],
  ['https://acme.homerun.co/backend-engineer', { ats: 'homerun', board: 'acme' }],
  ['https://feed.homerun.co/Acme', { ats: 'homerun', board: 'acme' }],
  ['https://acme.applytojob.com/apply/AbC123/Backend-Engineer', { ats: 'jazzhr', board: 'acme' }],
  ['https://acme.keka.com/careers/jobdetails/12345', { ats: 'keka', board: 'acme' }],
  ['https://acme-gmbh.jobs.personio.de/job/123456?language=en', { ats: 'personio', board: 'acme-gmbh' }],
  ['https://ACME-GMBH.jobs.personio.com/', { ats: 'personio', region: 'com', board: 'acme-gmbh' }],
  ['https://acme-gmbh.jobs.personio.com/job/123456?language=de', { ats: 'personio', region: 'com', board: 'acme-gmbh' }],
  ['https://Acme.taleez.com/', { ats: 'taleez', board: 'acme' }],
  ['https://acme.teamtailor.com/jobs/12345-backend-engineer', { ats: 'teamtailor', board: 'acme' }],
  ['https://acme.hire.trakstar.com/jobs/fk0abcd', { ats: 'trakstar', board: 'acme' }],
  ['https://acme.recruiterbox.com/jobs/fk0abcd', { ats: 'trakstar', board: 'acme' }],
  ['https://acme.varbi.com/se/what:job/jobID:123/', { ats: 'varbi', board: 'acme' }],
  ['https://acme.zohorecruit.com/jobs/Careers/1234000000001/Backend-Engineer', { ats: 'zoho-recruit', board: 'acme' }],
  ['https://acme.zohorecruit.eu/jobs/Emplois', { ats: 'zoho-recruit', region: 'eu', board: 'acme' }],
  ['https://Acme.ZohoRecruit.com.au/recruit/Portal.na', { ats: 'zoho-recruit', region: 'au', board: 'acme' }],
  ['acme.zohorecruit.in', { ats: 'zoho-recruit', region: 'in', board: 'acme' }],
  // Avature and Jobvite
  ['https://acme.avature.net/en_US/careers/JobDetail/Backend-Engineer/1234', { ats: 'avature', board: 'acme' }],
  ['https://Acme.Avature.net/careers', { ats: 'avature', board: 'acme' }],
  ['https://jobs.jobvite.com/acme/job/oAbC123', { ats: 'jobvite', board: 'acme' }],
  ['https://Acme.eightfold.ai/careers?domain=acme.com', { ats: 'eightfold', board: 'acme' }],
  ['https://myjobs.adp.com/AcmeCareerSite/cx/job-details?rb=CareerSite&reqId=1', { ats: 'adp-myjobs', board: 'AcmeCareerSite' }],
  ['https://Career5.SuccessFactors.eu/career?company=ACME001&navBarLevel=JOB_SEARCH&lang=en_US', { ats: 'successfactors-classic', board: 'career5/eu/ACME001' }],
  ['https://career8.successfactors.com/career/?company=acme-01', { ats: 'successfactors-classic', board: 'career8/com/acme-01' }],
  ['https://career-acme.csod.com/ux/ats/careersite/4/home?c=career-acme&lang=en-US', { ats: 'csod', board: 'career-acme/4/career-acme' }],
  ['https://Acme.csod.com/ux/ats/careersite/12/home/?c=AcmeCorp', { ats: 'csod', board: 'acme/12/AcmeCorp' }],
  ['https://Acme.fa.em2.oraclecloud.com/hcmUI/CandidateExperience/no/sites/CX_2/requisitions?keyword=x', { ats: 'oraclecloud', board: 'acme.fa.em2.oraclecloud.com/CX_2' }],
  ['https://acme.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1001/job/12345', { ats: 'oraclecloud', board: 'acme.fa.us2.oraclecloud.com/CX_1001' }],
];

for (const [url, coords] of VARIANTS) {
  test(`reads ${url} back to its board`, () => {
    assert.deepEqual(parseBoardUrl(url), { ...coords, careers_url: buildBoardUrl(coords) });
  });
}

const REJECTS = [
  ['', /no URL/],
  ['not a url', /no spaces/],
  ['ftp://jobs.lever.co/acme', /not a web URL/],
  ['https://user:pw@jobs.lever.co/acme', /user name or password/],
  ['https://jobs.lever.co:8443/acme', /port/],
  ['https://www.linkedin.com/company/acme', /not a board host of a supported ATS/],
  ['https://example.com/careers', /not a board host/],
  ['https://acme.wd5.myworkday.com/acme/d/home.htmld', /not a board host/],
  ['https://boards.greenhouse.io/', /without a board id/],
  ['https://boards.greenhouse.io/embed/job_board', /without a board id/],
  ['https://jobs.lever.co/12345', /numeric-only/],
  ['https://jobs.ashbyhq.com/jobs', /placeholder/],
  // Rippling: Cloudflare's own scripts and the API share the host; neither is a board.
  ['https://ats.rippling.com/cdn-cgi/challenge-platform/scripts/jsd/main.js', /rippling URL without a board id/],
  ['https://ats.rippling.com/en-GB/embed/', /rippling URL without a board id/],
  ['https://apply.workable.com/j/ABC123', /does not name the company/],
  ['https://join.com/jobs/123', /join\.com\/companies/],
  ['https://app.recruitee.com/', /own site/],
  ['https://eu.acme.breezy.hr/', /the board is <company>\.breezy\.hr/],
  ['https://acme.wd5.myworkdayjobs.com/', /without a site/],
  ['https://acme.wd5.myworkdayjobs.com/en-US', /is a locale/],
  ['https://wd5.myworkdaysite.com/acme/careers', /recruiting\/<tenant>\/<site>/],
  ['https://jobs.ashbyhq.com/acme%20inc', /characters outside/],
  ['https://www.teamtailor.com/en', /"www" is a placeholder/],
  ['https://acme.na.teamtailor.com/jobs/1', /the board is <company>\.teamtailor\.com/],
  ['https://acme.eu.jobs.personio.de/', /the board is <company>\.jobs\.personio\.de/],
  ['https://jobs.personio.de/', /not a board host/],
  ['https://feeds.applicantpro.com/', /"feeds" is one of applicantpro's own subdomains/],
  ['https://accounts.hirehive.com/login', /"accounts" is one of hirehive's own subdomains/],
  ['https://feed.homerun.co/', /feed\.homerun\.co\/<company>/],
  ['https://static.homerun.co/app.js', /"static" is one of homerun's own subdomains/],
  ['https://mail.keka.com/', /"mail" is one of keka's own subdomains/],
  // Trakstar's API names the client in a query, but it is the API, not a board
  // address: only <id>.hire.trakstar.com and <id>.recruiterbox.com are read.
  ['https://jsapi.recruiterbox.com/v1/openings?client_name=acme', /"jsapi" is one of trakstar's own subdomains/],
  // The provider reads www.applicantpro.com/openings/…, not the bare domain.
  ['https://applicantpro.com/openings/acme/jobs/1', /not a board host/],
  ['https://aide.taleez.com/', /"aide" is one of taleez's own subdomains/],
  ['https://taleez.com/apply/backend-engineer-abc', /does not name the company/],
  ['https://www.varbi.com/', /"www" is a placeholder or a URL path word/],
  ['https://www.zohorecruit.com/', /"www" is a placeholder/],
  ['https://acme.personio.de/', /not a board host/],
  [`https://${'a'.repeat(64)}.teamtailor.com/`, /at most 63 characters/],
  ['https://acme.zohorecruit.de/jobs/Careers', /not a board host/],
  ['https://acme.portal.zohorecruit.eu/', /the board is <company>\.zohorecruit\.eu/],
  ['https://12345.teamtailor.com/', /numeric-only/],
  ['https://www.avature.net/', /"www" is a placeholder/],
  ['https://acme.eu.avature.net/careers', /the board is <company>\.avature\.net/],
  ['https://jobs.jobvite.com/api/jobs', /placeholder/],
  ['https://myjobs.adp.com/public/staffing/v1/career-site/acme', /own routes/],
  ['https://acme.eu.eightfold.ai/careers', /the board is <company>\.eightfold\.ai/],
  ['https://career5.successfactors.eu/career', /\?company=/],
  ['https://career5.successfactors.eu/careers?company=ACME001', /\/career\?company=<id>/],
  ['https://career5.successfactors.eu/career?company=AC%20ME', /1 to 64 letters/],
  ['https://a.b.successfactors.eu/career?company=ACME001', /not a board host/],
  ['https://acme.fa.us2.oraclecloud.com/hcmUI/CandExpStatic/js/ce-custom.js', /sites\/<site>/],
  ['https://acme.fa.us2.oraclecloud.com/fscmUI/faces/PrcPosRegisterSupplier', /sites\/<site>/],
  ['https://acme.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1', /not a board host/],
];

for (const [url, why] of REJECTS) {
  test(`rejects ${JSON.stringify(url)}`, () => {
    const r = parseBoardUrl(url);
    assert.ok('error' in r, JSON.stringify(r));
    assert.match(r.error, why);
  });
}

// The aliases are read from the path the way their providers read it: an empty
// segment is not skipped, so a URL the provider refuses is refused here too.
const ALIAS_PROVIDERS = { homerun, applicantpro };
const ALIASES = [
  ['https://feed.homerun.co/acme', 'homerun', 'acme'],
  ['https://www.applicantpro.com/openings/acme/jobs/1', 'applicantpro', 'acme'],
  ['https://www.applicantpro.com/Openings/Acme', 'applicantpro', 'acme'],
  ['https://feed.homerun.co//acme', 'homerun', null],
  ['https://www.applicantpro.com//openings/acme/jobs/1', 'applicantpro', null],
  ['https://www.applicantpro.com/openings//acme/jobs/1', 'applicantpro', null],
];
for (const [url, ats, board] of ALIASES) {
  test(`${url}: ${board ? `board ${board}` : 'refused'}, as the ${ats} provider reads it`, () => {
    const parsed = parseBoardUrl(url);
    const detected = ALIAS_PROVIDERS[ats].detect({ name: 'Acme', careers_url: url });
    if (board) {
      assert.equal(parsed.board, board, JSON.stringify(parsed));
      assert.ok(detected, `${ats}.detect() refuses ${url}`);
    } else {
      assert.ok('error' in parsed, JSON.stringify(parsed));
      assert.equal(detected, null, `${ats}.detect() reads ${url}`);
    }
  });
}
