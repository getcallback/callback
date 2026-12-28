// For a posting in several places the Workday list only has a count ("53 Locations"). The places are in its detail document.
// The answers below are cut from real ones.
import { pass, fail, ROOT, captureConsoleErrors } from '../helpers.mjs';
import { join } from 'path';
import { pathToFileURL } from 'url';
import { spawnSync } from 'child_process';
import { buildPostingAgeFilter } from '../../engine/scan.mjs';

console.log('\nProvider — workday multi-location placeholders');

const workdayModule = await import(pathToFileURL(join(ROOT, 'engine/providers/workday.mjs')).href);
const workday = workdayModule.default;
const { isMultiLocationPlaceholder, locationsFromDetail, postedAtFromDetail, parseWorkdayResponse } = workdayModule;

const ENTRY = { name: 'CrowdStrike', careers_url: 'https://crowdstrike.wd5.myworkdayjobs.com/crowdstrikecareers' };
const JOB_BASE = 'https://crowdstrike.wd5.myworkdayjobs.com/crowdstrikecareers';
const CXS_BASE = 'https://crowdstrike.wd5.myworkdayjobs.com/wday/cxs/crowdstrike/crowdstrikecareers';

// One posting with a count and one without, to see that only the first is looked up.
const PAGE0 = {
  total: 2,
  jobPostings: [
    {
      title: 'Engineer III, Cloud Native',
      externalPath: '/job/USA---Sunnyvale-CA/Engineer-III_R23456',
      locationsText: '3 Locations',
      postedOn: 'Posted Today',
    },
    {
      title: 'Technical Writer',
      externalPath: '/job/USA---Austin-TX/Technical-Writer_R23457',
      locationsText: 'USA - Austin, TX',
      postedOn: 'Posted Today',
    },
  ],
};
// Tenants send `startDate` as a bare date.
const DETAIL = {
  jobPostingInfo: {
    id: 'R23456',
    location: 'USA - Sunnyvale, CA',
    additionalLocations: ['USA - Austin, TX', 'USA - Redmond, WA'],
    startDate: '2026-09-04',
  },
};
const DETAIL_STARTED_MS = Date.parse('2026-09-04');

const mkCtx = (fetchJson, extra = {}) => ({
  transport: 'http',
  fetchText: async () => { throw new Error('fetchText should not be called'); },
  fetchJson,
  sleep: async () => {},
  ...extra,
});

// A real place can hold a number and the word "Locations".
for (const yes of ['3 Locations', '51 Locations', '2 locations', ' 4 Locations ', '1 Location', '5 Locations · Remote', '3 Locations · Remote']) {
  if (isMultiLocationPlaceholder(yes)) pass(`isMultiLocationPlaceholder(${JSON.stringify(yes)})`);
  else fail(`isMultiLocationPlaceholder(${JSON.stringify(yes)}) should be true`);
}
for (const no of ['USA - Austin, TX', '100 Locations Plaza', 'Locations', '3 Locations, TX', 'USA - Austin, TX · Remote', '100 Locations Plaza · Remote', '', null, undefined, 51]) {
  if (!isMultiLocationPlaceholder(no)) pass(`isMultiLocationPlaceholder(${JSON.stringify(no)}) is false`);
  else fail(`isMultiLocationPlaceholder(${JSON.stringify(no)}) should be false`);
}

if (locationsFromDetail(DETAIL) === 'USA - Sunnyvale, CA · USA - Austin, TX · USA - Redmond, WA') {
  pass("locationsFromDetail() joins location + additionalLocations with ' · '");
} else {
  fail(`locationsFromDetail() returned ${JSON.stringify(locationsFromDetail(DETAIL))}`);
}

if (locationsFromDetail({ jobPostingInfo: { location: 'A', additionalLocations: ['A', 'B'] } }) === 'A · B') {
  pass('locationsFromDetail() dedupes a primary place repeated in additionalLocations');
} else {
  fail('locationsFromDetail() should dedupe a repeated primary place');
}

for (const [label, doc] of [
  ['no jobPostingInfo', {}],
  ['null', null],
  ['empty info', { jobPostingInfo: {} }],
  ['non-array additionalLocations', { jobPostingInfo: { additionalLocations: 'USA - Austin, TX' } }],
]) {
  const got = locationsFromDetail(doc);
  if (got === '') pass(`locationsFromDetail() returns '' for ${label}`);
  else fail(`locationsFromDetail(${label}) returned ${JSON.stringify(got)}`);
}
if (locationsFromDetail({ jobPostingInfo: { additionalLocations: ['USA - Austin, TX'] } }) === 'USA - Austin, TX') {
  pass('locationsFromDetail() works when only additionalLocations is present');
} else {
  fail('locationsFromDetail() should fall back to additionalLocations alone');
}

{
  const seen = [];
  const jobs = await workday.fetch(ENTRY, mkCtx(async (url, opts) => {
    seen.push({ url, method: opts?.method || 'GET', opts });
    if (url.startsWith(CXS_BASE) && url.endsWith('/jobs')) return PAGE0;
    if (url === `${CXS_BASE}/job/USA---Sunnyvale-CA/Engineer-III_R23456`) return DETAIL;
    throw new Error(`unexpected url ${url}`);
  }));

  const placeholder = jobs.find((j) => j.url === `${JOB_BASE}/job/USA---Sunnyvale-CA/Engineer-III_R23456`);
  if (placeholder && placeholder.location === 'USA - Sunnyvale, CA · USA - Austin, TX · USA - Redmond, WA') {
    pass('workday.fetch() replaces a "3 Locations" placeholder with the real places');
  } else {
    fail(`workday.fetch() left the placeholder as ${JSON.stringify(placeholder?.location)}`);
  }

  const ordinary = jobs.find((j) => j.url === `${JOB_BASE}/job/USA---Austin-TX/Technical-Writer_R23457`);
  if (ordinary && ordinary.location === 'USA - Austin, TX') {
    pass('workday.fetch() leaves an ordinary single-location posting untouched');
  } else {
    fail(`workday.fetch() changed an ordinary location to ${JSON.stringify(ordinary?.location)}`);
  }

  const details = seen.filter((r) => !r.url.endsWith('/jobs'));
  if (details.length === 1) {
    pass('workday.fetch() spends exactly one detail request — only the placeholder posting');
  } else {
    fail(`workday.fetch() made ${details.length} detail requests: ${JSON.stringify(details)}`);
  }
  if (details[0] && details[0].method === 'GET') {
    pass('the detail request is a GET (the list endpoint is the POST one)');
  } else {
    fail(`detail request used method ${JSON.stringify(details[0]?.method)}`);
  }

  // A redirect could lead the request away from the tenant, and the jobs would not show it.
  const detailOpts = details[0]?.opts;
  if (detailOpts?.redirect === 'error') {
    pass("the detail request sets redirect: 'error' (no redirect off the tenant origin)");
  } else {
    fail(`detail request redirect was ${JSON.stringify(detailOpts?.redirect)}`);
  }

  if (placeholder && placeholder.postedAt === DETAIL_STARTED_MS) {
    pass('workday.fetch() dates a resolved posting from jobPostingInfo.startDate');
  } else {
    fail(`resolved posting postedAt was ${JSON.stringify(placeholder?.postedAt)}, expected ${DETAIL_STARTED_MS}`);
  }
  // Never looked up, so it keeps the date of the list.
  if (ordinary && ordinary.postedAt !== DETAIL_STARTED_MS && typeof ordinary.postedAt === 'number') {
    pass('workday.fetch() leaves an unresolved posting on its parsePostedOn date');
  } else {
    fail(`ordinary posting postedAt was ${JSON.stringify(ordinary?.postedAt)}`);
  }
}

// A format that is not known must leave postedAt alone.
for (const [label, doc, want] of [
  ['a bare YYYY-MM-DD', { jobPostingInfo: { startDate: '2026-09-04' } }, Date.parse('2026-09-04')],
  ['an ISO date with time and Z', { jobPostingInfo: { startDate: '2026-09-04T08:30:00Z' } }, Date.parse('2026-09-04T08:30:00Z')],
  ['a padded value', { jobPostingInfo: { startDate: '  2026-09-04  ' } }, Date.parse('2026-09-04')],
  ['an impossible date', { jobPostingInfo: { startDate: '2026-02-30' } }, undefined],
  ['a day-31 rollover', { jobPostingInfo: { startDate: '2026-04-31' } }, undefined],
  ['month 13', { jobPostingInfo: { startDate: '2026-13-01' } }, undefined],
  // Its UTC day is the 5th, but the 4th is a real day.
  ['an offset whose UTC day differs', { jobPostingInfo: { startDate: '2026-09-04T23:00:00-05:00' } }, Date.parse('2026-09-04T23:00:00-05:00')],
  ['a leap day that exists', { jobPostingInfo: { startDate: '2028-02-29' } }, Date.parse('2028-02-29')],
  ['a leap day that does not', { jobPostingInfo: { startDate: '2026-02-29' } }, undefined],
  // Date.parse would read it in the time zone of this computer.
  ['a time with no offset', { jobPostingInfo: { startDate: '2026-09-04T08:30:00' } }, undefined],
  ['a time with no offset and no seconds', { jobPostingInfo: { startDate: '2026-09-04T08:30' } }, undefined],
  // Date.UTC would take 26 for 1926. The number is written out, because Date.parse is what the code under test uses.
  ['a year below 0100', { jobPostingInfo: { startDate: '0026-05-05' } }, -61335964800000],
  ['a US-style date', { jobPostingInfo: { startDate: '09/04/2026' } }, undefined],
  ['prose', { jobPostingInfo: { startDate: 'Posted Today' } }, undefined],
  ['an empty string', { jobPostingInfo: { startDate: '' } }, undefined],
  ['a non-string', { jobPostingInfo: { startDate: 1788652800000 } }, undefined],
  ['a missing startDate', { jobPostingInfo: { location: 'USA - Austin, TX' } }, undefined],
  ['a missing jobPostingInfo', {}, undefined],
  ['null', null, undefined],
]) {
  const got = postedAtFromDetail(doc);
  if (got === want) pass(`postedAtFromDetail() returns ${JSON.stringify(want)} for ${label}`);
  else fail(`postedAtFromDetail(${label}) returned ${JSON.stringify(got)}, expected ${JSON.stringify(want)}`);
}

// In child processes, because a new TZ does not always reach a process that has already read its time zone.
{
  const script = `import { postedAtFromDetail } from '${pathToFileURL(join(ROOT, 'engine/providers/workday.mjs')).href}';
process.stdout.write(JSON.stringify([
  postedAtFromDetail({ jobPostingInfo: { startDate: '2026-09-04' } }),
  postedAtFromDetail({ jobPostingInfo: { startDate: '2026-09-04T08:30:00Z' } }),
  postedAtFromDetail({ jobPostingInfo: { startDate: '2026-09-04T08:30:00' } }),
]));`;
  // spawnSync, so that a child that throws is one failed check and does not end the whole file.
  const zones = ['UTC', 'America/New_York', 'Asia/Tokyo'];
  const spawnResults = zones.map((tz) => spawnSync(
    process.execPath, ['--input-type=module', '-e', script],
    { env: { ...process.env, TZ: tz }, encoding: 'utf8', timeout: 30_000 },
  ));
  const tzFailed = spawnResults.findIndex((r) => r.status !== 0 || r.error);
  if (tzFailed !== -1) {
    const r = spawnResults[tzFailed];
    fail(`TZ child (${zones[tzFailed]}) failed: status=${r.status} error=${r.error?.message} stderr=${r.stderr}`);
  } else {
    const results = spawnResults.map((r) => r.stdout);
    if (new Set(results).size === 1) {
      pass(`postedAtFromDetail() returns the same timestamps in ${zones.join(', ')}`);
    } else {
      fail(`postedAtFromDetail() is timezone-dependent: ${zones.map((tz, i) => `${tz}=${results[i]}`).join(' ')}`);
    }
    // This is the one that would move.
    if (JSON.parse(results[0])[2] === null) {
      pass('postedAtFromDetail() refuses a date-time that states no offset');
    } else {
      fail(`zoneless date-time parsed to ${JSON.parse(results[0])[2]}`);
    }
  }
}

{
  const jobs = await workday.fetch(ENTRY, mkCtx(async (url) => {
    if (url.endsWith('/jobs')) return PAGE0;
    return { jobPostingInfo: { location: 'USA - Sunnyvale, CA', additionalLocations: ['USA - Austin, TX'] } };
  }));
  const placeholder = jobs.find((j) => j.url.endsWith('Engineer-III_R23456'));
  if (placeholder && placeholder.location === 'USA - Sunnyvale, CA · USA - Austin, TX'
    && typeof placeholder.postedAt === 'number' && placeholder.postedAt !== DETAIL_STARTED_MS) {
    pass('workday.fetch() keeps the parsePostedOn date when the detail document has no startDate');
  } else {
    fail(`dateless detail left location ${JSON.stringify(placeholder?.location)} / postedAt ${JSON.stringify(placeholder?.postedAt)}`);
  }
}

{
  let detailRequests = 0;
  await workday.fetch(ENTRY, mkCtx(async (url) => {
    if (url.endsWith('/jobs')) return { total: 1, jobPostings: [PAGE0.jobPostings[1]] };
    detailRequests++;
    return DETAIL;
  }));
  if (detailRequests === 0) pass('workday.fetch() makes no detail request when no posting carries a placeholder');
  else fail(`workday.fetch() made ${detailRequests} unnecessary detail requests`);
}

// Never an empty location: it means "not known" and passes filters that a count does not pass.
for (const [label, detailImpl] of [
  ['throws', async () => { throw new Error('403'); }],
  ['returns a document with no places', async () => ({ jobPostingInfo: {} })],
]) {
  const { result: jobs } = await captureConsoleErrors(
    () => workday.fetch(ENTRY, mkCtx(async (url) => (url.endsWith('/jobs') ? PAGE0 : detailImpl()))),
  );
  const placeholder = jobs.find((j) => j.url.endsWith('Engineer-III_R23456'));
  if (placeholder && placeholder.location === '3 Locations') {
    pass(`workday.fetch() keeps the placeholder when the detail request ${label}`);
  } else {
    fail(`workday.fetch() set location to ${JSON.stringify(placeholder?.location)} when the detail request ${label}`);
  }
}

// Without the leading slash there is no path to look up. The posting must not count as stopped by the cap.
{
  let detailRequests = 0;
  const { result: jobs, errors } = await captureConsoleErrors(() => workday.fetch(ENTRY, mkCtx(async (url) => {
    if (url.endsWith('/jobs')) {
      return { total: 1, jobPostings: [{ ...PAGE0.jobPostings[0], externalPath: 'job/USA---Sunnyvale-CA/Engineer-III_R23456' }] };
    }
    detailRequests++;
    return DETAIL;
  })));
  if (detailRequests === 0) pass('workday.fetch() makes no detail request for a posting with no site-relative path');
  else fail(`workday.fetch() made ${detailRequests} detail requests for an unroutable posting`);
  if (jobs[0] && jobs[0].location === '3 Locations') pass('an unroutable posting keeps its placeholder');
  else fail(`an unroutable posting ended up with ${JSON.stringify(jobs[0]?.location)}`);
  if (errors.some((e) => typeof e === 'string' && e.includes('1 with no site-relative path'))) {
    pass('an unroutable posting is reported as such, not as a cap or a read failure');
  } else {
    fail(`unroutable posting was not reported: ${JSON.stringify(errors)}`);
  }
}

// A cap that says nothing would read as "all places found".
{
  const many = Array.from({ length: 260 }, (_, i) => ({
    title: `Engineer ${i}`,
    externalPath: `/job/USA---Sunnyvale-CA/Engineer-${i}_R${i}`,
    locationsText: '3 Locations',
    postedOn: 'Posted Today',
  }));
  let detailRequests = 0;
  // A caller that hides ctx.info, as scan-ats-full.mjs does.
  const quieted = [];
  const { result: jobs, errors } = await captureConsoleErrors(() => workday.fetch(ENTRY, mkCtx(async (url, opts) => {
    if (url.endsWith('/jobs')) {
      const offset = JSON.parse(opts?.body || '{}').offset || 0;
      return { total: many.length, jobPostings: many.slice(offset, offset + 20) };
    }
    detailRequests++;
    return DETAIL;
  }, { info: (message) => quieted.push(message) })));
  if (detailRequests === 200) pass('workday.fetch() stops at the 200-request detail cap');
  else fail(`workday.fetch() made ${detailRequests} detail requests, expected the cap to bind at 200`);
  const resolvedCount = jobs.filter((j) => j.location !== '3 Locations').length;
  if (resolvedCount === 200) pass('exactly the 200 resolved postings carry real places; the rest keep the placeholder');
  else fail(`${resolvedCount} postings were enriched, expected 200`);
  const capLine = errors.find((e) => typeof e === 'string' && e.includes('left unresolved by the 200-request cap'));
  if (capLine && capLine.includes('60 left unresolved')) {
    pass('the cap is reported out loud, with the number it left behind');
  } else {
    fail(`the cap was not reported: ${JSON.stringify(errors)}`);
  }
  if (!quieted.some((m) => m.includes('multi-location placeholder'))) {
    pass('the cap line does not go through ctx.info, so a quiet caller still sees it');
  } else {
    fail(`the cap line was routed to ctx.info: ${JSON.stringify(quieted)}`);
  }
}

// The cap counts requests and not postings: here each posting takes 4 of them.
{
  const many = Array.from({ length: 260 }, (_, i) => ({
    title: `Engineer ${i}`,
    externalPath: `/job/USA---Sunnyvale-CA/Engineer-${i}_R${i}`,
    locationsText: '3 Locations',
    postedOn: 'Posted Today',
  }));
  let detailRequests = 0;
  const { result: jobs, errors } = await captureConsoleErrors(() => workday.fetch(ENTRY, mkCtx(async (url, opts) => {
    if (url.endsWith('/jobs')) {
      const offset = JSON.parse(opts?.body || '{}').offset || 0;
      return { total: many.length, jobPostings: many.slice(offset, offset + 20) };
    }
    detailRequests++;
    const err = new Error('service unavailable');
    err.status = 503; // is tried again
    throw err;
  })));
  if (detailRequests <= 200) pass(`retries count against the cap: ${detailRequests} detail requests, not 800`);
  else fail(`workday.fetch() made ${detailRequests} detail requests against a 200-request cap`);
  // 50 postings with 4 requests each use up the cap, so 210 of the 260 were never looked up.
  const line = errors.find((e) => typeof e === 'string' && e.includes('multi-location placeholder'));
  if (line && line.includes('50 detail document(s) unreadable') && line.includes('210 left unresolved by the 200-request cap')) {
    pass('a retry-exhausted run separates "unreadable" from "never reached"');
  } else {
    fail(`wrong accounting on a failing tenant: ${JSON.stringify(line)}`);
  }
  if (jobs.every((j) => j.location === '3 Locations')) pass('every placeholder survives a tenant whose detail endpoint is down');
  else fail('a failed detail fetch changed a location');
}

// 199 requests that succeed and then one that fails: its retries must not go past the cap.
{
  const many = Array.from({ length: 260 }, (_, i) => ({
    title: `Engineer ${i}`,
    externalPath: `/job/USA---Sunnyvale-CA/Engineer-${i}_R${i}`,
    locationsText: '3 Locations',
    postedOn: 'Posted Today',
  }));
  let detailRequests = 0;
  await captureConsoleErrors(() => workday.fetch(ENTRY, mkCtx(async (url, opts) => {
    if (url.endsWith('/jobs')) {
      const offset = JSON.parse(opts?.body || '{}').offset || 0;
      return { total: many.length, jobPostings: many.slice(offset, offset + 20) };
    }
    detailRequests++;
    if (detailRequests <= 199) return DETAIL;
    const err = new Error('service unavailable');
    err.status = 503;
    throw err;
  })));
  if (detailRequests === 200) pass('the last posting under the cap retries only as far as the budget allows');
  else fail(`expected the cap to hold at exactly 200, got ${detailRequests}`);
}

// A retry that succeeds is two requests too, and there is no error to carry their number.
{
  let detailRequests = 0;
  let firstTry = true;
  const jobs = await workday.fetch(ENTRY, mkCtx(async (url) => {
    if (url.endsWith('/jobs')) return PAGE0;
    detailRequests++;
    if (firstTry) {
      firstTry = false;
      const err = new Error('busy');
      err.status = 503;
      throw err;
    }
    return DETAIL;
  }));
  if (detailRequests === 2) pass('a transient failure and its successful retry are both counted');
  else fail(`expected 2 detail requests across the retry, got ${detailRequests}`);
  const enriched = jobs.find((j) => j.title === 'Engineer III, Cloud Native');
  if (enriched.location === 'USA - Sunnyvale, CA · USA - Austin, TX · USA - Redmond, WA') {
    pass('the retried posting is still enriched');
  } else {
    fail(`retry did not enrich: ${enriched.location}`);
  }
}

{
  let detailRequests = 0;
  await workday.fetch(ENTRY, mkCtx(async (url) => {
    if (url.endsWith('/jobs')) return PAGE0;
    detailRequests++;
    return DETAIL;
  }, { maxPages: 1 }));
  if (detailRequests === 0) pass('workday.fetch() skips placeholder resolution for a ctx.maxPages probe');
  else fail(`a ctx.maxPages probe spent ${detailRequests} detail requests`);
}

// One pause before each detail request but the first.
{
  const EXPECTED_DELAY_MS = 150; // INTER_PAGE_DELAY_MS in workday.mjs
  const PAGE_WITH_PLACEHOLDERS = {
    total: 4,
    jobPostings: Array.from({ length: 4 }, (_, i) => ({
      title: `Engineer ${i}`,
      externalPath: `/job/USA---Sunnyvale-CA/Engineer-${i}_R2000${i}`,
      locationsText: '3 Locations',
      postedOn: 'Posted Today',
    })),
  };
  const sleepCalls = [];
  await captureConsoleErrors(() => workday.fetch(ENTRY, mkCtx(async (url) => {
    if (url.endsWith('/jobs')) return PAGE_WITH_PLACEHOLDERS;
    return DETAIL;
  }, {
    sleep: async (ms) => { sleepCalls.push(ms); },
  })));
  if (sleepCalls.length === 3) {
    pass('workday.fetch() sleeps between detail requests: one fewer sleep than postings attempted');
  } else {
    fail(`expected 3 inter-detail sleeps for 4 placeholder postings, got ${sleepCalls.length}`);
  }
  if (sleepCalls.every((ms) => ms === EXPECTED_DELAY_MS)) {
    pass(`each inter-detail sleep is exactly INTER_PAGE_DELAY_MS (${EXPECTED_DELAY_MS}ms)`);
  } else {
    fail(`inter-detail sleep values were ${JSON.stringify(sleepCalls)}, expected all ${EXPECTED_DELAY_MS}`);
  }
}

// "Posted 30+ Days Ago" is no date, and a posting without a date passes every age filter. The detail document that is read for the
// places has the real date, and with it the filter can drop the posting. A posting with one place is only looked up when the scan has
// a window (sinceMs), so here it stays without a date.
{
  const OLD_DATE = '2026-05-01'; // far more than 30 days ago
  const OLD_DATE_MS = Date.parse(OLD_DATE);

  const PAGE_WITH_OLD_PLACEHOLDER = {
    total: 2,
    jobPostings: [
      {
        title: 'Engineer III, Cloud Native',
        externalPath: '/job/USA---Sunnyvale-CA/Engineer-III_R23456',
        locationsText: '3 Locations',
        postedOn: 'Posted 30+ Days Ago',
      },
      {
        title: 'Technical Writer',
        externalPath: '/job/USA---Austin-TX/Technical-Writer_R23457',
        locationsText: 'USA - Austin, TX',
        postedOn: 'Posted 30+ Days Ago',
      },
    ],
  };
  const OLD_DETAIL = {
    jobPostingInfo: {
      id: 'R23456',
      location: 'USA - Sunnyvale, CA',
      additionalLocations: ['USA - Austin, TX', 'USA - Redmond, WA'],
      startDate: OLD_DATE,
    },
  };

  // Without a date in the document it stays without one.
  {
    const noDateDetail = { jobPostingInfo: { location: 'USA - Sunnyvale, CA', additionalLocations: [] } };
    const jobs = await workday.fetch(ENTRY, mkCtx(async (url) => {
      if (url.endsWith('/jobs')) return PAGE_WITH_OLD_PLACEHOLDER;
      return noDateDetail;
    }));
    const old = jobs.find((j) => j.url.endsWith('Engineer-III_R23456'));
    if (old && old.postedAt === undefined) {
      pass('a "Posted 30+ Days Ago" posting carries no postedAt before startDate enrichment (parsePostedOn returns undefined for the 30+ bucket)');
    } else {
      fail(`expected postedAt undefined for un-enriched 30+ posting, got ${JSON.stringify(old?.postedAt)}`);
    }
  }

  const jobs = await captureConsoleErrors(() => workday.fetch(ENTRY, mkCtx(async (url) => {
    if (url.endsWith('/jobs')) return PAGE_WITH_OLD_PLACEHOLDER;
    if (url.endsWith('Engineer-III_R23456')) return OLD_DETAIL;
    throw new Error(`unexpected url: ${url}`);
  }))).then(({ result }) => result);

  const oldPlaceholder = jobs.find((j) => j.url.endsWith('Engineer-III_R23456'));
  if (oldPlaceholder && oldPlaceholder.postedAt === OLD_DATE_MS) {
    pass(`workday.fetch() dates a "30+ Days Ago" placeholder from jobPostingInfo.startDate (${OLD_DATE} → ${OLD_DATE_MS})`);
  } else {
    fail(`"30+ Days Ago" posting postedAt was ${JSON.stringify(oldPlaceholder?.postedAt)}, expected ${OLD_DATE_MS}`);
  }

  const singleLoc = jobs.find((j) => j.url.endsWith('Technical-Writer_R23457'));
  if (singleLoc && singleLoc.postedAt === undefined) {
    pass('the single-location "30+ Days Ago" posting stays undated (detail never fetched — the knowledge asymmetry)');
  } else {
    fail(`single-location 30+ posting had unexpected postedAt: ${JSON.stringify(singleLoc?.postedAt)}`);
  }

  {
    const NOW_MS = Date.now();
    const ageFilter30 = buildPostingAgeFilter(30, NOW_MS);
    if (!ageFilter30(OLD_DATE_MS)) {
      pass('an accurately dated 30+ posting is excluded from a 30-day window (deliberate: see comment — the "undated passes" rule is a fallback for ignorance, not a policy of inclusion)');
    } else {
      fail(`buildPostingAgeFilter(30) passed a posting from ${OLD_DATE}, which is outside a 30-day window`);
    }
    if (ageFilter30(undefined)) {
      pass('an undated posting passes a 30-day window filter (missing data is not penalized)');
    } else {
      fail('buildPostingAgeFilter(30) rejected an undated posting — that breaks the "undated passes" contract');
    }
  }
}

// The posting is in two slices and costs one detail request. It is not in the plain crawl, so a lookup before the split would make none.
{
  const DUPE_PATH = '/job/USA---Sunnyvale-CA/Engineer-Dupe_R99999';
  // The job has the public URL, and the detail request goes to the CXS one.
  const DUPE_JOB_URL = `${JOB_BASE}${DUPE_PATH}`;
  const DUPE_DETAIL_URL = `${CXS_BASE}${DUPE_PATH}`;

  // 3002 in all, above the ceiling of 2000, so the board is clamped.
  const CLAMPED_FACETS = [{
    facetParameter: 'jobFamily',
    descriptor: 'Job Family',
    values: [
      { id: 'f1', descriptor: 'Engineering', count: 1501 },
      { id: 'f2', descriptor: 'Operations', count: 1501 },
    ],
  }];

  const ROOT_PAGE = {
    total: 20, // one page
    facets: CLAMPED_FACETS,
    jobPostings: [{
      title: 'Ordinary Posting',
      externalPath: '/job/USA---Austin-TX/Ordinary_R88888',
      locationsText: 'USA - Austin, TX',
      postedOn: 'Posted Today',
    }],
  };

  const SLICE_A_PAGE = {
    total: 20,
    facets: [],
    jobPostings: [
      {
        title: 'Engineer Dupe',
        externalPath: DUPE_PATH,
        locationsText: '3 Locations',
        postedOn: 'Posted Today',
      },
      {
        title: 'Other A',
        externalPath: '/job/USA---Seattle-WA/Other-A_R77777',
        locationsText: 'USA - Seattle, WA',
        postedOn: 'Posted Today',
      },
    ],
  };

  const SLICE_B_PAGE = {
    total: 20,
    facets: [],
    jobPostings: [
      {
        title: 'Engineer Dupe', // the same posting as in slice A
        externalPath: DUPE_PATH,
        locationsText: '3 Locations',
        postedOn: 'Posted Today',
      },
    ],
  };

  const DUPE_DETAIL = {
    jobPostingInfo: {
      id: 'R99999',
      location: 'USA - Sunnyvale, CA',
      additionalLocations: ['USA - Austin, TX', 'USA - Seattle, WA'],
      startDate: '2026-09-05',
    },
  };

  const detailGetsByUrl = {};
  const { result: splitJobs } = await captureConsoleErrors(() => workday.fetch(
    ENTRY,
    mkCtx(async (url, opts) => {
      if (url.endsWith('/jobs')) {
        const body = JSON.parse(opts?.body || '{}');
        const appliedFacets = body.appliedFacets || {};
        if (Object.keys(appliedFacets).length === 0) return ROOT_PAGE;
        if (appliedFacets.jobFamily?.[0] === 'f1') return SLICE_A_PAGE;
        if (appliedFacets.jobFamily?.[0] === 'f2') return SLICE_B_PAGE;
        throw new Error(`unexpected facets: ${JSON.stringify(appliedFacets)}`);
      }
      detailGetsByUrl[url] = (detailGetsByUrl[url] || 0) + 1;
      return DUPE_DETAIL;
    }),
  ));

  const dupeDetailCount = detailGetsByUrl[DUPE_DETAIL_URL] || 0;
  if (dupeDetailCount === 1) {
    pass('workday.fetch() calls the detail endpoint exactly once for a posting that appeared in multiple facet slices (enrichment runs after split/dedup)');
  } else {
    fail(`expected 1 detail GET for the duplicate placeholder, got ${dupeDetailCount} (detailGetsByUrl: ${JSON.stringify(detailGetsByUrl)})`);
  }

  const dupeJob = splitJobs.find((j) => j.url === DUPE_JOB_URL);
  if (dupeJob && dupeJob.location === 'USA - Sunnyvale, CA · USA - Austin, TX · USA - Seattle, WA') {
    pass('the deduplicated placeholder is enriched with the real places from its one detail fetch');
  } else {
    fail(`deduplicated placeholder location was ${JSON.stringify(dupeJob?.location)}`);
  }
}

// "Fully Remote" stays with the place, or a filter for remote jobs drops the posting. "Partially Remote" is hybrid and stays the city.
// A count that is fully remote is still a count, so its places are looked up.
{
  const ops = {
    title: 'Ops Lead',
    externalPath: '/job/Bend-OR/Ops-Lead_R9',
    postedOn: 'Posted Today',
  };
  const locOf = (extra) => parseWorkdayResponse(
    { jobPostings: [{ ...ops, ...extra }] },
    ENTRY,
  )[0];

  const fully = locOf({ locationsText: 'Bend, OR', remoteType: 'Fully Remote' });
  const partial = locOf({ locationsText: 'Bend, OR', remoteType: 'Partially Remote' });
  const inPerson = locOf({ locationsText: 'Bend, OR', remoteType: 'In Person' });
  const already = locOf({ locationsText: 'Remote', remoteType: 'Fully Remote' });
  const absent = locOf({ locationsText: 'Bend, OR' });
  const padded = locOf({ locationsText: 'Bend, OR', remoteType: '  fully remote  ' });
  const counted = locOf({ locationsText: '5 Locations', remoteType: 'Fully Remote' });

  const got = {
    fully: fully?.location,
    partial: partial?.location,
    inPerson: inPerson?.location,
    already: already?.location,
    absent: absent?.location,
    padded: padded?.location,
    counted: counted?.location,
    countedPlaceholder: isMultiLocationPlaceholder(counted?.location),
    leaked: fully != null && Object.prototype.hasOwnProperty.call(fully, 'remoteType'),
  };
  if (got.fully === 'Bend, OR · Remote'
      && got.partial === 'Bend, OR'
      && got.inPerson === 'Bend, OR'
      && got.already === 'Remote'
      && got.absent === 'Bend, OR'
      && got.padded === 'Bend, OR · Remote'
      && got.counted === '5 Locations · Remote'
      && got.countedPlaceholder === true
      && got.leaked === false) {
    pass('parseWorkdayResponse keeps Fully Remote on the location and leaves Partially Remote as the city');
  } else {
    fail(`workday remoteType locations = ${JSON.stringify(got)}`);
  }

  const remoteJobs = await workday.fetch(ENTRY, mkCtx(async (url) => {
    if (url.endsWith('/jobs')) {
      return {
        total: 1,
        jobPostings: [{ ...ops, locationsText: '5 Locations', remoteType: 'Fully Remote' }],
      };
    }
    if (url.endsWith('/job/Bend-OR/Ops-Lead_R9')) {
      return { jobPostingInfo: { location: 'Bend, OR', additionalLocations: [], startDate: '2026-09-04' } };
    }
    throw new Error(`unexpected url ${url}`);
  }));
  const resolved = remoteJobs.find((j) => j.url.endsWith('/job/Bend-OR/Ops-Lead_R9'));
  if (resolved?.location === 'Bend, OR · Remote' && !Object.prototype.hasOwnProperty.call(resolved, 'remoteType')) {
    pass('workday.fetch() keeps Fully Remote after a placeholder resolves to a city');
  } else {
    fail(`resolved fully-remote placeholder was ${JSON.stringify(resolved?.location)}`);
  }
}

// Without the space before the dot it is still a count.
{
  const tight = await workday.fetch(ENTRY, mkCtx(async (url) => {
    if (url.endsWith('/jobs')) {
      return {
        total: 1,
        jobPostings: [{ title: 'Ops Lead', externalPath: '/job/Bend-OR/Ops-Lead_R10', postedOn: 'Posted Today', locationsText: '5 Locations· Remote' }],
      };
    }
    if (url.endsWith('/job/Bend-OR/Ops-Lead_R10')) {
      return { jobPostingInfo: { location: 'Bend, OR', additionalLocations: [], startDate: '2026-09-04' } };
    }
    throw new Error(`unexpected url ${url}`);
  }));
  const job = tight.find((j) => j.url.endsWith('/job/Bend-OR/Ops-Lead_R10'));
  if (job?.location === 'Bend, OR · Remote') pass('workday.fetch() keeps Remote on "5 Locations· Remote" after it resolves');
  else fail(`"5 Locations· Remote" resolved to ${JSON.stringify(job?.location)}`);
}

// A place that could not be read is not known, which is not the same as a wrong place.
{
  let detailRequests = 0;
  const { result: jobs, errors } = await captureConsoleErrors(() => workday.fetch(ENTRY, mkCtx(async (url) => {
    if (url.endsWith('/jobs')) {
      return {
        total: 3,
        jobPostings: [
          { title: 'AML Analyst', externalPath: '/job/McLean-VA/AML-Analyst_R1', postedOn: 'Posted Today', locationsText: '4 Locations' },
          { title: 'Model Risk Lead', externalPath: '/job/Plano-TX/Model-Risk-Lead_R2', postedOn: 'Posted Today', locationsText: 'Multiple Locations' },
          { title: 'Writer', externalPath: '/job/Austin-TX/Writer_R3', postedOn: 'Posted Today', locationsText: 'USA - Austin, TX' },
        ],
      };
    }
    detailRequests++;
    const err = new Error('forbidden');
    err.status = 403;
    throw err;
  })));
  const byTitle = (t) => jobs.find((j) => j.title === t);
  if (byTitle('AML Analyst')?.locationUnresolved === true && byTitle('AML Analyst').location === '4 Locations'
      && byTitle('Model Risk Lead')?.locationUnresolved === true
      && byTitle('Writer')?.locationUnresolved === undefined) {
    pass('failed detail fetches flag multi-location postings unresolved and leave resolved ones alone');
  } else {
    fail(`unresolved flags wrong: ${JSON.stringify(jobs.map((j) => [j.title, j.location, j.locationUnresolved]))}`);
  }
  if (errors.some((e) => typeof e === 'string' && e.includes('status 403'))) pass('the detail-fetch failure is logged with its status');
  else fail(`no status in the failure log: ${JSON.stringify(errors)}`);
  if (detailRequests === 1) pass('"Multiple Locations" costs no detail request');
  else fail(`expected 1 detail request, got ${detailRequests}`);
}

// The same with " · Remote" behind the count.
{
  const { result: jobs } = await captureConsoleErrors(() => workday.fetch(ENTRY, mkCtx(async (url) => {
    if (url.endsWith('/jobs')) {
      return {
        total: 2,
        jobPostings: [
          { title: 'Remote Analyst', externalPath: '/job/Remote/Remote-Analyst_R4', postedOn: 'Posted Today', locationsText: '5 Locations', remoteType: 'Fully Remote' },
          { title: 'Remote Writer', externalPath: '/job/Austin-TX/Remote-Writer_R5', postedOn: 'Posted Today', locationsText: 'Austin', remoteType: 'Fully Remote' },
        ],
      };
    }
    const err = new Error('unavailable');
    err.status = 404;
    throw err;
  })));
  const byTitle = (t) => jobs.find((j) => j.title === t);
  if (byTitle('Remote Analyst')?.location === '5 Locations · Remote' && byTitle('Remote Analyst').locationUnresolved === true
      && byTitle('Remote Writer')?.location === 'Austin · Remote' && byTitle('Remote Writer').locationUnresolved === undefined) {
    pass('a failed "5 Locations · Remote" posting is flagged unresolved and "Austin · Remote" is not');
  } else {
    fail(`Remote-tagged unresolved flags wrong: ${JSON.stringify(jobs.map((j) => [j.title, j.location, j.locationUnresolved]))}`);
  }
}
