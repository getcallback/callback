// One posting must give one dedup key, from any query string and any line shape of pipeline.md.
// A missed key re-adds a job, but a wrong key hides a real one.
import { pass, fail, ROOT } from './helpers.mjs';
import { join } from 'path';
import { pathToFileURL } from 'url';
import { collectSeenUrls } from '../engine/scan.mjs';

console.log('\nscan.mjs — normalizeUrlForDedup() ignores tracking params, preserves identity');
try {
  const { normalizeUrlForDedup, seenJobKey } = await import(pathToFileURL(join(ROOT, 'engine/scan.mjs')).href);

  // StepStone makes a new `rltr` value on every request.
  const SS = 'https://www.stepstone.de/stellenangebote--AI-Engineer-Berlin-Acme--12345-inline.html';
  const a = normalizeUrlForDedup(`${SS}?rltr=23_23_25_seorl_a_0_0_0_0_1_0`);
  const b = normalizeUrlForDedup(`${SS}?rltr=42_17_25_seorl_r_0_0_0_0_1_0`);
  if (a === b && a === normalizeUrlForDedup(SS)) pass('rltr variants collapse onto the bare posting key');
  else fail(`rltr = ${JSON.stringify({ a, b, bare: normalizeUrlForDedup(SS) })}`);

  const utm = normalizeUrlForDedup('https://jobs.example.com/j/7?utm_source=x&utm_medium=y&utm_campaign=z');
  if (utm === 'https://jobs.example.com/j/7') pass('utm_* parameters are stripped');
  else fail(`utm = ${utm}`);

  const gh1 = normalizeUrlForDedup('https://boards.greenhouse.io/acme/jobs/1?gh_jid=1');
  const gh2 = normalizeUrlForDedup('https://boards.greenhouse.io/acme/jobs/1?gh_jid=2');
  if (gh1 !== gh2) pass('identity params (gh_jid) stay distinct');
  else fail(`collapsed distinct gh_jid postings onto ${gh1}`);

  // Single-page job boards keep the identity in the fragment.
  const hashJob1 = normalizeUrlForDedup('https://jobs.example.com/careers#/job/123');
  const hashJob2 = normalizeUrlForDedup('https://jobs.example.com/careers#/jobs/456');
  if (hashJob1 !== hashJob2) pass('recognized hash-route job IDs stay distinct');
  else fail(`collapsed distinct hash-route postings onto ${hashJob1}`);

  const preExistingInternalParam = normalizeUrlForDedup(
    'https://jobs.example.com/careers?_callback_fragment_job_id=query-id#/jobs/hash-id',
  );
  const fragmentParams = new URL(preExistingInternalParam).searchParams.getAll('_callback_fragment_job_id');
  if (fragmentParams.includes('query-id') && fragmentParams.includes('hash-id')) {
    pass('pre-existing internal fragment key is preserved beside promoted hash job ID');
  } else {
    fail(`pre-existing fragment query key was overwritten: ${preExistingInternalParam}`);
  }

  const cosmeticHash = normalizeUrlForDedup('https://jobs.example.com/careers#apply');
  const fragmentFree = normalizeUrlForDedup('https://jobs.example.com/careers');
  if (cosmeticHash === fragmentFree) pass('cosmetic fragments still collapse onto the fragment-free key');
  else fail(`cosmetic fragment changed the key: ${JSON.stringify({ cosmeticHash, fragmentFree })}`);

  const mixedUrl = normalizeUrlForDedup('https://jobs.example.com/j?gh_jid=9&rltr=abc&utm_source=feed');
  const boardUrl = normalizeUrlForDedup('https://boards.greenhouse.io/acme/jobs/9');
  if (mixedUrl.includes('gh_jid=9') && boardUrl.includes('gh_jid') === false && boardUrl.includes('boards.greenhouse.io')) {
    pass('normalizeUrlForDedup stays a URL and keeps gh_jid');
  } else fail(`URL shape = ${JSON.stringify({ mixedUrl, boardUrl })}`);
  const mixed = seenJobKey('https://jobs.example.com/j?gh_jid=9&rltr=abc&utm_source=feed');
  const board = seenJobKey('https://boards.greenhouse.io/acme/jobs/9');
  if (mixed === 'greenhouse:9' && mixed === board) pass('gh_jid and the Greenhouse board URL share one same-job key');
  else fail(`mixed query = ${JSON.stringify({ mixed, board })}`);

  const plain = 'https://jobs.ashbyhq.com/acme/abc-123';
  if (normalizeUrlForDedup(plain) === plain) pass('a tracking-free URL is left unchanged');
  else fail(`plain = ${normalizeUrlForDedup(plain)}`);

  // `local:` parses as a URL scheme and must come back unchanged.
  const local = 'local:jds/acme-ai-engineer.md';
  if (normalizeUrlForDedup(local) === local) pass('local: pipeline entries round-trip unchanged');
  else fail(`local = ${normalizeUrlForDedup(local)}`);

  const bare = 'jds/acme-ai-engineer.md';
  if (normalizeUrlForDedup(bare) === bare) pass('scheme-less values pass through unchanged');
  else fail(`scheme-less = ${normalizeUrlForDedup(bare)}`);

  // A blank cell must not become a key that all blank cells share.
  if (normalizeUrlForDedup('') === '' && normalizeUrlForDedup(null) === null && normalizeUrlForDedup(undefined) === undefined) {
    pass('empty/nullish input is returned unchanged');
  } else {
    fail('empty/nullish input should be returned unchanged');
  }
} catch (err) {
  fail(`scan.mjs normalizeUrlForDedup tests crashed: ${err && err.message}`);
}

console.log('\nscan.mjs — collectSeenUrls() finds the URL in every documented pipeline.md shape');
try {
  const { seenJobKey } = await import(pathToFileURL(join(ROOT, 'engine/scan.mjs')).href);

  // The shapes the modes document.
  const SHAPES = [
    ['- [ ] https://boards.greenhouse.io/acme/jobs/1 | Acme Corp | Staff Engineer',
      'https://boards.greenhouse.io/acme/jobs/1', 'pending entry (URL first)'],
    ['- [x] #143 | https://jobs.example.com/posting/2 | Acme Corp | AI PM | 4.2/5 | PDF ✅',
      'https://jobs.example.com/posting/2', 'processed entry led by a report number'],
    // The report link is not the URL of the posting.
    ['- [x] [144](reports/144-acme-2026-01-01.md) | https://jobs.example.com/posting/3 | Acme Corp | Solutions Architect | 3.1/5 | PDF ❌',
      'https://jobs.example.com/posting/3', 'processed entry led by a report link'],
    ['- [x] #-- | https://jobs.example.com/posting/4 | skipped (pre-screen mismatch: not a North Star archetype)',
      'https://jobs.example.com/posting/4', 'pre-screen discard'],
    // The `~~` must not become part of the URL.
    ['- [x] ~~https://jobs.example.com/posting/5 | Acme Corp | Backend Engineer~~ — posting expired (liveness sweep)',
      'https://jobs.example.com/posting/5', 'expired entry with a URL'],
    ['- [x] ~~Acme Corp | Data Engineer~~ — oferta nieaktywna', null, 'expired entry without a URL'],
  ];

  const seenUrlsFor = (pipelineText) => collectSeenUrls({ pipelineText }).seen;

  const seen = seenUrlsFor(SHAPES.map(([line]) => line).join('\n') + '\n');

  for (const [, url, label] of SHAPES) {
    if (!url) continue;
    if (seen.has(seenJobKey(url))) pass(`pipeline.md: ${label} reaches the URL gate`);
    else fail(`pipeline.md: ${label} did not reach the URL gate — ${url} is missing`);
  }

  const expected = SHAPES.filter(([, url]) => url).length;
  if (seen.size === expected) pass(`pipeline.md: ${expected} URL-bearing shapes seed exactly ${expected} keys`);
  else fail(`expected ${expected} keys, got ${seen.size}: [${[...seen].join(', ')}]`);

  // pipeline.md is edited by hand: checkbox syntax inside a note must not seed its link.
  const prose = 'Reminder: - [ ] chase the recruiter, posting is https://jobs.example.com/posting/9 (still open)';
  if (seenUrlsFor(prose + '\n').size === 0) pass('pipeline.md: mid-line checkbox syntax in prose seeds nothing');
  else fail(`prose line seeded a URL: [${[...seenUrlsFor(prose + '\n')].join(', ')}]`);

  const indented = '  - [ ] https://jobs.example.com/posting/10 | Acme Corp | Staff Engineer';
  if (seenUrlsFor(indented + '\n').has(seenJobKey('https://jobs.example.com/posting/10'))) {
    pass('pipeline.md: an indented entry still reaches the URL gate');
  } else {
    fail('indented entry did not reach the URL gate');
  }

  // Only whitespace and `|` end a URL: `~` and `)` are ordinary URL characters, and a cut key hides other jobs.
  for (const [url, label] of [
    ['https://jobs.example.com/~acme/jobs/11', 'a tilde path survives intact'],
    ['https://jobs.example.com/jobs/12(eu)', 'a parenthesised suffix survives intact'],
  ]) {
    const got = seenUrlsFor(`- [ ] ${url} | Acme Corp | Staff Engineer\n`);
    if (got.size === 1 && got.has(seenJobKey(url))) pass(`pipeline.md: ${label}`);
    else fail(`${label} — expected [${seenJobKey(url)}], got [${[...got].join(', ')}]`);
  }
} catch (err) {
  fail(`scan.mjs collectSeenUrls tests crashed: ${err && err.message}`);
}

console.log('\nscan.mjs — one Microsoft requisition, one dedup key in either URL shape');
try {
  const { normalizeUrlForDedup, seenJobKey } = await import(pathToFileURL(join(ROOT, 'engine/scan.mjs')).href);
  const job = 'https://apply.careers.microsoft.com/careers/job/1970000000000001';
  const pid = 'https://apply.careers.microsoft.com/careers?pid=1970000000000001&domain=microsoft.com&hl=en';
  const other = 'https://apply.careers.microsoft.com/careers?pid=1970000000000002&domain=microsoft.com';
  if (normalizeUrlForDedup(job) === normalizeUrlForDedup(pid) && seenJobKey(job) === seenJobKey(pid)) {
    pass('the job-path and pid shapes share one scan dedup key');
  } else fail(`Microsoft keys differ: ${JSON.stringify({ a: seenJobKey(job), b: seenJobKey(pid) })}`);
  const dotted = 'https://apply.careers.microsoft.com./careers/job/1970000000000001';
  if (normalizeUrlForDedup(dotted) === normalizeUrlForDedup(pid) && seenJobKey(dotted) === seenJobKey(pid)) {
    pass('a trailing-dot Microsoft host gets the same scan dedup key');
  } else fail(`trailing-dot Microsoft host keys differ: ${JSON.stringify({ a: normalizeUrlForDedup(dotted), b: normalizeUrlForDedup(pid) })}`);
  const tagged = 'https://apply.careers.microsoft.com/careers/job/1970000000000001?gh_jid=42';
  if (seenJobKey(tagged) === seenJobKey(pid)) pass('a Microsoft link carrying a gh_jid keeps the pid scan key');
  else fail(`gh_jid Microsoft link keys differ: ${JSON.stringify({ a: seenJobKey(tagged), b: seenJobKey(pid) })}`);
  if (seenJobKey(pid) !== seenJobKey(other) && normalizeUrlForDedup(pid) !== normalizeUrlForDedup(other)) {
    pass('a different Microsoft pid is a different posting');
  } else fail('two Microsoft pids collapsed onto one key');
  const { seen } = collectSeenUrls({ pipelineText: `- [x] ${job} | Microsoft | Software Engineer II\n` });
  if (seen.has(seenJobKey(pid))) pass('a pipeline.md row in the job-path shape recognises the feed shape');
  else fail('feed-shape Microsoft URL not recognised against a job-path row in pipeline.md');
} catch (err) {
  fail(`scan.mjs Microsoft dedup tests crashed: ${err && err.message}`);
}
