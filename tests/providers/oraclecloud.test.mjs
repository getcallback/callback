import { pass, fail, ROOT } from '../helpers.mjs';
import { join } from 'path';
import { pathToFileURL } from 'url';

console.log('\nProvider — oraclecloud');

try {
  const mod = await import(pathToFileURL(join(ROOT, 'engine/providers/oraclecloud.mjs')).href);
  const oc = mod.default;
  const { parseOracleResponse, resolveSite } = mod;

  // Compare the parsed hostname: a trusted host can hide in the path or userinfo of a hostile URL.
  const hostOf = (u) => { try { return new URL(u).hostname; } catch { return null; } };

  if (oc.id === 'oraclecloud') pass('oraclecloud.id is "oraclecloud"');
  else fail(`oraclecloud.id is ${JSON.stringify(oc.id)}`);

  const careers = 'https://jpmc.fa.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1002/jobs';
  const hit = oc.detect({ name: 'JPMC', careers_url: careers });
  if (hit && hostOf(hit.url) === 'jpmc.fa.oraclecloud.com'
      && new URL(hit.url).pathname === '/hcmRestApi/resources/latest/recruitingCEJobRequisitions'
      && hit.url.includes('findReqs;siteNumber=CX_1002')) {
    pass('oraclecloud.detect() derives the requisitions API URL with siteNumber from careers_url');
  } else {
    fail(`oraclecloud.detect(careers) returned ${JSON.stringify(hit)}`);
  }

  if (hit && hit.url.includes('finder=findReqs;siteNumber=CX_1002,') && !hit.url.includes('findReqs,siteNumber')) {
    pass('oraclecloud.detect() uses findReqs; (semicolon) finder grammar');
  } else {
    fail(`finder grammar wrong in ${JSON.stringify(hit?.url)}`);
  }

  const regionHit = oc.detect({ name: 'Oracle', careers_url: 'https://oracle.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1001/jobs' });
  if (regionHit && hostOf(regionHit.url) === 'oracle.fa.us2.oraclecloud.com') {
    pass('oraclecloud.detect() handles the <region> host variant (us2)');
  } else {
    fail(`region variant returned ${JSON.stringify(regionHit)}`);
  }

  const ocsHit = oc.detect({ name: 'X', careers_url: 'https://acme.fa.ocs.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/jobs' });
  if (ocsHit && hostOf(ocsHit.url) === 'acme.fa.ocs.oraclecloud.com') {
    pass('oraclecloud.detect() handles the .ocs. host variant');
  } else {
    fail(`ocs variant returned ${JSON.stringify(ocsHit)}`);
  }

  // Newer Oracle tenants sit on a numbered apex (oraclecloud<NN>.com).
  const numberedShapes = [
    ['plain', 'https://acme.fa.oraclecloud26.com/hcmUI/CandidateExperience/en/sites/CX_1/jobs', 'acme.fa.oraclecloud26.com'],
    ['<region>', 'https://acme.fa.us2.oraclecloud26.com/hcmUI/CandidateExperience/en/sites/CX_1/jobs', 'acme.fa.us2.oraclecloud26.com'],
    ['.ocs.', 'https://acme.fa.ocs.oraclecloud26.com/hcmUI/CandidateExperience/en/sites/CX_1/jobs', 'acme.fa.ocs.oraclecloud26.com'],
  ];
  const numberedBad = numberedShapes.filter(([, url, host]) => {
    const r = oc.detect({ name: 'X', careers_url: url });
    return !(r && hostOf(r.url) === host);
  });
  if (numberedBad.length === 0) {
    pass('oraclecloud.detect() handles the numbered apex (oraclecloud26.com) on all three host shapes');
  } else {
    fail(`numbered apex rejected for shape(s): ${numberedBad.map(([n]) => n).join(', ')}`);
  }

  // The apex pattern is an SSRF pin: a finite set, 1 to 99.
  const apexUrl = (apex) => `https://acme.fa.ocs.${apex}.com/hcmUI/CandidateExperience/en/sites/CX_1/jobs`;
  const acceptedApexes = ['oraclecloud', 'oraclecloud1', 'oraclecloud9', 'oraclecloud26', 'oraclecloud99'];
  const rejectedApexes = ['oraclecloud0', 'oraclecloud01', 'oraclecloud100', 'oraclecloud26x', 'oraclecloudabc'];
  const apexMisses = [
    ...acceptedApexes.filter((a) => oc.detect({ name: 'X', careers_url: apexUrl(a) }) === null),
    ...rejectedApexes.filter((a) => oc.detect({ name: 'X', careers_url: apexUrl(a) }) !== null),
  ];
  if (apexMisses.length === 0) {
    pass('oraclecloud host pin is a BOUNDED apex family (1-99 accepted; 0, 01, 100, suffixed → null)');
  } else {
    fail(`apex boundary wrong for: ${apexMisses.join(', ')}`);
  }

  if (oc.detect({ name: 'Spoof3', careers_url: 'https://x.fa.ocs.oraclecloud26.evil.example/hcmUI/CandidateExperience/en/sites/CX_1/jobs' }) === null) {
    pass('oraclecloud.detect() rejects a numbered apex used as a label of a hostile host');
  } else {
    fail('oraclecloud.detect() must reject oraclecloud26.<evil-domain>');
  }

  if (oc.detect({ name: 'Spoof4', careers_url: 'https://evil.example/x.fa.ocs.oraclecloud26.com/sites/CX_1/jobs' }) === null) {
    pass('oraclecloud.detect() rejects a numbered apex placed in the path');
  } else {
    fail('oraclecloud.detect() must reject a path-spoofed numbered apex');
  }

  if (oc.detect({ name: 'Spoof5', careers_url: 'https://acme.fa.ocs.oraclecloud26.com@evil.example/hcmUI/CandidateExperience/en/sites/CX_1/jobs' }) === null) {
    pass('oraclecloud.detect() rejects a numbered apex hidden in URL userinfo');
  } else {
    fail('oraclecloud.detect() must reject a userinfo-spoofed numbered apex');
  }

  if (oc.detect({ name: 'Spoof6', careers_url: 'https://acme.fa.ocs.oraclecloud26.net/hcmUI/CandidateExperience/en/sites/CX_1/jobs' }) === null) {
    pass('oraclecloud.detect() rejects the numbered apex on a non-.com TLD');
  } else {
    fail('oraclecloud.detect() must reject oraclecloud26.net');
  }

  if (oc.detect({ name: 'X', careers_url: 'http://acme.fa.ocs.oraclecloud26.com/hcmUI/CandidateExperience/en/sites/CX_1/jobs' }) === null) {
    pass('oraclecloud.detect() rejects a plaintext numbered-apex URL');
  } else {
    fail('oraclecloud.detect() must reject http:// on the numbered apex');
  }

  const noSite = oc.detect({ name: 'X', careers_url: 'https://acme.fa.oraclecloud.com/hcmUI/CandidateExperience/en/' });
  if (noSite && noSite.url.includes('siteNumber=CX_1,')) {
    pass('oraclecloud.detect() falls back to siteNumber CX_1');
  } else {
    fail(`default site returned ${JSON.stringify(noSite?.url)}`);
  }

  const override = oc.detect({ name: 'X', careers_url: careers, siteNumber: 'CX_2001' });
  if (override && override.url.includes('siteNumber=CX_2001,')) {
    pass('oraclecloud.detect() honors an explicit siteNumber override');
  } else {
    fail(`siteNumber override returned ${JSON.stringify(override?.url)}`);
  }

  const locId = oc.detect({ name: 'X', careers_url: careers, locationId: 300000000123456 });
  if (locId && locId.url.includes('locationId=300000000123456')) {
    pass('oraclecloud.detect() includes locationId when provided');
  } else {
    fail(`locationId override returned ${JSON.stringify(locId?.url)}`);
  }

  const apiPinned = oc.detect({
    name: 'Branded',
    careers_url: 'https://careers.branded.com',
    api: 'https://tenant.fa.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1005/jobs',
  });
  if (apiPinned && hostOf(apiPinned.url) === 'tenant.fa.oraclecloud.com' && apiPinned.url.includes('siteNumber=CX_1005')) {
    pass('oraclecloud.detect() honors api: over a branded careers_url');
  } else {
    fail(`api-pinned returned ${JSON.stringify(apiPinned)}`);
  }

  if (oc.detect({ name: 'X', careers_url: 'https://example.com/careers' }) === null) {
    pass('oraclecloud.detect() returns null for non-Oracle URLs');
  } else {
    fail('oraclecloud.detect() should return null for non-Oracle URLs');
  }

  if (oc.detect({ name: 'X' }) === null
      && oc.detect({ name: 'X', careers_url: null }) === null
      && oc.detect({ name: 'X', careers_url: { foo: 'bar' } }) === null) {
    pass('oraclecloud.detect() returns null for missing/null/non-string careers_url');
  } else {
    fail('oraclecloud.detect() should treat missing/null/non-string careers_url as no-match');
  }

  if (oc.detect({ name: 'Spoof', careers_url: 'https://x.fa.oraclecloud.com.evil.example/hcmUI/CandidateExperience/en/sites/CX_1/jobs' }) === null) {
    pass('oraclecloud.detect() rejects host-suffix spoofing');
  } else {
    fail('oraclecloud.detect() must reject host-suffix spoofing');
  }

  if (oc.detect({ name: 'Spoof2', careers_url: 'https://evil.example/x.fa.oraclecloud.com/sites/CX_1/jobs' }) === null) {
    pass('oraclecloud.detect() rejects path-spoofed URLs');
  } else {
    fail('oraclecloud.detect() must reject path-spoofed URLs');
  }

  if (oc.detect({ name: 'X', careers_url: 'http://jpmc.fa.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/jobs' }) === null) {
    pass('oraclecloud.detect() rejects non-HTTPS URLs');
  } else {
    fail('oraclecloud.detect() must reject non-HTTPS URLs');
  }

  const site = { host: 'jpmc.fa.oraclecloud.com', lang: 'en', siteNumber: 'CX_1002' };
  const sample = {
    items: [{
      TotalJobsCount: 2,
      requisitionList: [
        {
          Id: '210577366',
          Title: 'Client Service Associate',
          PrimaryLocation: 'Newark, DE, United States',
          PostedDate: '2026-07-15',
          WorkplaceTypeCode: 'ORA_ON_SITE',
          ShortDescriptionStr: 'Support the Private Bank &amp; clients',
        },
        {
          Id: '999',
          Title: 'Remote Engineer',
          WorkplaceTypeCode: 'ORA_REMOTE',
          workLocation: [{ TownOrCity: 'Austin', Region: 'TX', Country: 'United States' }],
          ExternalURL: 'https://jpmc.fa.oraclecloud.com/some/external/link',
        },
      ],
    }],
  };
  const jobs = parseOracleResponse(sample, site, 'JPMorgan Chase');
  if (jobs.length === 2) pass('parseOracleResponse extracts 2 jobs');
  else fail(`parseOracleResponse returned ${jobs.length} jobs`);

  if (jobs[0]?.url === 'https://jpmc.fa.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1002/job/210577366') {
    pass('parseOracleResponse builds the /sites/<site>/job/<Id> URL when ExternalURL is absent');
  } else {
    fail(`row 0 url = ${JSON.stringify(jobs[0]?.url)}`);
  }

  if (jobs[1]?.url === 'https://jpmc.fa.oraclecloud.com/some/external/link') {
    pass('parseOracleResponse prefers ExternalURL when present');
  } else {
    fail(`row 1 url = ${JSON.stringify(jobs[1]?.url)}`);
  }

  if (jobs[0]?.location === 'Newark, DE, United States') {
    pass('parseOracleResponse uses PrimaryLocation');
  } else {
    fail(`row 0 location = ${JSON.stringify(jobs[0]?.location)}`);
  }

  if (jobs[1]?.location === 'Austin, TX, United States · Remote') {
    pass('parseOracleResponse assembles location from workLocation + remote hint');
  } else {
    fail(`row 1 location = ${JSON.stringify(jobs[1]?.location)}`);
  }

  if (jobs[0]?.description === 'Support the Private Bank & clients') {
    pass('parseOracleResponse decodes HTML entities in the description');
  } else {
    fail(`row 0 description = ${JSON.stringify(jobs[0]?.description)}`);
  }

  if (typeof jobs[0]?.postedAt === 'number' && !Number.isNaN(jobs[0].postedAt)) {
    pass('parseOracleResponse parses PostedDate to an epoch number');
  } else {
    fail(`row 0 postedAt = ${JSON.stringify(jobs[0]?.postedAt)}`);
  }

  const dropped = parseOracleResponse(
    { items: [{ requisitionList: [{ Title: 'No Id No URL' }, { Id: '1', Title: 'Keep' }] }] },
    site, 'X',
  );
  if (dropped.length === 1 && dropped[0].title === 'Keep') {
    pass('parseOracleResponse drops rows with no resolvable URL');
  } else {
    fail(`expected 1 kept row, got ${JSON.stringify(dropped)}`);
  }

  const reqNum = parseOracleResponse(
    { items: [{ requisitionList: [{ RequisitionNumber: 'R-42', Title: 'Fallback' }] }] },
    site, 'X',
  );
  if (reqNum.length === 1 && reqNum[0].url.endsWith('/job/R-42')) {
    pass('parseOracleResponse falls back to RequisitionNumber for the URL');
  } else {
    fail(`RequisitionNumber fallback = ${JSON.stringify(reqNum[0]?.url)}`);
  }

  const safe = [null, {}, { items: null }, { items: [] }, { items: [{ requisitionList: 'nope' }] }, 'string'];
  if (safe.every((b) => parseOracleResponse(b, site, 'X').length === 0)) {
    pass('parseOracleResponse returns [] for null/{}/{items:null}/non-array (no crash)');
  } else {
    fail('parseOracleResponse should be empty-safe on malformed bodies');
  }

  // A requisition open in several places lists the others in secondaryLocations, each with a Name.
  const multiSample = {
    items: [{
      requisitionList: [
        {
          Id: '1001',
          Title: 'Machine Learning Engineer',
          PrimaryLocation: 'Sunnyvale, CA, United States',
          secondaryLocations: [
            { Name: 'San Francisco, CA, United States', CountryCode: 'US' },
            { Name: 'Seattle, WA, United States', CountryCode: 'US' },
            { Name: 'Sunnyvale, CA, United States', CountryCode: 'US' },
            { Name: ' ', CountryCode: 'US' },
            { CountryCode: 'US' },
            null,
          ],
        },
        {
          Id: '1002',
          Title: 'Operations Manager',
          PrimaryLocation: 'Paris, Ile-de-France, France',
          WorkplaceTypeCode: 'ORA_HYBRID',
          secondaryLocations: [{ Name: 'Madrid, Spain', CountryCode: 'ES' }],
        },
        { Id: '1003', Title: 'Client Associate', PrimaryLocation: 'Newark, DE, United States', secondaryLocations: [] },
        {
          Id: '1004',
          Title: 'Support Engineer',
          PrimaryLocation: 'Austin, TX, United States',
          secondaryLocations: [{ Name: 'Remote', CountryCode: 'US' }],
        },
      ],
    }],
  };
  const [multi, hybrid, single, workModel] = parseOracleResponse(multiSample, site, 'Acme');

  if (multi?.location === 'Sunnyvale, CA, United States · San Francisco, CA, United States · Seattle, WA, United States'
      && JSON.stringify(multi?.locations) === JSON.stringify(['Sunnyvale, CA, United States', 'San Francisco, CA, United States', 'Seattle, WA, United States'])) {
    pass('parseOracleResponse adds each secondary location once, after the primary one');
  } else {
    fail(`multi-location row = location: ${JSON.stringify(multi?.location)}, locations: ${JSON.stringify(multi?.locations)}`);
  }

  if (hybrid?.location === 'Paris, Ile-de-France, France · Madrid, Spain · Hybrid'
      && JSON.stringify(hybrid?.locations) === JSON.stringify(['Paris, Ile-de-France, France', 'Madrid, Spain'])) {
    pass('parseOracleResponse puts the work-model hint after every place and leaves it out of locations');
  } else {
    fail(`hybrid row = location: ${JSON.stringify(hybrid?.location)}, locations: ${JSON.stringify(hybrid?.locations)}`);
  }

  if (single?.location === 'Newark, DE, United States'
      && JSON.stringify(single?.locations) === JSON.stringify(['Newark, DE, United States'])) {
    pass('parseOracleResponse keeps the location of a requisition with no secondary locations');
  } else {
    fail(`single-location row = location: ${JSON.stringify(single?.location)}, locations: ${JSON.stringify(single?.locations)}`);
  }

  if (workModel?.location === 'Austin, TX, United States · Remote'
      && JSON.stringify(workModel?.locations) === JSON.stringify(['Austin, TX, United States'])) {
    pass('parseOracleResponse keeps a work-model-only secondary name out of locations');
  } else {
    fail(`work-model row = location: ${JSON.stringify(workModel?.location)}, locations: ${JSON.stringify(workModel?.locations)}`);
  }

  const { buildLocationFilter } = await import(pathToFileURL(join(ROOT, 'engine/scan.mjs')).href);
  if (buildLocationFilter({ allow: ['Seattle'] })(multi?.location, multi?.url, multi?.title)) {
    pass('location_filter allow: [Seattle] keeps a requisition whose secondary location is Seattle');
  } else {
    fail(`location_filter allow: [Seattle] rejected ${JSON.stringify(multi?.location)}`);
  }

  let capturedUrl = null;
  let capturedOpts = null;
  const okJobs = await oc.fetch(
    { name: 'JPMC', careers_url: careers, max_pages: 1 },
    {
      transport: 'http',
      fetchText: async () => { throw new Error('fetchText should not be called'); },
      fetchJson: async (url, opts) => {
        capturedUrl = url; capturedOpts = opts;
        return { items: [{ TotalJobsCount: 1, requisitionList: [{ Id: '5', Title: 'Solo' }] }], hasMore: false };
      },
    },
  );
  if (capturedOpts?.redirect === 'error') pass('oraclecloud.fetch() passes redirect:"error"');
  else fail(`fetch opts.redirect = ${JSON.stringify(capturedOpts?.redirect)}`);

  if (capturedOpts?.headers?.Accept === 'application/json') {
    pass('oraclecloud.fetch() asks for application/json');
  } else {
    fail(`fetch headers = ${JSON.stringify(capturedOpts?.headers)}`);
  }

  if (capturedUrl && hostOf(capturedUrl) === 'jpmc.fa.oraclecloud.com'
      && new URL(capturedUrl).pathname.startsWith('/hcmRestApi/')) {
    pass('oraclecloud.fetch() requests the trusted Oracle host');
  } else {
    fail(`fetch url = ${JSON.stringify(capturedUrl)}`);
  }

  if (okJobs.length === 1 && okJobs[0].title === 'Solo' && okJobs[0].url.endsWith('/job/5')) {
    pass('oraclecloud.fetch() normalizes to the Job shape');
  } else {
    fail(`fetch normalized = ${JSON.stringify(okJobs)}`);
  }

  // resolveSite already refuses other hosts, so the guard is reached through an entry it cannot derive.
  let fetchCalled = false;
  try {
    await oc.fetch(
      { name: 'BadCo', careers_url: 'https://example.com/careers' },
      { transport: 'http', fetchJson: async () => { fetchCalled = true; return {}; }, fetchText: async () => {} },
    );
    fail('oraclecloud.fetch() should throw for an undetectable entry');
  } catch (e) {
    if (/cannot derive API URL for BadCo/.test(e.message) && !fetchCalled) {
      pass('oraclecloud.fetch() throws "cannot derive API URL" before any fetch');
    } else {
      fail(`unexpected fetch error / fetchCalled=${fetchCalled}: ${e.message}`);
    }
  }

  let pageReqs = 0;
  const paged = await oc.fetch(
    { name: 'PagedCo', careers_url: careers },
    {
      transport: 'http',
      fetchText: async () => {},
      fetchJson: async (url) => {
        pageReqs++;
        const offset = parseInt(new URL(url).searchParams.get('offset') || '0', 10);
        if (offset === 0) {
          return { items: [{ TotalJobsCount: 450, requisitionList: Array.from({ length: 200 }, (_, i) => ({ Id: `A${i}`, Title: `Role ${i}` })) }], hasMore: true };
        }
        if (offset === 200) {
          return { items: [{ TotalJobsCount: 450, requisitionList: Array.from({ length: 200 }, (_, i) => ({ Id: `B${i}`, Title: `Role ${i}` })) }], hasMore: true };
        }
        return { items: [{ TotalJobsCount: 450, requisitionList: Array.from({ length: 50 }, (_, i) => ({ Id: `C${i}`, Title: `Role ${i}` })) }], hasMore: true };
      },
    },
  );
  if (pageReqs === 3 && paged.length === 450) {
    pass('oraclecloud.fetch() paginates by offset and aggregates (3 pages → 450)');
  } else {
    fail(`pagination: pageReqs=${pageReqs}, total=${paged.length} (expected 3 / 450)`);
  }

  // hasMore is false on every page at JPMorgan, so length and total drive the pages.
  let hasMoreReqs = 0;
  const keepGoing = await oc.fetch(
    { name: 'HasMoreCo', careers_url: careers },
    {
      transport: 'http',
      fetchText: async () => {},
      fetchJson: async (url) => {
        hasMoreReqs++;
        const offset = parseInt(new URL(url).searchParams.get('offset') || '0', 10);
        const len = offset === 0 ? 200 : 150;
        return { items: [{ TotalJobsCount: 350, requisitionList: Array.from({ length: len }, (_, i) => ({ Id: `H${offset}-${i}`, Title: `R${i}` })) }], hasMore: false };
      },
    },
  );
  if (hasMoreReqs === 2 && keepGoing.length === 350) {
    pass('oraclecloud.fetch() ignores unreliable hasMore:false and paginates by list length/total');
  } else {
    fail(`hasMore-ignored: reqs=${hasMoreReqs}, total=${keepGoing.length} (expected 2 / 350)`);
  }

  let attempts = 0;
  let slept = 0;
  const retried = await oc.fetch(
    { name: 'RetryCo', careers_url: careers, max_pages: 1 },
    {
      transport: 'http',
      sleep: async () => { slept++; },
      fetchText: async () => {},
      fetchJson: async () => {
        attempts++;
        if (attempts === 1) {
          const err = new Error('HTTP 503'); err.status = 503; throw err;
        }
        return { items: [{ TotalJobsCount: 1, requisitionList: [{ Id: '7', Title: 'Recovered' }] }], hasMore: false };
      },
    },
  );
  if (attempts === 2 && slept === 1 && retried.length === 1 && retried[0].title === 'Recovered') {
    pass('oraclecloud.fetch() retries a 503 and recovers (via injected ctx.sleep)');
  } else {
    fail(`retry: attempts=${attempts}, slept=${slept}, jobs=${JSON.stringify(retried)}`);
  }

  {
    const cut = await oc.fetch(
      { name: 'Capped', careers_url: careers, max_pages: 2 },
      {
        transport: 'http',
        sleep: async () => {},
        fetchText: async () => {},
        fetchJson: async (url) => {
          const offset = Number(new URL(url).searchParams.get('offset') || 0);
          return { items: [{ TotalJobsCount: 1000, requisitionList: Array.from({ length: 200 }, (_, i) => ({ Id: String(offset + i), Title: `R${offset + i}` })) }], hasMore: true };
        },
      },
    );
    cut.length === 400 && cut.truncated?.reason === 'page-cap' && cut.truncated?.fetched === 400 && cut.truncated?.total === 1000
      ? pass('oraclecloud.fetch() marks a max_pages-capped board with jobs.truncated (400 of 1000)')
      : fail(`oraclecloud page-cap flag: ${cut.length} jobs, truncated=${JSON.stringify(cut.truncated)}`);

    // ctx.maxPages is the probe of verify-portals, which must not report a partial board.
    let probeRequests = 0;
    const probe = await oc.fetch(
      { name: 'Probed', careers_url: careers, max_pages: 2 },
      {
        transport: 'http',
        maxPages: 1,
        sleep: async () => {},
        fetchText: async () => {},
        fetchJson: async (url) => {
          probeRequests++;
          const offset = Number(new URL(url).searchParams.get('offset') || 0);
          return { items: [{ TotalJobsCount: 1000, requisitionList: Array.from({ length: 200 }, (_, i) => ({ Id: String(offset + i), Title: `R${offset + i}` })) }], hasMore: true };
        },
      },
    );
    probeRequests === 1 && probe.length === 200 && !probe.truncated
      ? pass('oraclecloud.fetch() stops a ctx.maxPages liveness probe after one page, unflagged')
      : fail(`oraclecloud probe: ${probeRequests} requests, ${probe.length} jobs, truncated=${JSON.stringify(probe.truncated)}`);
  }

  // Oracle filters rows on the server, so a short page in the middle is not the end.
  const amexPages = [200, 199, 54];
  let amexRequests = 0;
  const amexJobs = await oc.fetch(
    { name: 'Amex', careers_url: careers, max_pages: 10 },
    {
      transport: 'http',
      sleep: async () => {},
      fetchText: async () => { throw new Error('fetchText should not be called'); },
      fetchJson: async (url) => {
        const offset = Number(new URL(url).searchParams.get('offset') || 0);
        const rows = amexPages[amexRequests] ?? 0;
        amexRequests++;
        return { items: [{ TotalJobsCount: 454, requisitionList: Array.from({ length: rows }, (_, i) => ({ Id: String(offset + i), Title: `Role ${offset + i}` })) }], hasMore: false };
      },
    },
  );
  if (amexJobs.length === 453 && amexRequests === 3) {
    pass('oraclecloud.fetch() walks past a short middle page while TotalJobsCount says more (453 rows, 3 requests)');
  } else {
    fail(`short-page walk: got ${amexJobs.length} jobs in ${amexRequests} requests, expected 453 in 3`);
  }

  let pastTotalRequests = 0;
  const pastTotal = await oc.fetch(
    { name: 'Exact', careers_url: careers, max_pages: 10 },
    {
      transport: 'http',
      sleep: async () => {},
      fetchText: async () => {},
      fetchJson: async (url) => {
        const offset = Number(new URL(url).searchParams.get('offset') || 0);
        pastTotalRequests++;
        return { items: [{ TotalJobsCount: 400, requisitionList: Array.from({ length: 200 }, (_, i) => ({ Id: String(offset + i), Title: `R${offset + i}` })) }], hasMore: false };
      },
    },
  );
  if (pastTotal.truncated) fail(`a board read to its total was flagged truncated: ${JSON.stringify(pastTotal.truncated)}`);
  else pass('oraclecloud.fetch() leaves a board read to its total unflagged');
  if (pastTotalRequests === 2 && pastTotal.length === 400) {
    pass('oraclecloud.fetch() stops once offset+PAGE_SIZE reaches the reported total');
  } else {
    fail(`past-total stop: ${pastTotalRequests} requests, ${pastTotal.length} jobs, expected 2 and 400`);
  }

  // With no total, a short page is the only sign of the end.
  let noTotalRequests = 0;
  const noTotal = await oc.fetch(
    { name: 'NoTotal', careers_url: careers, max_pages: 10 },
    {
      transport: 'http',
      sleep: async () => {},
      fetchText: async () => {},
      fetchJson: async (url) => {
        const offset = Number(new URL(url).searchParams.get('offset') || 0);
        const rows = noTotalRequests === 0 ? 200 : 12;
        noTotalRequests++;
        return { items: [{ requisitionList: Array.from({ length: rows }, (_, i) => ({ Id: String(offset + i), Title: `N${offset + i}` })) }], hasMore: false };
      },
    },
  );
  if (noTotalRequests === 2 && noTotal.length === 212) {
    pass('oraclecloud.fetch() still stops on a short page when the tenant reports no total');
  } else {
    fail(`no-total stop: ${noTotalRequests} requests, ${noTotal.length} jobs, expected 2 and 212`);
  }

  // A stale total must not drive the loop to max_pages.
  let emptyRequests = 0;
  const emptyStop = await oc.fetch(
    { name: 'StaleTotal', careers_url: careers, max_pages: 10 },
    {
      transport: 'http',
      sleep: async () => {},
      fetchText: async () => {},
      fetchJson: async (url) => {
        const offset = Number(new URL(url).searchParams.get('offset') || 0);
        const rows = emptyRequests === 0 ? 200 : 0;
        emptyRequests++;
        return { items: [{ TotalJobsCount: 9999, requisitionList: Array.from({ length: rows }, (_, i) => ({ Id: String(offset + i), Title: `S${offset + i}` })) }], hasMore: false };
      },
    },
  );
  if (emptyRequests === 2 && emptyStop.length === 200) {
    pass('oraclecloud.fetch() stops on an empty page even when the reported total is stale');
  } else {
    fail(`empty-page stop: ${emptyRequests} requests, ${emptyStop.length} jobs, expected 2 and 200`);
  }
  const pagedCtx = (total, counter) => ({
    transport: 'http',
    sleep: async () => {},
    fetchText: async () => {},
    fetchJson: async (url) => {
      const offset = Number(new URL(url).searchParams.get('offset') || 0);
      counter.n++;
      const rows = Math.max(0, Math.min(200, total - offset));
      return { items: [{ TotalJobsCount: total, requisitionList: Array.from({ length: rows }, (_, i) => ({ Id: String(offset + i), Title: `J${offset + i}` })) }], hasMore: false };
    },
  });
  const captureWarn = async (fn) => {
    const lines = [];
    const orig = console.error;
    console.error = (...a) => { lines.push(a.join(' ')); };
    try { return { result: await fn(), lines }; } finally { console.error = orig; }
  };

  const brokenPages = pagedCtx(500, { n: 0 });
  const broken = await captureWarn(() => oc.fetch({ name: 'Broken', careers_url: careers }, {
    ...brokenPages,
    fetchJson: async (url) => { if (new URL(url).searchParams.get('offset') === '400' || /offset=400/.test(url)) throw Object.assign(new Error('HTTP 404'), { status: 404 }); return brokenPages.fetchJson(url); },
  }));
  if (broken.result.length === 400 && broken.result.truncated?.reason === 'fetch-error') pass('oraclecloud.fetch() keeps the pages read when a later page fails, and marks the board partial');
  else fail(`later page failure: ${broken.result.length} jobs, ${JSON.stringify(broken.result.truncated)}`);

  const defCount = { n: 0 };
  const def = await captureWarn(() => oc.fetch({ name: 'JPMC', careers_url: careers }, pagedCtx(7118, defCount)));
  if (def.result.length === 7118 && defCount.n === 36 && def.lines.length === 0 && !def.result.truncated) {
    pass('oraclecloud.fetch() with no max_pages follows the reported total past 25 pages (7118 in 36), silently');
  } else {
    fail(`default with total: ${def.result.length} jobs in ${defCount.n} requests, warnings ${JSON.stringify(def.lines)}`);
  }

  const expCount = { n: 0 };
  const exp = await captureWarn(() => oc.fetch({ name: 'JPMC', careers_url: careers, max_pages: 25 }, pagedCtx(7118, expCount)));
  if (exp.result.length === 5000 && expCount.n === 25 && exp.lines.length === 1 && exp.lines[0].includes('JPMC')
      && exp.lines[0].includes('max_pages=25') && exp.lines[0].includes('5000 of 7118') && exp.lines[0].includes('raise max_pages')
      && exp.result.oraclecloudTruncated === true) {
    pass('oraclecloud.fetch() keeps an explicit max_pages, warns (entry, max_pages, N of M, how to raise) and tags the cut');
  } else {
    fail(`explicit cap: ${exp.result.length} jobs in ${expCount.n} requests, warnings ${JSON.stringify(exp.lines)}`);
  }

  const bigCount = { n: 0 };
  const big = await captureWarn(() => oc.fetch({ name: 'Huge', careers_url: careers }, pagedCtx(50000, bigCount)));
  if (bigCount.n === mod.HARD_MAX_PAGES && big.result.length === mod.HARD_MAX_PAGES * 200
      && big.lines.length === 1 && big.lines[0].includes('ceiling') && big.lines[0].includes(`of 50000`)
      && big.result.truncated?.reason === 'page-cap' && big.result.truncated?.total === 50000) {
    pass('oraclecloud.fetch() with no max_pages stops at HARD_MAX_PAGES on a huge board and reports the truncation');
  } else {
    fail(`auto-raise ceiling: ${bigCount.n} requests, ${big.result.length} jobs, warnings ${JSON.stringify(big.lines)}, truncated ${JSON.stringify(big.result.truncated)}`);
  }

  const ntdCount = { n: 0 };
  const ntd = await captureWarn(() => oc.fetch({ name: 'NoTotalDefault', careers_url: careers }, {
    transport: 'http', sleep: async () => {}, fetchText: async () => {},
    fetchJson: async (url) => {
      const offset = Number(new URL(url).searchParams.get('offset') || 0);
      ntdCount.n++;
      return { items: [{ requisitionList: Array.from({ length: 200 }, (_, i) => ({ Id: String(offset + i), Title: `T${offset + i}` })) }] };
    },
  }));
  if (ntdCount.n === 25 && ntd.result.length === 5000 && ntd.lines.length === 1 && ntd.lines[0].includes('total unknown')) {
    pass('oraclecloud.fetch() keeps the 25-page default when the tenant reports no total');
  } else {
    fail(`no-total default: ${ntdCount.n} requests, ${ntd.result.length} jobs, ${JSON.stringify(ntd.lines)}`);
  }

  const optCount = { n: 0 };
  const opt = await captureWarn(() => oc.fetch({ name: 'JPMC', careers_url: careers, max_pages: 40 }, pagedCtx(7118, optCount)));
  if (opt.result.length === 7118 && optCount.n === 36 && opt.lines.length === 0 && !opt.result.oraclecloudTruncated) {
    pass('oraclecloud.fetch() max_pages above the old 25-page ceiling reads the whole board, with no warning');
  } else {
    fail(`opt-in cap: ${opt.result.length} jobs in ${optCount.n} requests, warnings ${JSON.stringify(opt.lines)}`);
  }

  const ceilCount = { n: 0 };
  const ceil = await captureWarn(() => oc.fetch({ name: 'Huge', careers_url: careers, max_pages: 100000 }, pagedCtx(50000, ceilCount)));
  if (ceilCount.n === mod.HARD_MAX_PAGES && ceil.result.length === mod.HARD_MAX_PAGES * 200
      && ceil.lines.length === 1 && ceil.lines[0].includes('ceiling')) {
    pass('oraclecloud.fetch() clamps max_pages to HARD_MAX_PAGES and says the ceiling was hit');
  } else {
    fail(`ceiling: ${ceilCount.n} requests, ${ceil.result.length} jobs, warnings ${JSON.stringify(ceil.lines)}`);
  }

  const fitCount = { n: 0 };
  const fit = await captureWarn(() => oc.fetch({ name: 'Fit', careers_url: careers, max_pages: 2 }, pagedCtx(400, fitCount)));
  if (fit.result.length === 400 && fit.lines.length === 0) pass('oraclecloud.fetch() is silent when the cap equals the board exactly');
  else fail(`exact fit warned or short: ${fit.result.length}, ${JSON.stringify(fit.lines)}`);

  const shortCount = { n: 0 };
  const shortFit = await captureWarn(() => oc.fetch({ name: 'ShortFit', careers_url: careers, max_pages: 2 }, pagedCtx(399, shortCount)));
  if (shortFit.result.length === 399 && shortCount.n === 2 && shortFit.lines.length === 0 && !shortFit.result.truncated) {
    pass('oraclecloud.fetch() is silent when a short last page coincides with the cap (399 of 399)');
  } else {
    fail(`short page at cap: ${shortFit.result.length} jobs, ${shortCount.n} requests, ${JSON.stringify(shortFit.lines)}`);
  }

  const nt = await captureWarn(() => oc.fetch({ name: 'NoTotalCap', careers_url: careers, max_pages: 2 }, {
    transport: 'http', sleep: async () => {}, fetchText: async () => {},
    fetchJson: async (url) => {
      const offset = Number(new URL(url).searchParams.get('offset') || 0);
      return { items: [{ requisitionList: Array.from({ length: 200 }, (_, i) => ({ Id: String(offset + i), Title: `T${offset + i}` })) }] };
    },
  }));
  if (nt.result.length === 400 && nt.lines.length === 1 && nt.lines[0].includes('total unknown')) {
    pass('oraclecloud.fetch() warns at the cap when the tenant reports no total');
  } else {
    fail(`no-total cap: ${nt.result.length} jobs, ${JSON.stringify(nt.lines)}`);
  }

  const probeCount = { n: 0 };
  const probeRun = await captureWarn(() => oc.fetch({ name: 'Probe', careers_url: careers }, { ...pagedCtx(7118, probeCount), maxPages: 1 }));
  if (probeCount.n === 1 && probeRun.result.length === 200 && probeRun.lines.length === 0 && !probeRun.result.oraclecloudTruncated) {
    pass('oraclecloud.fetch() honours ctx.maxPages (health probe) and stays silent about that stop');
  } else {
    fail(`probe cap: ${probeCount.n} requests, ${probeRun.result.length} jobs, warnings ${JSON.stringify(probeRun.lines)}`);
  }

  const eqCount = { n: 0 };
  const eq = await captureWarn(() => oc.fetch({ name: 'Eq', careers_url: careers, max_pages: 1 }, { ...pagedCtx(7118, eqCount), maxPages: 1 }));
  if (eqCount.n === 1 && eq.lines.length === 0 && !eq.result.oraclecloudTruncated) {
    pass('oraclecloud.fetch() is silent when max_pages equals the probe cap');
  } else {
    fail(`equal caps warned: ${JSON.stringify(eq.lines)}`);
  }

  {
    const dell = {
      name: 'Dell',
      api: 'https://enterpriseplatform.dell.com/hcmUI/CandidateExperience/en/sites/CX_1001/jobs',
      oracle_host: 'EnterprisePlatform.dell.com',
    };
    const site = resolveSite(dell);
    site?.host === 'enterpriseplatform.dell.com' && site?.siteNumber === 'CX_1001'
      ? pass('oraclecloud resolves a branded host named by oracle_host')
      : fail(`oracle_host resolve: ${JSON.stringify(site)}`);

    oc.detect(dell)?.url?.startsWith('https://enterpriseplatform.dell.com/hcmRestApi/')
      && oc.detect({ name: 'Dell', api: dell.api }) === null
      ? pass('oraclecloud.detect() claims a branded host only when oracle_host names it')
      : fail(`oracle_host detect: ${JSON.stringify(oc.detect(dell))}`);

    resolveSite({ name: 'Dell', api: dell.api }) === null
      ? pass('oraclecloud still refuses a branded host without oracle_host')
      : fail('branded host accepted without oracle_host');

    resolveSite({ ...dell, oracle_host: 'other.dell.com' }) === null
      ? pass('oraclecloud trusts only the exact oracle_host, not a sibling host')
      : fail('oracle_host matched a different host');

    resolveSite({ ...dell, oracle_host: '*.dell.com' }) === null
      && resolveSite({ ...dell, oracle_host: 'https://enterpriseplatform.dell.com' }) === null
      ? pass('oraclecloud rejects an oracle_host that is not one bare hostname')
      : fail('malformed oracle_host accepted');

    const calls = [];
    const jobs = await oc.fetch(dell, {
      fetchJson: async (url) => {
        calls.push(url);
        return { items: [{ TotalJobsCount: 1, requisitionList: [{ Id: '1', Title: 'Corporate Strategy Manager', PrimaryLocation: 'Round Rock, TX' }] }] };
      },
    });
    jobs.length === 1 && calls.every((u) => hostOf(u) === 'enterpriseplatform.dell.com')
      ? pass('oraclecloud fetches only from the pinned branded host')
      : fail(`branded fetch: ${jobs.length} jobs, hosts=${calls.map(hostOf).join(',')}`);
  }

} catch (e) {
  fail(`oraclecloud provider tests crashed: ${e.message}`);
}
