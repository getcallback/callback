// tests/providers/google.test.mjs — google provider contract.
import { pass, fail, ROOT } from '../helpers.mjs';
import { join } from 'path';
import { pathToFileURL } from 'url';

console.log('\nProvider — google');

try {
  const mod = await import(pathToFileURL(join(ROOT, 'engine/providers/google.mjs')).href);
  const provider = mod.default;

  if (provider.id === 'google') pass('google.id is "google"');
  else fail(`google.id is ${JSON.stringify(provider.id)}`);

  if (provider.detect({ name: 'X' }) === null) pass('google.detect() returns null with no config');
  else fail('google.detect() should return null with no config');

  if (provider.detect({ name: 'X', careers_url: 'https://example.com/careers' }) === null) {
    pass('google.detect() ignores careers_url — config key only');
  } else {
    fail('google.detect() should not fire on careers_url alone');
  }

  if (typeof provider.fetch === 'function') pass('google.fetch() is callable');
  else fail('google.fetch() is not a function');

  // A ctx that records each request. A no-op sleep keeps retry backoff instant.
  const recordingCtx = (respond) => {
    const calls = [];
    const fetchText = async (url, opts = {}) => { const call = { url, opts, n: calls.length }; calls.push(call); return respond(call); };
    return { calls, ctx: { transport: 'http', sleep: async () => {}, fetchText, fetchJson: async () => { throw new Error('google must not call fetchJson'); } } };
  };

  // ── feed mode: one GET of the public jobs/feed.xml ──
  {
    const { parseFeed, feedMatchesLocation } = mod;
    const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const feedJob = ({ id, title, employer = 'Google', published = '2026-11-20T08:00:00.000Z', html = '<p>Role</p>', places = [['Austin', 'TX', 'USA']] }) =>
      `<job><published>${published}</published><jobid>${id}</jobid><title>${title}</title><description>${esc(html)}</description>`
      + `<url>https://careers.google.com/jobs/results/${id}-x/</url><employer>${employer}</employer>`
      + `<locations>${places.map(([c, s, k]) => `<location><city>${c}</city>${s ? `<state>${s}</state>` : '<state/>'}<country>${k}</country></location>`).join('')}</locations></job>`;
    const wrap = (jobs) => `<?xml version="1.0" encoding="UTF-8"?><jobs><updated>2026-11-30T00:00:00Z</updated>${jobs.join('')}</jobs>`;
    // The fetch path enforces the 1000-posting floor, so pad with filler postings.
    const filler = Array.from({ length: 1000 }, (_, i) => feedJob({ id: String(1000 + i), title: `Filler ${i}`, places: [['Tokyo', '', 'Japan']] }));
    const FEED_ENTRY = { name: 'Google', google: { location: 'United States' } };
    const feedXml = wrap([
      feedJob({ id: '111', title: 'Staff Engineer, T&amp;amp;I Systems, YouTube', employer: 'YouTube', html: '<h3>Minimum qualifications:</h3><ul><li>8 years of experience.</li></ul>&nbsp;Salary &lt; 200k', places: [['Austin', 'TX', 'USA'], ['London', '', 'UK']] }),
      feedJob({ id: '222', title: 'Researcher', employer: 'DeepMind', places: [['London', '', 'UK']] }),
      feedJob({ id: '333', title: 'Analyst', published: 'not-a-date', html: '', places: [['Remote', '', 'USA']] }),
      '<job><jobid>abc</jobid><title>Bad id</title></job>',
      '<job><jobid>444</jobid><title></title></job>',
      ...filler,
    ]);
    const { ctx, calls } = recordingCtx(() => feedXml);
    const jobs = await provider.fetch(FEED_ENTRY, ctx);

    calls.length === 1 && calls[0].url === 'https://www.google.com/about/careers/applications/jobs/feed.xml' && calls[0].opts?.redirect === 'error'
      ? pass('feed mode makes one GET of feed.xml with redirect:"error"')
      : fail(`feed requests: ${JSON.stringify(calls.map((c) => [c.url, c.opts]))}`);
    calls[0]?.opts?.maxBytes > 10 * 1024 * 1024
      ? pass('feed mode raises maxBytes above the 10 MB default (the feed is ~17 MB)')
      : fail(`feed maxBytes: ${calls[0]?.opts?.maxBytes}`);
    jobs.map((j) => j.externalId).join(',') === '111,333'
      ? pass('feed mode filters by location client-side (United States = the feed\'s "USA") and skips malformed rows')
      : fail(`feed ids: ${jobs.map((j) => j.externalId)}`);
    const a = jobs[0];
    a?.url === 'https://www.google.com/about/careers/applications/jobs/results/111' && a.company === 'YouTube'
      ? pass('feed rows use the canonical id-only URL and the employer as company')
      : fail(`feed row: ${JSON.stringify(a)}`);
    a?.title === 'Staff Engineer, T&I Systems, YouTube'
      ? pass('feed titles are decoded through the double escaping')
      : fail(`feed title: ${a?.title}`);
    a?.postedAt === Date.parse('2026-11-20T08:00:00.000Z')
      && a.location === 'Austin, TX, USA; London, UK'
      && JSON.stringify(a.locations) === JSON.stringify(['Austin, TX, USA', 'London, UK'])
      ? pass('feed rows carry postedAt and the structured locations')
      : fail(`feed date/locations: ${JSON.stringify(a)}`);
    /8 years of experience/.test(a?.description ?? '') && !/<[a-z]/i.test(a?.description ?? '') && /Salary < 200k/.test(a?.description ?? '')
      ? pass('feed rows carry the description as plain text (tags stripped, entities decoded)')
      : fail(`feed description: ${JSON.stringify(a?.description)}`);
    const noDate = jobs.find((j) => j.externalId === '333');
    noDate && !('postedAt' in noDate) && !('description' in noDate)
      ? pass('feed row with an unparsable date or empty description omits those keys')
      : fail(`feed sparse row: ${JSON.stringify(noDate)}`);
    jobs.length === 2 && !jobs.some((j) => j.company === 'Google DeepMind')
      ? pass('feed mode leaves out postings outside the location')
      : fail('feed location leak');

    // location: other places; an unset location is the provider's "United States" default.
    const uk = await provider.fetch({ name: 'Google', google: { location: 'United Kingdom' } }, recordingCtx(() => feedXml).ctx);
    uk.map((j) => j.externalId).join(',') === '111,222'
      ? pass('feed location aliases United Kingdom to the feed\'s "UK"')
      : fail(`feed uk: ${uk.map((j) => j.externalId)}`);
    uk.find((j) => j.externalId === '222')?.company === 'Google DeepMind'
      ? pass('feed names the DeepMind employer "Google DeepMind"')
      : fail('feed DeepMind company');
    const dflt = await provider.fetch({ name: 'Google', google: {} }, recordingCtx(() => feedXml).ctx);
    dflt.map((j) => j.externalId).join(',') === '111,333'
      ? pass('feed with no location uses the provider default, United States')
      : fail(`feed default location: ${dflt.map((j) => j.externalId)}`);
    feedMatchesLocation([{ city: 'Austin', state: 'TX', country: 'USA' }], 'Austin')
      && feedMatchesLocation([{ city: 'Austin', state: 'TX', country: 'USA' }], 'tx')
      && feedMatchesLocation([{ city: 'Austin', state: 'TX', country: 'USA' }], 'Austin, TX, USA')
      && !feedMatchesLocation([{ city: 'Austin', state: 'TX', country: 'USA' }], 'Canada')
      && !feedMatchesLocation([], 'United States')
      ? pass('feedMatchesLocation matches country, state, city and the full line')
      : fail('feedMatchesLocation wrong');

    // robots.txt closes the result pages, so an entry written for them reads the feed as well.
    const old = recordingCtx(() => feedXml);
    await provider.fetch({ name: 'Google', google: { full_board: true, queries: ['x'] }, max_pages: 5 }, old.ctx);
    old.calls.length === 1 && old.calls[0].url.endsWith('/feed.xml')
      ? pass('an entry with queries or full_board makes the one feed request and no page walk')
      : fail(`old entry: ${old.calls.map((c) => c.url)}`);

    // Fail loudly, never a silent empty board.
    const guard = async (xml, re, label) => {
      let thrown = null;
      try { await provider.fetch(FEED_ENTRY, recordingCtx(() => xml).ctx); } catch (e) { thrown = e; }
      thrown && re.test(thrown.message) ? pass(label) : fail(`${label}: got ${thrown?.message}`);
    };
    await guard('<!doctype html><html><body>consent</body></html>', /no <jobs> root/, 'feed that is not the jobs feed throws');
    await guard(feedXml.replace(/<\/jobs>\s*$/, ''), /truncated/, 'feed with no closing </jobs> throws');
    await guard(wrap(filler.slice(0, 5)), /parsed 5 jobs.*expected at least 1000/, 'feed below the sanity floor throws');
    await guard('<jobs></jobs>', /parsed 0 jobs/, 'an empty <jobs> feed throws, not []');
    parseFeed(wrap([feedJob({ id: '1', title: 'One' })]), { minJobs: 1 }).length === 1
      ? pass('parseFeed honours a lower minJobs for unit use')
      : fail('parseFeed minJobs');

    // Malformed nesting must not pair one posting's id with another's title.
    const nested = wrap([feedJob({ id: '5', title: 'Five' })]).replace('</jobs>',
      '<job><jobid>999</jobid><job><jobid>111</jobid><title>Engineer</title></job></jobs>');
    let nestErr = null;
    try { parseFeed(nested, { minJobs: 1 }); } catch (e) { nestErr = e; }
    nestErr && /malformed feed/.test(nestErr.message)
      ? pass('feed with a missing </job> throws instead of mixing two postings')
      : fail(`feed nesting: ${nestErr?.message}`);
    let extraClose = null;
    try { parseFeed(wrap([feedJob({ id: '5', title: 'Five' }), '</job>']), { minJobs: 1 }); } catch (e) { extraClose = e; }
    extraClose && /malformed feed/.test(extraClose.message)
      ? pass('feed with a stray </job> throws')
      : fail(`feed stray close: ${extraClose?.message}`);
    // The same break inside an otherwise full-size feed passes the 1000-posting floor, so only the nesting check can catch it.
    await guard(feedXml.replace('</jobs>', '<job><jobid>999</jobid><job><jobid>111</jobid><title>Engineer</title></job></jobs>'),
      /malformed feed/, 'a missing </job> in a full-size feed is caught by the nesting check, not the floor');

    // Rows carry the posting identity, the id kept as a string (ids exceed 2^53).
    const bigId = '133119160782594758';
    const idJobs = await provider.fetch(FEED_ENTRY, recordingCtx(() => wrap([feedJob({ id: bigId, title: 'Big' }), ...filler])).ctx);
    JSON.stringify(idJobs[0]?.listingIdentity) === JSON.stringify({ ats_provider: 'google', board_slug: 'google', posting_id: bigId })
      && idJobs[0].externalId === bigId
      ? pass('feed rows carry listingIdentity with the string posting id, and keep externalId')
      : fail(`feed listingIdentity: ${JSON.stringify(idJobs[0])}`);

    // A padded jobid keeps the row (URL dedup) but never gets a posting identity.
    const padded = await provider.fetch(FEED_ENTRY, recordingCtx(() => wrap([
      feedJob({ id: `  ${bigId}  `, title: 'Padded' }), feedJob({ id: '777', title: 'Clean' }), ...filler])).ctx);
    const pRow = padded.find((j) => j.title === 'Padded');
    const cRow = padded.find((j) => j.title === 'Clean');
    pRow && pRow.url.endsWith(`/results/${bigId}`) && !('listingIdentity' in pRow)
      && cRow?.listingIdentity?.posting_id === '777'
      ? pass('a padded jobid keeps its row and URL but gets no listingIdentity; a clean id still does')
      : fail(`padded identity: ${JSON.stringify([pRow, cRow])}`);

    // Probe and failure: one request, rejection propagates unwrapped.
    const probe = recordingCtx(() => feedXml);
    await provider.fetch(FEED_ENTRY, { ...probe.ctx, maxPages: 1 });
    probe.calls.length === 1 ? pass('feed under ctx.maxPages makes one request') : fail(`feed probe: ${probe.calls.length}`);
    const boom = Object.assign(new Error('Service Unavailable'), { status: 503 });
    let thrown = null;
    try { await provider.fetch(FEED_ENTRY, { ...recordingCtx(() => { throw boom; }).ctx, maxPages: 1 }); } catch (e) { thrown = e; }
    thrown === boom ? pass('feed propagates a fetch rejection unwrapped') : fail(`feed rejection: ${thrown?.message}`);
  }

} catch (e) {
  fail(`google provider tests crashed: ${e.message}`);
}
