// A Workday board whose `total` and pages are clamped at 2,000, and how the facets bring back the rest.
import { pass, fail, ROOT, captureConsoleErrors } from '../helpers.mjs';
import { join } from 'path';
import { pathToFileURL } from 'url';

console.log('\nProvider — workday facet-split');

// Written out and not imported, so that a changed word in the reader fails here.
const TRANSIENT = 'transient';
const STRUCTURAL = 'structural';

// Cut from the first page of a real board: `total` said 2,000, while the facets count about 8,400.
const DSG_FACETS = [
  {
    facetParameter: 'CF_-_Location_Type__EEB__Extended',
    descriptor: 'Brand',
    values: [
      { id: 'brand-dsg', descriptor: "DICK'S Sporting Goods", count: 7813 },
      { id: 'brand-hos', descriptor: 'House of Sport', count: 403 },
      { id: 'brand-gg', descriptor: 'Golf Galaxy', count: 188 },
      { id: 'brand-pl', descriptor: 'Public Lands', count: 11 },
    ],
  },
  {
    facetParameter: 'timeType',
    descriptor: 'Time Type',
    values: [
      { id: 'tt-part', descriptor: 'Part time', count: 7044 },
      { id: 'tt-full', descriptor: 'Full time', count: 1307 },
    ],
  },
  {
    facetParameter: 'workerSubType',
    descriptor: 'Job Type',
    values: [
      { id: 'wst-reg', descriptor: 'Regular', count: 8316 },
      { id: 'wst-tmp', descriptor: 'Temporary', count: 109 },
    ],
  },
  {
    facetParameter: 'jobFamily',
    descriptor: 'Job Family',
    values: [
      { id: 'jf-teammate', descriptor: 'Field - Teammate', count: 6564 },
      { id: 'jf-specialist', descriptor: 'Field - Specialist', count: 545 },
      { id: 'jf-captain', descriptor: 'Field - Captain', count: 424 },
      { id: 'jf-sales', descriptor: 'Field - Hourly (Sales)', count: 253 },
    ],
  },
  // The headers of groups have no id and no count.
  {
    facetParameter: 'locationMainGroup',
    descriptor: null,
    values: [
      { id: null, descriptor: 'Location - State', count: null },
      { id: null, descriptor: 'Locations', count: null },
    ],
  },
];

// The same board as some tenants send it: the headers hold nested values that do have an id and a count. A posting in several places
// counts in each, so they add up to 16,732, twice the board. A reader that adds them takes every healthy board for a clamped one.
const DSG_NESTED_FACETS = [
  ...DSG_FACETS.filter((f) => f.facetParameter !== 'locationMainGroup'),
  {
    facetParameter: 'locationMainGroup',
    descriptor: null,
    values: [
      {
        id: null,
        descriptor: 'Location - State',
        count: null,
        values: [
          { id: 'loc-pa', descriptor: 'Pennsylvania', count: 4183 },
          { id: 'loc-ny', descriptor: 'New York', count: 4183 },
        ],
      },
      {
        id: null,
        descriptor: 'Locations',
        count: null,
        values: [
          { id: 'loc-pgh', descriptor: 'Pittsburgh', count: 4183 },
          { id: 'loc-nyc', descriptor: 'New York City', count: 4183 },
        ],
      },
    ],
  },
];

try {
  const workdayModule = await import(pathToFileURL(join(ROOT, 'engine/providers/workday.mjs')).href);
  const { trueTotalFromFacets, chooseSplitFacet } = workdayModule;

  // Without this a board of 2,000 postings and one of 8,000 that reports 2,000 look the same.
  const dsgTrue = trueTotalFromFacets(DSG_FACETS);
  if (dsgTrue === 8425) {
    pass('trueTotalFromFacets() recovers the real board size from facet counts (8425 > clamped 2000)');
  } else {
    fail(`trueTotalFromFacets(DSG) returned ${dsgTrue}, expected 8425`);
  }

  if (trueTotalFromFacets([]) === null && trueTotalFromFacets(undefined) === null) {
    pass('trueTotalFromFacets() returns null when there are no facets to read');
  } else {
    fail('trueTotalFromFacets() should return null for empty/absent facets');
  }

  // Workday counts an applied facet as if it were not applied, so jobFamilyGroup adds up to 2308 on a slice of 1594.
  const NVIDIA_SLICE_FACETS = [
    { facetParameter: 'jobFamilyGroup', values: [{ id: 'x', count: 1594 }, { id: 'y', count: 714 }] },
    { facetParameter: 'workerSubType', values: [{ id: 'reg', count: 1594 }, { id: 'int', count: 186 }] },
    { facetParameter: 'timeType', values: [{ id: 'ft', count: 1594 }] },
  ];
  const sliceTrue = trueTotalFromFacets(NVIDIA_SLICE_FACETS, { exclude: ['jobFamilyGroup', 'workerSubType'] });
  if (sliceTrue === 1594) {
    pass('trueTotalFromFacets() ignores the facets a slice already applies (disjunctive counts)');
  } else {
    fail(`trueTotalFromFacets(Nvidia slice, exclude applied) returned ${sliceTrue}, expected 1594`);
  }

  // A sum of 0 would read as an empty board.
  const uncounted = trueTotalFromFacets([
    { facetParameter: 'locationMainGroup', values: [{ id: null, count: null }, { id: null, count: null }] },
  ]);
  if (uncounted === null) {
    pass('trueTotalFromFacets() ignores facets whose values carry no usable counts');
  } else {
    fail(`trueTotalFromFacets(uncounted) returned ${uncounted}, expected null`);
  }

  const nestedTrue = trueTotalFromFacets(DSG_NESTED_FACETS);
  if (nestedTrue === 8425) {
    pass('trueTotalFromFacets() ignores nested facet children — locationMainGroup cannot double the board');
  } else {
    fail(
      `trueTotalFromFacets(DSG_NESTED) returned ${nestedTrue}, expected 8425` +
        ' — 16732 means the nested children were summed',
    );
  }

  // Every facet covers the same board, so the one with the smallest largest slice wins: 6564 of jobFamily.
  const chosen = chooseSplitFacet(DSG_FACETS);
  if (chosen && chosen.facetParameter === 'jobFamily') {
    pass('chooseSplitFacet() picks the facet with the smallest largest-slice (jobFamily)');
  } else {
    fail(`chooseSplitFacet(DSG) chose ${JSON.stringify(chosen?.facetParameter)}, expected "jobFamily"`);
  }

  if (chosen && chosen.values.length === 4 && chosen.values.every((v) => typeof v.id === 'string')) {
    pass('chooseSplitFacet() returns the facet values to iterate, each with an id');
  } else {
    fail(`chooseSplitFacet(DSG).values malformed: ${JSON.stringify(chosen?.values)}`);
  }

  const excluded = chooseSplitFacet(DSG_FACETS, { exclude: ['jobFamily'] });
  if (excluded && excluded.facetParameter === 'timeType') {
    pass('chooseSplitFacet() honors exclude and falls through to the next-best facet');
  } else {
    fail(`chooseSplitFacet(exclude jobFamily) chose ${JSON.stringify(excluded?.facetParameter)}, expected "timeType"`);
  }

  // Postings outside the places of the person are left out on purpose and not unread.
  const scoped = chooseSplitFacet([
    { facetParameter: 'Country', descriptor: 'Country', values: [
      { id: 'us', descriptor: 'United States', count: 1461 },
      { id: 'in', descriptor: 'India', count: 1200 },
    ] },
    { facetParameter: 'timeType', values: [{ id: 'ft', count: 3700 }, { id: 'pt', count: 200 }] },
  ], { locationHints: { always_allow: ['United States'] } });
  const plain = chooseSplitFacet(DSG_FACETS);
  if (scoped?.locationScoped === true && scoped.values.length === 1 && !plain?.locationScoped) {
    pass('chooseSplitFacet() marks a location-hinted split locationScoped (and only that path)');
  } else {
    fail(`locationScoped: scoped=${JSON.stringify(scoped)}, plain.locationScoped=${plain?.locationScoped}`);
  }

  // One value is the same board again under a filter.
  const singleValue = chooseSplitFacet([
    { facetParameter: 'onlyOne', values: [{ id: 'a', count: 5000 }] },
  ]);
  if (singleValue === null) {
    pass('chooseSplitFacet() rejects a single-valued facet — not a partition');
  } else {
    fail(`chooseSplitFacet(single) returned ${JSON.stringify(singleValue)}, expected null`);
  }

  if (chooseSplitFacet([{ facetParameter: 'locationMainGroup', values: [{ id: null, count: null }, { id: null, count: null }] }]) === null) {
    pass('chooseSplitFacet() rejects facets whose values have no id (id-less group headers)');
  } else {
    fail('chooseSplitFacet() should reject id-less facet values');
  }

  // The headers have no id, but their nested values do.
  const nestedChosen = chooseSplitFacet(DSG_NESTED_FACETS);
  if (nestedChosen && nestedChosen.facetParameter === 'jobFamily') {
    pass('chooseSplitFacet() never picks a nested group facet, even when its children carry ids and counts');
  } else {
    fail(
      `chooseSplitFacet(DSG_NESTED) chose ${JSON.stringify(nestedChosen?.facetParameter)}, expected "jobFamily"`,
    );
  }

  const locationFirst = chooseSplitFacet([
    { facetParameter: 'jobFamily', descriptor: 'Job Family', values: [{ id: 'admin', count: 10 }, { id: 'ops', count: 20 }] },
    { facetParameter: 'location', descriptor: 'Location', values: [
      { id: 'us', descriptor: 'Remote - United States', count: 4000 },
      { id: 'toronto', descriptor: 'Toronto, Ontario, Canada', count: 20 },
      { id: 'london', descriptor: 'London, Ontario, Canada', count: 10 },
    ] },
  ], { locationHints: { allow: ['Canada', 'Ontario', 'Toronto', 'Remote'], block: ['Remote - United States'] } });
  if (locationFirst?.facetParameter === 'location'
      && locationFirst.values.map((value) => value.id).join('|') === 'toronto|london') {
    pass('chooseSplitFacet() prioritizes configured location values over smaller unrelated facets');
  } else {
    fail(`chooseSplitFacet(location hints) returned ${JSON.stringify(locationFirst)}`);
  }

  const oneTarget = chooseSplitFacet([
    { facetParameter: 'location', descriptor: 'Location', values: [
      { id: 'us', descriptor: 'United States', count: 9000 },
      { id: 'ca', descriptor: 'Toronto, Canada', count: 20 },
    ] },
  ], { locationHints: { allow: ['Canada'], block: ['United States'] } });
  if (oneTarget?.values.length === 1 && oneTarget.values[0].id === 'ca') {
    pass('chooseSplitFacet() can select one in-scope location slice when other values are excluded');
  } else {
    fail(`chooseSplitFacet(single target) returned ${JSON.stringify(oneTarget)}`);
  }

} catch (e) {
  fail(`workday facet-split tests crashed: ${e.message}`);
}

try {
  const workdayModule = await import(pathToFileURL(join(ROOT, 'engine/providers/workday.mjs')).href);
  const workday = workdayModule.default;

  const ENTRY = { name: 'Acme', careers_url: 'https://acme.wd1.myworkdayjobs.com/acme' };

  const mkCtx = (fetchJson, extra = {}) => ({
    transport: 'http',
    fetchText: async () => { throw new Error('fetchText should not be called'); },
    fetchJson,
    sleep: async () => {},
    ...extra,
  });

  // Which slice a request asks for. Sorted, so that {a,b} and {b,a} are the same one.
  const sliceKey = (appliedFacets) => Object.entries(appliedFacets || {})
    .map(([param, ids]) => `${param}=${[].concat(ids).join(',')}`)
    .sort()
    .join('&');

  // Different postings for each slice and page.
  const postings = (tag, offset, n = 20) => Array.from({ length: n }, (_, i) => ({
    title: `${tag} job ${offset + i}`,
    externalPath: `/job/city/${tag}-${offset + i}`,
    postedOn: 'Posted Today',
  }));

  // `total` is at the ceiling while jobFamily counts 2700. Both slices are honest.
  const clampedResponder = (sliceTotals) => async (_url, opts) => {
    const body = JSON.parse(opts.body);
    const key = sliceKey(body.appliedFacets);
    if (key === '') {
      return {
        total: 2000,
        facets: [{ facetParameter: 'jobFamily', values: [{ id: 'a', count: 1500 }, { id: 'b', count: 1200 }] }],
        jobPostings: postings('unfaceted', body.offset),
      };
    }
    const tag = sliceTotals[key];
    if (!tag) throw new Error(`unexpected slice ${JSON.stringify(key)}`);
    return { total: 20, facets: [], jobPostings: body.offset === 0 ? postings(tag, 0) : [] };
  };

  const calls = [];
  const clampedJobs = await captureConsoleErrors(() => workday.fetch(ENTRY, mkCtx(async (url, opts) => {
    calls.push({ key: sliceKey(JSON.parse(opts.body).appliedFacets), offset: JSON.parse(opts.body).offset });
    return clampedResponder({ 'jobFamily=a': 'a', 'jobFamily=b': 'b' })(url, opts);
  }, { includeUndated: true }))).then((r) => r.result);

  const facetedKeys = [...new Set(calls.map((c) => c.key))].filter(Boolean).sort();
  if (facetedKeys.join('|') === 'jobFamily=a|jobFamily=b') {
    pass('workday.fetch() re-issues the query once per facet value when total is clamped at the offset ceiling');
  } else {
    fail(`facet-split issued slices ${JSON.stringify(facetedKeys)}, expected jobFamily=a and jobFamily=b`);
  }

  // The split only adds to the plain crawl. Alone it would find less than no split at all on a board with one very large value.
  const unfacetedPages = calls.filter((c) => c.key === '').length;
  if (unfacetedPages === 100) {
    pass('workday.fetch() still paginates the clamped query to the ceiling — the split adds to that floor, never replaces it');
  } else {
    fail(`clamped tenant fetched ${unfacetedPages} unfaceted pages, expected 100 (the ceiling)`);
  }

  if (clampedJobs.length === 2040) {
    pass('workday.fetch() returns the unfaceted crawl plus every slice (2000 + 20 + 20)');
  } else {
    fail(`facet-split returned ${clampedJobs.length} jobs, expected 2040`);
  }

  const overlapJobs = await captureConsoleErrors(() => workday.fetch(
    ENTRY,
    mkCtx(clampedResponder({ 'jobFamily=a': 'a', 'jobFamily=b': 'a' }), { includeUndated: true }),
  )).then((r) => r.result);
  if (overlapJobs.length === 2020) {
    pass('workday.fetch() dedups postings returned by more than one slice');
  } else {
    fail(`facet-split with overlapping slices returned ${overlapJobs.length} jobs, expected 2020`);
  }

  // One page for each query, because this is about the shape of the split.
  const NESTED = {
    '': {
      total: 20,
      facets: [{ facetParameter: 'jobFamily', values: [{ id: 'a', count: 2600 }, { id: 'b', count: 100 }] }],
      tag: 'unfaceted',
    },
    'jobFamily=a': {
      total: 20,
      facets: [{ facetParameter: 'timeType', values: [{ id: 'p', count: 1400 }, { id: 'f', count: 1200 }] }],
      tag: 'a',
    },
    'jobFamily=a&timeType=f': { total: 20, facets: [], tag: 'af' },
    'jobFamily=a&timeType=p': { total: 20, facets: [], tag: 'ap' },
    'jobFamily=b': { total: 20, facets: [], tag: 'b' },
  };
  const nestedCalls = [];
  const nestedJobs = await captureConsoleErrors(() => workday.fetch(ENTRY, mkCtx(async (_url, opts) => {
    const body = JSON.parse(opts.body);
    const key = sliceKey(body.appliedFacets);
    nestedCalls.push(key);
    const res = NESTED[key];
    if (!res) throw new Error(`unexpected slice ${JSON.stringify(key)}`);
    return { total: res.total, facets: res.facets, jobPostings: postings(res.tag, body.offset) };
  }, { includeUndated: true }))).then((r) => r.result);

  if (nestedCalls.includes('jobFamily=a&timeType=p') && nestedCalls.includes('jobFamily=a&timeType=f')) {
    pass('workday.fetch() re-splits a still-clamped slice on a second, not-yet-applied facet');
  } else {
    fail(`nested split issued ${JSON.stringify([...new Set(nestedCalls)])}, expected jobFamily=a x timeType slices`);
  }

  // The only large count is that of the applied facet, so the slice is complete.
  const DISJ = {
    '': {
      total: 20,
      facets: [{ facetParameter: 'jobFamily', values: [{ id: 'a', count: 2600 }, { id: 'b', count: 100 }] }],
      tag: 'unfaceted',
    },
    'jobFamily=a': {
      total: 20,
      facets: [
        { facetParameter: 'jobFamily', values: [{ id: 'a', count: 2600 }, { id: 'b', count: 100 }] },
        { facetParameter: 'timeType', values: [{ id: 'p', count: 10 }, { id: 'f', count: 10 }] },
      ],
      tag: 'a',
    },
    'jobFamily=b': { total: 20, facets: [], tag: 'b' },
  };
  const disjCalls = [];
  const disjJobs = await captureConsoleErrors(() => workday.fetch(ENTRY, mkCtx(async (_url, opts) => {
    const body = JSON.parse(opts.body);
    const key = sliceKey(body.appliedFacets);
    disjCalls.push(key);
    const res = DISJ[key];
    if (!res) throw new Error(`unexpected slice ${JSON.stringify(key)}`);
    return { total: res.total, facets: res.facets, jobPostings: postings(res.tag, body.offset) };
  }, { includeUndated: true }))).then((r) => r.result);
  if (!disjCalls.some((k) => k.includes('timeType')) && disjJobs.workdayTruncated === undefined) {
    pass('workday.fetch() does not read a slice\'s own (disjunctive) facet counts as a clamp');
  } else {
    fail(`disjunctive slice: calls ${JSON.stringify([...new Set(disjCalls)])}, workdayTruncated=${disjJobs.workdayTruncated}`);
  }

  if (nestedJobs.length === 100) {
    pass('workday.fetch() returns the union across both split levels (unfaceted + a + b + ap + af)');
  } else {
    fail(`nested split returned ${nestedJobs.length} jobs, expected 100`);
  }

  // This tenant reports a clamp at every level and never runs out of facets.
  let deepCalls = 0;
  const { result: deepJobs } = await captureConsoleErrors(() => workday.fetch(ENTRY, mkCtx(async (_url, opts) => {
    const body = JSON.parse(opts.body);
    deepCalls++;
    if (deepCalls > 100) throw new Error('runaway facet split');
    const depth = Object.keys(body.appliedFacets || {}).length;
    return {
      total: 20,
      facets: [{ facetParameter: `f${depth}`, values: [{ id: 'x', count: 2600 }, { id: 'y', count: 2600 }] }],
      jobPostings: postings(`d${depth}`, body.offset),
    };
  }, { includeUndated: true })));

  if (deepCalls <= 100) {
    pass('workday.fetch() bounds the facet split instead of recursing while the tenant keeps claiming a clamp');
  } else {
    fail(`facet split made ${deepCalls} requests — unbounded`);
  }

  if (deepJobs.workdayTruncated === STRUCTURAL) {
    pass('workday.fetch() tags a board it could not fully cover as structurally truncated rather than reporting it complete');
  } else {
    fail(`facet split that ran out of depth should tag jobs.workdayTruncated='${STRUCTURAL}', got ${deepJobs.workdayTruncated}`);
  }

  // 24 values and a clamp at every level: only the page budget ends this.
  let budgetCalls = 0;
  const { result: budgetJobs } = await captureConsoleErrors(() => workday.fetch(ENTRY, mkCtx(async (_url, opts) => {
    const body = JSON.parse(opts.body);
    budgetCalls++;
    if (budgetCalls > 2000) throw new Error('page budget not enforced');
    const depth = Object.keys(body.appliedFacets || {}).length;
    return {
      total: 2000,
      facets: [{
        facetParameter: `f${depth}`,
        values: Array.from({ length: 24 }, (_, i) => ({ id: `v${i}`, count: 2600 })),
      }],
      jobPostings: postings(`b${depth}`, body.offset),
    };
  }, { includeUndated: true })));
  // max_pages (100) * SPLIT_PAGE_BUDGET_FACTOR (5), and the first page of the slice that finds the budget gone.
  if (budgetCalls <= 501) {
    pass('workday.fetch() caps total pages per tenant so one pathological board cannot eat a sweep');
  } else {
    fail(`clamped fan-out spent ${budgetCalls} requests, expected <= 501`);
  }

  // Every run would use up the same budget.
  if (budgetJobs.workdayTruncated === STRUCTURAL) {
    pass(`workday.fetch() tags jobs.workdayTruncated='${STRUCTURAL}' when the tenant page budget runs out`);
  } else {
    fail(`a board that exhausted its page budget should tag jobs.workdayTruncated='${STRUCTURAL}', got ${budgetJobs.workdayTruncated}`);
  }


  // A slice that fails after its first page is not `clamped` either, so it could pass as finished.
  const dyingSliceCalls = [];
  const { result: dyingJobs, errors: dyingErrors } = await captureConsoleErrors(() => workday.fetch(ENTRY, mkCtx(async (_url, opts) => {
    const body = JSON.parse(opts.body);
    const key = sliceKey(body.appliedFacets);
    dyingSliceCalls.push({ key, offset: body.offset });
    if (key === '') {
      return {
        total: 2000,
        facets: [{ facetParameter: 'jobFamily', values: [{ id: 'a', count: 1500 }, { id: 'b', count: 1200 }] }],
        jobPostings: postings('unfaceted', body.offset),
      };
    }
    // Slice 'a' has two pages, and the second one always fails.
    if (key === 'jobFamily=a') {
      if (body.offset === 0) return { total: 40, facets: [], jobPostings: postings('a', 0) };
      throw new Error('503 from the WAF');
    }
    return { total: 20, facets: [], jobPostings: body.offset === 0 ? postings('b', 0) : [] };
  }, { includeUndated: true })));

  const dyingRecoveryLine = dyingErrors.find((e) => String(e).includes('offset-clamped at'));
  if (dyingRecoveryLine && String(dyingRecoveryLine).includes('(still incomplete)')) {
    pass('workday.fetch() tags the recovery line "(still incomplete)" when a slice died mid-fetch');
  } else {
    fail(`slice that failed mid-pagination produced recovery line ${JSON.stringify(dyingRecoveryLine)}, expected it to carry "(still incomplete)"`);
  }

  if (dyingJobs.workdayTruncated === TRANSIENT) {
    pass(`workday.fetch() tags jobs.workdayTruncated='${TRANSIENT}' when a slice died mid-fetch, so the sweep retries the tenant`);
  } else {
    fail(`a split whose slice hit fetch-error should tag jobs.workdayTruncated='${TRANSIENT}', got ${dyingJobs.workdayTruncated}`);
  }

  // A slice that stopped at max_pages is not finished either.
  const { result: cappedJobs } = await captureConsoleErrors(() => workday.fetch(ENTRY, mkCtx(async (_url, opts) => {
    const body = JSON.parse(opts.body);
    const key = sliceKey(body.appliedFacets);
    if (key === '') {
      return {
        total: 2000,
        facets: [{ facetParameter: 'jobFamily', values: [{ id: 'a', count: 1500 }, { id: 'b', count: 1200 }] }],
        jobPostings: postings('unfaceted', body.offset),
      };
    }
    // More pages than max_pages (100) allows and no facets, so it stops at the cap and not at the clamp.
    if (key === 'jobFamily=a') return { total: 4000, facets: [], jobPostings: postings('a', body.offset) };
    return { total: 20, facets: [], jobPostings: body.offset === 0 ? postings('b', 0) : [] };
  }, { includeUndated: true })));

  if (cappedJobs.workdayTruncated === STRUCTURAL) {
    pass(`workday.fetch() tags jobs.workdayTruncated='${STRUCTURAL}' when a slice stopped at the page cap with pages left`);
  } else {
    fail(`a split whose slice hit the page cap should tag jobs.workdayTruncated='${STRUCTURAL}', got ${cappedJobs.workdayTruncated}`);
  }

  // The first request of a slice can fail too. That must not throw away the 2,000 postings of the plain crawl.
  const page0Calls = [];
  const { result: page0Jobs, errors: page0Errors } = await captureConsoleErrors(() => workday.fetch(ENTRY, mkCtx(async (_url, opts) => {
    const body = JSON.parse(opts.body);
    const key = sliceKey(body.appliedFacets);
    page0Calls.push({ key, offset: body.offset });
    if (key === '') {
      return {
        total: 2000,
        facets: [{ facetParameter: 'jobFamily', values: [{ id: 'a', count: 1500 }, { id: 'b', count: 1200 }] }],
        jobPostings: postings('unfaceted', body.offset),
      };
    }
    if (key === 'jobFamily=a') throw new Error('403 from the WAF');
    return { total: 20, facets: [], jobPostings: body.offset === 0 ? postings('b', 0) : [] };
  }, { includeUndated: true })));

  if (Array.isArray(page0Jobs) && page0Jobs.length >= 2000) {
    pass('workday.fetch() keeps the unfaceted crawl when a slice fails on page 0 instead of dropping the tenant');
  } else {
    fail(`slice failing on page 0 returned ${Array.isArray(page0Jobs) ? page0Jobs.length : typeof page0Jobs} jobs, expected the unfaceted crawl's 2000+ to survive`);
  }

  if (page0Calls.some((c) => c.key === 'jobFamily=b')) {
    pass('workday.fetch() keeps splitting the remaining slices after one fails on page 0');
  } else {
    fail('a slice failing on page 0 stopped the split from trying the other slices');
  }

  if (page0Jobs.workdayTruncated === TRANSIENT) {
    pass(`workday.fetch() tags jobs.workdayTruncated='${TRANSIENT}' when a slice failed on page 0`);
  } else {
    fail(`a split whose slice failed on page 0 should tag jobs.workdayTruncated='${TRANSIENT}', got ${page0Jobs.workdayTruncated}`);
  }

  const page0RecoveryLine = page0Errors.find((e) => String(e).includes('offset-clamped at'));
  if (page0RecoveryLine && String(page0RecoveryLine).includes('(still incomplete)')) {
    pass('workday.fetch() tags the recovery line "(still incomplete)" when a slice failed on page 0');
  } else {
    fail(`slice failing on page 0 produced recovery line ${JSON.stringify(page0RecoveryLine)}, expected it to carry "(still incomplete)"`);
  }

  // A slice that went past the window is finished. With a mark every scan with a window would look incomplete.
  const earlyStopCalls = [];
  const { result: earlyStopJobs } = await captureConsoleErrors(() => workday.fetch(ENTRY, mkCtx(async (_url, opts) => {
    const body = JSON.parse(opts.body);
    const key = sliceKey(body.appliedFacets);
    if (key !== '') earlyStopCalls.push(key);
    if (key === '') {
      return {
        total: 2000,
        facets: [{ facetParameter: 'jobFamily', values: [{ id: 'a', count: 1500 }, { id: 'b', count: 1200 }] }],
        jobPostings: postings('unfaceted', body.offset),
      };
    }
    // 10 pages: the first is fresh, and the second is past the window and ends the read.
    if (body.offset === 0) return { total: 200, facets: [], jobPostings: postings(key, 0) };
    return {
      total: 200,
      facets: [],
      // Without a "+", which would make it no date at all.
      jobPostings: postings(key, body.offset).map((p) => ({ ...p, postedOn: 'Posted 300 Days Ago' })),
    };
  }, { includeUndated: true, sinceMs: Date.now() - 7 * 24 * 60 * 60 * 1000 })));

  // 2 slices x 2 pages. More would mean that the early stop never happened, and then the next check proves nothing.
  if (earlyStopCalls.length === 4) {
    pass('workday.fetch() stops a slice at the first page past the --since window instead of paginating its full total');
  } else {
    fail(`early-stop slices made ${earlyStopCalls.length} requests, expected 4 (2 slices x 2 pages) — early-stop did not fire`);
  }

  if (earlyStopJobs.workdayTruncated === undefined) {
    pass('workday.fetch() leaves a slice that early-stopped past the --since window untagged');
  } else {
    fail('a slice that stopped past the --since window is complete for the sweep and must not tag workdayTruncated');
  }


  // The split takes the facet with the finest values, which can cover less than the largest one. No slice asks for the rest.
  const coverageResponder = (rootFacets, sliceTotals) => async (_url, opts) => {
    const body = JSON.parse(opts.body);
    const key = sliceKey(body.appliedFacets);
    if (key === '') {
      return { total: 2000, facets: rootFacets, jobPostings: postings('unfaceted', body.offset) };
    }
    if (!sliceTotals.includes(key)) throw new Error(`unexpected slice ${JSON.stringify(key)}`);
    return { total: 20, facets: [], jobPostings: body.offset === 0 ? postings(key, 0) : [] };
  };

  // `tier` wins with its largest slice of 500, but covers 1000 of 2700. That is just above half of the median, the least it needs.
  const UNDERCOVERING = [
    { facetParameter: 'jobFamily', values: [{ id: 'a', count: 1500 }, { id: 'b', count: 1200 }] },
    { facetParameter: 'tier', values: [{ id: 't1', count: 500 }, { id: 't2', count: 500 }] },
  ];
  const { result: underJobs, errors: underErrors } = await captureConsoleErrors(() => workday.fetch(
    ENTRY,
    mkCtx(coverageResponder(UNDERCOVERING, ['tier=t1', 'tier=t2']), { includeUndated: true }),
  ));

  if (underJobs.workdayTruncated === STRUCTURAL) {
    pass(`workday.fetch() tags jobs.workdayTruncated='${STRUCTURAL}' for a split whose chosen facet covers materially less than the board`);
  } else {
    fail(`a split facet covering 1000 of a 2700 board leaves 1700 postings unreachable and must tag workdayTruncated='${STRUCTURAL}', got ${underJobs.workdayTruncated}`);
  }

  const underLine = underErrors.find((e) => String(e).includes('offset-clamped at'));
  if (underLine && String(underLine).includes('(still incomplete)')) {
    pass('workday.fetch() says "(still incomplete)" when the chosen facet under-covers the board');
  } else {
    fail(`under-covering split printed ${JSON.stringify(underLine)}, expected "(still incomplete)"`);
  }

  // Facets always differ by a few postings. The chosen one is 1 short here while the others are 77 apart, so nothing is missing.
  const NOISE = [
    { facetParameter: 'jobFamily', values: [{ id: 'jf1', count: 800 }, { id: 'jf2', count: 783 }, { id: 'jf3', count: 783 }] },
    { facetParameter: 'locType', values: [{ id: 'l1', count: 1184 }, { id: 'l2', count: 1183 }] },
    { facetParameter: 'timeType', values: [{ id: 'tt1', count: 1200 }, { id: 'tt2', count: 1090 }] },
  ];
  const { result: noiseJobs } = await captureConsoleErrors(() => workday.fetch(
    ENTRY,
    mkCtx(coverageResponder(NOISE, ['jobFamily=jf1', 'jobFamily=jf2', 'jobFamily=jf3']), { includeUndated: true }),
  ));

  if (noiseJobs.workdayTruncated === undefined) {
    pass('workday.fetch() ignores a chosen facet one posting under the max — inside the counted facets’ own spread');
  } else {
    fail('a 1-posting gap against a 77-wide facet spread is ordinary disagreement, not undercoverage, and must not tag');
  }

  // The slices only cover the places of the person, on purpose. Without hints the same gap gets a mark.
  // The facets add up to 2700, so the board is clamped.
  const LOCATION_SCOPED = [
    { facetParameter: 'locationCountry', descriptor: 'Country', values: [
      { id: 'us', descriptor: 'United States', count: 600 },
      { id: 'in', descriptor: 'India', count: 2100 },
    ] },
    { facetParameter: 'jobFamily', values: [{ id: 'a', count: 1500 }, { id: 'b', count: 1200 }] },
  ];
  const scopedSlices = [];
  const scopedResponder = coverageResponder(LOCATION_SCOPED, ['locationCountry=us']);
  const { result: scopedJobs, errors: scopedErrors } = await captureConsoleErrors(() => workday.fetch(
    ENTRY,
    mkCtx(async (url, opts) => {
      scopedSlices.push(sliceKey(JSON.parse(opts.body).appliedFacets));
      return scopedResponder(url, opts);
    }, {
      includeUndated: true,
      locationHints: { always_allow: ['United States'] },
    }),
  ));
  const scopedLine = scopedErrors.find((e) => String(e).includes('offset-clamped at'));
  // The slice has to have run, or a fetch that never split would pass too.
  if (scopedSlices.includes('locationCountry=us')) {
    pass('workday.fetch() requests the location-scoped slice (locationCountry=us)');
  } else {
    fail(`location-scoped split never requested locationCountry=us; requested ${JSON.stringify([...new Set(scopedSlices)])}`);
  }
  if (scopedJobs.some((j) => String(j.title).startsWith('locationCountry=us job'))) {
    pass('workday.fetch() returns the postings read from the location-scoped slice');
  } else {
    fail('location-scoped split returned none of the slice\'s postings');
  }
  if (scopedLine) {
    pass('workday.fetch() prints the offset-clamped recovery line for the location-scoped split');
  } else {
    fail(`location-scoped split printed no "offset-clamped at" line; errors: ${JSON.stringify(scopedErrors)}`);
  }
  if (scopedJobs.workdayTruncated === undefined && !String(scopedLine ?? '').includes('(still incomplete)')) {
    pass('workday.fetch() does not call a location-scoped split incomplete for postings outside the configured locations');
  } else {
    fail(`location-scoped split: workdayTruncated=${scopedJobs.workdayTruncated}, line=${JSON.stringify(scopedLine)}`);
  }

  // `req` has one value for each posting: the smallest largest slice, but it covers almost nothing.
  const SLIVER = [
    { facetParameter: 'jobFamily', values: [{ id: 'a', count: 1500 }, { id: 'b', count: 1200 }] },
    { facetParameter: 'req', values: [{ id: 'r1', count: 1 }, { id: 'r2', count: 1 }, { id: 'r3', count: 1 }] },
  ];
  const sliverCalls = [];
  await captureConsoleErrors(() => workday.fetch(ENTRY, mkCtx(async (url, opts) => {
    const body = JSON.parse(opts.body);
    const key = sliceKey(body.appliedFacets);
    if (key !== '') sliverCalls.push(key);
    return coverageResponder(SLIVER, ['jobFamily=a', 'jobFamily=b'])(url, opts);
  }, { includeUndated: true })));
  if (sliverCalls.length > 0 && sliverCalls.every((k) => k.startsWith('jobFamily='))) {
    pass('workday.fetch() never splits on a facet covering under half the median facet coverage');
  } else {
    fail(`sliver-facet board split on ${JSON.stringify([...new Set(sliverCalls)])}, expected jobFamily slices only`);
  }

  // Skills counts a posting once for each skill. jobFamily adds up to `total`, so `total` is honest.
  const multiValuedCalls = [];
  await captureConsoleErrors(() => workday.fetch(ENTRY, mkCtx(async (_url, opts) => {
    const body = JSON.parse(opts.body);
    multiValuedCalls.push(sliceKey(body.appliedFacets));
    return {
      total: 60,
      facets: [
        { facetParameter: 'jobFamily', values: [{ id: 'a', count: 40 }, { id: 'b', count: 20 }] },
        { facetParameter: 'Skills', values: [{ id: 's1', count: 1500 }, { id: 's2', count: 1200 }] },
      ],
      jobPostings: postings('mv', body.offset, body.offset < 60 ? 20 : 0),
    };
  }, { includeUndated: true })));
  if (multiValuedCalls.every((k) => k === '')) {
    pass('workday.fetch() does not read a multi-valued facet as an offset clamp when another facet sums to the total');
  } else {
    fail(`multi-valued facet board issued faceted requests: ${JSON.stringify([...new Set(multiValuedCalls)])}`);
  }

  // The plain crawl already has every posting of the window.
  const earlyRootCalls = [];
  await captureConsoleErrors(() => workday.fetch(ENTRY, mkCtx(async (_url, opts) => {
    const body = JSON.parse(opts.body);
    earlyRootCalls.push(sliceKey(body.appliedFacets));
    const page = postings('er', body.offset);
    return {
      total: 2000,
      facets: [{ facetParameter: 'jobFamily', values: [{ id: 'a', count: 1500 }, { id: 'b', count: 1200 }] }],
      jobPostings: body.offset === 0 ? page : page.map((p) => ({ ...p, postedOn: 'Posted 20 Days Ago' })),
    };
  }, { includeUndated: true, sinceMs: Date.now() - 3 * 24 * 60 * 60 * 1000 })));
  if (earlyRootCalls.length === 2 && earlyRootCalls.every((k) => k === '')) {
    pass('workday.fetch() skips the facet split when the unfaceted crawl early-stopped past the --since window');
  } else {
    fail(`early-stopped clamped board issued ${JSON.stringify(earlyRootCalls)}, expected 2 unfaceted pages and no slice`);
  }

  const healthyCalls = [];
  await workday.fetch(ENTRY, mkCtx(async (_url, opts) => {
    const body = JSON.parse(opts.body);
    healthyCalls.push(sliceKey(body.appliedFacets));
    return {
      total: 30,
      facets: [{ facetParameter: 'jobFamily', values: [{ id: 'a', count: 20 }, { id: 'b', count: 10 }] }],
      jobPostings: postings('h', body.offset, body.offset === 0 ? 20 : 10),
    };
  }, { includeUndated: true }));
  if (healthyCalls.every((k) => k === '')) {
    pass('workday.fetch() never issues a faceted request for a tenant whose total is not clamped');
  } else {
    fail(`healthy tenant issued faceted requests: ${JSON.stringify(healthyCalls)}`);
  }

} catch (e) {
  fail(`workday facet-split fetch tests crashed: ${e.message}`);
}
