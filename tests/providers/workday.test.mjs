import { pass, fail, ROOT, captureConsoleErrors } from '../helpers.mjs';
import { join } from 'path';
import { pathToFileURL } from 'url';

console.log('\nProvider — workday');

// Written out and not imported, so that a changed word in the reader fails here.
const TRANSIENT = 'transient';

try {
  const workdayModule = await import(pathToFileURL(join(ROOT, 'engine/providers/workday.mjs')).href);
  const workday = workdayModule.default;
  const { parseWorkdayResponse, workdayDedupKey, normalizeWorkdaySearchTerms, resolveWorkdaySearchTerms, isLocationCountPlaceholder } = workdayModule;

  const crossSiteA = workdayDedupKey({ url: 'https://acme.wd5.myworkdayjobs.com/External/job/Remote/Staff-Engineer_JR00123' });
  const crossSiteB = workdayDedupKey({ url: 'https://acme.wd5.myworkdayjobs.com/Careers/job/Remote/Staff-Engineer_JR00123' });
  if (crossSiteA && crossSiteA === crossSiteB) {
    pass('workdayDedupKey() collapses the same requisition served under two sites of one tenant');
  } else {
    fail(`workdayDedupKey() cross-site collapse failed: ${JSON.stringify({ crossSiteA, crossSiteB })}`);
  }

  const tenantA = workdayDedupKey({ url: 'https://acme.wd5.myworkdayjobs.com/External/job/Remote/Staff-Engineer_JR00123' });
  const tenantB = workdayDedupKey({ url: 'https://other.wd5.myworkdayjobs.com/External/job/Remote/Staff-Engineer_JR00123' });
  if (tenantA && tenantB && tenantA !== tenantB) {
    pass('workdayDedupKey() scopes by tenant — an identical requisition ID string on a different tenant does not collapse');
  } else {
    fail(`workdayDedupKey() must not collapse across tenants: ${JSON.stringify({ tenantA, tenantB })}`);
  }

  const instanceA = workdayDedupKey({ url: 'https://acme.wd5.myworkdayjobs.com/External/job/Remote/Staff-Engineer_JR00123' });
  const instanceB = workdayDedupKey({ url: 'https://acme.wd1.myworkdayjobs.com/External/job/Remote/Staff-Engineer_JR00123' });
  if (instanceA && instanceB && instanceA !== instanceB) {
    pass('workdayDedupKey() scopes by instance too — same tenant name, different wd instance, does not collapse');
  } else {
    fail(`workdayDedupKey() must not collapse across instances: ${JSON.stringify({ instanceA, instanceB })}`);
  }

  const multiUnderscoreA = workdayDedupKey({ url: 'https://acme.wd5.myworkdayjobs.com/External/job/Remote/Staff-Engineer_JR_2024_00123' });
  const multiUnderscoreB = workdayDedupKey({ url: 'https://acme.wd5.myworkdayjobs.com/Careers/job/Remote/Staff-Engineer_JR_2024_00123' });
  if (multiUnderscoreA === 'workday:acme.wd5.myworkdayjobs.com:jr_2024_00123' && multiUnderscoreA === multiUnderscoreB) {
    pass('workdayDedupKey() keeps a multi-underscore requisition ID intact (splits on the FIRST underscore only)');
  } else {
    fail(`workdayDedupKey() mishandled a multi-underscore requisition ID: ${JSON.stringify({ multiUnderscoreA, multiUnderscoreB })}`);
  }

  const localeSegment = workdayDedupKey({ url: 'https://acme.wd5.myworkdayjobs.com/en-US/External/job/Remote-Germany/Staff-Engineer_JR00123' });
  if (localeSegment === 'workday:acme.wd5.myworkdayjobs.com:jr00123') {
    pass('workdayDedupKey() is unaffected by extra path segments (locale, location) before the last one');
  } else {
    fail(`workdayDedupKey() with a locale segment returned ${JSON.stringify(localeSegment)}`);
  }

  if (workdayDedupKey({ url: 'https://acme.wd5.myworkdayjobs.com/External/job/Remote/StaffEngineer' }) === null) {
    pass('workdayDedupKey() returns null when the last path segment has no requisition-ID separator');
  } else {
    fail('workdayDedupKey() should return null when it cannot find a requisition ID');
  }

  if (workdayDedupKey({ url: 'not a url' }) === null && workdayDedupKey({}) === null && workdayDedupKey(null) === null) {
    pass('workdayDedupKey() returns null (not throws) for a malformed/missing url');
  } else {
    fail('workdayDedupKey() should return null, not throw, for malformed input');
  }

  // One requisition on three sites. Workday adds "-2" and "-3" to the copies.
  {
    const base = 'https://agf.wd3.myworkdayjobs.com';
    const keys = [
      `${base}/agf_careers/job/Toronto-ON/Executive-Assistant--CIO---CFO_R11312`,
      `${base}/indeed_careers/job/Toronto-ON/Executive-Assistant--CIO---CFO_R11312-3`,
      `${base}/glassdoor_careers/job/Toronto-ON/Executive-Assistant--CIO---CFO_R11312-2`,
    ].map(url => workdayDedupKey({ url }));
    if (new Set(keys).size === 1 && keys[0]) {
      pass('workdayDedupKey() strips the Indeed/Glassdoor `-N` disambiguator and collapses all 3 sites');
    } else {
      fail(`workdayDedupKey() did not collapse the disambiguated sites: ${JSON.stringify(keys)}`);
    }
  }

  // The id has an underscore of its own.
  {
    const k = workdayDedupKey({ url: 'https://agecare.wd10.myworkdayjobs.com/agecare_careers_external/job/Brooks-Alberta-Canada/Scheduler--Casual_R26_05710-1' });
    if (k === 'workday:agecare.wd10.myworkdayjobs.com:r26_05710') {
      pass('workdayDedupKey() keeps a multi-underscore requisition ID intact AND strips its disambiguator');
    } else {
      fail(`workdayDedupKey() mishandled the multi-underscore + disambiguator case: ${k}`);
    }
  }

  // "-N" goes only when an id stands before it. Otherwise it is a part of the id, and all postings of the tenant would become one.
  {
    const wd = (tail) =>
      workdayDedupKey({ url: `https://acme.wd5.myworkdayjobs.com/careers/job/City/Some-Role_${tail}` });
    const keyOf = (tail) => `workday:acme.wd5.myworkdayjobs.com:${tail.toLowerCase()}`;

    if (wd('R-2593225') && wd('R-2592964') && wd('R-2593225') !== wd('R-2592964')) {
      pass('workdayDedupKey() keeps two distinct R-NNNNNNN reqs apart (Walmart R-2593225 vs R-2592964)');
    } else {
      fail(`workdayDedupKey() collapsed distinct R-NNNNNNN reqs: ${wd('R-2593225')} vs ${wd('R-2592964')}`);
    }

    if (wd('JR26-39350') && wd('JR26-42996') && wd('JR26-39350') !== wd('JR26-42996')) {
      pass('workdayDedupKey() keeps two distinct JR26-NNNNN reqs apart (JR26-39350 vs JR26-42996)');
    } else {
      fail(`workdayDedupKey() collapsed distinct JR26-NNNNN reqs: ${wd('JR26-39350')} vs ${wd('JR26-42996')}`);
    }

    // Here the tail is a part of the id.
    const mustNotStrip = ['R-058589', 'R-101976', 'R-4253', 'R-103502',
      'R2026-00707', 'R2026-01237', 'R2026-01334', 'R2026-01355'];
    const wronglyStripped = mustNotStrip.filter((t) => wd(t) !== keyOf(t));
    if (wronglyStripped.length === 0) {
      pass('workdayDedupKey() leaves a non-req-shaped hyphen tail intact (Red Hat, XPEL, Lytx, Job Duck, R2026 quad)');
    } else {
      fail(`workdayDedupKey() wrongly altered: ${wronglyStripped.join(', ')}`);
    }

    const quad = new Set(['R2026-00707', 'R2026-01237', 'R2026-01334', 'R2026-01355'].map(wd));
    if (quad.size === 4) {
      pass('workdayDedupKey() keeps the four R2026-NNNNN siblings distinct from each other');
    } else {
      fail(`workdayDedupKey() collapsed the R2026 quad to ${quad.size} key(s)`);
    }

    // Here it is the suffix.
    const mustCollapse = [
      ['R11312', ['R11312-2', 'R11312-3']],
      ['R260022205', ['R260022205-2']],
      ['R26007842', ['R26007842-1']],
      ['R266069', ['R266069-1']],
      ['R53113', ['R53113-2']],
      ['JR1126610', ['JR1126610-1']],
      ['R2000678390', ['R2000678390-1']],
    ];
    const notCollapsed = mustCollapse.filter(([base, variants]) => variants.some((v) => wd(v) !== wd(base)));
    if (notCollapsed.length === 0) {
      pass('workdayDedupKey() still strips a real disambiguator off a req-shaped base (R11312/-2/-3, R260022205-2, R26007842-1, R266069-1, R53113-2, JR1126610-1, R2000678390-1)');
    } else {
      fail(`workdayDedupKey() failed to collapse: ${notCollapsed.map(([b]) => b).join(', ')}`);
    }

    if (wd('R26_05710-1') === keyOf('R26_05710') && wd('R26_05710') === keyOf('R26_05710')) {
      pass('workdayDedupKey() guard permits underscores in the req-ID base (R26_05710-1 → r26_05710, unchanged)');
    } else {
      fail(`workdayDedupKey() mishandled the underscore base: ${wd('R26_05710-1')} / ${wd('R26_05710')}`);
    }

    // Pairs from real tenants.
    const hyphenatedPairs = [
      ['REQ-271559', ['REQ-271559-1']],
      ['JR-017459', ['JR-017459-1']],
      ['JR-016640', ['JR-016640-2']],
    ];
    const hyphenatedMissed = hyphenatedPairs.filter(([base, variants]) =>
      wd(base) !== keyOf(base) || variants.some((v) => wd(v) !== keyOf(base)));
    if (hyphenatedMissed.length === 0) {
      pass('workdayDedupKey() strips the disambiguator off a hyphenated base (REQ-271559-1, JR-017459-1, JR-016640-2)');
    } else {
      fail(`workdayDedupKey() did not collapse hyphenated bases: ${hyphenatedMissed.map(([b]) => b).join(', ')}`);
    }

    if (wd('R-25') === keyOf('R-25') && wd('R-26') === keyOf('R-26')) {
      pass('workdayDedupKey() keeps a short hyphen tail whole (R-25, R-26 — base "r" is not requisition-shaped)');
    } else {
      fail(`workdayDedupKey() stripped a short hyphen tail: ${wd('R-25')} / ${wd('R-26')}`);
    }

    // "-01" to "-09" are padded and "-10" to "-12" have two digits, while Workday adds a single digit after a base with a hyphen.
    const ownSeries = Array.from({ length: 12 }, (_, i) => `REQ-2026-${String(i + 1).padStart(2, '0')}`);
    const seriesChanged = ownSeries.filter((t) => wd(t) !== keyOf(t));
    if (seriesChanged.length === 0) {
      pass('workdayDedupKey() keeps a padded REQ-2026-01..-12 series as twelve distinct keys');
    } else {
      fail(`workdayDedupKey() folded a padded series: ${seriesChanged.join(', ')}`);
    }

    // The scan history is keyed with these, so a key that moves brings back a posting the person has seen.
    const pinned = [
      ['R11312', 'R11312'], ['R11312-2', 'R11312'], ['R11312-3', 'R11312'],
      ['R260022205', 'R260022205'], ['R260022205-2', 'R260022205'],
      ['R26007842', 'R26007842'], ['R26007842-1', 'R26007842'],
      ['R266069', 'R266069'], ['R266069-1', 'R266069'],
      ['R53113', 'R53113'], ['R53113-2', 'R53113'],
      ['JR1126610', 'JR1126610'], ['JR1126610-1', 'JR1126610'],
      ['R2000678390', 'R2000678390'], ['R2000678390-1', 'R2000678390'],
      ['R26_05710', 'R26_05710'], ['R26_05710-1', 'R26_05710'],
      ['R-2593225', 'R-2593225'], ['R-2592964', 'R-2592964'],
      ['JR26-39350', 'JR26-39350'], ['JR26-42996', 'JR26-42996'],
      ['R-058589', 'R-058589'], ['R-101976', 'R-101976'], ['R-4253', 'R-4253'], ['R-103502', 'R-103502'],
      ['R2026-00707', 'R2026-00707'], ['R2026-01237', 'R2026-01237'],
      ['R2026-01334', 'R2026-01334'], ['R2026-01355', 'R2026-01355'],
      ['JR00123', 'JR00123'], ['JR_2024_00123', 'JR_2024_00123'], ['R100', 'R100'],
    ];
    const moved = pinned.filter(([tail, reqId]) => wd(tail) !== keyOf(reqId));
    if (moved.length === 0) {
      pass(`workdayDedupKey() leaves all ${pinned.length} pre-existing fixture keys exactly where they were`);
    } else {
      fail(`workdayDedupKey() moved existing keys: ${moved.map(([t]) => `${t} → ${wd(t)}`).join(', ')}`);
    }
  }

  {
    const a = workdayDedupKey({ url: 'https://one.wd3.myworkdayjobs.com/careers/job/Toronto/Analyst_R100' });
    const b = workdayDedupKey({ url: 'https://two.wd3.myworkdayjobs.com/careers/job/Toronto/Analyst_R100' });
    if (a && b && a !== b) {
      pass('workdayDedupKey() does not collapse two tenants reusing the same requisition number');
    } else {
      fail(`workdayDedupKey() incorrectly collapsed two tenants: ${JSON.stringify({ a, b })}`);
    }
  }

  if (workdayDedupKey({ url: 'https://acme.wd3.myworkdayjobs.com/careers/job/Toronto/Warehouse-Supervisor' }) === null) {
    pass('workdayDedupKey() returns null for a bare title with no requisition ID');
  } else {
    fail('workdayDedupKey() should return null for a bare-title path with no requisition ID');
  }

  {
    const bad = [
      workdayDedupKey({ url: 'https://jobs.lever.co/achievers/abc-123' }),
      workdayDedupKey({ url: 'not a url' }),
      workdayDedupKey({}),
    ];
    if (bad.every(k => k === null)) {
      pass('workdayDedupKey() returns null for non-Workday and malformed input');
    } else {
      fail(`workdayDedupKey() expected all null for non-Workday/malformed input, got: ${JSON.stringify(bad)}`);
    }
  }

  {
    const spoofed = [
      workdayDedupKey({ url: 'https://jobs.lever.co/acme/Role_R100' }),
      workdayDedupKey({ url: 'https://boards.greenhouse.io/acme/jobs/Some_Role_12345' }),
      workdayDedupKey({ url: 'https://evilmyworkdayjobs.com/job/Remote/Staff_JR1' }), // no dot before the domain
    ];
    if (spoofed.every(k => k === null)) {
      pass('workdayDedupKey() rejects a non-Workday host even when the last path segment contains an underscore');
    } else {
      fail(`workdayDedupKey() should reject non-Workday hosts regardless of path shape: ${JSON.stringify(spoofed)}`);
    }
  }

  // The sleep does nothing, so that retries take no time.
  const mkWorkdayCtx = (fetchJson, extra = {}) => ({
    transport: 'http',
    fetchText: async () => { throw new Error('fetchText should not be called'); },
    fetchJson,
    sleep: async () => {},
    ...extra,
  });

  if (workday.id === 'workday') pass('workday.id is "workday"');
  else fail(`workday.id is ${JSON.stringify(workday.id)}`);

  const hitUs = workday.detect({ name: 'Acme', careers_url: 'https://acme.wd12.myworkdayjobs.com/en-US/acme-jobs' });
  if (hitUs && hitUs.url === 'https://acme.wd12.myworkdayjobs.com/wday/cxs/acme/acme-jobs/jobs') {
    pass('workday.detect() resolves wd12 URL to CXS API endpoint');
  } else {
    fail(`workday.detect(wd12) returned ${JSON.stringify(hitUs)}`);
  }

  const hitNoLocale = workday.detect({ name: 'Test', careers_url: 'https://test.wd5.myworkdayjobs.com/TestBoard' });
  if (hitNoLocale && hitNoLocale.url === 'https://test.wd5.myworkdayjobs.com/wday/cxs/test/TestBoard/jobs') {
    pass('workday.detect() works without locale segment in path');
  } else {
    fail(`workday.detect(no-locale) returned ${JSON.stringify(hitNoLocale)}`);
  }

  // Here the tenant is in the path.
  const hitSite = workday.detect({ name: 'Guidewire', careers_url: 'https://wd5.myworkdaysite.com/recruiting/guidewire/external' });
  if (hitSite && hitSite.url === 'https://wd5.myworkdaysite.com/wday/cxs/guidewire/external/jobs') {
    pass('workday.detect() resolves a myworkdaysite.com board to its CXS endpoint');
  } else {
    fail(`workday.detect(myworkdaysite) returned ${JSON.stringify(hitSite)}`);
  }

  {
    const posting = { jobPostings: [{ title: 'SRE', externalPath: '/job/Remote/SRE_R100' }] };
    const keyFor = (careers_url) => workdayDedupKey(parseWorkdayResponse(posting, { name: 'X', careers_url })[0]);
    const [acme, other, acmeOtherSite] = ['acme/careers', 'other/careers', 'acme/indeed']
      .map((path) => keyFor(`https://wd1.myworkdaysite.com/recruiting/${path}`));
    if (acme === 'workday:wd1.myworkdaysite.com/recruiting/acme:r100'
        && other === 'workday:wd1.myworkdaysite.com/recruiting/other:r100' && acmeOtherSite === acme) {
      pass('workdayDedupKey() scopes myworkdaysite.com by path tenant: two tenants on one host stay apart, one tenant\'s sites collapse');
    } else {
      fail(`workdayDedupKey() myworkdaysite tenant scope: ${JSON.stringify({ acme, other, acmeOtherSite })}`);
    }
  }

  if (workday.detect({ name: 'X', careers_url: 'https://example.com/careers' }) === null) {
    pass('workday.detect() returns null for non-Workday URL');
  } else {
    fail('workday.detect() should return null for non-Workday URL');
  }

  const hitApiWd = workday.detect({
    name: 'PTC',
    careers_url: 'https://www.ptc.com/en/careers',
    api: 'https://ptc.wd1.myworkdayjobs.com/PTC',
  });
  if (hitApiWd && hitApiWd.url === 'https://ptc.wd1.myworkdayjobs.com/wday/cxs/ptc/PTC/jobs') {
    pass('workday.detect() honors api: over a branded careers_url');
  } else {
    fail(`workday.detect(api-pinned) returned ${JSON.stringify(hitApiWd)}`);
  }

  const hitFallthrough = workday.detect({
    name: 'Acme',
    api: 'https://acme.com/careers',
    careers_url: 'https://acme.wd12.myworkdayjobs.com/en-US/acme-jobs',
  });
  if (hitFallthrough && hitFallthrough.url === 'https://acme.wd12.myworkdayjobs.com/wday/cxs/acme/acme-jobs/jobs') {
    pass('workday.detect() falls through a non-Workday api: to a valid careers_url');
  } else {
    fail(`workday.detect(fallthrough) returned ${JSON.stringify(hitFallthrough)}`);
  }

  // It matches the pattern of a careers page too, which would take `wday` for the site.
  const cxsCareers = 'https://crowdstrike.wd5.myworkdayjobs.com/crowdstrikecareers';
  const cxsApi = 'https://crowdstrike.wd5.myworkdayjobs.com/wday/cxs/crowdstrike/crowdstrikecareers/jobs';
  const withoutApi = workday.detect({ name: 'CrowdStrike', careers_url: cxsCareers });
  const withApi = workday.detect({ name: 'CrowdStrike', careers_url: cxsCareers, api: cxsApi });
  if (withApi && withoutApi && withApi.url === withoutApi.url && withApi.url === cxsApi) {
    pass('workday.detect() resolves a CXS-form api: to the same endpoint as careers_url alone');
  } else {
    fail(`workday.detect(cxs api) returned ${JSON.stringify(withApi)}, careers_url alone ${JSON.stringify(withoutApi)}`);
  }

  const cxsAsCareers = workday.detect({ name: 'CrowdStrike', careers_url: cxsApi });
  if (cxsAsCareers && cxsAsCareers.url === cxsApi) {
    pass('workday.detect() accepts a CXS-form careers_url');
  } else {
    fail(`workday.detect(cxs careers_url) returned ${JSON.stringify(cxsAsCareers)}`);
  }

  const cxsNoJobs = workday.detect({ name: 'CrowdStrike', api: 'https://crowdstrike.wd5.myworkdayjobs.com/wday/cxs/crowdstrike/crowdstrikecareers' });
  if (cxsNoJobs && cxsNoJobs.url === cxsApi) {
    pass('workday.detect() accepts a CXS api: without the trailing /jobs');
  } else {
    fail(`workday.detect(cxs no-/jobs) returned ${JSON.stringify(cxsNoJobs)}`);
  }

  // Without the site in it the URL of a posting is a 404.
  const cxsJobs = parseWorkdayResponse(
    { jobPostings: [{ title: 'SRE', externalPath: '/job/Austin/SRE_R1', locationsText: 'Austin, TX' }] },
    { name: 'CrowdStrike', careers_url: cxsCareers, api: cxsApi },
  );
  if (cxsJobs.length === 1 && cxsJobs[0].url === 'https://crowdstrike.wd5.myworkdayjobs.com/crowdstrikecareers/job/Austin/SRE_R1') {
    pass('parseWorkdayResponse builds site-relative posting URLs from a CXS-form api:');
  } else {
    fail(`parseWorkdayResponse(cxs api) row 0 = ${JSON.stringify(cxsJobs[0])}`);
  }

  if (workday.detect({ name: 'Spoof', careers_url: 'https://evil.example/test.wd5.myworkdayjobs.com/en-US/board' }) === null) {
    pass('workday.detect() rejects path-spoofed URL');
  } else {
    fail('workday.detect() must NOT detect path-spoofed URLs');
  }

  if (workday.detect({ name: 'X', careers_url: null }) === null && workday.detect({ name: 'X' }) === null) {
    pass('workday.detect() returns null for null / missing careers_url');
  } else {
    fail('workday.detect() should return null for non-string careers_url');
  }

  const sampleJson = {
    jobPostings: [
      { title: 'Senior QA Engineer', externalPath: '/job/board/Senior-QA-Engineer_JR001', locationsText: 'Berlin, Germany', postedOn: 'Posted 2 Days Ago' },
      { title: 'Lead Developer', externalPath: '/job/board/Lead-Developer_JR002', locationsText: 'Remote' },
      { title: '', externalPath: '/job/board/No-Title_JR003' },
      { title: 'No Path Role', externalPath: '' },
      { title: 'Also No Path' },
    ],
  };
  const entry = { name: 'Acme', careers_url: 'https://acme.wd12.myworkdayjobs.com/en-US/acme-jobs' };
  const parsed = parseWorkdayResponse(sampleJson, entry);

  if (parsed.length === 2) pass('parseWorkdayResponse extracts 2 valid jobs (skips missing title/path)');
  else fail(`parseWorkdayResponse returned ${parsed.length} jobs, expected 2`);

  if (parsed[0].title === 'Senior QA Engineer' && parsed[0].location === 'Berlin, Germany') {
    pass('parseWorkdayResponse maps title and location');
  } else {
    fail(`row 0 = ${JSON.stringify(parsed[0])}`);
  }

  if (parsed[0].url.includes('acme-jobs') && parsed[0].url.includes('/job/board/Senior-QA-Engineer_JR001')) {
    pass('parseWorkdayResponse builds URL from jobBase + externalPath');
  } else {
    fail(`row 0 url = ${JSON.stringify(parsed[0].url)}`);
  }

  if (parsed[0].company === 'Acme') pass('parseWorkdayResponse sets company from entry.name');
  else fail(`parseWorkdayResponse company = ${JSON.stringify(parsed[0].company)}`);

  const noLocEntry = { name: 'Globex', careers_url: 'https://globex.wd103.myworkdayjobs.com/globexcareers' };
  const noLocJson = {
    jobPostings: [
      { title: 'Quality Engineer', externalPath: '/job/Mumbai/Quality-Engineer_ATCI-123' },
      { title: 'Test Lead', externalPath: '/job/Remote-Poland/Test-Lead_ATCI-456', locationsText: '' },
      { title: 'QA Analyst', externalPath: '/job/Remote-Hungary/QA-Analyst_ATCI-789', locationsText: 'Remote, Hungary' },
    ],
  };
  const noLocParsed = parseWorkdayResponse(noLocJson, noLocEntry);
  if (noLocParsed[0]?.location === 'Mumbai') pass('parseWorkdayResponse falls back to URL path location when locationsText absent');
  else fail(`parseWorkdayResponse path fallback: expected "Mumbai", got ${JSON.stringify(noLocParsed[0]?.location)}`);
  if (noLocParsed[1]?.location === 'Remote Poland') pass('parseWorkdayResponse falls back to URL path location when locationsText empty');
  else fail(`parseWorkdayResponse path fallback empty: expected "Remote Poland", got ${JSON.stringify(noLocParsed[1]?.location)}`);
  if (noLocParsed[2]?.location === 'Remote, Hungary') pass('parseWorkdayResponse prefers locationsText over URL path when present');
  else fail(`parseWorkdayResponse locationsText priority: expected "Remote, Hungary", got ${JSON.stringify(noLocParsed[2]?.location)}`);

  const areaJson = {
    jobPostings: [
      { title: 'A', externalPath: '/job/Santiago-De-Quertaro_Area/A_JR1' },
      { title: 'B', externalPath: '/job/Kuala-Lumpur-Area/B_JR2', locationsText: 'Kuala Lumpur Area' },
      { title: 'C', externalPath: '/job/Getafe-Area/C_JR3', locationsText: 'Getafe Area' },
      { title: 'D', externalPath: '/job/San-Francisco-Bay-Area/D_JR4', locationsText: 'San Francisco Bay Area' },
      { title: 'E', externalPath: '/job/Greater-Boston-Area/E_JR5' },
    ],
  };
  const areaParsed = parseWorkdayResponse(areaJson, noLocEntry).map((j) => j.location);
  const areaWant = ['Santiago De Quertaro', 'Kuala Lumpur', 'Getafe', 'San Francisco Bay Area', 'Greater Boston Area'];
  if (JSON.stringify(areaParsed) === JSON.stringify(areaWant)) pass('parseWorkdayResponse reads "<City> Area" as the named place and keeps regions');
  else fail(`parseWorkdayResponse area suffix: expected ${JSON.stringify(areaWant)}, got ${JSON.stringify(areaParsed)}`);

  // The filter matches a part of the text, so "Getafe" decides the same with and without "Area".
  {
    const { buildLocationFilter } = await import(pathToFileURL(join(ROOT, 'engine/scan.mjs')).href);
    const getafe = parseWorkdayResponse(areaJson, noLocEntry)[2];
    const passes = (cfg) => buildLocationFilter(cfg)(getafe.location, getafe.url, getafe.title, getafe);
    if (passes({ allow: ['Getafe'] }) && !passes({ block: ['Getafe'] }) && passes({ block: ['Madrid'] })) pass('location_filter city entries decide a "<City> Area" posting the same after the Area-suffix drop');
    else fail(`location_filter on a "<City> Area" posting: allow Getafe / block Getafe / block Madrid -> ${passes({ allow: ['Getafe'] })}/${passes({ block: ['Getafe'] })}/${passes({ block: ['Madrid'] })}`);
  }

  // Underscores, and places that are no text.
  const weirdParsed = parseWorkdayResponse({
    jobPostings: [
      { title: 'F', externalPath: '/job/Greater_Boston_Area/F_JR6' },
      { title: 'G', externalPath: '/job/Getafe-Area/G_JR7', locationsText: { toString: null } },
      { title: 'H', externalPath: '/job/Getafe-Area/H_JR8', locationsText: 42 },
    ],
  }, noLocEntry).map((j) => j.location);
  if (JSON.stringify(weirdParsed) === JSON.stringify(['Greater Boston Area', 'Getafe', 'Getafe'])) pass('parseWorkdayResponse keeps an underscore region and falls back to the path on a non-string locationsText');
  else fail(`parseWorkdayResponse weird locations: got ${JSON.stringify(weirdParsed)}`);
  const sepT0 = Date.now();
  const sepRun = `City${' '.repeat(40000)}X`;
  const sepOut = workdayModule.stripAreaSuffix(sepRun) === sepRun && workdayModule.stripAreaSuffix(`City${' '.repeat(40000)}Area`) === 'City';
  if (sepOut && Date.now() - sepT0 < 500) pass('stripAreaSuffix is linear on a long separator run');
  else fail(`stripAreaSuffix separator run: ok=${sepOut} took ${Date.now() - sepT0}ms`);

  // decodeURIComponent throws on the first one, and that must not cost the other.
  const malformedPathJson = {
    jobPostings: [
      { title: 'Broken Encoding', externalPath: '/job/%E0%A4%A/Broken-Encoding_JR1' },
      { title: 'Fine Job', externalPath: '/job/Berlin/Fine-Job_JR2' },
    ],
  };
  try {
    const malformedParsed = parseWorkdayResponse(malformedPathJson, entry);
    if (malformedParsed.length === 2 && malformedParsed[1].location === 'Berlin') {
      pass('parseWorkdayResponse tolerates malformed percent-encoding without dropping other records');
    } else {
      fail(`parseWorkdayResponse malformed encoding result = ${JSON.stringify(malformedParsed)}`);
    }
  } catch (e4) {
    fail(`parseWorkdayResponse should not throw on malformed percent-encoding: ${e4.message}`);
  }

  if (parseWorkdayResponse({}, entry).length === 0) pass('parseWorkdayResponse({}) → empty result');
  else fail('parseWorkdayResponse({}) should be empty');

  if (parseWorkdayResponse({ jobPostings: null }, entry).length === 0) {
    pass('parseWorkdayResponse handles null jobPostings');
  } else {
    fail('parseWorkdayResponse null jobPostings should be empty');
  }

  let postRequests = 0;
  const capturedRedirects = [];
  const fetchedJobs = await workday.fetch(entry, mkWorkdayCtx(async (_url, opts) => {
    postRequests++;
    capturedRedirects.push(opts?.redirect);
    const body = JSON.parse(opts.body);
    if (body.offset === 0) {
      return { total: 30, jobPostings: Array.from({ length: 20 }, (_, i) => ({ title: `Job P1-${i}`, externalPath: `/job/board/p1-${i}` })) };
    }
    return { total: 30, jobPostings: Array.from({ length: 10 }, (_, i) => ({ title: `Job P2-${i}`, externalPath: `/job/board/p2-${i}` })) };
  }));
  if (postRequests === 2 && fetchedJobs.length === 30) {
    pass('workday.fetch() uses total field to fetch exact pages sequentially (20+10=30)');
  } else {
    fail(`fetch pagination: requests=${postRequests}, total=${fetchedJobs.length} (expected 2 requests / 30 jobs)`);
  }

  if (capturedRedirects.length === 2 && capturedRedirects.every(r => r === 'error')) {
    pass('workday.fetch() passes redirect:"error" on every page (SSRF guard)');
  } else {
    fail(`workday.fetch() redirect opts across pages = ${JSON.stringify(capturedRedirects)}`);
  }

  const sparseWorkday = { jobPostings: [null, undefined, { title: 'Real Job', externalPath: '/job/board/real-job' }] };
  try {
    const parsedSparseWorkday = parseWorkdayResponse(sparseWorkday, entry);
    if (parsedSparseWorkday.length === 1 && parsedSparseWorkday[0].title === 'Real Job') {
      pass('parseWorkdayResponse skips null/undefined entries without crashing');
    } else {
      fail(`parseWorkdayResponse sparse result = ${JSON.stringify(parsedSparseWorkday)}`);
    }
  } catch (e2) {
    fail(`parseWorkdayResponse should not throw on null/undefined entries: ${e2.message}`);
  }

  // DEFAULT_MAX_PAGES is 100. Real boards have more pages, so the cap must not be silent.
  let hugeWorkdayRequests = 0;
  const { result: fetchedHugeWorkday, errors: capturedWarnings } = await captureConsoleErrors(() =>
    workday.fetch(entry, mkWorkdayCtx(async () => {
      hugeWorkdayRequests++;
      return { total: 1_000_000, jobPostings: Array.from({ length: 20 }, (_, i) => ({ title: `Job ${i}`, externalPath: `/job/board/${i}` })) };
    })));
  if (hugeWorkdayRequests === 100 && fetchedHugeWorkday.length === 2000) {
    pass('workday.fetch() caps pagination at DEFAULT_MAX_PAGES despite an inflated total');
  } else {
    fail(`workday fetch pagination cap: requests=${hugeWorkdayRequests}, total=${fetchedHugeWorkday.length} (expected 100/2000)`);
  }
  if (capturedWarnings.some(w => /truncated at max_pages=\d+/.test(w))) {
    pass('workday.fetch() warns (console.error) when the cap truncates real results');
  } else {
    fail(`workday fetch cap: expected a truncation warning, got ${JSON.stringify(capturedWarnings)}`);
  }
  if (fetchedHugeWorkday.truncated?.reason === 'page-cap' && fetchedHugeWorkday.truncated?.fetched === 2000
    && fetchedHugeWorkday.truncated?.total === 1_000_000 && fetchedHugeWorkday.workdayTruncated === undefined) {
    pass('workday.fetch() marks a page-capped board with jobs.truncated, leaving workdayTruncated (retry hint) unset');
  } else {
    fail(`workday cap flag: truncated=${JSON.stringify(fetchedHugeWorkday.truncated)} workdayTruncated=${fetchedHugeWorkday.workdayTruncated}`);
  }
  {
    const page = () => ({ total: 1_000_000, jobPostings: Array.from({ length: 20 }, (_, i) => ({ title: `Job ${i}`, externalPath: `/job/board/${i}` })) });
    const { result: probed, errors: probeWarnings } = await captureConsoleErrors(() =>
      workday.fetch({ ...entry, max_pages: 1 }, { ...mkWorkdayCtx(async () => page()), maxPages: 1 }));
    !probed.truncated && !probeWarnings.some((w) => /truncated at/.test(w))
      ? pass('workday.fetch() neither flags nor warns on a probe when entry and probe caps are both 1')
      : fail(`workday probe with max_pages 1: truncated=${JSON.stringify(probed.truncated)} warnings=${JSON.stringify(probeWarnings)}`);
    // A short page is the end of the board.
    const { result: short, errors: shortWarnings } = await captureConsoleErrors(() =>
      workday.fetch({ ...entry, max_pages: 1 }, mkWorkdayCtx(async () => ({ jobPostings: Array.from({ length: 5 }, (_, i) => ({ title: `Job ${i}`, externalPath: `/job/board/${i}` })) }))));
    short.length === 5 && !short.truncated && !shortWarnings.some((w) => /truncated at/.test(w))
      ? pass('workday.fetch() treats a short last page as complete even at max_pages (no flag, no warning)')
      : fail(`workday short page at cap: ${short.length} jobs, truncated=${JSON.stringify(short.truncated)} warnings=${JSON.stringify(shortWarnings)}`);
    const { result: exact } = await captureConsoleErrors(() =>
      workday.fetch({ ...entry, max_pages: 2 }, mkWorkdayCtx(async () => ({ ...page(), total: 40 }))));
    // A clamped board reports such a total too.
    exact.length === 40 && exact.truncated?.reason === 'page-cap' && exact.truncated?.total === 40
      ? pass('workday.fetch() keeps a board whose total equals max_pages x 20 marked (indistinguishable from a server clamp)')
      : fail(`workday exact-cap board: ${exact.length} jobs, truncated=${JSON.stringify(exact.truncated)}`);
  }

  // The warning does not depend on the window.
  const capEntry = { name: 'CappedCo', careers_url: 'https://cappedco.wd5.myworkdayjobs.com/careers', max_pages: 3 };
  // 10 pages, capped at 3. Every posting is of today, so the window never ends the read first.
  const capPage = () => ({
    total: 200,
    jobPostings: Array.from({ length: 20 }, (_, i) => ({ title: `Job ${i}`, externalPath: `/job/board/${i}`, postedOn: 'Posted Today' })),
  });
  const runCapCase = async (ctxExtra) => {
    const { errors } = await captureConsoleErrors(() =>
      workday.fetch(capEntry, mkWorkdayCtx(async () => capPage(), ctxExtra)));
    return errors.map(String);
  };
  const ADVICE = /raise max_pages on this entry for more/;
  const sevenDaysAgo = Date.now() - 7 * 86_400_000;

  const capFullRun = await runCapCase({});
  if (capFullRun.some(w => ADVICE.test(w))) {
    pass('workday.fetch() cap warning: a full scan.mjs run gets the "raise max_pages" advice');
  } else {
    fail(`workday cap warning (full run): expected the raise-max_pages advice, got ${JSON.stringify(capFullRun)}`);
  }

  const capSinceRun = await runCapCase({ sinceMs: sevenDaysAgo });
  if (capSinceRun.some(w => ADVICE.test(w))) {
    pass('workday.fetch() cap warning: a scan.mjs --since run keeps the "raise max_pages" advice');
  } else {
    fail(`workday cap warning (--since run): expected the raise-max_pages advice, got ${JSON.stringify(capSinceRun)}`);
  }

  let overriddenWorkdayRequests = 0;
  const bigWorkdayEntry = { name: 'BigCo', careers_url: 'https://bigco.wd5.myworkdayjobs.com/careers', max_pages: 80 };
  const fetchedOverriddenWorkday = await workday.fetch(bigWorkdayEntry, mkWorkdayCtx(async () => {
    overriddenWorkdayRequests++;
    return { total: 1_000_000, jobPostings: Array.from({ length: 20 }, (_, i) => ({ title: `Job ${i}`, externalPath: `/job/board/${i}` })) };
  }));
  if (overriddenWorkdayRequests === 80 && fetchedOverriddenWorkday.length === 1600) {
    pass('workday.fetch() honors entry.max_pages to raise the cap above the default');
  } else {
    fail(`workday fetch max_pages override: requests=${overriddenWorkdayRequests}, total=${fetchedOverriddenWorkday.length} (expected 80/1600)`);
  }

  // MAX_PAGES_CAP is 1500.
  let absurdWorkdayRequests = 0;
  const absurdWorkdayEntry = { name: 'AbsurdCo', careers_url: 'https://absurdco.wd5.myworkdayjobs.com/careers', max_pages: 100_000 };
  const fetchedAbsurdWorkday = await workday.fetch(absurdWorkdayEntry, mkWorkdayCtx(async () => {
    absurdWorkdayRequests++;
    return { total: 10_000_000, jobPostings: Array.from({ length: 20 }, (_, i) => ({ title: `Job ${i}`, externalPath: `/job/board/${i}` })) };
  }));
  if (absurdWorkdayRequests === 1500 && fetchedAbsurdWorkday.length === 30_000) {
    pass('workday.fetch() caps an absurd entry.max_pages at MAX_PAGES_CAP');
  } else {
    fail(`workday fetch max_pages hard cap: requests=${absurdWorkdayRequests}, total=${fetchedAbsurdWorkday.length} (expected 1500/30000)`);
  }

  for (const invalidMaxPages of [-5, 0, 'abc', NaN, null]) {
    let invalidRequests = 0;
    const invalidEntry = { name: 'InvalidCo', careers_url: 'https://invalidco.wd5.myworkdayjobs.com/careers', max_pages: invalidMaxPages };
    const fetchedInvalid = await workday.fetch(invalidEntry, mkWorkdayCtx(async () => {
      invalidRequests++;
      return { total: 1_000_000, jobPostings: Array.from({ length: 20 }, (_, i) => ({ title: `Job ${i}`, externalPath: `/job/board/${i}` })) };
    }));
    // JSON.stringify(NaN) is 'null' too.
    const label = Number.isNaN(invalidMaxPages) ? 'NaN' : JSON.stringify(invalidMaxPages);
    if (invalidRequests === 100 && fetchedInvalid.length === 2000) {
      pass(`workday.fetch() falls back to DEFAULT_MAX_PAGES for invalid max_pages=${label}`);
    } else {
      fail(`workday fetch invalid max_pages=${label}: requests=${invalidRequests}, total=${fetchedInvalid.length} (expected 100/2000)`);
    }
  }

  // One request for each of two pages and four for the third. No advice to raise max_pages, which does nothing for a tenant that fails.
  let flakyWorkdayRequests = 0;
  const { result: flakyWorkdayJobs, errors: flakyWarnings } = await captureConsoleErrors(() =>
    workday.fetch(entry, mkWorkdayCtx(async (_url, opts) => {
      flakyWorkdayRequests++;
      const body = JSON.parse(opts.body);
      const page = body.offset / 20; // PAGE_SIZE
      if (page === 2) { const err = new Error('HTTP 503'); err.status = 503; throw err; }
      return { total: 80, jobPostings: Array.from({ length: 20 }, (_, i) => ({ title: `Job p${page}-${i}`, externalPath: `/job/board/p${page}-${i}` })) };
    })));
  if (flakyWorkdayRequests === 6 && flakyWorkdayJobs.length === 40) {
    pass('workday.fetch() retries a failing page 4x then returns partial results');
  } else {
    fail(`workday fetch partial failure: requests=${flakyWorkdayRequests}, total=${flakyWorkdayJobs.length} (expected 6/40)`);
  }
  if (flakyWarnings.some(w => /truncated at \d+ of \d+ pages after 4 attempts/.test(w))) {
    pass('workday.fetch() warns (console.error) when a page fetch fails after exhausting retries, with the attempt count');
  } else {
    fail(`workday fetch page failure: expected a fetch-failed warning, got ${JSON.stringify(flakyWarnings)}`);
  }
  // The message says how much is missing and not only where the read stopped.
  if (flakyWarnings.some(w => /truncated at 3 of 4 pages after 4 attempts \(40 of 80 jobs\): HTTP 503/.test(w))) {
    pass('workday.fetch() fetch-failure warning reports scale (page X of Y, N of total jobs)');
  } else {
    fail(`workday fetch-failure warning missing scale context: ${JSON.stringify(flakyWarnings)}`);
  }
  if (!flakyWarnings.some(w => /raise max_pages/.test(w))) {
    pass('workday.fetch() does NOT fire the "raise max_pages" warning on a fetch-error stop');
  } else {
    fail(`workday fetch-error stop should not also warn about max_pages: ${JSON.stringify(flakyWarnings)}`);
  }

  {
    const entry = { name: 'TagCo', careers_url: 'https://tagco.wd1.myworkdayjobs.com/jobs' };
    const page0 = {
      total: 60,
      jobPostings: Array.from({ length: 20 }, (_, i) => ({
        title: `Role ${i}`, externalPath: `/job/City/role-${i}`, postedOn: 'Posted Today',
      })),
    };
    let calls = 0;
    const ctx = mkWorkdayCtx(async () => {
      calls++;
      if (calls === 1) return page0;
      throw new Error('fetch failed'); // each try of the second page
    });
    const { result: jobs } = await captureConsoleErrors(() => workday.fetch(entry, ctx));
    if (jobs.workdayTruncated === TRANSIENT && jobs.length === 20) {
      pass(`fetch-error truncation tags jobs.workdayTruncated='${TRANSIENT}'`);
    } else {
      fail(`expected workdayTruncated='${TRANSIENT}' tag on 20 partial jobs, got tag=${jobs.workdayTruncated} len=${jobs.length}`);
    }
  }

  {
    const entry = { name: 'CleanCo', careers_url: 'https://cleanco.wd1.myworkdayjobs.com/jobs' };
    const ctx = mkWorkdayCtx(async () => ({
      total: 2,
      jobPostings: [
        { title: 'A', externalPath: '/job/X/a', postedOn: 'Posted Today' },
        { title: 'B', externalPath: '/job/X/b', postedOn: 'Posted Today' },
      ],
    }));
    const jobs = await workday.fetch(entry, ctx);
    if (jobs.workdayTruncated === undefined) pass('complete fetch carries no workdayTruncated tag');
    else fail('workdayTruncated set on a complete fetch');
  }

  let retrySleepCalls = [];
  let retryAttempts = 0;
  const retryEntry = { name: 'RetryCo', careers_url: 'https://retryco.wd5.myworkdayjobs.com/careers' };
  const retryJobs = await workday.fetch(retryEntry, mkWorkdayCtx(async () => {
    retryAttempts++;
    if (retryAttempts === 1) { const err = new Error('HTTP 503'); err.status = 503; err.retryAfter = '1'; throw err; }
    return { total: 1, jobPostings: [{ title: 'Recovered Job', externalPath: '/job/board/recovered' }] };
  }, { sleep: async (ms) => { retrySleepCalls.push(ms); } }));
  if (retryAttempts === 2 && retryJobs.length === 1 && retryJobs[0].title === 'Recovered Job') {
    pass('workday.fetch() retries a 503 and recovers transparently');
  } else {
    fail(`workday 503 retry: attempts=${retryAttempts}, jobs=${JSON.stringify(retryJobs)}`);
  }
  if (retrySleepCalls[0] === 1000) {
    pass('workday.fetch() honors Retry-After header for backoff delay');
  } else {
    fail(`workday retry-after: expected first backoff delay 1000ms, got ${JSON.stringify(retrySleepCalls)}`);
  }

  {
    let inFlight = 0;
    let peak = 0;
    const order = [];
    const ctx = mkWorkdayCtx(async (_url, opts) => {
      inFlight++;
      peak = Math.max(peak, inFlight);
      const body = JSON.parse(opts.body);
      order.push(body.searchText || 'all');
      await new Promise((r) => setTimeout(r, 5));
      inFlight--;
      return { total: 1, jobPostings: [{ title: `Job ${order.length}`, externalPath: `/job/board/j${order.length}` }] };
    });
    const a = { name: 'SameTenant A', careers_url: 'https://sametenant.wd1.myworkdayjobs.com/careers' };
    const b = { name: 'SameTenant B', careers_url: 'https://sametenant.wd1.myworkdayjobs.com/careers' };
    await Promise.all([workday.fetch(a, ctx), workday.fetch(b, ctx)]);
    if (peak === 1) pass('workday.fetch() keeps one request in flight per tenant across concurrent boards');
    else fail(`per-tenant concurrency: peak ${peak} concurrent requests to one tenant`);
  }

  let non429Attempts = 0;
  const { result: non429Jobs, errors: non429Warnings } = await captureConsoleErrors(() =>
    workday.fetch(entry, mkWorkdayCtx(async (_url, opts) => {
      non429Attempts++;
      const body = JSON.parse(opts.body);
      if (body.offset === 0) return { total: 40, jobPostings: Array.from({ length: 20 }, (_, i) => ({ title: `Job ${i}`, externalPath: `/job/board/${i}` })) };
      const err = new Error('HTTP 400: bad request'); err.status = 400; throw err;
    })));
  if (non429Attempts === 2 && non429Jobs.length === 20) {
    pass('workday.fetch() does not retry a non-retryable 4xx error');
  } else {
    fail(`workday non-retryable 4xx: attempts=${non429Attempts}, jobs=${non429Jobs.length} (expected 2/20)`);
  }
  // One attempt, and not the four that the retry policy allows.
  if (non429Warnings.some(w => /truncated at 2 of \d+ pages after 1 attempts/.test(w))) {
    pass('workday.fetch() truncation warning reports the real attempt count for a non-retryable failure (1, not the retry-cap upper bound)');
  } else {
    fail(`workday non-retryable 4xx warning: expected "after 1 attempts", got ${JSON.stringify(non429Warnings)}`);
  }

  // dead-boards.mjs takes a 404 for a gone board.
  const deadEntry = { name: 'DeadCo', careers_url: 'https://deadco.wd5.myworkdayjobs.com/careers' };
  let deadFetchTextOpts;
  try {
    await workday.fetch(deadEntry, mkWorkdayCtx(
      async () => { const err = new Error('HTTP 422'); err.status = 422; throw err; },
      { fetchText: async (_url, opts) => { deadFetchTextOpts = opts; const err = new Error('HTTP 500'); err.status = 500; err.body = '<script>window.location.href = "https://community.workday.com/maintenance-page";</script>'; throw err; } },
    ));
    fail('workday.fetch() should have thrown for a confirmed-dead tenant');
  } catch (err) {
    if (err.status === 404) pass('workday.fetch() relabels a 422 + maintenance-page careers body as a synthetic 404');
    else fail(`workday dead-tenant relabel: expected status 404, got ${JSON.stringify(err.status)}`);
  }
  if (deadFetchTextOpts?.redirect === 'manual') pass('workday.fetch() passes redirect:"manual" on the careers-page confirmation fetch (inspects Location, never follows it — SSRF guard)');
  else fail(`workday dead-tenant confirmation fetch: expected redirect:"manual", got ${JSON.stringify(deadFetchTextOpts)}`);

  try {
    await workday.fetch({ ...entry, keywords: ['Engineer', 'Data'] }, mkWorkdayCtx(
      async () => { const err = new Error('HTTP 422'); err.status = 422; throw err; },
      { fetchText: async () => '<script>window.location.href = "https://community.workday.com/maintenance-page";</script>' },
    ));
    fail('workday.fetch() should have thrown for a confirmed-dead tenant on the keyword path');
  } catch (err) {
    if (err.status === 404) pass('workday.fetch() relabels a dead tenant as a synthetic 404 on the keyword path too');
    else fail(`workday keyword dead-tenant relabel: expected status 404, got ${JSON.stringify(err.status)}`);
  }

  // After a refusal the careers page is not asked for either.
  for (const status of [401, 403]) {
    let asked = 0;
    try {
      await workday.fetch({ name: 'RefusedCo', careers_url: 'https://refusedco.wd105.myworkdayjobs.com/careers' }, mkWorkdayCtx(
        async () => { asked++; const err = new Error(`HTTP ${status}`); err.status = status; throw err; },
        { fetchText: async () => { asked++; return ''; } },
      ));
      fail(`workday.fetch() should have thrown the ${status}`);
    } catch (err) {
      if (err.status === status && asked === 1) pass(`workday.fetch() stops at a ${status} after one request`);
      else fail(`workday ${status}: status ${JSON.stringify(err.status)} after ${asked} request(s)`);
    }
  }

  const dead200Entry = { name: 'Dead200Co', careers_url: 'https://dead200co.wd5.myworkdayjobs.com/careers' };
  try {
    await workday.fetch(dead200Entry, mkWorkdayCtx(
      async () => { const err = new Error('HTTP 422'); err.status = 422; throw err; },
      { fetchText: async () => '<script>window.location.href = "https://community.workday.com/maintenance-page";</script>' },
    ));
    fail('workday.fetch() should have thrown for a confirmed-dead tenant on a 200 careers page');
  } catch (err) {
    if (err.status === 404) pass('workday.fetch() relabels a 422 + maintenance-page marker on a 200 careers body as a synthetic 404');
    else fail(`workday dead-tenant relabel (200 body): expected status 404, got ${JSON.stringify(err.status)}`);
  }

  // A live board can answer 422 too.
  const flakyEntry = { name: 'FlakyCo', careers_url: 'https://flakyco.wd5.myworkdayjobs.com/careers' };
  try {
    await workday.fetch(flakyEntry, mkWorkdayCtx(
      async () => { const err = new Error('HTTP 422'); err.status = 422; throw err; },
      { fetchText: async () => '<html><body><div id="root">FlakyCo careers</div></body></html>' },
    ));
    fail('workday.fetch() should have thrown the original 422 for a live tenant');
  } catch (err) {
    if (err.status === 422) pass('workday.fetch() leaves a 422 with a clean careers page unrelabeled');
    else fail(`workday flaky-422: expected status 422, got ${JSON.stringify(err.status)}`);
  }

  const SINCE_DAYS = 3;
  const nowMs = Date.now();
  const sinceMs = nowMs - SINCE_DAYS * 86_400_000;
  let earlyStopRequests = 0;
  const { result: earlyStopJobs, errors: earlyStopWarnings } = await captureConsoleErrors(() =>
    workday.fetch(entry, mkWorkdayCtx(async (_url, opts) => {
      earlyStopRequests++;
      const body = JSON.parse(opts.body);
      const page = body.offset / 20;
      if (page === 0) {
        return { total: 1_000_000, jobPostings: Array.from({ length: 20 }, (_, i) => ({ title: `Fresh ${i}`, externalPath: `/job/board/fresh-${i}`, postedOn: 'Posted Today' })) };
      }
      // Far past the window. Without the early stop this would be asked for 100 pages.
      return { total: 1_000_000, jobPostings: Array.from({ length: 20 }, (_, i) => ({ title: `Stale ${i}`, externalPath: `/job/board/stale-${i}`, postedOn: 'Posted 20 Days Ago' })) };
    }, { sinceMs })));
  if (earlyStopRequests === 2 && earlyStopJobs.length === 40) {
    pass('workday.fetch() stops paginating once a page is past --since (early-stop)');
  } else {
    fail(`workday early-stop: requests=${earlyStopRequests}, jobs=${earlyStopJobs.length} (expected 2/40)`);
  }
  // A search by words has no known order: one old job says nothing about the next page.
  let wordRequests = 0;
  const wordJobs = await workday.fetch({ ...entry, keywords: ['India'] }, mkWorkdayCtx(async (_url, opts) => {
    wordRequests++;
    const page = JSON.parse(opts.body).offset / 20;
    return { total: 60, jobPostings: Array.from({ length: 20 }, (_, i) => ({ title: `Job ${page}-${i}`, externalPath: `/job/board/${page}-${i}`, postedOn: page === 0 && i === 19 ? 'Posted 20 Days Ago' : 'Posted Today' })) };
  }, { sinceMs }));
  if (wordRequests === 3 && wordJobs.length === 60) pass('workday.fetch() reads every page of a search by words, also after an old job');
  else fail(`workday search by words: requests=${wordRequests}, jobs=${wordJobs.length} (expected 3/60)`);

  // A board with a filter for the country is asked by it, without the word. Each page is one list of ages.
  const askByPlace = async (pages, { refuse = false, refuseFrom = Infinity, since = sinceMs } = {}) => {
    const asked = [];
    const jobs = await workday.fetch({ ...entry, keywords: ['India'] }, mkWorkdayCtx(async (_url, opts) => {
      const { offset, searchText, appliedFacets } = JSON.parse(opts.body);
      asked.push(`${searchText || JSON.stringify(appliedFacets)} ${offset / 20}`);
      if ((refuse && !searchText) || offset >= refuseFrom * 20) throw Object.assign(new Error('HTTP 403'), { status: 403 });
      const facets = [{ facetParameter: 'jobFamily', values: [{ id: 'no', descriptor: 'India' }] }, { facetParameter: 'locationMainGroup', values: [{ facetParameter: 'a', descriptor: 'Country', values: [{ id: 'us', descriptor: 'India, Texas' }, { id: 'in', descriptor: 'India' }] }] }];
      return { total: pages.length * 20, facets, jobPostings: Array.from({ length: 20 }, (_, i) => ({ title: `Job ${offset + i}`, externalPath: `/job/board/${offset + i}`, postedOn: `Posted ${pages[offset / 20][i < 10 ? 0 : 1]} Days Ago` })) };
    }, { sinceMs: since }));
    return { asked, jobs };
  };
  const byPlace = '{"a":["in"]}';
  const inOrder = await askByPlace([[2, 3], [4, 20], [21, 22], [23, 24]]);
  const mixed = await askByPlace([[20, 2], [21, 3], [2, 22]]);
  const turnedAway = await askByPlace([[2, 3], [4, 5]], { refuse: true });
  const allOfIt = await askByPlace([[2, 3], [21, 22], [23, 24]], { refuseFrom: 2, since: null });
  for (const [what, got, want] of [
    ['asks by the filter for the country and ends at an old page', inOrder.asked, ['India 0', `${byPlace} 0`, `${byPlace} 1`]],
    ['reads all pages when the newest job is not first', mixed.asked, ['India 0', `${byPlace} 0`, `${byPlace} 1`, `${byPlace} 2`]],
    ['asks nothing more after a refusal, and keeps the page it has', [...turnedAway.asked, turnedAway.jobs.length, turnedAway.jobs.workdayTruncated], ['India 0', `${byPlace} 0`, 20, 'transient']],
    ['asks for the newest first also when it reads all of the board, so a refusal later on costs no new job', [...allOfIt.asked, allOfIt.jobs.length], ['India 0', `${byPlace} 0`, `${byPlace} 1`, `${byPlace} 2`, 40]],
  ]) {
    if (JSON.stringify(got) === JSON.stringify(want)) pass(`workday.fetch() ${what}`);
    else fail(`workday.fetch() ${what}: ${JSON.stringify(got)}, expected ${JSON.stringify(want)}`);
  }
  if (!earlyStopWarnings.some(w => /truncated at/.test(w))) {
    pass('workday.fetch() does NOT warn about max_pages when it stopped early on --since');
  } else {
    fail(`workday early-stop should not warn about max_pages: ${JSON.stringify(earlyStopWarnings)}`);
  }

  // "30+ Days Ago" is no date, so it never ends the read, however wide the window is.
  const WIDE_SINCE_DAYS = 90; // wider than 30
  const wideSinceMs = nowMs - WIDE_SINCE_DAYS * 86_400_000;
  let wideRequests = 0;
  const wideJobs = await workday.fetch(entry, mkWorkdayCtx(async (_url, opts) => {
    // A single-location "30+" posting is dated from its detail document; only list pages count here.
    if (!opts?.body) return {};
    wideRequests++;
    const body = JSON.parse(opts.body);
    if (body.offset === 0) {
      return { total: 40, jobPostings: Array.from({ length: 20 }, (_, i) => ({ title: `Old ${i}`, externalPath: `/job/board/old-${i}`, postedOn: 'Posted 30+ Days Ago' })) };
    }
    return { total: 40, jobPostings: Array.from({ length: 20 }, (_, i) => ({ title: `Old2 ${i}`, externalPath: `/job/board/old2-${i}`, postedOn: 'Posted 30+ Days Ago' })) };
  }, { sinceMs: wideSinceMs, includeUndated: true }));
  if (wideRequests === 2 && wideJobs.length === 40) {
    pass('workday.fetch() never early-stops off the unbounded "30+ Days Ago" bucket');
  } else {
    fail(`workday wide-since: requests=${wideRequests}, jobs=${wideJobs.length} (expected 2/40)`);
  }

  let capturedMethod = null;
  await workday.fetch(entry, mkWorkdayCtx(async (_url, opts) => { capturedMethod = opts?.method; return { total: 0, jobPostings: [] }; }));
  if (capturedMethod === 'POST') pass('workday.fetch() uses POST method');
  else fail(`workday.fetch() method is ${JSON.stringify(capturedMethod)}, expected POST`);

  let fallbackRequests = 0;
  const fallbackJobs = await workday.fetch(entry, mkWorkdayCtx(async (_url, opts) => {
    fallbackRequests++;
    const body = JSON.parse(opts.body);
    if (body.offset === 0) return { jobPostings: Array.from({ length: 20 }, (_, i) => ({ title: `FB P1-${i}`, externalPath: `/job/board/fb-${i}` })) };
    return { jobPostings: Array.from({ length: 5 }, (_, i) => ({ title: `FB P2-${i}`, externalPath: `/job/board/fb2-${i}` })) };
  }));
  if (fallbackRequests === 2 && fallbackJobs.length === 25) {
    pass('workday.fetch() fallback (no total): paginates sequentially, stops on short page (20+5=25)');
  } else {
    fail(`fallback pagination: requests=${fallbackRequests}, jobs=${fallbackJobs.length} (expected 2/25)`);
  }

  // verify-portals sets maxPages: 1 and throws on a second request, which would look like a broken connection and be tried again.
  let probeRequests = 0;
  const probeWarnings = [];
  const probeErr = console.error;
  console.error = (m) => probeWarnings.push(m);
  let probeJobs;
  try {
    probeJobs = await workday.fetch(entry, mkWorkdayCtx(async (_url, opts) => {
      probeRequests++;
      if (JSON.parse(opts.body).offset > 0) throw new Error('probe budget: no second page');
      return { total: 173, jobPostings: Array.from({ length: 20 }, (_, i) => ({ title: `Job ${i}`, externalPath: `/job/board/${i}` })) };
    }, { maxPages: 1 }));
  } finally {
    console.error = probeErr;
  }
  if (probeRequests === 1 && probeJobs.length === 20) {
    pass('workday.fetch() honors ctx.maxPages=1 — one request, no second-page retry storm');
  } else {
    fail(`workday probe cap: requests=${probeRequests} (expected 1), jobs=${probeJobs?.length} (expected 20)`);
  }
  if (!probeWarnings.some((w) => /truncated/.test(String(w)))) {
    pass('workday.fetch() stays silent (no truncation warning) under the liveness probe cap');
  } else {
    fail(`workday probe should emit no warning, got: ${JSON.stringify(probeWarnings)}`);
  }

  const placeholderCases = [
    ['6 Locations', true],
    ['1 Location', true],
    ['2 locations', true],
    ['  3  Locations ', true],
    ['Chicago, IL', false],
    ['Green Bay, WI; Chicago, IL', false],
    ['', false],
    [undefined, false],
    [null, false],
    ['Locations', false], // no number
  ];
  let placeholderFails = 0;
  for (const [input, expected] of placeholderCases) {
    const got = isLocationCountPlaceholder(input);
    if (got !== expected) {
      placeholderFails++;
      fail(`isLocationCountPlaceholder(${JSON.stringify(input)}) = ${got}, expected ${expected}`);
    }
  }
  if (placeholderFails === 0) pass('isLocationCountPlaceholder classifies all cases correctly');

  const rollupJob = {
    title: 'Risk Manager - Example Team',
    url: 'https://examplebank.wd1.myworkdayjobs.com/external_careers/job/WI-Green-Bay/Risk-Manager---Example-Team_JR100001',
    company: 'Example Bank',
    location: '6 Locations',
  };
  let enrichRequests = 0;
  let enrichRequestedUrl = null;
  await workday.enrichLocation(rollupJob, mkWorkdayCtx(async (url) => {
    enrichRequests++;
    enrichRequestedUrl = url;
    return {
      jobPostingInfo: {
        location: 'WI Green Bay',
        additionalLocations: ['MN Minneapolis', 'NE Omaha', 'WI Milwaukee', 'IL Chicago', 'WI Stevens Point'],
      },
    };
  }));
  if (enrichRequests === 1 && enrichRequestedUrl === 'https://examplebank.wd1.myworkdayjobs.com/wday/cxs/examplebank/external_careers/job/WI-Green-Bay/Risk-Manager---Example-Team_JR100001') {
    pass('workday.enrichLocation() fetches the CXS detail endpoint derived from job.url');
  } else {
    fail(`enrichLocation detail request: requests=${enrichRequests}, url=${JSON.stringify(enrichRequestedUrl)}`);
  }
  if (rollupJob.location === 'WI Green Bay · MN Minneapolis · NE Omaha · WI Milwaukee · IL Chicago · WI Stevens Point'
      && rollupJob.location.includes('IL Chicago')) {
    pass('workday.enrichLocation() replaces the "N Locations" placeholder with the real joined list, including Chicago');
  } else {
    fail(`enrichLocation result location = ${JSON.stringify(rollupJob.location)}`);
  }

  const singleLocJob = {
    title: 'Software Engineer',
    url: 'https://acme.wd12.myworkdayjobs.com/acme-jobs/job/Austin-TX/Software-Engineer_JR999',
    company: 'Acme',
    location: 'Austin, TX',
  };
  let singleLocRequests = 0;
  await workday.enrichLocation(singleLocJob, mkWorkdayCtx(async () => {
    singleLocRequests++;
    return { jobPostingInfo: { location: 'Austin, TX', additionalLocations: [] } };
  }));
  if (singleLocRequests === 0 && singleLocJob.location === 'Austin, TX') {
    pass('workday.enrichLocation() no-ops (no detail fetch) for a job that already has a real location');
  } else {
    fail(`enrichLocation should skip a real location: requests=${singleLocRequests}, location=${JSON.stringify(singleLocJob.location)}`);
  }

  const failJob = { title: 'X', url: 'https://acme.wd12.myworkdayjobs.com/acme-jobs/job/Multi/X_JR1', location: '3 Locations' };
  let enrichThrew = false;
  const failLog = await captureConsoleErrors(async () => {
    try {
      const err = new Error('forbidden');
      err.status = 403;
      await workday.enrichLocation(failJob, mkWorkdayCtx(async () => { throw err; }));
    } catch {
      enrichThrew = true;
    }
  });
  if (!enrichThrew && failJob.location === '3 Locations' && failJob.locationUnresolved === true
      && failLog.errors.some((line) => line.includes('status 403'))) {
    pass('workday.enrichLocation() logs the status, flags the posting unresolved, and leaves the placeholder unchanged');
  } else {
    fail(`enrichLocation failure handling: threw=${enrichThrew}, location=${JSON.stringify(failJob.location)}, flag=${failJob.locationUnresolved}, log=${JSON.stringify(failLog.errors)}`);
  }

  let flaggedRequests = 0;
  await workday.enrichLocation({ ...failJob, locationUnresolved: true }, mkWorkdayCtx(async () => { flaggedRequests++; return {}; }));
  if (flaggedRequests === 0) pass('workday.enrichLocation() spends no extra request on an already-unresolved posting');
  else fail(`enrichLocation re-fetched an unresolved posting: ${flaggedRequests}`);

  const enrichProbeJob = { title: 'Z', url: 'https://acme.wd12.myworkdayjobs.com/acme-jobs/job/Multi/Z_JR2', location: '4 Locations' };
  let enrichProbeRequests = 0;
  await workday.enrichLocation(enrichProbeJob, mkWorkdayCtx(async () => { enrichProbeRequests++; return {}; }, { maxPages: 1 }));
  if (enrichProbeRequests === 0 && enrichProbeJob.location === '4 Locations' && enrichProbeJob.locationUnresolved === undefined) {
    pass('workday.enrichLocation() makes no detail request during a health probe');
  } else {
    fail(`enrichLocation during a probe: requests=${enrichProbeRequests}, location=${JSON.stringify(enrichProbeJob.location)}, flag=${enrichProbeJob.locationUnresolved}`);
  }

  const badUrlJob = { title: 'Y', url: 'not-a-url', location: '2 Locations' };
  let badUrlThrew = false;
  try {
    await workday.enrichLocation(badUrlJob, mkWorkdayCtx(async () => { throw new Error('should not be called'); }));
  } catch {
    badUrlThrew = true;
  }
  if (!badUrlThrew && badUrlJob.location === '2 Locations') {
    pass('workday.enrichLocation() no-ops on an unresolvable job.url instead of throwing');
  } else {
    fail(`enrichLocation bad-url handling: threw=${badUrlThrew}, location=${JSON.stringify(badUrlJob.location)}`);
  }

  {
    const normalized = normalizeWorkdaySearchTerms([' Engineer ', 'engineer', '', 42, 'Data']);
    if (JSON.stringify(normalized) === JSON.stringify(['Engineer', 'Data'])) {
      pass('normalizeWorkdaySearchTerms() trims, drops non-strings/empty, and dedupes case-insensitively');
    } else {
      fail(`normalizeWorkdaySearchTerms() = ${JSON.stringify(normalized)}`);
    }
    if (JSON.stringify(resolveWorkdaySearchTerms({ keywords: ['Engineer', 'ENGINEER', 'Data'] })) === JSON.stringify(['Engineer', 'Data'])) {
      pass('resolveWorkdaySearchTerms() reads and normalizes entry.keywords');
    } else {
      fail('resolveWorkdaySearchTerms() did not normalize entry.keywords');
    }

    const bodies = [];
    const keywordJobs = await workday.fetch({ ...entry, keywords: ['Engineer', 'Data'] }, mkWorkdayCtx(async (_url, opts) => {
      bodies.push(JSON.parse(opts.body));
      return {
        total: 2,
        jobPostings: [
          { title: 'Platform Engineer', externalPath: '/job/USA/Platform-Engineer_R1' },
          { title: 'Data Engineer', externalPath: '/job/USA/Data-Engineer_R2' },
        ],
      };
    }));
    const sent = bodies.map((body) => body.searchText);
    if (JSON.stringify(sent) === JSON.stringify(['Engineer', 'Data']) && keywordJobs.length === 2) {
      pass('workday.fetch() sends one searchText query per keyword and dedupes overlapping results');
    } else {
      fail(`keyword search: searchText=${JSON.stringify(sent)}, jobs=${keywordJobs.length}`);
    }
    if (JSON.stringify(keywordJobs.queryScope) === JSON.stringify({ config: 'keywords', queries: ['Engineer', 'Data'] })) {
      pass('workday.fetch() marks keyword results with queryScope keywords');
    } else {
      fail(`keyword queryScope: ${JSON.stringify(keywordJobs.queryScope)}`);
    }

    const noKeywordBodies = [];
    await workday.fetch({ ...entry, keywords: [] }, mkWorkdayCtx(async (_url, opts) => {
      noKeywordBodies.push(JSON.parse(opts.body));
      return { total: 1, jobPostings: [{ title: 'Engineer', externalPath: '/job/USA/Engineer_R3' }] };
    }));
    if (noKeywordBodies.length === 1 && noKeywordBodies[0].searchText === '') {
      pass('workday.fetch() keeps the blind whole-board walk when keywords is empty');
    } else {
      fail(`empty keywords body: ${JSON.stringify(noKeywordBodies.map((b) => b.searchText))}`);
    }

    let probeBodies = 0;
    const probeKeywordJobs = await workday.fetch({ ...entry, keywords: ['Engineer', 'Data'] }, mkWorkdayCtx(async (_url, opts) => {
      probeBodies++;
      if (JSON.parse(opts.body).offset > 0) throw new Error('probe budget: no second page');
      return { total: 100, jobPostings: Array.from({ length: 20 }, (_, i) => ({ title: `Engineer ${i}`, externalPath: `/job/USA/Engineer_${i}` })) };
    }, { maxPages: 1 }));
    if (probeBodies === 1 && probeKeywordJobs.length === 20 && probeKeywordJobs.queryScope === undefined) {
      pass('workday.fetch() does not fan out keywords under ctx.maxPages=1');
    } else {
      fail(`keyword probe: requests=${probeBodies}, jobs=${probeKeywordJobs?.length}, scope=${JSON.stringify(probeKeywordJobs?.queryScope)}`);
    }

    let keywordCalls = 0;
    const { result: partialKeywordJobs, errors: keywordWarnings } = await captureConsoleErrors(() =>
      workday.fetch({ ...entry, keywords: ['Engineer', 'Data'] }, mkWorkdayCtx(async () => {
        keywordCalls++;
        if (keywordCalls === 2) {
          const err = new Error('keyword query failed');
          err.status = 400; // is not tried again
          throw err;
        }
        return { total: 1, jobPostings: [{ title: 'Platform Engineer', externalPath: '/job/USA/Platform-Engineer_R4' }] };
      })));
    if (partialKeywordJobs.length === 1 && partialKeywordJobs.truncated?.reason === 'fetch-error'
      && JSON.stringify(partialKeywordJobs.queryScope) === JSON.stringify({ config: 'keywords', queries: ['Engineer'] })
      && keywordWarnings.some((w) => /keyword "Data" failed/.test(String(w)))) {
      pass('workday.fetch() keeps earlier keyword results and marks a later keyword failure partial');
    } else {
      fail(`partial keyword fetch: jobs=${partialKeywordJobs.length}, truncated=${JSON.stringify(partialKeywordJobs.truncated)}, scope=${JSON.stringify(partialKeywordJobs.queryScope)}`);
    }

    const singleTermBodies = [];
    const singleTermJobs = await workday.fetch({ ...entry, keywords: ['Engineer'] }, mkWorkdayCtx(async (_url, opts) => {
      singleTermBodies.push(JSON.parse(opts.body));
      return { total: 1, jobPostings: [{ title: 'Engineer', externalPath: '/job/USA/Engineer_R4' }] };
    }));
    if (JSON.stringify(singleTermBodies.map((body) => body.searchText)) === JSON.stringify(['Engineer'])
      && JSON.stringify(singleTermJobs.queryScope) === JSON.stringify({ config: 'keywords', queries: ['Engineer'] })) {
      pass('workday.fetch() sends a single keyword through the existing split path and still marks queryScope');
    } else {
      fail(`single keyword: searchText=${JSON.stringify(singleTermBodies.map((body) => body.searchText))}, scope=${JSON.stringify(singleTermJobs.queryScope)}`);
    }

    let capBodies = 0;
    const { result: capJobs, errors: capWarnings } = await captureConsoleErrors(() =>
      workday.fetch({ ...entry, keywords: ['Engineer', 'Data'], max_pages: 1 }, mkWorkdayCtx(async (_url, opts) => {
        capBodies++;
        const searchText = JSON.parse(opts.body).searchText;
        return {
          total: 40,
          jobPostings: Array.from({ length: 20 }, (_, i) => ({ title: `${searchText} ${i}`, externalPath: `/job/USA/${searchText}-${i}` })),
        };
      })));
    if (capBodies === 2 && capJobs.truncated?.reason === 'page-cap' && capJobs.length === 40
      && capJobs.queryScope?.queries.length === 2
      && capWarnings.some((w) => /keyword "Engineer" truncated at max_pages=1/.test(String(w)))) {
      pass('workday.fetch() marks a multi-keyword page cap partial and keeps every keyword result');
    } else {
      fail(`multi-keyword cap: calls=${capBodies}, jobs=${capJobs.length}, truncated=${JSON.stringify(capJobs.truncated)}, warnings=${JSON.stringify(capWarnings)}`);
    }

    const sixTerms = ['a', 'b', 'c', 'd', 'e', 'f'];
    let budgetCalls = 0;
    const budgetJobs = await workday.fetch({ ...entry, keywords: sixTerms, max_pages: 1 }, mkWorkdayCtx(async () => {
      budgetCalls++;
      return { total: 1, jobPostings: [{ title: 'Engineer', externalPath: '/job/USA/Engineer_R5' }] };
    }));
    if (budgetCalls === 5 && budgetJobs.truncated?.reason === 'page-budget'
      && budgetJobs.queryScope?.queries.length === 5
      && budgetJobs.workdayTruncated === 'structural') {
      pass('workday.fetch() shares pageBudget across keywords and marks the unqueried tail');
    } else {
      fail(`keyword page budget: calls=${budgetCalls}, truncated=${JSON.stringify(budgetJobs.truncated)}, scope=${JSON.stringify(budgetJobs.queryScope)}, workdayTruncated=${budgetJobs.workdayTruncated}`);
    }
  }

} catch (e) {
  fail(`workday provider tests crashed: ${e.message}`);
}
