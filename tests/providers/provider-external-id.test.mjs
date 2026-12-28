// tests/providers/provider-external-id.test.mjs: each provider keeps the board's own ids
// (engine/providers/_types.js, Job.requisitionId and Job.externalId), so a repost or a second host
// is still the same job. requisitionId is the employer's id, externalId the board's posting key.
// Workday's list has no req field, so it is read from the URL, shape checked.
import { pass, fail } from '../helpers.mjs';

// fail() takes one message and drops a second argument.
const failWith = (what, detail) => fail(`${what}: ${detail}`);
import { parseWorkdayResponse, workdayDedupKey } from '../../engine/providers/workday.mjs';
import greenhouse from '../../engine/providers/greenhouse.mjs';
import ashby from '../../engine/providers/ashby.mjs';
import lever from '../../engine/providers/lever.mjs';
import eightfold from '../../engine/providers/eightfold.mjs';

console.log('\nproviders — ATS-native identifier capture');

// Through the providers themselves, so dropping the capture fails here.

// The req token must be the end of the path: externalPath also holds the location.
const wd = parseWorkdayResponse(
  { jobPostings: [
    { title: 'Sr Analyst, Corporate Strategy', externalPath: '/job/Burbank/Sr-Analyst--Corporate-Strategy_10154966', bulletFields: ['Burbank'] },
    { title: 'Sr Analyst, FP&A', externalPath: '/job/Burbank/Sr-Analyst--FP-A_10154999', bulletFields: ['Burbank'] },
  ] },
  { name: 'Disney', careers_url: 'https://disney.wd5.myworkdayjobs.com/disneycareer' },
);
wd[0]?.requisitionId === '10154966' && wd[1]?.requisitionId === '10154999'
  ? pass('workday req id comes from the anchored path token, not bulletFields')
  : failWith('workday anchored req token', `got ${wd[0]?.requisitionId} / ${wd[1]?.requisitionId}`);

wd[0].requisitionId !== wd[1].requisitionId
  ? pass('two same-location workday reqs get DIFFERENT ids (no location collision)')
  : failWith('workday location collision', `both got ${wd[0].requisitionId}`);

// The req token survives a title change. No externalId: cross-posted copies share the token.
const drift = parseWorkdayResponse(
  { jobPostings: [{ title: 'Sr. Associate, Corporate Strategy', externalPath: '/job/San-Francisco/Sr-Associate--Corporate-Strategy_R167982-1', bulletFields: [] }] },
  { name: 'Adobe', careers_url: 'https://adobe.wd5.myworkdayjobs.com/external_experienced' },
);
drift[0]?.requisitionId === 'R167982' && drift[0]?.externalId === undefined
  ? pass('workday requisitionId is the stable req token; externalId stays unset (no posting id in the list API)')
  : failWith('workday id stability', `got req=${drift[0]?.requisitionId} ext=${drift[0]?.externalId}`);

const ghFixture = { jobs: [{ id: 7724227003, requisition_id: 'JR103948', title: 'Strategic Finance Analyst II', absolute_url: 'https://job-boards.greenhouse.io/affirm/jobs/7724227003', location: { name: 'New York' }, first_published: '2026-07-01T00:00:00Z' }] };
const ghCtx = { transport: 'http', fetchText: async () => '', fetchJson: async (u) => (/offices/.test(u) ? { offices: [] } : ghFixture) };
const gh = await greenhouse.fetch({ name: 'Affirm', api: 'https://boards-api.greenhouse.io/v1/boards/affirm/jobs' }, ghCtx);
gh[0]?.requisitionId === 'JR103948' && gh[0]?.externalId === '7724227003'
  ? pass('greenhouse captures requisition_id + id from the payload')
  : failWith('greenhouse capture', `got req=${gh[0]?.requisitionId} ext=${gh[0]?.externalId}`);

// An id that is not a string is left out, not turned into "[object Object]".
const efCtx = { transport: 'http', fetchText: async () => '', fetchJson: async () => ({ positions: [{ id: 790317599353, name: 'Associate, Content F&S', ats_job_id: {}, canonicalPositionUrl: 'https://explore.jobs.netflix.net/careers/job/790317599353', locations: ['Los Angeles'] }] }) };
const ef = await eightfold.fetch({ name: 'Netflix', careers_url: 'https://netflix.eightfold.ai/careers' }, efCtx).catch((e) => { failWith('provider fetch threw', e.message); return []; });
ef.length === 1 && ef[0].requisitionId === undefined
  ? pass('non-string ats_job_id abstains instead of coercing to "[object Object]"')
  : failWith('eightfold type guard', `got ${ef[0]?.requisitionId}`);

// Ashby and Lever have only a posting uuid, so requisitionId stays unset.
const ashbyCtx = { transport: 'http', fetchText: async () => '', fetchJson: async () => ({ jobs: [
  { id: '479e06f1-273d-4a1b-af56-6543761ebd75', title: 'Strategy & Ops', jobUrl: 'https://jobs.ashbyhq.com/acme/479e06f1', location: 'Remote' },
  { id: '   ', title: 'Blank Id', jobUrl: 'https://jobs.ashbyhq.com/acme/blank', location: 'Remote' },
] }) };
const ash = await ashby.fetch({ name: 'Acme', careers_url: 'https://jobs.ashbyhq.com/acme' }, ashbyCtx).catch((e) => { failWith('provider fetch threw', e.message); return []; });
ash[0]?.externalId === '479e06f1-273d-4a1b-af56-6543761ebd75' && ash[0]?.requisitionId === undefined
  ? pass('ashby captures the posting uuid as externalId and leaves requisitionId unset')
  : failWith('ashby capture', `ext=${ash[0]?.externalId} req=${ash[0]?.requisitionId}`);

ash.length === 2 && ash[1].externalId === undefined
  ? pass('ashby whitespace-only id keeps the row but stores no key')
  : failWith('ashby blank id', `rows=${ash.length} ext=${JSON.stringify(ash[1]?.externalId)}`);

const leverCtx = { transport: 'http', fetchText: async () => '', fetchJson: async () => ([
  { id: 'a1b2c3d4-0000-4444-8888-99990000aaaa', text: 'Corporate Strategy', hostedUrl: 'https://jobs.lever.co/acme/a1b2c3d4', categories: { location: 'NYC' } },
]) };
const lev = await lever.fetch({ name: 'Acme', careers_url: 'https://jobs.lever.co/acme' }, leverCtx).catch((e) => { failWith('provider fetch threw', e.message); return []; });
lev[0]?.externalId === 'a1b2c3d4-0000-4444-8888-99990000aaaa' && lev[0]?.requisitionId === undefined
  ? pass('lever captures the posting id as externalId and leaves requisitionId unset')
  : failWith('lever capture', `ext=${lev[0]?.externalId} req=${lev[0]?.requisitionId}`);


// A req id alone must not be copied into externalId: sibling postings share it.
const reqOnlyCtx = { transport: 'http', fetchText: async () => '', fetchJson: async () => ({ positions: [
  { ats_job_id: 'JR103863', name: 'Engineering Manager, ML Platform', canonicalPositionUrl: 'https://careers.example.com/job/1', locations: ['US'] },
] }) };
const reqOnly = await eightfold.fetch({ name: 'Example', careers_url: 'https://example.eightfold.ai/careers' }, reqOnlyCtx).catch((e) => { failWith('provider fetch threw', e.message); return []; });
reqOnly[0]?.requisitionId === 'JR103863' && reqOnly[0]?.externalId === undefined
  ? pass('eightfold req-only tenant sets requisitionId but leaves externalId unset')
  : failWith('eightfold req/posting separation', `ext=${reqOnly[0]?.externalId} req=${reqOnly[0]?.requisitionId}`);


// The last path part of a title with an underscore ("Data_Scientist") is not a req id.
const titleUnderscore = parseWorkdayResponse({ jobPostings: [
  { title: 'Data Scientist', externalPath: '/job/Remote/Data_Scientist', locationsText: 'Remote' },
  { title: 'Sr Manager Ops', externalPath: '/job/NY/Sr_Manager_Ops', locationsText: 'NY' },
  { title: 'Sr Analyst',     externalPath: '/job/Burbank/Sr-Analyst_10154966', locationsText: 'Burbank' },
] }, { name: 'Acme', workday: { host: 'acme.wd1.myworkdayjobs.com', tenant: 'acme', site: 'careers' } });

titleUnderscore[0]?.requisitionId === undefined && titleUnderscore[1]?.requisitionId === undefined
  ? pass('workday title words are not mistaken for req ids (shape check)')
  : failWith('workday title-word FP', `got ${titleUnderscore[0]?.requisitionId} / ${titleUnderscore[1]?.requisitionId}`);

titleUnderscore[2]?.requisitionId === '10154966'
  ? pass('workday still captures a real numeric req id')
  : failWith('workday real req regression', `got ${titleUnderscore[2]?.requisitionId}`);

// Ids with hyphens stay whole, and the cross-site suffix is still removed.
const REQ_TOKEN_CASES = [
  // externalPath                                        expected reqId        why
  ['/job/Bentonville/Sr-Analyst_R-2593225',              'R-2593225',          'Walmart: hyphen is part of the id'],
  ['/job/NY/Analyst_JR-10423',                           'JR-10423',           'two-letter prefix, hyphenated'],
  ['/job/SF/Sr-Associate--Corporate-Strategy_R167982-1', 'R167982',            'cross-site -1 stripped'],
  ['/job/SF/Sr-Associate_R167982-12',                    'R167982',            'cross-site -12 stripped'],
  ['/job/Bentonville/Sr-Analyst_R-2593225-1',            'R-2593225',          'cross-site -1 stripped from a hyphenated id, ATS casing kept'],
  ['/job/Burbank/Sr-Analyst_10154966',                   '10154966',           'bare numeric req'],
  ['/job/Remote/Data_Scientist',                         undefined,            'title word: no digit, abstain'],
  ['/job/NY/Sr_Manager_Ops',                             undefined,            'title word: no digit, abstain'],
  ['/job/NY/Analyst_R2',                                 undefined,            'under 3 chars, abstain'],
  ['/job/NY/Analyst_ABC-12',                             'ABC-12',             'prefix is not req-shaped: the -12 IS the id'],
  ['/job/NY/Analyst_JR_2024_00123',                      'JR_2024_00123',      'underscored id: the FIRST underscore is the boundary, as in workdayDedupKey'],
];
const reqRows = parseWorkdayResponse(
  { jobPostings: REQ_TOKEN_CASES.map(([externalPath], i) => ({ title: `Role ${i}`, externalPath, bulletFields: [] })) },
  { name: 'Walmart', careers_url: 'https://walmart.wd5.myworkdayjobs.com/walmartexternal' },
);
let reqTokenFailures = 0;
REQ_TOKEN_CASES.forEach(([externalPath, expected, why], i) => {
  const got = reqRows[i]?.requisitionId;
  if (got !== expected) {
    reqTokenFailures++;
    failWith('workday req token', `${externalPath} -> ${got}, expected ${expected} (${why})`);
  }
  if (reqRows[i]?.externalId !== undefined) {
    reqTokenFailures++;
    failWith('workday externalId', `${externalPath} -> ${reqRows[i]?.externalId}, expected unset (no posting id in the list API)`);
  }
});
reqTokenFailures === 0
  ? pass(`workday req tokens keep hyphens and strip only the cross-site suffix (${REQ_TOKEN_CASES.length} shapes)`)
  : failWith('workday req token table', `${reqTokenFailures} case(s) wrong`);

// The captured id and the dedup key must be derived the same way.
const walmartUrl = 'https://walmart.wd5.myworkdayjobs.com/walmartexternal/job/Bentonville/Sr-Analyst_R-2593225';
workdayDedupKey({ url: walmartUrl }) === `workday:walmart.wd5.myworkdayjobs.com:${String(reqRows[0]?.requisitionId).toLowerCase()}`
  ? pass('workday dedup key and captured requisitionId derive the same requisition')
  : failWith('workday dedup/id agreement', `key=${workdayDedupKey({ url: walmartUrl })} id=${reqRows[0]?.requisitionId}`);

// A cross-site copy (-1) lands on the base posting's id and key.
const walmartCrossSiteUrl = `${walmartUrl}-1`;
const crossSiteRow = reqRows[REQ_TOKEN_CASES.findIndex(([p]) => p === '/job/Bentonville/Sr-Analyst_R-2593225-1')];
workdayDedupKey({ url: walmartCrossSiteUrl }) === workdayDedupKey({ url: walmartUrl })
  && crossSiteRow?.requisitionId === reqRows[0]?.requisitionId
  ? pass('workday cross-site copy of a hyphenated req shares the base posting\'s id and dedup key')
  : failWith('workday hyphenated cross-site', `key=${workdayDedupKey({ url: walmartCrossSiteUrl })} id=${crossSiteRow?.requisitionId}`);

// Ids with underscores: the key is lowercased, the captured id keeps its case.
const underscoredUrl = 'https://walmart.wd5.myworkdayjobs.com/walmartexternal/job/NY/Analyst_JR_2024_00123';
const underscoredRow = reqRows[REQ_TOKEN_CASES.findIndex(([p]) => p === '/job/NY/Analyst_JR_2024_00123')];
workdayDedupKey({ url: underscoredUrl }) === 'workday:walmart.wd5.myworkdayjobs.com:jr_2024_00123'
  && underscoredRow?.requisitionId === 'JR_2024_00123'
  ? pass('workday underscored req id: dedup key lowercases, captured id keeps its case, same requisition')
  : failWith('workday underscored id agreement', `key=${workdayDedupKey({ url: underscoredUrl })} id=${underscoredRow?.requisitionId}`);

// A word after the underscore is no requisition, so no key: the URL decides.
const wordUrl = (site) => `https://acme.wd5.myworkdayjobs.com/${site}/job/Remote/Data_Scientist`;
workdayDedupKey({ url: wordUrl('External') }) === null && workdayDedupKey({ url: wordUrl('Careers') }) === null
  ? pass('workday dedup key abstains when the token after the underscore is a word, not a requisition')
  : failWith('workday word-token dedup key', `got ${workdayDedupKey({ url: wordUrl('External') })}`);

const efFallbackCtx = { transport: 'http', fetchText: async () => '', fetchJson: async () => ({ positions: [
  { id: {}, position_id: '123456', name: 'Strategy Manager', canonicalPositionUrl: 'https://acme.eightfold.ai/careers/job/123456', locations: ['NY'] },
  { id: '', position_id: '789012', name: 'BizOps Lead', canonicalPositionUrl: 'https://acme.eightfold.ai/careers/job/789012', locations: ['SF'] },
] }) };
const efFallback = await eightfold
  .fetch({ name: 'Acme', careers_url: 'https://acme.eightfold.ai/careers' }, efFallbackCtx)
  .catch((e) => { failWith('provider fetch threw', e.message); return []; });
efFallback[0]?.externalId === '123456' && efFallback[1]?.externalId === '789012'
  ? pass('eightfold falls back to position_id when id is present but unusable')
  : failWith('eightfold id fallback', `got ${efFallback[0]?.externalId} / ${efFallback[1]?.externalId}`);

// A bad id must not reach the fallback URL, or every such posting shares one URL.
const efUrlCtx = { transport: 'http', fetchText: async () => '', fetchJson: async () => ({ positions: [
  { id: {}, position_id: '123456', name: 'Strategy Manager', locations: ['NY'] },
  { id: {}, name: 'No usable id', locations: ['SF'] },
] }) };
const efUrl = await eightfold
  .fetch({ name: 'Acme', careers_url: 'https://acme.eightfold.ai/careers' }, efUrlCtx)
  .catch((e) => { failWith('provider fetch threw', e.message); return []; });
efUrl.length === 1 && efUrl[0]?.url === 'https://acme.eightfold.ai/careers?pid=123456'
  ? pass('eightfold fallback URL uses the coerced posting id, never "[object Object]"')
  : failWith('eightfold fallback url', JSON.stringify(efUrl.map((j) => j.url)));

const adobeUrl = 'https://adobe.wd5.myworkdayjobs.com/external_experienced/job/SF/Sr-Associate--Corporate-Strategy_R167982-1';
workdayDedupKey({ url: adobeUrl }) === 'workday:adobe.wd5.myworkdayjobs.com:r167982'
  ? pass('workday dedup key strips the cross-site suffix through the shared helper')
  : failWith('workday dedup cross-site', `got ${workdayDedupKey({ url: adobeUrl })}`);
