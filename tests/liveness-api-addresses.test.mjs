// The link of a posting becomes the public address of that posting at its hiring system, on a fixed host.
// A look-alike host, a page that is no posting or a part with a slash or ".." becomes nothing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fetchJdViaKnownApi, workdayCxsUrl } from '../engine/browser-extract.mjs';
import { openOnBoard, resolveAtsApi } from '../engine/liveness-api.mjs';

const UUID = '2f4f6cd5-2ad8-4a0c-847b-5b3c12cc63e9';
const ZOHO = '100000000001853029';
const UKG = '/EXA1000EXCO/JobBoard/0c8a6f9e-2b1d-4e57-9a3c-5d7f1e2b4c60';
const ORACLE = 'https://acme.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1';
const CXS = 'https://acme.wd3.myworkdayjobs.com/wday/cxs/acme/External/job/Berlin/QA-Engineer_R0419758-1';
const WORKDAY = 'https://acme.wd3.myworkdayjobs.com/en-US/External/job/Berlin/QA-Engineer_R0419758-1';

const ADDRESSES = {
  greenhouse: {
    'https://boards-api.greenhouse.io/v1/boards/acme/jobs/7823005003': [
      'https://boards.greenhouse.io/acme/jobs/7823005003', 'https://boards.greenhouse.io/embed/job_app?for=acme&token=7823005003', 'https://boards.eu.greenhouse.io/embed/job_app?for=acme&token=7823005003',
      'https://job-boards.greenhouse.io/embed/job_app?for=acme&token=7823005003', 'https://job-boards.eu.greenhouse.io/embed/job_app/?for=acme&token=7823005003',
    ],
  },
  'greenhouse-embedded': {
    'https://boards.greenhouse.io/embed/job_app?token=8001': [
      'https://job-boards.greenhouse.io/embed/job_app?token=8001&utm_source=li', 'https://careers.acme.com/jobs?gh_jid=8001', 'https://app.careerpuck.com/job-board/acme/job/8001?gh_jid=8001',
      // Only the number is taken from this page, so plain http is fine.
      'http://acme.xyz/careers/jobs/8001?gh_jid=8001',
    ],
  },
  lever: {
    [`https://api.lever.co/v0/postings/acme/${UUID}`]: ['', '/apply', '/apply/', '?gh_jid=42'].map((end) => `https://jobs.lever.co/acme/${UUID}${end}`),
    [`https://api.eu.lever.co/v0/postings/acme-eu/${UUID}`]: [`https://jobs.eu.lever.co/acme-eu/${UUID}/apply`],
  },
  ashby: {
    'https://api.ashbyhq.com/posting-api/job-board/acme': ['', '/application', '?gh_jid=42'].map((end) => `https://jobs.ashbyhq.com/acme/${UUID}${end}`),
    'https://api.ashbyhq.com/posting-api/job-board/Acme%20Labs': [`https://jobs.ashbyhq.com/Acme%20Labs/${UUID}`],
  },
  workable: {
    'https://apply.workable.com/api/v2/accounts/acme-corp/jobs/ABC12345': ['j/ABC12345', 'j/ABC12345/apply', 'j/ABC12345/apply/', 'jobs/view/ABC12345', 'jobs/view/ABC12345/', 'j/ABC12345?gh_jid=42'].map((end) => `https://apply.workable.com/acme-corp/${end}`),
  },
  'workable-short': { 'https://apply.workable.com/j/ABC12345': ['', '/apply', '/apply/', '?gh_jid=42'].map((end) => `https://apply.workable.com/j/ABC12345${end}`) },
  workday: {
    [CXS]: ['', '/apply', '/apply/', '/APPLY', '/apply/useMyLastApplication', '/apply/autofillWithResume', '?gh_jid=42'].map((end) => WORKDAY + end),
    'https://acme.wd3.myworkdayjobs.com/wday/cxs/acme/External/job/Berlin/Apply-Now-Lead_R1': ['https://acme.wd3.myworkdayjobs.com/External/job/Berlin/Apply-Now-Lead_R1'],
    'https://wd5.myworkdaysite.com/wday/cxs/acme/External/job/Berlin/QA_R1': ['https://wd5.myworkdaysite.com/recruiting/acme/External/job/Berlin/QA_R1', 'https://wd5.myworkdaysite.com/en-US/recruiting/Acme/External/job/Berlin/QA_R1/', 'https://wd5.myworkdaysite.com/en-US/recruiting/acme/External/job/Berlin/QA_R1/apply'],
  },
  smartrecruiters: {
    'https://api.smartrecruiters.com/v1/companies/Acme/postings/744000131661949': ['https://jobs.smartrecruiters.com/Acme/744000131661949-senior-director', 'https://jobs.smartrecruiters.com/Acme/744000131661949?gh_jid=42'],
    [`https://api.smartrecruiters.com/v1/companies/Acme/postings/${UUID}`]: [UUID, `${UUID}/`, `${UUID}-security-analyst`, `${UUID.toUpperCase()}-security-analyst/`].map((end) => `https://jobs.smartrecruiters.com/Acme/${end}`),
  },
  oraclecloud: { 'https://acme.fa.us2.oraclecloud.com/hcmRestApi/resources/latest/recruitingCEJobRequisitionDetails?expand=all&onlyData=true&finder=ById;Id=%224090%22,siteNumber=CX_1': [`${ORACLE}/job/4090/`, `${ORACLE}/requisitions/preview/4090`] },
  'zoho-recruit': Object.fromEntries(['com', 'ca', 'eu', 'in', 'com.au', 'jp', 'sa', 'com.cn'].map((end) => {
    const page = `https://acme.zohorecruit.${end}/jobs/Careers/${ZOHO}`;
    return [page, [page, `${page}/`, `${page}/Senior-Engineer`, `${page}?gh_jid=42`]];
  })),
  ultipro: Object.fromEntries(['recruiting.ultipro.com', 'recruiting2.ultipro.com', 'recruiting.ultipro.ca'].map((host) => {
    const page = `https://${host}${UKG}/OpportunityDetail?opportunityId=${UUID}`;
    return [page, [page, `${page}&source=LinkedIn`, page.replace('Detail?', 'Detail/?'), page.replace(UUID, UUID.toUpperCase())]];
  })),
  hirehive: {
    'https://acme.hirehive.com/api/v2/jobs/job_Ab12Cd': ['', '/', '?source=google_jobs_apply', '?gh_jid=42'].map((end) => `https://acme.hirehive.com/backend-engineer-berlin-Ab12Cd${end}`),
    'https://acme.hirehive.com/api/v1/jobs/214176': ['https://acme.hirehive.com/job/214176/backend-engineer', 'https://ACME.hirehive.com/job/214176/'],
  },
  hibob: { [`https://acme.careers.hibob.com/api/job-ad/${UUID}/application-form`]: ['', '/', '/apply', '?utm_source=x'].map((end) => `https://ACME.careers.hibob.com/jobs/${UUID}${end}`) },
  '4dayweek': { 'https://4dayweek.io/api/v2/jobs/data-engineer-at-acme-1a2b3c4d': ['', '/', '?utm_source=x'].map((end) => `https://4dayweek.io/job/data-engineer-at-acme-1a2b3c4d${end}`) },
  jobtech: { 'https://jobsearch.api.jobtechdev.se/ad/12345678': ['https://arbetsformedlingen.se/platsbanken/annonser/12345678', 'https://www.arbetsformedlingen.se/platsbanken/annonser/12345678/'] },
};

const NOTHING = [
  'https://4dayweek.io/jobs', 'https://4dayweek.io.evil.test/job/data-engineer-1a2b3c4d', 'https://4dayweek.io/job/a/b', 'https://arbetsformedlingen.se/platsbanken/annonser/abc', 'https://exempel.arbetsformedlingen.se/platsbanken/annonser/12345678',
  'https://example.com/jobs/123', 'http://acme.com/careers', 'http://acme.com/careers?gh_jid=abc', 'ftp://acme.com/?gh_jid=1',
  'https://boards.greenhouse.io/acme/jobs/not-a-number', 'https://boards.greenhouse.io/embed/job_app?for=acme%2Fprivate&token=1', 'https://boards.greenhouse.io/embed/job_app?for=..&token=1', 'https://boards.greenhouse.io/embed/job_app?for=&token=1', 'https://boards.greenhouse.io/embed/job_app?for=acme&token=abc',
  'https://boards.greenhouse.io/embed/job_board?for=acme', 'https://boards.greenhouse.io/embed/jobs/1', 'https://boards-api.greenhouse.io/embed/job_app?for=acme&token=1', 'https://evil.example/embed/job_app?for=acme&token=1', 'http://boards.greenhouse.io/embed/job_app?token=1',
  'https://jobs.lever.co/acme/apply', 'https://jobs.lever.co/acme/apply/apply', `https://jobs.lever.co/acme/${UUID}/other`, 'https://jobs.ashbyhq.com/acme',
  'https://apply.workable.com/j/apply', 'https://apply.workable.com/acme/j/apply', 'https://apply.workable.com/j/j/ABC12345', 'https://apply.workable.com/api/j/ABC12345', 'https://apply.workable.com/acme/jobs/view/ABC12345/apply', 'https://apply.workable.com/acme/j/ABC12345/other', 'https://apply.workable.com.evil.test/acme/j/ABC12345', 'https://apply.workable.com/acme/j/%2e%2e',
  'https://acme.wd1.myworkdayjobs.com/External/job/Berlin/Role..R1', 'https://acme.notworkdayjobs.com/External/job/Berlin/Role_R1', 'https://www.myworkdaysite.com/recruiting/acme/External/job/Remote/Role_R1', 'https://wd5.myworkdaysite.com/acme/External/job/Remote/Role_R1', 'https://wd5.myworkdaysite.com/recruiting/acme/External/job/Remote/Role..R1',
  'https://jobs.smartrecruiters.com.evil.test/Acme/123-title', `${ORACLE}/jobs`,
  'https://acme.zohorecruit.com/jobs/Careers', 'https://acme.zohorecruit.com/recruit/Portal.na', `https://acme.zohorecruit.com.evil.test/jobs/Careers/${ZOHO}`, `https://acme.evilzohorecruit.com/jobs/Careers/${ZOHO}`, `https://acme.zohorecruit.xyz/jobs/Careers/${ZOHO}`, `https://acme.zohorecruit.com/jobs/%2e%2e/${ZOHO}`, 'https://acme.zohorecruit.com/jobs/Careers/not-an-id',
  `https://recruiting2.ultipro.com${UKG}/`, `https://recruiting2.ultipro.com${UKG}/OpportunityDetail`, `https://recruiting2.ultipro.com${UKG}/OpportunityDetail?opportunityId=12345`, `https://recruiting2.ultipro.com${UKG}/OpportunityDetail?opportunityId=${UUID}0`, `https://recruiting.ultipro.com.evil.example${UKG}/OpportunityDetail?opportunityId=${UUID}`, `https://recruiting2.ultipro.com/EXA%2F..%2FX/JobBoard/${UUID}/OpportunityDetail?opportunityId=${UUID}`,
  'https://acme.hirehive.com/', 'https://acme.hirehive.com/Embed', 'https://acme.hirehive.com/backend-engineer-berlin-Ab12Cd/apply', 'https://acme.hirehive.com/job/abc/x', 'https://www.hirehive.com/pricing-plans', 'https://app.hirehive.com/some-path', 'https://acme.hirehive.com.evil.test/backend-engineer-Ab12Cd', 'https://evilhirehive.com/backend-engineer-Ab12Cd',
  'https://acme.careers.hibob.com/jobs', 'https://acme.careers.hibob.com/jobs/12345', `https://acme.careers.hibob.com/jobs/${UUID}/apply/extra`, `https://acme.careers.hibob.com.evil.example/jobs/${UUID}`, `https://careers.hibob.com/jobs/${UUID}`,
  // Plain http, where the address is built from the page's own parts.
  ...[`https://jobs.lever.co/acme/${UUID}`, `https://jobs.ashbyhq.com/acme/${UUID}`, 'https://boards.greenhouse.io/acme/jobs/1', 'https://apply.workable.com/acme/j/ABC12345', WORKDAY, `https://acme.zohorecruit.com/jobs/Careers/${ZOHO}`, `https://recruiting2.ultipro.com${UKG}/OpportunityDetail?opportunityId=${UUID}`, 'https://acme.hirehive.com/backend-engineer-Ab12Cd', `https://acme.careers.hibob.com/jobs/${UUID}`].map((url) => url.replace('https:', 'http:')),
  // The number of another job board's job that was left in the link says nothing about this one.
  ...['https://acme.recruitee.com/o/engineer', 'https://acme.jobs.personio.de/job/12345', 'https://careers-acme.icims.com/jobs/1234/engineer/job', 'https://jobs.jobvite.com/acme/job/oABC12', 'https://acme.teamtailor.com/jobs/123-engineer', 'https://acme.breezy.hr/p/abc-engineer', 'https://acme.bamboohr.com/careers/12', `https://ats.rippling.com/acme/jobs/${UUID}`, 'https://jobs.workable.com/view/abc/engineer', `http://jobs.lever.co/acme/${UUID}`, `http://acme.careers.hibob.com/jobs/${UUID}`].map((url) => `${url}?gh_jid=42`),
];

test('each link of a posting becomes its address at the hiring system', () => {
  for (const [ats, addresses] of Object.entries(ADDRESSES)) {
    for (const [address, links] of Object.entries(addresses)) {
      for (const link of links) assert.deepEqual([resolveAtsApi(link)?.ats, resolveAtsApi(link)?.apiUrl], [ats, address], link);
    }
  }
  assert.equal(workdayCxsUrl(WORKDAY), CXS);
  assert.deepEqual(resolveAtsApi(`https://acme-641e1b39232b.careers.hibob.com/jobs/${UUID}`).headers, { companyidentifier: 'acme-641e1b39232b' });
});

test('a board that answers for its own jobs says open, gone, or nothing when it speaks of another job', () => {
  assert.deepEqual([openOnBoard('Example', 200, true), openOnBoard('Example', 200, true, true), openOnBoard('Example', 404, false), openOnBoard('Example', 200, false, true)].map((said) => said?.result), ['active', 'expired', 'expired', undefined]);
});

test('any other link becomes nothing', () => {
  for (const link of NOTHING) assert.equal(resolveAtsApi(link), null, link);
});

/** What the reader gets, and what it asked, when each address gives that answer. */
async function read(link, answers) {
  const asked = [];
  const before = globalThis.fetch;
  globalThis.fetch = async (url, { redirect } = {}) => {
    asked.push(`${redirect} ${url}`);
    assert.ok(answers[url], `nobody should ask ${url}`);
    const [status, body = null, headers = {}] = answers[url];
    return new Response(body, { status, headers });
  };
  try { return { text: (await fetchJdViaKnownApi(link))?.text ?? null, asked }; } finally { globalThis.fetch = before; }
}
const EMBED = 'https://boards.greenhouse.io/embed/job_app?token=8001';
const BOARD = 'https://boards-api.greenhouse.io/v1/boards/acme';
const POST = [200, JSON.stringify({ id: 8001, title: 'Engineer', content: '<p>Build the queue.</p>' })];

test("a job on a company's own page is read at the board that Greenhouse names, or else at the board of the page's name", async () => {
  const link = 'https://careers.acme.com/jobs?gh_jid=8001';
  const sentTo = (location) => ({ [EMBED]: [301, null, { location }], [`${BOARD}/jobs/8001?content=true`]: POST });
  assert.deepEqual(await read(link, sentTo('https://job-boards.greenhouse.io/embed/job_app?for=acme&token=8001')), { text: 'Build the queue.', asked: [`manual ${EMBED}`, `error ${BOARD}/jobs/8001?content=true`] });
  for (const elsewhere of ['https://evil.example/embed/job_app?for=acme&token=8001', 'https://job-boards.greenhouse.io/embed/job_app?for=acme%2Fprivate&token=8001', 'https://job-boards.greenhouse.io/embed/job_app?for=acme&token=8002']) {
    assert.deepEqual(await read(link, sentTo(elsewhere)), { text: null, asked: [`manual ${EMBED}`] }, elsewhere);
  }
  assert.deepEqual(await read(link, { [EMBED]: [404], [BOARD]: [200, '{}'], [`${BOARD}/jobs/8001?content=true`]: POST }), { text: 'Build the queue.', asked: [`manual ${EMBED}`, `error ${BOARD}`, `error ${BOARD}/jobs/8001?content=true`] });
  assert.deepEqual(await read(link, { [EMBED]: [404], [BOARD]: [404] }), { text: null, asked: [`manual ${EMBED}`, `error ${BOARD}`] }, 'no board of that name');
  assert.deepEqual(await read(link, { [EMBED]: [500] }), { text: null, asked: [`manual ${EMBED}`] });
});
