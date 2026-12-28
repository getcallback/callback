import { pass, fail, ROOT } from '../helpers.mjs';
import { join } from 'path';
import { pathToFileURL } from 'url';

console.log('\nProvider — eightfold');

// Compare the parsed hostname: a trusted host can appear in the path or userinfo of a hostile URL.
const hostOf = (u) => { try { return new URL(u).hostname; } catch { return null; } };

// Replays canned pages keyed by the `start` offset.
function mockCtx(pages) {
  const calls = [];
  return {
    calls,
    ctx: {
      transport: 'http',
      fetchText: async () => '',
      sleep: async () => {},
      fetchJson: async (url, opts) => {
        calls.push({ url, opts });
        const start = Number(new URL(url).searchParams.get('start') || '0');
        return pages[start] ?? { positions: [], count: 0 };
      },
    },
  };
}

try {
  const mod = await import(pathToFileURL(join(ROOT, 'engine/providers/eightfold.mjs')).href);
  const ef = mod.default;
  const { resolveTenant, buildApiUrl, buildJobUrl, parseEightfoldResponse } = mod;

  if (ef.id === 'eightfold') pass('eightfold.id is "eightfold"');
  else fail(`eightfold.id is ${JSON.stringify(ef.id)}`);

  const hit = ef.detect({ name: 'Acme', careers_url: 'https://acme.eightfold.ai/careers' });
  if (hit && hostOf(hit.url) === 'acme.eightfold.ai'
      && new URL(hit.url).pathname === '/api/apply/v2/jobs'
      && new URL(hit.url).searchParams.get('start') === '0') {
    pass('eightfold.detect() derives the /api/apply/v2/jobs URL from a tenant careers_url');
  } else {
    fail(`eightfold.detect(careers) returned ${JSON.stringify(hit)}`);
  }

  if (!new URL(hit.url).searchParams.has('domain')) {
    pass('eightfold.detect() omits domain= when the entry does not supply one');
  } else {
    fail(`eightfold.detect() should omit domain=, got ${hit.url}`);
  }

  const withDomain = ef.detect({ name: 'Acme', careers_url: 'https://acme.eightfold.ai/careers?domain=acme.example' });
  if (new URL(withDomain.url).searchParams.get('domain') === 'acme.example') {
    pass('eightfold.detect() carries domain= through from the careers_url query');
  } else {
    fail(`domain passthrough returned ${JSON.stringify(withDomain?.url)}`);
  }

  const overridden = ef.detect({
    name: 'Acme',
    careers_url: 'https://acme.eightfold.ai/careers?domain=from-url.example',
    domain: 'explicit.example',
  });
  if (new URL(overridden.url).searchParams.get('domain') === 'explicit.example') {
    pass('eightfold.detect() lets an explicit entry.domain override the URL query');
  } else {
    fail(`domain override returned ${JSON.stringify(overridden?.url)}`);
  }

  const apiFirst = ef.detect({
    name: 'Branded',
    api: 'https://pinned.eightfold.ai/api/apply/v2/jobs',
    careers_url: 'https://other.eightfold.ai/careers',
  });
  if (hostOf(apiFirst?.url) === 'pinned.eightfold.ai') {
    pass('eightfold.detect() honors api: over careers_url');
  } else {
    fail(`api precedence returned ${JSON.stringify(apiFirst)}`);
  }

  // SSRF pin, do not delete: the host regex stands between a portals.yml entry and any outbound fetch.
  const badEntries = [
    // A real tenant behind a branded CNAME, still not *.eightfold.ai.
    { name: 'B', careers_url: 'https://careers.acme.example/careers' },
    { name: 'B', careers_url: 'https://evil.example/careers' },
    { name: 'B', careers_url: 'https://eightfold.ai/careers' },
    { name: 'B', careers_url: 'https://a.b.eightfold.ai/careers' },
    { name: 'B', careers_url: 'https://acme.eightfold.ai.evil.example/careers' },
    { name: 'B', careers_url: 'https://evil.example/acme.eightfold.ai/careers' },
    { name: 'B', careers_url: 'https://acme.eightfold.ai@evil.example/careers' },
    { name: 'B', careers_url: 'http://acme.eightfold.ai/careers' },
    {}, { name: 'B' }, { name: 'B', careers_url: null }, { name: 'B', careers_url: 42 },
    { name: 'B', careers_url: 'not a url' },
  ];
  const detectLeaks = badEntries.filter((e) => ef.detect(e) !== null);
  if (detectLeaks.length === 0) {
    pass(`eightfold.detect() returns null for all ${badEntries.length} untrusted / unusable entries (SSRF pin)`);
  } else {
    fail(`eightfold.detect() accepted: ${detectLeaks.map((e) => e.careers_url).join(' | ')}`);
  }

  const tenant = resolveTenant({ name: 'Acme', careers_url: 'https://ACME.eightfold.ai/careers' });
  if (tenant?.host === 'acme.eightfold.ai' && tenant.domain === null) {
    pass('resolveTenant() lowercases the host and reports a null domain when absent');
  } else {
    fail(`resolveTenant returned ${JSON.stringify(tenant)}`);
  }

  const paged = buildApiUrl({ host: 'acme.eightfold.ai', domain: 'acme.example' }, 30, 10);
  const pp = new URL(paged).searchParams;
  if (pp.get('start') === '30' && pp.get('num') === '10' && pp.get('domain') === 'acme.example') {
    pass('buildApiUrl() sets domain/start/num');
  } else {
    fail(`buildApiUrl returned ${paged}`);
  }

  const fallbackUrl = buildJobUrl({ host: 'acme.eightfold.ai', domain: 'acme.example' }, '99');
  if (hostOf(fallbackUrl) === 'acme.eightfold.ai' && new URL(fallbackUrl).searchParams.get('pid') === '99') {
    pass('buildJobUrl() builds the tenant fallback posting URL from a pid');
  } else {
    fail(`buildJobUrl returned ${fallbackUrl}`);
  }

  const T = { host: 'acme.eightfold.ai', domain: 'acme.example' };
  const fixture = {
    count: 6,
    positions: [
      // 0: full row, canonical URL on a branded host (accepted — display-only)
      {
        id: 1001,
        name: 'Staff Backend Engineer',
        location: 'Berlin,Germany',
        locations: ['Berlin,Germany', 'Munich,Germany'],
        t_create: 1_780_000_000,
        t_update: 1_781_000_000,
        canonicalPositionUrl: 'https://careers.acme.example/careers/job/1001',
      },
      // 1: no canonicalPositionUrl → tenant fallback built from id
      { id: 1002, name: 'Data Platform Lead', location: 'Berlin,Germany', t_create: 1_780_500_000 },
      // 2: title only under posting_name
      { id: 1003, posting_name: 'Product Manager', location: 'Munich,Germany' },
      // 3: DROP — no title at all
      { id: 1004, location: 'Berlin,Germany', canonicalPositionUrl: 'https://careers.acme.example/careers/job/1004' },
      // 4: DROP — no id and no usable URL
      { name: 'Ghost Role', location: 'Berlin,Germany' },
      // 5: DROP — non-https canonical URL and no id to fall back on
      { name: 'Insecure Role', location: 'Berlin', canonicalPositionUrl: 'http://careers.acme.example/careers/job/1005' },
      // 6: not an object
      null,
    ],
  };
  const parsed = parseEightfoldResponse(fixture, T, 'Acme');

  if (parsed.length === 3) {
    pass('parseEightfoldResponse() drops rows with no title / no id / no https URL (7 in → 3 out)');
  } else {
    fail(`drop rules: expected 3 kept, got ${parsed.length}: ${JSON.stringify(parsed.map((j) => j.title))}`);
  }

  const first = parsed[0];
  if (first?.title === 'Staff Backend Engineer'
      && first.url === 'https://careers.acme.example/careers/job/1001'
      && first.company === 'Acme'
      && first.location === 'Berlin,Germany · Munich,Germany') {
    pass('parseEightfoldResponse() maps title/url/company and folds locations[] into location');
  } else {
    fail(`row mapping: ${JSON.stringify(first)}`);
  }

  // t_create is epoch SECONDS; read as ms it dates postings to 1970.
  if (first?.postedAt === 1_780_000_000_000) {
    pass('parseEightfoldResponse() converts t_create (epoch seconds) to epoch ms');
  } else {
    fail(`postedAt = ${first?.postedAt} (expected 1780000000000)`);
  }

  if (parsed[1]?.url === buildJobUrl(T, '1002')) {
    pass('parseEightfoldResponse() falls back to the tenant posting URL when canonicalPositionUrl is absent');
  } else {
    fail(`fallback url = ${parsed[1]?.url}`);
  }

  if (parsed[2]?.title === 'Product Manager' && parsed[2]?.postedAt === undefined) {
    pass('parseEightfoldResponse() reads posting_name as a title fallback and omits postedAt when undated');
  } else {
    fail(`posting_name row = ${JSON.stringify(parsed[2])}`);
  }

  const degenerate = [null, undefined, {}, [], 'nope', { positions: null }, { positions: 'x' }];
  if (degenerate.every((j) => {
    const r = parseEightfoldResponse(j, T, 'X');
    return Array.isArray(r) && r.length === 0;
  })) {
    pass('parseEightfoldResponse() returns [] for null/{}/[]/non-array payloads (no crash)');
  } else {
    fail('parseEightfoldResponse() should return [] for degenerate payloads');
  }

  const full = (n, offset) => Array.from({ length: n }, (_, i) => ({
    id: offset + i, name: `Role ${offset + i}`, location: 'Berlin,Germany',
  }));
  const { calls, ctx } = mockCtx({
    0: { count: 25, positions: full(10, 0) },
    10: { count: 25, positions: full(10, 10) },
    20: { count: 25, positions: full(5, 20) },   // short page → stop
  });
  const jobs = await ef.fetch({ name: 'Acme', careers_url: 'https://acme.eightfold.ai/careers' }, ctx);

  if (calls.length === 3 && jobs.length === 25) {
    pass('eightfold.fetch() paginates by start= and aggregates (3 pages → 25 jobs)');
  } else {
    fail(`pagination: ${calls.length} requests, ${jobs.length} jobs (expected 3 / 25)`);
  }

  // The server caps a page at 10 whatever `num` asks for.
  if (calls.every((c) => new URL(c.url).searchParams.get('num') === '10')) {
    pass('eightfold.fetch() requests num=10 — the server caps a page at 10 regardless');
  } else {
    fail(`page size: ${calls.map((c) => new URL(c.url).searchParams.get('num')).join(',')}`);
  }

  if (calls.every((c) => c.opts?.redirect === 'error')) {
    pass('eightfold.fetch() passes redirect:"error" on every page (SSRF via redirect)');
  } else {
    fail(`redirect option: ${JSON.stringify(calls.map((c) => c.opts?.redirect))}`);
  }

  if (calls.every((c) => JSON.stringify(c.opts?.headers) === '{"Accept":"application/json"}')) {
    pass('eightfold.fetch() sends Accept: application/json and no name of its own');
  } else {
    fail(`fetch headers = ${JSON.stringify(calls[0]?.opts?.headers)}`);
  }

  if (calls.every((c) => hostOf(c.url) === 'acme.eightfold.ai')) {
    pass('eightfold.fetch() only ever requests the pinned tenant host');
  } else {
    fail(`hosts requested: ${calls.map((c) => hostOf(c.url)).join(',')}`);
  }

  const empty = mockCtx({ 0: { count: 0, positions: [] } });
  const none = await ef.fetch({ name: 'Acme', careers_url: 'https://acme.eightfold.ai/careers' }, empty.ctx);
  if (Array.isArray(none) && none.length === 0 && empty.calls.length === 1) {
    pass('eightfold.fetch() returns [] after a single request for an empty board');
  } else {
    fail(`empty board: ${none.length} jobs in ${empty.calls.length} requests`);
  }

  const bigPages = {};
  for (let s = 0; s <= 500; s += 10) bigPages[s] = { count: 500, positions: full(10, s) };
  const capped = mockCtx(bigPages);
  const cappedJobs = await ef.fetch(
    { name: 'Big', careers_url: 'https://big.eightfold.ai/careers', max_pages: 4 },
    capped.ctx,
  );
  if (capped.calls.length === 4 && cappedJobs.length === 40) {
    pass('eightfold.fetch() honors max_pages on the entry (4 pages → 40 jobs)');
  } else {
    fail(`max_pages: ${capped.calls.length} requests, ${cappedJobs.length} jobs (expected 4 / 40)`);
  }

  const probe = mockCtx(bigPages);
  await ef.fetch({ name: 'Big', careers_url: 'https://big.eightfold.ai/careers' }, { ...probe.ctx, maxPages: 1 });
  if (probe.calls.length === 1) {
    pass('eightfold.fetch() honors the ctx.maxPages probe hint (1 page)');
  } else {
    fail(`ctx.maxPages hint: ${probe.calls.length} requests (expected 1)`);
  }

  let touched = false;
  try {
    await ef.fetch(
      { name: 'BadCo', careers_url: 'https://example.com/careers' },
      { transport: 'http', fetchText: async () => '', fetchJson: async () => { touched = true; return {}; } },
    );
    fail('eightfold.fetch() should throw for an undetectable entry');
  } catch (e) {
    if (/cannot derive API URL for BadCo/.test(e.message) && !touched) {
      pass('eightfold.fetch() throws "cannot derive API URL" before any request');
    } else {
      fail(`unexpected fetch error / fetchJson called=${touched}: ${e.message}`);
    }
  }
  // Migrated tenants answer 403 on /api/apply/v2/jobs and serve /api/pcsx/search instead.
  const httpErr = (status, message) => Object.assign(new Error(`HTTP ${status}`), { status, body: JSON.stringify({ message }) });
  const pcsxPage = (rows, count) => ({ data: { count, positions: rows } });
  const position = (id, name) => ({ id, name, canonicalPositionUrl: `https://microsoft.eightfold.ai/careers/job/${id}`, locations: ['Redmond, WA'] });
  const TENANT = { name: 'Microsoft', careers_url: 'https://microsoft.eightfold.ai/careers' };
  const recording = (respond) => {
    const calls = [];
    return { calls, ctx: { transport: 'http', sleep: async () => {}, fetchText: async () => { throw new Error('no fetchText'); }, fetchJson: async (url, opts) => { const c = { url, opts, n: calls.length }; calls.push(c); return respond(c); } } };
  };

  {
    const { ctx, calls } = recording((c) => {
      if (c.url.includes('/api/apply/v2/jobs')) throw httpErr(403, 'Not authorized for PCSX');
      const start = Number(new URL(c.url).searchParams.get('start') || 0);
      const rows = start === 0 ? Array.from({ length: 10 }, (_, i) => position(String(i), `Role ${i}`)) : [position('90', 'Last Role')];
      return pcsxPage(rows, 11);
    });
    const jobs = await ef.fetch(TENANT, ctx);
    const v2Calls = calls.filter((c) => c.url.includes('/api/apply/v2/jobs'));
    const pcsxCalls = calls.filter((c) => c.url.includes('/api/pcsx/search'));
    jobs.length === 11 && v2Calls.length === 1 && pcsxCalls.length === 2
      ? pass('eightfold switches to /api/pcsx/search after one 403 and pages there (1 v2 + 2 pcsx requests, 11 jobs)')
      : fail(`pcsx switch: ${jobs.length} jobs, ${v2Calls.length} v2 + ${pcsxCalls.length} pcsx requests`);
    pcsxCalls.every((c) => new URL(c.url).hostname === 'microsoft.eightfold.ai' && c.opts?.redirect === 'error')
      ? pass('eightfold PCSX requests stay on the pinned tenant host with redirect:"error"')
      : fail(`pcsx request targets: ${JSON.stringify(pcsxCalls.map((c) => [c.url, c.opts?.redirect]))}`);
    jobs[0]?.title === 'Role 0' && jobs[0]?.company === 'Microsoft' && jobs[0]?.url.includes('/careers/job/0')
      ? pass('eightfold maps PCSX positions through the same Job normalizer as v2')
      : fail(`pcsx mapping: ${JSON.stringify(jobs[0])}`);
  }

  {
    const { ctx, calls } = recording(() => ({ positions: [position('1', 'Classic Role')], count: 1 }));
    const jobs = await ef.fetch({ name: 'Netflix', careers_url: 'https://netflix.eightfold.ai/careers' }, ctx);
    jobs.length === 1 && calls.every((c) => c.url.includes('/api/apply/v2/jobs'))
      ? pass('eightfold makes zero PCSX requests when the classic endpoint answers')
      : fail(`classic tenant made ${calls.length} requests: ${calls.map((c) => c.url).join(' ')}`);
  }

  {
    const { ctx, calls } = recording(() => { throw httpErr(403, 'Forbidden'); });
    let caught = null;
    await ef.fetch(TENANT, ctx).catch((e) => { caught = e; });
    caught?.status === 403 && calls.length === 1
      ? pass('eightfold stops at a 403 after one request')
      : fail(`403: ${caught && caught.message} after ${calls.length} request(s)`);
  }

  // A busy, broken or unreachable PCSX endpoint must not read as a WAF block.
  for (const [label, probeErr] of [
    ['a 500', httpErr(500, 'Internal Server Error')],
    ['a 429', httpErr(429, 'slow down')],
    ['a network error', Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' })],
  ]) {
    const { ctx } = recording((c) => {
      if (c.url.includes('/api/apply/v2/jobs')) throw httpErr(403, 'Not authorized for PCSX');
      throw probeErr;
    });
    let caught = null;
    await ef.fetch(TENANT, ctx).catch((e) => { caught = e; });
    caught === probeErr
      ? pass(`eightfold surfaces ${label} on the PCSX probe as itself, not as the v2 403`)
      : fail(`pcsx probe ${label}: got ${caught && caught.message} status=${caught && caught.status}`);
  }

  {
    const { ctx } = recording((c) => {
      if (c.url.includes('/api/apply/v2/jobs')) throw httpErr(403, 'Not authorized for PCSX');
      const start = Number(new URL(c.url).searchParams.get('start') || 0);
      return start === 0 ? pcsxPage(Array.from({ length: 10 }, (_, i) => position(String(i), `R${i}`)), 25) : null;
    });
    const said = [];
    const origError = console.error;
    console.error = (...args) => said.push(args.join(' '));
    const kept = await ef.fetch(TENANT, ctx).finally(() => { console.error = origError; });
    kept.length === 10 && kept.truncated?.reason === 'fetch-error' && said.some((line) => /unrecognized \/api\/pcsx\/search body at start=10/.test(line))
      ? pass('eightfold reports a null PCSX page as an unrecognized body, not a TypeError, and keeps the page before it')
      : fail(`null pcsx page: ${kept.length} jobs, ${JSON.stringify(said)}`);
  }

  // Only the first page picks the API: switching later would mix two orderings in one walk.
  {
    const { ctx, calls } = recording((c) => {
      if (c.url.includes('/api/pcsx/search')) return pcsxPage([position('99', 'Should not appear')], 1);
      const start = Number(new URL(c.url).searchParams.get('start') || 0);
      if (start === 0) return { positions: Array.from({ length: 10 }, (_, i) => position(String(i), `R${i}`)), count: 30 };
      throw httpErr(403, 'Forbidden');
    });
    const jobs = await ef.fetch(TENANT, ctx);
    jobs.length === 10 && jobs.eightfoldTruncated === true && calls.length === 2 && calls.every((c) => c.url.includes('/api/apply/v2/jobs'))
      ? pass('eightfold ends the walk at a 403 after page 0 and never asks PCSX mid-walk')
      : fail(`mid-walk 403: ${jobs.length} jobs, urls=${calls.map((c) => c.url.split('?')[0]).join(' ')}`);
  }

  {
    const { ctx } = recording((c) => {
      if (c.url.includes('/api/apply/v2/jobs')) throw httpErr(403, 'Not authorized for PCSX');
      return { message: 'hello' };
    });
    let msg = '';
    await ef.fetch(TENANT, ctx).catch((e) => { msg = e.message; });
    /neither API is readable/.test(msg)
      ? pass('eightfold throws when the PCSX body is unrecognizable instead of returning zero jobs')
      : fail(`unrecognized pcsx body error: ${JSON.stringify(msg)}`);
  }

  // An empty board and a changed schema must not look the same.
  {
    const { ctx } = recording((c) => {
      if (c.url.includes('/api/apply/v2/jobs')) throw httpErr(403, 'Not authorized for PCSX');
      return { data: { count: 5 } };
    });
    let msg = '';
    await ef.fetch(TENANT, ctx).catch((e) => { msg = e.message; });
    /neither API is readable/.test(msg)
      ? pass('eightfold throws when the PCSX data envelope carries no positions array')
      : fail(`pcsx data-without-positions error: ${JSON.stringify(msg)}`);
  }

  {
    const { ctx, calls } = recording((c) => {
      const start = Number(new URL(c.url).searchParams.get('start') || 0);
      if (start === 0) return { positions: Array.from({ length: 10 }, (_, i) => position(String(i), `R${i}`)), count: 500 };
      throw httpErr(429, 'slow down');
    });
    const jobs = await ef.fetch(TENANT, ctx);
    jobs.length === 10 && calls.length === 2 && calls.every((c) => c.url.includes('/api/apply/v2/jobs'))
      ? pass('eightfold keeps collected pages on a mid-walk 429 and asks for nothing more')
      : fail(`429 handling: ${jobs.length} jobs, urls=${[...new Set(calls.map((c) => c.url.split('?')[0]))].join(' ')}`);
  }

  const pageOf = (url, n = 10) => {
    const start = Number(new URL(url).searchParams.get('start') || 0);
    return { positions: Array.from({ length: n }, (_, i) => position(String(start + i), `R${start + i}`)), count: 1000 };
  };
  {
    // Retry-After waits inside fetchJsonWithRetry count against the same 5-minute board budget.
    const waits = [];
    const ctx = {
      transport: 'http',
      sleep: async (ms) => { waits.push(ms); },
      fetchText: async () => { throw new Error('no fetchText'); },
      fetchJson: async (url) => {
        if (Number(new URL(url).searchParams.get('start') || 0) > 0) {
          throw Object.assign(new Error('HTTP 503'), { status: 503, body: '{}', retryAfter: '16' });
        }
        return pageOf(url);
      },
    };
    const jobs = await ef.fetch(TENANT, ctx).catch((e) => e);
    const patience = waits.filter((w) => w >= 1000).reduce((a, b) => a + b, 0);
    Array.isArray(jobs) && jobs.length === 10 && patience <= 5 * 60 * 1000
      ? pass('eightfold bills inner and walk-level waits to one 5-minute budget and keeps the pages read')
      : fail(`budget: ${Array.isArray(jobs) ? jobs.length : jobs} jobs, ${patience}ms waited`);
  }
  {
    const { withAbortScope } = await import(pathToFileURL(join(ROOT, 'engine/providers/_connection-scope.mjs')).href);
    const controller = new AbortController();
    const ctx = {
      transport: 'http',
      sleep: (ms) => (ms >= 7000 ? new Promise(() => {}) : Promise.resolve()),
      fetchText: async () => { throw new Error('no fetchText'); },
      fetchJson: async (url) => {
        if (Number(new URL(url).searchParams.get('start') || 0) > 0) {
          throw Object.assign(new Error('HTTP 503'), { status: 503, body: '{}', retryAfter: '7' });
        }
        return pageOf(url);
      },
    };
    setTimeout(() => controller.abort(), 20);
    const settled = await Promise.race([
      withAbortScope(controller.signal, () => ef.fetch(TENANT, ctx)).then(() => 'done', () => 'done'),
      new Promise((r) => setTimeout(() => r('hung'), 1500)),
    ]);
    settled === 'done'
      ? pass('eightfold stops waiting once the board is aborted')
      : fail('eightfold kept sleeping through a board abort');
  }
  {
    let waited = 0;
    const mk = (okPages) => ({
      transport: 'http',
      sleep: async (ms) => { waited += ms; },
      fetchText: async () => { throw new Error('no fetchText'); },
      fetchJson: async (url) => {
        if (Number(new URL(url).searchParams.get('start') || 0) / 10 < okPages) return pageOf(url);
        throw Object.assign(new Error('HTTP 503'), { status: 503, body: '{}' });
      },
    });
    const origError = console.error;
    console.error = () => {};
    let kept; let firstPage;
    try {
      kept = await ef.fetch(TENANT, mk(1)).catch((e) => e);
      waited = 0;
      firstPage = await ef.fetch(TENANT, mk(0)).then(() => null, (e) => e);
    } finally {
      console.error = origError;
    }
    Array.isArray(kept) && kept.length === 10 && kept.eightfoldTruncated === true && kept.truncated?.reason === 'fetch-error'
      ? pass('eightfold keeps the pages it read when a 5xx outlasts the retry budget, and marks the board partial, not refused')
      : fail(`5xx after budget: ${Array.isArray(kept) ? `${kept.length} jobs` : kept}`);
    firstPage instanceof Error && firstPage.status === 503 && waited < 60_000
      ? pass('eightfold still throws when the very first page fails with a 5xx, without the long wait')
      : fail(`first-page 503: ${firstPage}, ${waited}ms waited`);
  }
  {
    let calls = 0;
    const waits = [];
    const ctx = {
      transport: 'http',
      sleep: async (ms) => { waits.push(ms); },
      fetchText: async () => { throw new Error('no fetchText'); },
      fetchJson: async (url) => {
        calls += 1;
        if (Number(new URL(url).searchParams.get('start') || 0) > 0) throw new SyntaxError('Unexpected token < in JSON');
        return pageOf(url);
      },
    };
    const origError = console.error;
    console.error = () => {};
    const kept = await ef.fetch(TENANT, ctx).finally(() => { console.error = origError; });
    kept.length === 10 && kept.truncated?.reason === 'fetch-error' && calls === 2 && waits.every((w) => w <= 250)
      ? pass('eightfold does not retry a malformed JSON body on a later page, and keeps the pages read as a partial board')
      : fail(`malformed JSON: ${kept.length} jobs, ${JSON.stringify(kept.truncated)}, ${calls} calls, waits=${waits.join(',')}`);
  }
  {
    const page2Fails = async (makeErr) => {
      const waits = [];
      let calls = 0;
      let failed = false;
      const ctx = {
        transport: 'http',
        sleep: async (ms) => { waits.push(ms); },
        fetchText: async () => { throw new Error('no fetchText'); },
        fetchJson: async (url) => {
          calls += 1;
          const start = Number(new URL(url).searchParams.get('start') || 0);
          if (start > 0 && !failed) { failed = true; throw makeErr(); }
          return pageOf(url, start > 0 ? 2 : 10);
        },
      };
      const origError = console.error;
      console.error = () => {};
      let jobs;
      try { jobs = await ef.fetch(TENANT, ctx).catch((e) => e); } finally { console.error = origError; }
      return { jobs, waits, calls };
    };
    {
      const r = await page2Fails(() => Object.assign(new Error('HTTP 503'), { status: 503, body: '{}', retryAfter: '60' }));
      Array.isArray(r.jobs) && r.jobs.length === 12 && r.calls === 3 && Math.max(...r.waits) >= 60000
        ? pass('eightfold honors a long Retry-After on a 5xx as the minimum wait')
        : fail(`503 Retry-After 60: ${Array.isArray(r.jobs) ? r.jobs.length : r.jobs} jobs, ${r.calls} calls, waits=${r.waits.join(',')}`);
    }
    {
      const r = await page2Fails(() => Object.assign(new Error('HTTP 429 (Cloudflare challenge, cf-mitigated: challenge)'), { status: 429, body: '{}', cfMitigated: 'challenge' }));
      Array.isArray(r.jobs) && r.jobs.length === 10 && r.jobs.eightfoldTruncated === true && r.calls === 2 && r.waits.every((w) => w <= 250)
        ? pass('eightfold stops the walk on a Cloudflare challenge instead of waiting it out')
        : fail(`challenge: ${Array.isArray(r.jobs) ? r.jobs.length : r.jobs} jobs, ${r.calls} calls, waits=${r.waits.join(',')}`);
    }
  }
  {
    let calls = 0;
    const waits = [];
    const ctx = {
      transport: 'http',
      sleep: async (ms) => { waits.push(ms); },
      fetchText: async () => { throw new Error('no fetchText'); },
      fetchJson: async () => { calls += 1; return {}; },
    };
    const entry = { ...TENANT, eightfold: { queries: ['data engineer'] } };
    await ef.fetch(entry, ctx).catch(() => {});
    calls === 1 && waits.length === 0
      ? pass('eightfold does not wait out and retry a body that fails validation')
      : fail(`validation error retried: ${calls} calls, waits=${waits.join(',')}`);
  }

  // Field names of a live /api/pcsx/search position (careers.qualcomm.com): none of the v2 names.
  {
    const live = {
      id: 446718021620, name: 'Strategy Manager', displayJobId: '3089231', atsJobId: 3089231,
      locations: ['San Diego, California, United States of America'], standardizedLocations: ['San Diego, CA, US'],
      postedTs: 1791331200, creationTs: 1791244800, positionUrl: '/careers/job/446718021620',
      department: 'Strategy', isHot: 0, locationFlexibility: null, workLocationOption: 'onsite', solrScore: 1, stars: 0,
    };
    const { ctx } = recording((c) => {
      if (c.url.includes('/api/apply/v2/jobs')) throw httpErr(403, 'Not authorized for PCSX');
      return pcsxPage([live], 1);
    });
    const [j] = await ef.fetch(TENANT, ctx);
    j?.postedAt === 1791331200 * 1000
      && j?.url === 'https://microsoft.eightfold.ai/careers?pid=446718021620'
      && j?.title === 'Strategy Manager'
      ? pass('eightfold maps PCSX-native postedTs to postedAt and keeps the ?pid= URL form')
      : fail(`pcsx-native fields dropped: ${JSON.stringify(j)}`);
  }

  // Returning [] here would be a silent empty board.
  {
    const { ctx, calls } = recording(() => { throw httpErr(429, 'slow down'); });
    let caught = null; let jobs = null;
    try { jobs = await ef.fetch(TENANT, ctx); } catch (e) { caught = e; }
    caught?.status === 429 && jobs === null && calls.every((c) => c.url.includes('/api/apply/v2/jobs'))
      ? pass('eightfold rethrows a first-page 429 instead of returning an empty board')
      : fail(`first-page 429: jobs=${JSON.stringify(jobs)} caught=${caught && caught.status}`);
  }

  // Without domain= a multi-brand tenant answers with its default brand.
  {
    const { ctx, calls } = recording((c) => {
      if (c.url.includes('/api/apply/v2/jobs')) throw httpErr(403, 'Not authorized for PCSX');
      return pcsxPage([position('1', 'Brand Role')], 1);
    });
    await ef.fetch({ name: 'Acme', careers_url: 'https://acme.eightfold.ai/careers?domain=brand.example' }, ctx);
    const pcsx = calls.filter((c) => c.url.includes('/api/pcsx/search'));
    pcsx.length > 0 && pcsx.every((c) => new URL(c.url).searchParams.get('domain') === 'brand.example')
      ? pass('eightfold forwards domain= on PCSX requests (multi-brand tenants)')
      : fail(`pcsx domain: ${pcsx.map((c) => c.url).join(' ')}`);
  }

  // dead-boards.mjs skips a board after 3 "gone" answers, so a probe 404 must not replace the v2 403.
  {
    const { ctx } = recording((c) => {
      if (c.url.includes('/api/apply/v2/jobs')) throw httpErr(403, 'Not authorized for PCSX');
      throw httpErr(404, 'Not Found');
    });
    let caught = null;
    try { await ef.fetch(TENANT, ctx); } catch (e) { caught = e; }
    caught?.status === 403
      ? pass('eightfold reports the v2 403 (a block), not the probe 404, when PCSX is absent')
      : fail(`pcsx-absent error status: ${caught && caught.status}`);
  }

  {
    const { ctx } = recording((c) => {
      const start = Number(new URL(c.url).searchParams.get('start') || 0);
      if (start === 0) return { positions: Array.from({ length: 10 }, (_, i) => position(String(i), `R${i}`)), count: 500 };
      throw httpErr(429, 'slow down');
    });
    const jobs = await ef.fetch(TENANT, ctx);
    const complete = await ef.fetch(TENANT, recording(() => ({ positions: [position('1', 'Only')], count: 1 })).ctx);
    jobs.length === 10 && jobs.eightfoldTruncated === true && complete.eightfoldTruncated === undefined
      ? pass('eightfold tags a 429-truncated board eightfoldTruncated, and only that board')
      : fail(`truncation tag: partial=${jobs.eightfoldTruncated} complete=${complete.eightfoldTruncated}`);
  }

  {
    const page = (start) => Array.from({ length: 10 }, (_, i) => position(String(start + i), `R${start + i}`));
    const walk = (c) => {
      const start = Number(new URL(c.url).searchParams.get('start') || 0);
      return { positions: page(start), count: 45 };
    };
    const capped = await ef.fetch({ ...TENANT, max_pages: 2 }, recording(walk).ctx);
    const roomy = await ef.fetch({ ...TENANT, max_pages: 10 }, recording((c) => {
      const start = Number(new URL(c.url).searchParams.get('start') || 0);
      return { positions: start < 40 ? page(start) : page(start).slice(0, 5), count: 45 };
    }).ctx);
    capped.length === 20 && capped.eightfoldTruncated === true && roomy.length === 45 && roomy.eightfoldTruncated === undefined
      ? pass('eightfold tags a max_pages-truncated board eightfoldTruncated, and not a complete one')
      : fail(`max_pages tag: capped=${capped.length}/${capped.eightfoldTruncated} roomy=${roomy.length}/${roomy.eightfoldTruncated}`);

    const noCountErrors = [];
    const errorBefore = console.error;
    console.error = (...args) => { noCountErrors.push(args.join(' ')); };
    let noCount;
    let noCountShort;
    try {
      noCount = await ef.fetch({ ...TENANT, max_pages: 2 }, recording((c) => ({ positions: page(Number(new URL(c.url).searchParams.get('start') || 0)) })).ctx);
      noCountShort = await ef.fetch({ ...TENANT, max_pages: 2 }, recording((c) => {
        const start = Number(new URL(c.url).searchParams.get('start') || 0);
        return { positions: start < 10 ? page(start) : page(start).slice(0, 5) };
      }).ctx);
    } finally {
      console.error = errorBefore;
    }
    noCount.length === 20 && noCount.eightfoldTruncated === true && noCountShort.length === 15 && noCountShort.eightfoldTruncated === undefined
      && noCountErrors.length === 1 && /truncated at max_pages=2 \(20 jobs; the response gave no count\)/.test(noCountErrors[0])
      ? pass('eightfold warns and tags a max_pages cut when the response gives no count, and not a short last page')
      : fail(`no-count cut: capped=${noCount?.length}/${noCount?.eightfoldTruncated} short=${noCountShort?.length}/${noCountShort?.eightfoldTruncated} errors=${JSON.stringify(noCountErrors)}`);

    // `count` is the total before filtering on some tenants, so a short page is the real end.
    const shortErrors = [];
    console.error = (...args) => { shortErrors.push(args.join(' ')); };
    let countShort;
    try {
      countShort = await ef.fetch({ ...TENANT, max_pages: 2 }, recording((c) => {
        const start = Number(new URL(c.url).searchParams.get('start') || 0);
        return { positions: start < 10 ? page(start) : page(start).slice(0, 5), count: 500 };
      }).ctx);
    } finally {
      console.error = errorBefore;
    }
    countShort.length === 15 && countShort.eightfoldTruncated === undefined && shortErrors.length === 0
      ? pass('eightfold does not report a max_pages cut when the board ends on a short page under its count')
      : fail(`short page under count: ${countShort?.length}/${countShort?.eightfoldTruncated} errors=${JSON.stringify(shortErrors)}`);

    const errors = [];
    const origError = console.error;
    console.error = (...args) => { errors.push(args.join(' ')); };
    const probeAt = async (maxPages) => {
      const jobs = await ef.fetch({ ...TENANT, max_pages: 2 }, { ...recording(walk).ctx, maxPages });
      return { jobs, warned: errors.splice(0).filter((e) => /raise max_pages/.test(e)).length };
    };
    let below, equal, above;
    try {
      below = await probeAt(1);
      equal = await probeAt(2);
      above = await probeAt(3);
    } finally {
      console.error = origError;
    }
    below.jobs.length === 10 && below.jobs.eightfoldTruncated === undefined && below.warned === 0
      ? pass('eightfold neither tags nor warns when a probe below max_pages stops the walk')
      : fail(`probe below max_pages: ${below.jobs.length} jobs, tag=${below.jobs.eightfoldTruncated}, warnings=${below.warned}`);
    [equal, above].every((r) => r.jobs.length === 20 && r.jobs.eightfoldTruncated === undefined && r.warned === 0)
      ? pass('eightfold neither tags nor warns when a probe at or above max_pages ends at the cap')
      : fail(`probe at/above max_pages: equal=${equal.jobs.eightfoldTruncated}/${equal.warned} above=${above.jobs.eightfoldTruncated}/${above.warned}`);
  }

  // The edge of Microsoft answers 429 to a PCSX walk at the v2 spacing.
  {
    const sleeps = [];
    const { ctx } = recording((c) => {
      if (c.url.includes('/api/apply/v2/jobs')) throw httpErr(403, 'Not authorized for PCSX');
      const start = Number(new URL(c.url).searchParams.get('start') || 0);
      return pcsxPage(start === 0 ? Array.from({ length: 10 }, (_, i) => position(String(i), `P${i}`)) : [position('99', 'Last')], 11);
    });
    ctx.sleep = async (ms) => { sleeps.push(ms); };
    const v2Sleeps = [];
    const v2 = recording((c) => {
      const start = Number(new URL(c.url).searchParams.get('start') || 0);
      return { positions: start === 0 ? Array.from({ length: 10 }, (_, i) => position(String(i), `V${i}`)) : [position('99', 'Last')], count: 11 };
    });
    v2.ctx.sleep = async (ms) => { v2Sleeps.push(ms); };
    await ef.fetch(TENANT, ctx);
    await ef.fetch(TENANT, v2.ctx);
    sleeps.length === 1 && v2Sleeps.length === 1 && sleeps[0] > v2Sleeps[0]
      ? pass(`eightfold paces PCSX pages slower than v2 pages (${sleeps[0]}ms vs ${v2Sleeps[0]}ms)`)
      : fail(`pcsx pacing: pcsx=${JSON.stringify(sleeps)} v2=${JSON.stringify(v2Sleeps)}`);
  }

  // Keyword search is for tenants too large to walk in full without a 429.
  {
    const { boardTruncation } = await import(pathToFileURL(join(ROOT, 'engine/lib/board-truncation.mjs')).href);
    const { resolveSearch, buildPcsxUrl } = mod;
    const params = (c) => new URL(c.url).searchParams;
    const startOf = (c) => Number(params(c).get('start') || 0);
    const rows = (list) => list.map((id) => position(String(id), `Role ${id}`));
    const ids = (from, n) => Array.from({ length: n }, (_, i) => from + i);
    const quiet = async (fn) => {
      const errors = [];
      const before = console.error;
      console.error = (...args) => { errors.push(args.join(' ')); };
      try {
        return { result: await fn(), errors };
      } finally {
        console.error = before;
      }
    };

    {
      const { ctx, calls } = recording(() => ({ positions: rows([1, 2]), count: 2 }));
      const jobs = await ef.fetch(TENANT, ctx);
      calls.length === 1 && !params(calls[0]).has('query') && !params(calls[0]).has('location')
        && jobs.length === 2 && jobs.queryScope === undefined
        ? pass('eightfold without eightfold.queries walks the full board with no query/location and no queryScope')
        : fail(`default walk: ${calls.map((c) => c.url).join(' ')} scope=${JSON.stringify(jobs.queryScope)}`);

      // Only query runs dedupe: scan.mjs dedupes the full walk by URL later.
      const repeat = recording((c) => ({ positions: startOf(c) === 0 ? rows(ids(1, 10)) : rows([10, 11]), count: 12 }));
      const walked = await ef.fetch(TENANT, repeat.ctx);
      walked.length === 12
        ? pass('eightfold\'s full walk output is unchanged: the query-run dedupe does not apply to it')
        : fail(`default walk repeat: ${walked.length} jobs (expected 12)`);
    }

    {
      const boards = {
        'data engineer': { count: 15, pages: { 0: rows(ids(1, 10)), 10: rows(ids(11, 5)) } },
        'product designer': { count: 12, pages: { 0: rows([3, 4, ...ids(100, 8)]), 10: rows([108, 109]) } },
      };
      const { ctx, calls } = recording((c) => {
        const b = boards[params(c).get('query')];
        return { positions: b.pages[startOf(c)] ?? [], count: b.count };
      });
      const entry = { ...TENANT, eightfold: { queries: ['data engineer', 'product designer'], location: 'United States' } };
      const jobs = await ef.fetch(entry, ctx);
      const asked = calls.map((c) => `${params(c).get('query')}@${startOf(c)}`);
      const unique = new Set(jobs.map((j) => j.url));
      JSON.stringify(asked) === JSON.stringify(['data engineer@0', 'data engineer@10', 'product designer@0', 'product designer@10'])
        ? pass('eightfold walks each eightfold.queries entry with its own start= pagination')
        : fail(`multi-query requests: ${JSON.stringify(asked)}`);
      jobs.length === 25 && unique.size === 25 && jobs.filter((j) => j.url.endsWith('/job/3')).length === 1
        ? pass('eightfold dedupes postings by id across queries (27 rows, 2 shared -> 25 jobs)')
        : fail(`dedupe: ${jobs.length} jobs, ${unique.size} unique ids`);
      calls.every((c) => params(c).get('location') === 'United States' && c.opts?.redirect === 'error' && hostOf(c.url) === 'microsoft.eightfold.ai')
        ? pass('eightfold sends eightfold.location on every query request, on the pinned host with redirect:"error"')
        : fail(`location/host/redirect: ${calls.map((c) => c.url).join(' ')}`);
      jobs.queryScope?.config === 'eightfold.queries'
        && JSON.stringify(jobs.queryScope.queries) === JSON.stringify(['data engineer', 'product designer'])
        && jobs.eightfoldTruncated === undefined
        ? pass('eightfold reports a query run as queryScope eightfold.queries, untagged when every query finished')
        : fail(`query scope: ${JSON.stringify(jobs.queryScope)} tag=${jobs.eightfoldTruncated}`);
    }

    // The short-page stop counts the page as served, not what is left after dedupe.
    {
      const { ctx, calls } = recording((c) => {
        const q = params(c).get('query');
        const start = startOf(c);
        if (q === 'a') return { positions: start === 0 ? rows(ids(1, 10)) : [], count: 10 };
        return { positions: start === 0 ? rows(ids(1, 10)) : rows([50]), count: 11 };
      });
      const jobs = await ef.fetch({ ...TENANT, eightfold: { queries: ['a', 'b'] } }, ctx);
      calls.filter((c) => params(c).get('query') === 'b').length === 2 && jobs.some((j) => j.url.endsWith('/job/50'))
        ? pass('eightfold keeps walking a query whose first page another query already returned')
        : fail(`overlap walk: ${calls.map((c) => `${params(c).get('query')}@${startOf(c)}`).join(' ')}`);
    }

    // The other queries are skipped: each would spend a full retry cycle on a throttling host.
    {
      const { ctx, calls } = recording((c) => {
        const q = params(c).get('query');
        const start = startOf(c);
        if (q === 'first' && start === 10) throw httpErr(429, 'slow down');
        if (q === 'first') return { positions: rows(ids(1, 10)), count: 40 };
        return { positions: rows([200]), count: 1 };
      });
      const { result: jobs, errors } = await quiet(() => ef.fetch({ ...TENANT, eightfold: { queries: ['first', 'second'] } }, ctx));
      jobs.length === 10 && jobs.eightfoldTruncated === true && boardTruncation(jobs) !== null
        ? pass('eightfold keeps the pages read before a mid-query 429 and tags the board partial')
        : fail(`mid-query 429: ${jobs.length} jobs, tag=${jobs.eightfoldTruncated}, truncation=${JSON.stringify(boardTruncation(jobs))}`);
      !calls.some((c) => params(c).get('query') === 'second')
        && JSON.stringify(jobs.queryScope?.queries) === JSON.stringify(['first'])
        ? pass('eightfold skips the remaining queries after a 429, and its queryScope names only the queries started')
        : fail(`after 429: scope=${JSON.stringify(jobs.queryScope)} queries=${calls.map((c) => params(c).get('query')).join(',')}`);
      errors.length === 2 && /"first" stopped early on HTTP 429 \(10 of 40 jobs\)/.test(errors[0])
        && /skipped 1 remaining query after HTTP 429 \("second"\)/.test(errors[1])
        ? pass('eightfold names the query a 429 cut short, and the queries it skipped, in its warnings')
        : fail(`429 warning: ${JSON.stringify(errors)}`);
    }

    {
      const { ctx, calls } = recording((c) => {
        if (c.url.includes('/api/apply/v2/jobs')) throw httpErr(403, 'Not authorized for PCSX');
        const q = params(c).get('query');
        if (q === 'first' && startOf(c) === 10) throw httpErr(429, 'slow down');
        return pcsxPage(q === 'first' ? rows(ids(1, 10)) : rows([200]), q === 'first' ? 40 : 1);
      });
      const { result: jobs, errors } = await quiet(() => ef.fetch({ ...TENANT, eightfold: { queries: ['first', 'second'] } }, ctx));
      jobs.length === 10 && jobs.eightfoldTruncated === true
        && !calls.some((c) => params(c).get('query') === 'second')
        && calls.filter((c) => c.url.includes('/api/apply/v2/jobs')).length === 1
        && errors.length === 2 && /"first" stopped early on HTTP 429/.test(errors[0])
        ? pass('eightfold handles a mid-query 429 on PCSX the same way: rows kept, board tagged, remaining queries skipped')
        : fail(`pcsx mid-query 429: ${jobs.length} jobs, tag=${jobs.eightfoldTruncated}, calls=${calls.map((c) => `${c.url.includes('pcsx') ? 'pcsx' : 'v2'}:${params(c).get('query')}@${startOf(c)}`).join(' ')}, errors=${JSON.stringify(errors)}`);
    }

    {
      const { ctx } = recording(() => { throw httpErr(429, 'slow down'); });
      let caught = null;
      try { await ef.fetch({ ...TENANT, eightfold: { queries: ['a', 'b'] } }, ctx); } catch (e) { caught = e; }
      caught?.status === 429
        ? pass('eightfold rethrows a 429 on the first query\'s first page')
        : fail(`first-request 429 with queries: ${caught && caught.message}`);
    }

    {
      const { ctx, calls } = recording((c) => {
        const q = params(c).get('query');
        if (q === 'second') throw httpErr(429, 'slow down');
        return q === 'first' ? { positions: rows(ids(1, 5)), count: 5 } : { positions: rows([300]), count: 1 };
      });
      const { result: jobs, errors } = await quiet(() => ef.fetch({ ...TENANT, eightfold: { queries: ['first', 'second', 'third'] } }, ctx));
      jobs.length === 5 && jobs.eightfoldTruncated === true
        && JSON.stringify(jobs.queryScope?.queries) === JSON.stringify(['first', 'second'])
        && !calls.some((c) => params(c).get('query') === 'third')
        && errors.length === 2 && /"second" stopped early on HTTP 429 \(0 jobs\)/.test(errors[0])
        ? pass('eightfold keeps earlier queries\' postings when a later query\'s first page answers 429')
        : fail(`later-query first-page 429: ${jobs.length} jobs, tag=${jobs.eightfoldTruncated}, queries=${calls.map((c) => params(c).get('query')).join(',')}, errors=${JSON.stringify(errors)}`);
    }

    // The guard counts pages read, not postings: a query that matched nothing still read one.
    {
      const { ctx } = recording((c) => {
        if (params(c).get('query') === 'second') throw httpErr(429, 'slow down');
        return { positions: [], count: 0 };
      });
      let caught = null;
      let jobs = null;
      try {
        ({ result: jobs } = await quiet(() => ef.fetch({ ...TENANT, eightfold: { queries: ['first', 'second'] } }, ctx)));
      } catch (e) { caught = e; }
      caught === null && jobs?.length === 0 && jobs.eightfoldTruncated === true
        ? pass('eightfold reads a 429 after a query that matched nothing as a partial board, not a thrown error')
        : fail(`429 after an empty query: caught=${caught && caught.message}, jobs=${jobs?.length}, tag=${jobs?.eightfoldTruncated}`);
    }

    {
      const { ctx, calls } = recording((c) => {
        const q = params(c).get('query');
        if (q === 'second') throw httpErr(503, 'unavailable');
        return q === 'first' ? { positions: rows(ids(1, 5)), count: 5 } : { positions: rows([300]), count: 1 };
      });
      const { result: jobs, errors } = await quiet(() => ef.fetch({ ...TENANT, eightfold: { queries: ['first', 'second', 'third'] } }, ctx));
      jobs.length === 6 && jobs.eightfoldTruncated === true
        && calls.some((c) => params(c).get('query') === 'third')
        && JSON.stringify(jobs.queryScope?.queries) === JSON.stringify(['first', 'second', 'third'])
        && errors.length === 1 && /"second" failed after 0 jobs \(HTTP 503\)/.test(errors[0])
        ? pass('eightfold keeps the other queries\' postings when one query fails with a 5xx, and runs the rest')
        : fail(`5xx in one query: ${jobs.length} jobs, tag=${jobs.eightfoldTruncated}, queries=${calls.map((c) => params(c).get('query')).join(',')}, errors=${JSON.stringify(errors)}`);
    }

    {
      const { ctx } = recording(() => { throw httpErr(503, 'unavailable'); });
      let caught = null;
      try { await quiet(() => ef.fetch({ ...TENANT, eightfold: { queries: ['a', 'b'] } }, ctx)); } catch (e) { caught = e; }
      caught?.status === 503
        ? pass('eightfold rethrows when every query fails on its first page')
        : fail(`all queries failed: ${caught && caught.message}`);
    }

    // The same error object: verify-portals knows its page-budget error by instanceof.
    {
      const probeError = httpErr(404, 'gone');
      const { ctx } = recording(() => { throw probeError; });
      let caught = null;
      try { await ef.fetch({ ...TENANT, eightfold: { queries: ['a', 'b'] } }, { ...ctx, maxPages: 1 }); } catch (e) { caught = e; }
      caught === probeError
        ? pass('eightfold\'s probe rethrows a failed query unwrapped, as the same error object')
        : fail(`probe failure: ${caught && caught.message}`);
    }

    {
      const sleeps = [];
      const { ctx, calls } = recording((c) => {
        if (params(c).get('query') === 'a') throw httpErr(503, 'unavailable');
        return { positions: rows([1]), count: 1 };
      });
      ctx.sleep = async (ms) => { sleeps.push({ ms, before: calls.length }); };
      await quiet(() => ef.fetch({ ...TENANT, eightfold: { queries: ['a', 'b'] } }, ctx));
      const firstB = calls.findIndex((c) => params(c).get('query') === 'b');
      firstB > 0 && sleeps.some((s) => s.before === firstB)
        ? pass('eightfold paces the next query\'s first request after a query that failed before reading a page')
        : fail(`pacing after a failed query: firstB=${firstB} sleeps=${JSON.stringify(sleeps)}`);
    }

    {
      let vTried = 0;
      const { ctx, calls } = recording((c) => {
        const q = params(c).get('query');
        if (q === 'a') {
          vTried += 1;
          if (c.url.includes('/api/apply/v2/jobs')) throw httpErr(403, 'Not authorized for PCSX');
          throw httpErr(503, 'pcsx down');
        }
        return { positions: rows([7]), count: 1 };
      });
      const { result: jobs, errors } = await quiet(() => ef.fetch({ ...TENANT, eightfold: { queries: ['a', 'b'] } }, ctx));
      vTried > 0 && jobs.length === 1 && jobs.truncated?.reason === 'fetch-error'
        && calls.some((c) => params(c).get('query') === 'b') && /"a" failed after 0 jobs/.test(errors[0] ?? '')
        ? pass('eightfold treats a failed PCSX fallback as that query\'s failure, and runs the next query')
        : fail(`pcsx fallback failure: ${jobs.length} jobs, truncated=${JSON.stringify(jobs.truncated)}, errors=${JSON.stringify(errors)}`);
    }

    {
      const { ctx, calls } = recording((c) => {
        if (c.url.includes('/api/apply/v2/jobs')) throw httpErr(403, 'Not authorized for PCSX');
        const q = params(c).get('query');
        if (q === 'a' && startOf(c) === 10) return { unexpected: true };
        return pcsxPage(q === 'a' ? rows(ids(1, 10)) : rows([200]), q === 'a' ? 30 : 1);
      });
      const { result: jobs, errors } = await quiet(() => ef.fetch({ ...TENANT, eightfold: { queries: ['a', 'b'] } }, ctx));
      jobs.length === 11 && jobs.truncated?.reason === 'fetch-error'
        && calls.some((c) => params(c).get('query') === 'b')
        && /"a" failed after 10 jobs \(.*unrecognized \/api\/pcsx\/search body/.test(errors[0] ?? '')
        ? pass('eightfold treats a malformed PCSX page as that query\'s failure, keeping its earlier rows')
        : fail(`malformed pcsx page: ${jobs.length} jobs, truncated=${JSON.stringify(jobs.truncated)}, errors=${JSON.stringify(errors)}`);
    }

    {
      const { ctx } = recording((c) => {
        const q = params(c).get('query');
        if (q === 'a') return { error: 'unavailable' };
        if (q === 'b') return { positions: null, count: 3 };
        return { positions: rows([9]), count: 1 };
      });
      const { result: jobs, errors } = await quiet(() => ef.fetch({ ...TENANT, eightfold: { queries: ['a', 'b', 'c'] } }, ctx));
      const empty = recording(() => ({ positions: [], count: 0 }));
      const { result: none } = await quiet(() => ef.fetch({ ...TENANT, eightfold: { queries: ['a'] } }, empty.ctx));
      jobs.length === 1 && jobs.truncated?.reason === 'fetch-error' && errors.filter((e) => /no positions list/.test(e)).length === 2
        && none.length === 0 && none.truncated === undefined
        ? pass('eightfold treats a query page with no positions list as a failed page, and an empty list as the end')
        : fail(`no positions list: ${jobs.length} jobs, truncated=${JSON.stringify(jobs.truncated)}, errors=${JSON.stringify(errors)}, empty=${none.length}/${JSON.stringify(none.truncated)}`);
    }

    {
      const limit = httpErr(429, 'slow down');
      const { ctx } = recording((c) => {
        if (startOf(c) === 10) throw limit;
        return { positions: rows(ids(1, 10)), count: 40 };
      });
      let caught = null;
      try { await ef.fetch({ ...TENANT, eightfold: { queries: ['a', 'b'] } }, { ...ctx, maxPages: 3 }); } catch (e) { caught = e; }
      caught === limit
        ? pass('eightfold\'s probe of a query walk rethrows a 429 after a page, as the same error object')
        : fail(`probe 429 after a page: ${caught ? caught.message : 'returned instead of throwing'}`);
    }

    {
      const limited = recording((c) => {
        if (params(c).get('query') === 'a' && startOf(c) === 10) throw httpErr(429, 'slow down');
        return { positions: rows(ids(1, 10)), count: 40 };
      });
      const { result: rl } = await quiet(() => ef.fetch({ ...TENANT, eightfold: { queries: ['a'] } }, limited.ctx));
      const capped = recording((c) => ({ positions: rows(ids(1 + startOf(c), 10)), count: 100 }));
      const { result: pc } = await quiet(() => ef.fetch({ ...TENANT, max_pages: 2, eightfold: { queries: ['a'] } }, capped.ctx));
      const full = recording((c) => ({ positions: rows(ids(1 + startOf(c), 10)), count: 100 }));
      const { result: fw } = await quiet(() => ef.fetch({ ...TENANT, max_pages: 2 }, full.ctx));
      rl.truncated?.reason === 'rate-limited' && rl.truncated.fetched === 10 && rl.eightfoldTruncated === true
        && pc.truncated?.reason === 'page-cap' && pc.truncated.fetched === 20
        && fw.truncated?.reason === 'page-cap' && fw.truncated.total === 100
        && boardTruncation(rl)?.reason === 'rate-limited'
        ? pass('eightfold marks a partial board with markTruncated\'s reason and counts, keeping the legacy tag')
        : fail(`truncated reason: rl=${JSON.stringify(rl.truncated)} pc=${JSON.stringify(pc.truncated)} fw=${JSON.stringify(fw.truncated)}`);
    }

    {
      const noId = (n) => ({ name: `No-id role ${n}`, canonicalPositionUrl: `https://microsoft.eightfold.ai/careers/job/noid-${n}`, locations: ['Redmond, WA'] });
      const { ctx } = recording((c) => ({ positions: params(c).get('query') === 'a' ? [noId(1), noId(2)] : [noId(2), noId(3)], count: 2 }));
      const jobs = await ef.fetch({ ...TENANT, eightfold: { queries: ['a', 'b'] } }, ctx);
      jobs.length === 3 && new Set(jobs.map((j) => j.url)).size === 3
        ? pass('eightfold dedupes a posting with no id by its URL across queries')
        : fail(`url-key dedupe: ${jobs.map((j) => j.url).join(' ')}`);
    }

    {
      const { ctx, calls } = recording((c) => {
        const q = params(c).get('query');
        const start = startOf(c);
        return q === 'big'
          ? { positions: rows(ids(1000 + start, 10)), count: 100 }
          : { positions: rows([1]), count: 1 };
      });
      const { result: jobs, errors } = await quiet(() => ef.fetch({ ...TENANT, max_pages: 2, eightfold: { queries: ['small', 'big'] } }, ctx));
      calls.filter((c) => params(c).get('query') === 'big').length === 2 && jobs.length === 21
        && jobs.eightfoldTruncated === true && errors.length === 1 && /"big" truncated at max_pages=2 \(20 of 100 jobs\)/.test(errors[0])
        ? pass('eightfold applies max_pages per query and tags/warns for the query it cut')
        : fail(`per-query cap: ${calls.length} calls, ${jobs.length} jobs, tag=${jobs.eightfoldTruncated}, errors=${JSON.stringify(errors)}`);
    }

    {
      const { ctx, calls } = recording(() => ({ positions: rows(ids(1, 10)), count: 50 }));
      const jobs = await ef.fetch({ ...TENANT, eightfold: { queries: ['a', 'b'] } }, { ...ctx, maxPages: 1 });
      calls.length === 1 && params(calls[0]).get('query') === 'a'
        && JSON.stringify(jobs.queryScope?.queries) === '["a"]' && jobs.eightfoldTruncated === undefined
        ? pass('eightfold probes only the first query, for one page')
        : fail(`probe with queries: ${calls.map((c) => c.url).join(' ')} scope=${JSON.stringify(jobs.queryScope)}`);
    }

    {
      const { ctx, calls } = recording((c) => {
        if (c.url.includes('/api/apply/v2/jobs')) throw httpErr(403, 'Not authorized for PCSX');
        return pcsxPage(rows([params(c).get('query') === 'a' ? 1 : 2]), 1);
      });
      const jobs = await ef.fetch({ ...TENANT, eightfold: { queries: ['a', 'b'], location: 'United States' } }, ctx);
      const pcsx = calls.filter((c) => c.url.includes('/api/pcsx/search'));
      const v2 = calls.filter((c) => c.url.includes('/api/apply/v2/jobs'));
      jobs.length === 2 && v2.length === 1 && pcsx.length === 2
        && pcsx.map((c) => params(c).get('query')).join(',') === 'a,b'
        && pcsx.every((c) => params(c).get('location') === 'United States')
        ? pass('eightfold forwards query/location to PCSX and switches APIs once per run')
        : fail(`pcsx queries: ${calls.map((c) => c.url).join(' ')}`);
    }

    // A search term from portals.yml must not be able to add or override a parameter.
    {
      const url = buildPcsxUrl({ host: 'acme.eightfold.ai', domain: null }, 0, { query: 'a&start=999#x', location: 'São Paulo' });
      const p = new URL(url).searchParams;
      p.get('query') === 'a&start=999#x' && p.getAll('start').join() === '0' && p.get('location') === 'São Paulo' && hostOf(url) === 'acme.eightfold.ai'
        ? pass('eightfold encodes search terms with URLSearchParams (no parameter injection)')
        : fail(`encoded search url: ${url}`);
    }

    {
      const s = resolveSearch({ eightfold: { queries: [' Data Engineer ', '', 'data engineer', 'b'], location: ' United States ' } });
      JSON.stringify(s) === JSON.stringify({ queries: ['Data Engineer', 'b'], location: 'United States' })
        && JSON.stringify(resolveSearch({})) === JSON.stringify({ queries: [], location: null })
        && resolveSearch({ eightfold: { queries: [] } }).queries.length === 0
        ? pass('resolveSearch() trims, drops blank and repeated queries (case-insensitively, first spelling kept), and reads no block as the full walk')
        : fail(`resolveSearch: ${JSON.stringify(s)}`);

      const bad = [
        { eightfold: 'data engineer' },
        { eightfold: { queries: 'data engineer' } },
        { eightfold: { queries: ['ok', 42] } },
        { eightfold: { queries: ['ok'], location: ['United States'] } },
        { eightfold: { query: ['data engineer'] } },
        { eightfold: { queries: ['  ', ''] } },
        // A YAML key left blank is null, and must not start the full walk the block is there to avoid.
        { eightfold: { queries: null } },
        { eightfold: { queries: ['ok'], location: null } },
      ];
      let touched = false;
      const throwing = [];
      for (const extra of bad) {
        try {
          await ef.fetch({ ...TENANT, ...extra }, { transport: 'http', sleep: async () => {}, fetchJson: async () => { touched = true; return {}; } });
        } catch (e) {
          if (/eightfold\.(queries|location)|eightfold: block/.test(e.message)) throwing.push(extra);
        }
      }
      throwing.length === bad.length && !touched
        ? pass(`eightfold rejects ${bad.length} malformed eightfold blocks before any request`)
        : fail(`malformed config: ${throwing.length}/${bad.length} threw, fetchJson called=${touched}`);
    }

    {
      const { ctx, calls } = recording(() => ({ positions: rows([1]), count: 1 }));
      const { result: jobs, errors } = await quiet(() => ef.fetch({ ...TENANT, eightfold: { location: 'United States' } }, ctx));
      !params(calls[0]).has('location') && jobs.queryScope === undefined && errors.some((e) => /eightfold\.location.*eightfold\.queries/.test(e))
        ? pass('eightfold warns that eightfold.location applies only with eightfold.queries, and walks the full board')
        : fail(`location only: ${calls[0]?.url} errors=${JSON.stringify(errors)}`);
    }
  }

} catch (e) {
  fail(`eightfold provider tests crashed: ${e.message}`);
}
