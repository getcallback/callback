import { pass, fail, ROOT } from '../helpers.mjs';
import { join } from 'path';
import { pathToFileURL } from 'url';

console.log('\nProvider — gem');

try {
  const gemModule = await import(pathToFileURL(join(ROOT, 'engine/providers/gem.mjs')).href);
  const gem = gemModule.default;
  const { parseRestResponse } = gemModule;

  if (gem.id === 'gem') pass('gem.id is "gem"');
  else fail(`gem.id is ${JSON.stringify(gem.id)}`);

  const hit = gem.detect({ name: 'Retool', careers_url: 'https://jobs.gem.com/retool' });
  if (hit && hit.url === 'https://jobs.gem.com/api/public/graphql/batch?board=retool') {
    pass('gem.detect() resolves jobs.gem.com/<boardId> to a hit (exact URL, not substring)');
  } else {
    fail(`gem.detect() returned ${JSON.stringify(hit)}`);
  }

  if (gem.detect({ name: 'X', careers_url: 'https://example.com/careers' }) === null) {
    pass('gem.detect() returns null for a non-gem careers_url');
  } else {
    fail('gem.detect() should return null for non-gem URLs');
  }

  if (gem.detect({ name: 'X' }) === null
      && gem.detect({ name: 'X', careers_url: null }) === null
      && gem.detect({ name: 'X', careers_url: 42 }) === null) {
    pass('gem.detect() returns null for missing / null / non-string careers_url');
  } else {
    fail('gem.detect() should return null when careers_url is absent or non-string');
  }

  const restHit = gem.detect({
    name: 'Gem REST',
    api: 'https://api.gem.com/job_board/v0/example-company/job_posts/',
  });
  if (restHit?.url === 'https://api.gem.com/job_board/v0/example-company/job_posts/') {
    pass('gem.detect() accepts an explicitly pinned documented REST Job Board URL');
  } else {
    fail(`gem.detect() REST URL = ${JSON.stringify(restHit)}`);
  }
  if (gem.detect({ name: 'Spoof', api: 'https://evil.example/job_board/v0/acme/job_posts/' }) === null
      && gem.detect({ name: 'Wrong path', api: 'https://api.gem.com/v0/acme/jobs' }) === null) {
    pass('gem.detect() rejects REST URLs with an untrusted host or path');
  } else {
    fail('gem.detect() must reject untrusted REST URLs');
  }
  const restRows = parseRestResponse([
    {
      title: 'Instructional Designer',
      absolute_url: 'https://jobs.gem.com/example-company/123',
      location: { name: 'Toronto, Canada' },
      first_published_at: '2026-09-01T10:00:00Z',
      content_plain: 'Design learning experiences & enable teams.',
      requisition_id: 'REQ-123',
    },
    { title: 'Bad URL', absolute_url: 'https://evil.example/jobs/2' },
    { title: '', absolute_url: 'https://jobs.gem.com/example-company/3' },
  ], 'Gem REST');
  if (restRows.length === 1
      && restRows[0].title === 'Instructional Designer'
      && restRows[0].location === 'Toronto, Canada'
      && restRows[0].description === 'Design learning experiences & enable teams.'
      && restRows[0].postedAt === Date.parse('2026-09-01T10:00:00Z')) {
    pass('parseRestResponse() normalizes title, canonical jobs.gem.com URL, location, description, and publication date');
  } else {
    fail(`parseRestResponse() = ${JSON.stringify(restRows)}`);
  }

  // Only `/{vanity_path}/{id}` is a posting: not /login, not a longer path.
  const offPathRows = parseRestResponse([
    { title: 'Not a job (one segment)', absolute_url: 'https://jobs.gem.com/login' },
    { title: 'Not a job (three segments)', absolute_url: 'https://jobs.gem.com/example-company/456/apply' },
    { title: 'Real job', absolute_url: 'https://jobs.gem.com/example-company/456' },
  ], 'Gem REST');
  if (offPathRows.length === 1 && offPathRows[0].title === 'Real job') {
    pass('parseRestResponse() rejects jobs.gem.com URLs off the canonical /{vanity_path}/{id} posting path');
  } else {
    fail(`parseRestResponse() off-path = ${JSON.stringify(offPathRows)}`);
  }

  // Canonical ids are not always numeric.
  const opaqueIdRows = parseRestResponse([
    { title: 'Opaque ID Role', absolute_url: 'https://jobs.gem.com/example-company/aBc-123_XYZ' },
  ], 'Gem REST');
  if (opaqueIdRows.length === 1 && opaqueIdRows[0].title === 'Opaque ID Role') {
    pass('parseRestResponse() accepts a canonical posting URL with an opaque, nonnumeric id');
  } else {
    fail(`parseRestResponse() opaque id = ${JSON.stringify(opaqueIdRows)}`);
  }

  const wrappedRows = parseRestResponse({
    job_posts: [{ title: 'Wrapped Role', absolute_url: 'https://jobs.gem.com/example-company/789' }],
  }, 'Gem REST');
  if (wrappedRows.length === 1 && wrappedRows[0].title === 'Wrapped Role') {
    pass('parseRestResponse() reads the job_posts-wrapped envelope shape');
  } else {
    fail(`parseRestResponse() wrapped = ${JSON.stringify(wrappedRows)}`);
  }

  let emptyEnvelopesOk = true;
  for (const body of [[], {}, null, undefined]) {
    const rows = parseRestResponse(body, 'Gem REST');
    if (!Array.isArray(rows) || rows.length !== 0) {
      emptyEnvelopesOk = false;
      fail(`parseRestResponse(${JSON.stringify(body)}) = ${JSON.stringify(rows)}, expected []`);
      break;
    }
  }
  if (emptyEnvelopesOk) pass('parseRestResponse() returns [] for empty/contentless envelopes ([], {}, null, undefined)');

  // Read as zero jobs, a changed response would look like an empty board.
  try {
    parseRestResponse({ error: 'rate limited' }, 'Gem REST');
    fail('parseRestResponse() should throw for an unsupported nonempty envelope shape');
  } catch (e) {
    if (/unsupported REST response envelope/.test(e.message)) {
      pass('parseRestResponse() throws a descriptive error for an unsupported nonempty envelope shape');
    } else {
      fail(`parseRestResponse() unsupported-envelope error = ${e.message}`);
    }
  }

  // Entities are decoded before tags are stripped, or a double-encoded tag survives as markup.
  const restContentFallbackRows = parseRestResponse([{
    title: 'Content Fallback Role',
    absolute_url: 'https://jobs.gem.com/example-company/999',
    content: '<p>Own &amp; ship the roadmap.</p> Escaped: &lt;strong&gt;Role&lt;/strong&gt;',
  }], 'Gem REST');
  if (restContentFallbackRows[0]?.description === 'Own & ship the roadmap. Escaped: Role') {
    pass('parseRestResponse() falls back to content, decoding entities before stripping tags');
  } else {
    fail(`parseRestResponse() content fallback description = ${JSON.stringify(restContentFallbackRows[0]?.description)}`);
  }

  // An escaped "<" in prose is not a tag: stripping it would delete the rest, visa wording included.
  const escapedLtRows = parseRestResponse([{
    title: 'Escaped Lt Role',
    absolute_url: 'https://jobs.gem.com/example-company/998',
    content: '<p>Base pay &lt;$180k, and we sponsor H-1B visas for this role.</p>',
  }], 'Gem REST');
  if (escapedLtRows[0]?.description === 'Base pay <$180k, and we sponsor H-1B visas for this role.') {
    pass('parseRestResponse() keeps prose after an escaped "<" instead of stripping it as a tag');
  } else {
    fail(`parseRestResponse() escaped-< description = ${JSON.stringify(escapedLtRows[0]?.description)}`);
  }

  let restUrl = null;
  let restOptions = null;
  const fetchedRest = await gem.fetch(
    { name: 'Gem REST', api: 'https://api.gem.com/job_board/v0/example-company/job_posts/' },
    { fetchJson: async (url, opts) => { restUrl = url; restOptions = opts; return [{ title: 'Role', absolute_url: 'https://jobs.gem.com/example-company/1' }]; } },
  );
  if (restUrl === 'https://api.gem.com/job_board/v0/example-company/job_posts/'
      && restOptions?.redirect === 'error' && fetchedRest.length === 1) {
    pass('gem.fetch() reads the pinned REST endpoint with redirect:"error" and makes one request');
  } else {
    fail(`gem.fetch() REST url=${JSON.stringify(restUrl)} opts=${JSON.stringify(restOptions)} rows=${JSON.stringify(fetchedRest)}`);
  }

  // The parsed hostname is compared: a substring match would take these.
  if (gem.detect({ name: 'Path spoof', careers_url: 'https://evil.example/jobs.gem.com/retool' }) === null
      && gem.detect({ name: 'Query spoof', careers_url: 'https://evil.example/careers?x=jobs.gem.com/retool' }) === null
      && gem.detect({ name: 'Suffix spoof', careers_url: 'https://jobs.gem.com.evil.example/retool' }) === null) {
    pass('gem.detect() rejects path-, query-, and suffix-spoofed hosts');
  } else {
    fail('gem.detect() must reject path/query/suffix-spoofed hosts');
  }

  const listResponse = [{
    data: {
      oatsExternalJobPostings: {
        jobPostings: [
          {
            id: 'T2F0c0pvYlBvc3Q6MQ==',
            extId: '1001',
            title: 'AI Engineer',
            locations: [
              { name: 'San Francisco', isRemote: false },
              { isRemote: true },
            ],
            job: { department: { name: 'Engineering' }, locationType: 'HYBRID', employmentType: 'FULL_TIME' },
          },
          {
            // No title: still kept when the extId is present.
            id: 'T2F0c0pvYlBvc3Q6Mg==',
            extId: '',
            title: 'Should be dropped (no extId)',
          },
        ],
      },
    },
  }];
  const detailResponse = [
    {
      data: {
        oatsExternalJobPosting: {
          extId: '1001',
          firstPublishedTsSec: 1700000000,
          descriptionHtml: '<p>Build &amp; ship <strong>AI</strong> tools.</p><ul><li>Own the roadmap</li></ul>',
        },
      },
    },
  ];

  const calls = [];
  const fetched = await gem.fetch(
    { name: 'Retool', careers_url: 'https://jobs.gem.com/retool' },
    {
      fetchJson: async (url, opts) => {
        calls.push({ url, opts });
        return calls.length === 1 ? listResponse : detailResponse;
      },
    },
  );

  if (calls.length === 2 && calls[0].url === calls[1].url && calls[0].url === 'https://jobs.gem.com/api/public/graphql/batch') {
    pass('gem.fetch() makes exactly 2 calls, both to the batch endpoint (list, then one batched detail POST)');
  } else {
    fail(`gem.fetch() calls = ${JSON.stringify(calls.map(c => c.url))}`);
  }

  if (calls[0].opts?.redirect === 'error' && calls[1].opts?.redirect === 'error') {
    pass('gem.fetch() passes redirect:"error" (SSRF guard) on both calls');
  } else {
    fail(`gem.fetch() opts = ${JSON.stringify(calls.map(c => c.opts?.redirect))}`);
  }

  const listBody = JSON.parse(calls[0].opts.body);
  if (Array.isArray(listBody) && listBody.length === 1 && listBody[0].operationName === 'JobBoardList' && listBody[0].variables.boardId === 'retool') {
    pass('gem.fetch() call 1 sends a single JobBoardList operation with boardId from careers_url');
  } else {
    fail(`gem.fetch() call 1 body = ${calls[0].opts.body}`);
  }

  const detailBody = JSON.parse(calls[1].opts.body);
  if (Array.isArray(detailBody) && detailBody.length === 1 && detailBody[0].operationName === 'ExternalJobPostingQuery'
      && detailBody[0].variables.boardId === 'retool' && detailBody[0].variables.extId === '1001') {
    pass('gem.fetch() call 2 batches one ExternalJobPostingQuery op per valid posting (one op for the one valid extId)');
  } else {
    fail(`gem.fetch() call 2 body = ${calls[1].opts.body}`);
  }

  if (fetched.length === 1) pass('gem.fetch() drops postings with no extId, keeps the valid one');
  else fail(`gem.fetch() returned ${fetched.length} rows (expected 1)`);

  if (fetched[0]?.title === 'AI Engineer'
      && fetched[0]?.url === 'https://jobs.gem.com/retool/1001'
      && fetched[0]?.company === 'Retool')
    pass('gem.fetch() maps title/extId-based url/entry.name');
  else fail(`gem.fetch() row 0 = ${JSON.stringify(fetched[0])}`);

  if (fetched[0]?.location === 'San Francisco · Remote')
    pass('gem.fetch() folds location name + isRemote flag, " · "-joined');
  else fail(`gem.fetch() row 0 location = ${JSON.stringify(fetched[0]?.location)}`);

  // Expected country names come from the helper: CLDR spellings differ between Node versions.
  const { countryNameFromIso } = await import(pathToFileURL(join(ROOT, 'engine/providers/_country.mjs')).href);
  const uk = countryNameFromIso('GBR');
  const us = countryNameFromIso('USA');
  let isoCall = 0;
  const isoFetched = await gem.fetch(
    { name: 'Retool', careers_url: 'https://jobs.gem.com/retool' },
    {
      fetchJson: async () => (++isoCall === 1 ? [{
        data: {
          oatsExternalJobPostings: {
            jobPostings: [
              {
                extId: '2001',
                title: 'Platform Engineer',
                locations: [
                  { name: 'London', city: 'London', isoCountry: 'GBR', isRemote: false },
                  { name: 'Remote, US', isoCountry: 'USA', isRemote: true },
                  { name: `Berlin, ${countryNameFromIso('DEU')}`, isoCountry: 'DEU', isRemote: false },
                  { name: 'Somewhere', isoCountry: 'XXX', isRemote: false },
                ],
              },
            ],
          },
        },
      }] : []),
    },
  );
  const expectedIso = [`London, ${uk}`, `Remote, US, ${us} · Remote`, `Berlin, ${countryNameFromIso('DEU')}`, 'Somewhere'].join(' · ');
  if (uk && us && isoFetched[0]?.location === expectedIso)
    pass('gem.fetch() appends the isoCountry name unless the location already names it; unknown codes add nothing');
  else fail(`gem.fetch() isoCountry location = ${JSON.stringify(isoFetched[0]?.location)}, expected ${JSON.stringify(expectedIso)}`);

  if (fetched[0]?.postedAt === 1700000000 * 1000)
    pass('gem.fetch() converts firstPublishedTsSec (unix seconds) to postedAt (epoch ms)');
  else fail(`gem.fetch() row 0 postedAt = ${JSON.stringify(fetched[0]?.postedAt)} (expected ${1700000000 * 1000})`);

  if (calls[1].opts.body.includes('descriptionHtml'))
    pass('gem.fetch() requests descriptionHtml in the batched detail query');
  else fail(`gem.fetch() detail query body missing descriptionHtml: ${calls[1].opts.body}`);

  if (fetched[0]?.description === 'Build & ship AI tools. Own the roadmap')
    pass('gem.fetch() strips tags and decodes entities from descriptionHtml into job.description');
  else fail(`gem.fetch() row 0 description = ${JSON.stringify(fetched[0]?.description)}`);

  // Only a list that is there and empty is an empty board.
  const brokenCases = [null, {}, [], [{}], [{ data: null }], [{ data: { oatsExternalJobPostings: null } }]];
  let brokenOk = true;
  for (const body of brokenCases) {
    let requestCount = 0;
    const out = await gem.fetch(
      { name: 'Retool', careers_url: 'https://jobs.gem.com/retool' },
      { fetchJson: async () => { requestCount++; return body; } },
    ).catch((err) => err.message);
    if (!/unexpected response for Retool — expected jobPostings\[\]/.test(out) || requestCount !== 1) {
      brokenOk = false;
      fail(`gem.fetch() body=${JSON.stringify(body)} → ${JSON.stringify(out)}, requests=${requestCount}`);
      break;
    }
  }
  if (brokenOk) pass('gem.fetch() throws for an answer without a list of postings, which is not an empty board');

  let detailAttempted = false;
  const degraded = await gem.fetch(
    { name: 'Retool', careers_url: 'https://jobs.gem.com/retool' },
    {
      fetchJson: async (url, opts) => {
        if (!detailAttempted) { detailAttempted = true; return listResponse; }
        throw new Error('HTTP 500');
      },
    },
  );
  if (degraded.length === 1 && degraded[0].postedAt === undefined && degraded[0].description === '') {
    pass('gem.fetch() degrades gracefully when the detail batch throws: postings still returned, postedAt/description omitted');
  } else {
    fail(`gem.fetch() degraded = ${JSON.stringify(degraded)}`);
  }

  const noMatch = await gem.fetch(
    { name: 'Retool', careers_url: 'https://jobs.gem.com/retool' },
    {
      fetchJson: async (url, opts) => {
        const body = JSON.parse(opts.body);
        return body[0].operationName === 'JobBoardList' ? listResponse : 'not an array';
      },
    },
  );
  if (noMatch.length === 1 && noMatch[0].postedAt === undefined) {
    pass('gem.fetch() tolerates a non-array detail response: postedAt stays undefined, no crash');
  } else {
    fail(`gem.fetch() noMatch = ${JSON.stringify(noMatch)}`);
  }

  const multiListResponse = [{
    data: {
      oatsExternalJobPostings: {
        jobPostings: [
          { extId: 'a', title: 'Role A', locations: [] },
          { extId: 'b', title: 'Role B', locations: [] },
        ],
      },
    },
  }];
  const multiDetailResponse = [
    // Out of order on purpose: matched by extId, not by position.
    { data: { oatsExternalJobPosting: { extId: 'b', firstPublishedTsSec: 2000000000 } } },
    { data: { oatsExternalJobPosting: { extId: 'a', firstPublishedTsSec: 1000000000 } } },
  ];
  let multiCallCount = 0;
  const multi = await gem.fetch(
    { name: 'Retool', careers_url: 'https://jobs.gem.com/retool' },
    { fetchJson: async () => { multiCallCount++; return multiCallCount === 1 ? multiListResponse : multiDetailResponse; } },
  );
  const rowA = multi.find(r => r.url.endsWith('/a'));
  const rowB = multi.find(r => r.url.endsWith('/b'));
  if (rowA?.postedAt === 1000000000 * 1000 && rowB?.postedAt === 2000000000 * 1000) {
    pass('gem.fetch() matches detail results back to postings by extId, not response position');
  } else {
    fail(`gem.fetch() multi = ${JSON.stringify(multi)}`);
  }

  let underiveFetchCalled = false;
  try {
    await gem.fetch(
      { name: 'NoBoard', careers_url: 'https://example.com/careers' },
      { fetchJson: async () => { underiveFetchCalled = true; return []; } },
    );
    fail('gem.fetch() should throw when no board id can be derived');
  } catch (e) {
    if (!underiveFetchCalled && /cannot derive board id for NoBoard/.test(e.message)) {
      pass('gem.fetch() throws "cannot derive board id" before fetching for an undetectable entry');
    } else {
      fail(`gem.fetch() underivable entry: fetchCalled=${underiveFetchCalled}, error=${e.message}`);
    }
  }

} catch (e) {
  fail(`gem provider tests crashed: ${e.message}`);
}
