// Guards URL-keyed dedup, through the real merge-tracker.mjs CLI.
import { ADDITION_LABELS, pass, fail } from './helpers.mjs';
import assert from 'node:assert';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { extractCellUrl, extractReqNumber } from '../engine/tracker-parse.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const MERGE = join(HERE, '..', 'engine/merge-tracker.mjs');
const ok = (name, fn) => { try { fn(); pass(name); } catch (e) { fail(`${name} — ${e.message}`); } };

const HEADER = '| # | Date | Company | Role | Score | Status | PDF | Report | Notes | URL |';
const SEP = '|---|---|---|---|---|---|---|---|---|---|';

function makeEnv() {
  const base = mkdtempSync(join(tmpdir(), 'merge-url-test-'));
  const dataDir = join(base, 'data');
  const addDir = join(base, 'additions');
  const reportsDir = join(base, 'reports');
  mkdirSync(dataDir, { recursive: true });
  mkdirSync(addDir, { recursive: true });
  mkdirSync(reportsDir, { recursive: true });
  const tracker = join(dataDir, 'applications.md');
  return { base, dataDir, addDir, reportsDir, tracker };
}
function writeTracker(env, rows) {
  writeFileSync(env.tracker, ['# Applications Tracker', '', HEADER, SEP, ...rows, ''].join('\n'));
}
function addTsv(env, name, cols) {
  writeFileSync(join(env.addDir, name), ADDITION_LABELS + cols.join('\t'));
}
function runMerge(env, args = []) {
  // Drop every other CALLBACK_* override.
  const childEnv = {
    ...process.env,
    CALLBACK_ROOT: env.base,
    CALLBACK_TRACKER: env.tracker,
    CALLBACK_ADDITIONS: env.addDir,
  };
  delete childEnv.CALLBACK_DATA_DIR;
  delete childEnv.CALLBACK_CODE_ROOT;
  // A developer's own aggregator list could split the pairs these cases name.
  delete childEnv.CALLBACK_AGGREGATOR_DOMAINS;
  // CSV-import mode turns off the fuzzy company+title tier.
  return execFileSync('node', [MERGE, ...args], { encoding: 'utf-8', env: childEnv });
}
function trackerRows(env) {
  // Not any `---`: a Workday URL can contain it.
  return readFileSync(env.tracker, 'utf-8').split('\n').filter(l => l.startsWith('|') && !/^\|[\s|:-]+\|\s*$/.test(l) && !/^\|\s*#\s*\|/.test(l));
}
// The cell itself: a substring of the row would also match a URL in Notes.
function urlCell(row) {
  const cells = row.split('|').map(s => s.trim());
  return cells[cells.length - 2] ?? '';
}
/** The posting URL the row keys on, whichever form the cell is written in. */
function urlHref(row) {
  return extractCellUrl(urlCell(row));
}
const cleanup = (env) => rmSync(env.base, { recursive: true, force: true });

console.log('\nmerge-tracker — deterministic URL dedup');

ok('THE BUG: two distinct same-company roles with different URLs stay two rows', () => {
  const env = makeEnv();
  try {
    writeTracker(env, [
      '| 1 | 2026-06-01 | Google | Strategy and Operations Lead | 3.8/5 | Evaluated | ❌ | [1](reports/1-google-2026-06-01.md) | n | https://www.google.com/about/careers/applications/jobs/results/111-strategy-and-operations-lead |',
    ]);
    addTsv(env, '2-google.tsv', ['2', '2026-06-25', 'Google', 'Strategy and Operations Senior Associate, gTech Ads', 'Evaluated', '3.9/5', '❌', '[2](reports/2-google-2026-06-25.md)', 'n', 'https://www.google.com/about/careers/applications/jobs/results/222-gtech-ads']);
    runMerge(env);
    const rows = trackerRows(env);
    assert.equal(rows.length, 2, `expected 2 rows, got ${rows.length}`);
  } finally { cleanup(env); }
});

ok('a NEW row is written WITH its URL (the key must exist to ever match)', () => {
  const env = makeEnv();
  try {
    const url = 'https://boards.greenhouse.io/acme/jobs/9001';
    writeTracker(env, []);
    addTsv(env, '1-acme.tsv', ['1', '2026-06-25', 'Acme', 'Corporate Strategy Manager', 'Evaluated', '4.1/5', '❌', '[1](reports/1-acme.md)', 'n', url]);
    runMerge(env);
    const rows = trackerRows(env);
    assert.equal(rows.length, 1);
    assert.equal(urlHref(rows[0]), url, 'new row carries its posting URL');
    // The label is exact: a hand-rolled one could hold a pipe and shift the columns.
    assert.equal(urlCell(rows[0]), `[greenhouse](${url})`, 'new row renders the URL as a labelled markdown link');

    addTsv(env, '2-acme.tsv', ['2', '2026-06-26', 'Acme', 'Corporate Strategy Manager, Growth', 'Evaluated', '4.2/5', '❌', '[2](reports/2-acme.md)', 'n', 'https://boards.greenhouse.io/acme/jobs/9002']);
    runMerge(env);
    assert.equal(trackerRows(env).length, 2, 'Pass 0 keeps the two postings apart on the very next run');
  } finally { cleanup(env); }
});

ok('THE REGRESSION: a 9-col re-eval UPDATES a URL-bearing row, never duplicates it', () => {
  const env = makeEnv();
  try {
    const url = 'https://boards.greenhouse.io/acme/jobs/9001';
    writeTracker(env, [
      `| 1 | 2026-06-01 | Acme | Strategy Manager | 4.0/5 | Applied | ✅ | [1](reports/1-acme.md) | n | ${url} |`,
    ]);
    // No url field at all: an absent key is not a different posting.
    addTsv(env, '1-acme.tsv', ['1', '2026-06-20', 'Acme', 'Strategy Manager', 'Applied', '4.4/5', '✅', '[1](reports/1-acme.md)', 're-eval']);
    runMerge(env);
    const rows = trackerRows(env);
    assert.equal(rows.length, 1, `expected the row to be UPDATED, got ${rows.length} rows (duplicate)`);
    assert.ok(rows[0].includes('4.4/5'), 're-eval score written through');
    assert.equal(urlHref(rows[0]), url, 'the row kept its key');
  } finally { cleanup(env); }
});

ok('a placeholder **URL:** never becomes a key (no cross-company collapse)', () => {
  const env = makeEnv();
  try {
    writeTracker(env, []);
    addTsv(env, '1-acme.tsv', ['1', '2026-06-01', 'Acme', 'Strategy Manager', 'Evaluated', '4.0/5', '❌', '[1](reports/1-acme.md)', 'n']);
    addTsv(env, '2-globex.tsv', ['2', '2026-06-02', 'Globex', 'Finance Lead', 'Evaluated', '3.9/5', '❌', '[2](reports/2-globex.md)', 'n']);
    // One empty header, one placeholder.
    writeFileSync(join(env.reportsDir, '1-acme.md'), '**Score:** 4.0/5\n**URL:**\n**Legitimacy:** verified\n');
    writeFileSync(join(env.reportsDir, '2-globex.md'), '**Score:** 3.9/5\n**URL:** N/A\n**Legitimacy:** verified\n');
    runMerge(env);
    const rows = trackerRows(env);
    assert.equal(rows.length, 2, 'both reports lack a real URL, so the two rows stay apart');
    for (const r of rows) {
      assert.ok(!r.includes('**Legitimacy:**'), 'never captures the following header line');
      assert.ok(!/\|\s*(N\/A|TBD)\s*\|\s*$/i.test(r), 'never writes a placeholder as a key');
    }
  } finally { cleanup(env); }
});

ok('an update keeps the URL cell (key survives a re-eval)', () => {
  const env = makeEnv();
  try {
    const url = 'https://job-boards.greenhouse.io/doordashusa/jobs/8027044';
    writeTracker(env, [
      `| 4 | 2026-06-01 | DoorDash | Senior Associate, Finance & Strategy | 4.0/5 | Evaluated | ❌ | [4](reports/4-dd.md) | good | ${url} |`,
    ]);
    addTsv(env, '4-dd.tsv', ['4', '2026-06-25', 'DoorDash', 'Senior Associate, Finance & Strategy', 'Evaluated', '4.4/5', '❌', '[4](reports/4-dd.md)', 're-eval', url]);
    runMerge(env);
    const rows = trackerRows(env);
    assert.equal(rows.length, 1);
    assert.equal(urlHref(rows[0]), url, 'update path did not blank the URL cell');
    assert.ok(rows[0].includes('4.4/5'), 're-eval score written through');
  } finally { cleanup(env); }
});

ok('control: same two WITHOUT urls collapse (legacy fuzzy fallback)', () => {
  const env = makeEnv();
  try {
    // A pair roleFuzzyMatch still counts as the same opening.
    writeTracker(env, [
      '| 1 | 2026-06-01 | Google | Strategy and Operations Lead | 3.8/5 | Evaluated | ❌ | [1](reports/1-google.md) | n |  |',
    ]);
    addTsv(env, '2-google.tsv', ['2', '2026-06-25', 'Google', 'Strategy & Operations Lead', 'Evaluated', '3.9/5', '❌', '[2](reports/2-google.md)', 'n']);
    runMerge(env);
    assert.equal(trackerRows(env).length, 1, 'no-URL rows still collapse via fuzzy (fallback)');
  } finally { cleanup(env); }
});

ok('URL match → last-write-wins, even when the new score is LOWER', () => {
  const env = makeEnv();
  try {
    const url = 'https://explore.jobs.netflix.net/careers/job/790316748684';
    writeTracker(env, [
      `| 5 | 2026-06-01 | Netflix | Associate, Product FP&A | 4.4/5 | Evaluated | ❌ | [5](reports/5-netflix.md) | stale wrong-high | ${url} |`,
    ]);
    addTsv(env, '5-netflix.tsv', ['5', '2026-06-25', 'Netflix', 'Associate, Product FP&A', 'Evaluated', '2.8/5', '❌', '[5](reports/5-netflix.md)', 'corrected', url]);
    runMerge(env);
    const rows = trackerRows(env);
    assert.equal(rows.length, 1, 'same URL → one row');
    assert.ok(rows[0].includes('2.8/5'), 'LWW: corrected lower score wins (not pinned at 4.4)');
    assert.ok(!rows[0].includes('4.4/5'), 'stale wrong-high score is gone');
  } finally { cleanup(env); }
});

ok('URL match → status never downgrades (monotonic funnel)', () => {
  const env = makeEnv();
  try {
    const url = 'https://job-boards.greenhouse.io/doordashusa/jobs/8027044';
    writeTracker(env, [
      `| 7 | 2026-06-01 | DoorDash | Senior Associate, Finance & Strategy | 4.0/5 | Interview | ✅ | [7](reports/7-dd.md) | n | ${url} |`,
    ]);
    addTsv(env, '7-dd.tsv', ['7', '2026-06-25', 'DoorDash', 'Senior Associate, Finance & Strategy', 'Evaluated', '4.3/5', '❌', '[7](reports/7-dd.md)', 're-eval', url]);
    runMerge(env);
    const rows = trackerRows(env);
    assert.equal(rows.length, 1);
    assert.ok(rows[0].includes('Interview'), 'status stays Interview, not downgraded to Evaluated');
    assert.ok(rows[0].includes('4.3/5'), 'score advances via LWW');
    assert.ok(rows[0].includes('✅'), 'PDF ✅ is not lost to a ❌ re-evaluation (monotonic)');
  } finally { cleanup(env); }
});

ok('terminal status (Rejected) is absorbing — re-eval cannot revive it', () => {
  const env = makeEnv();
  try {
    const url = 'https://jobs.ashbyhq.com/openai/abc';
    writeTracker(env, [
      `| 9 | 2026-06-01 | OpenAI | GTM Strategy & Operations | 3.4/5 | Rejected | ❌ | [9](reports/9-openai.md) | n | ${url} |`,
    ]);
    addTsv(env, '9-openai.tsv', ['9', '2026-06-25', 'OpenAI', 'GTM Strategy & Operations', 'Evaluated', '3.6/5', '❌', '[9](reports/9-openai.md)', 're-eval', url]);
    runMerge(env);
    assert.ok(trackerRows(env)[0].includes('Rejected'), 'Rejected stays Rejected');
  } finally { cleanup(env); }
});

ok('9-col TSV (no url) still parses + inserts (backward compat)', () => {
  const env = makeEnv();
  try {
    writeTracker(env, []);
    addTsv(env, '3-acme.tsv', ['3', '2026-06-25', 'Acme', 'Strategy Manager', 'Evaluated', '4.0/5', '❌', '[3](reports/3-acme.md)', 'note']);
    runMerge(env);
    const rows = trackerRows(env);
    assert.equal(rows.length, 1);
    assert.ok(rows[0].includes('Acme') && rows[0].includes('4.0/5'));
  } finally { cleanup(env); }
});

ok('no-URL addition does NOT clobber a URL-bearing row (over-dedup guard)', () => {
  const env = makeEnv();
  try {
    const url = 'https://stripe.com/jobs/listing/company-strategy/111';
    writeTracker(env, [
      `| 6 | 2026-06-01 | Stripe | Company Strategy & Operations | 4.0/5 | Applied | ✅ | [6](reports/6-stripe.md) | tracked | ${url} |`,
    ]);
    // No URL on the addition must not seize the known posting's row.
    addTsv(env, '7-stripe.tsv', ['7', '2026-06-25', 'Stripe', 'Company Strategy & Operations', 'Evaluated', '4.5/5', '❌', '[7](reports/7-stripe.md)', 'different posting']);
    runMerge(env);
    const rows = trackerRows(env);
    assert.equal(rows.length, 2, 'inserts a new row instead of clobbering the URL-bearing one');
    const orig = rows.find(r => r.includes('[6]') || r.includes('| 6 |'));
    assert.ok(orig && orig.includes('Applied') && orig.includes('✅') && orig.includes('4.0/5'), 'original Applied row untouched');
  } finally { cleanup(env); }
});

ok('buildRow round-trips a Location + URL layout (COLMAP-driven)', () => {
  const env = makeEnv();
  try {
    const H = '| # | Date | Company | Role | Location | Score | Status | PDF | Report | Notes | URL |';
    const S = '|---|---|---|---|---|---|---|---|---|---|---|';
    const url = 'https://snapchat.wd1.myworkdayjobs.com/snap/job/LA/Sr_R1';
    writeFileSync(env.tracker, ['# T', '', H, S,
      `| 8 | 2026-06-01 | Snap | Sr Specialist, S&O | Los Angeles | 3.8/5 | Interview | ✅ | [8](reports/8-snap.md) | n | ${url} |`, ''].join('\n'));
    addTsv(env, '8-snap.tsv', ['8', '2026-06-25', 'Snap', 'Sr Specialist, S&O', 'Evaluated', '4.0/5', '❌', '[8](reports/8-snap.md)', 're-eval', url]);
    runMerge(env);
    const rows = trackerRows(env);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].split('|').length, H.split('|').length, 'same column count as header (no misalignment)');
    assert.ok(rows[0].includes('Los Angeles'), 'Location preserved across the re-eval');
    assert.ok(rows[0].includes('4.0/5') && rows[0].includes('Interview') && rows[0].includes('✅'), 'LWW score, status kept, PDF kept');
  } finally { cleanup(env); }
});

ok('legacy 9-col tracker (no URL column) still merges; URL is dropped, no crash', () => {
  const env = makeEnv();
  try {
    const H = '| # | Date | Company | Role | Score | Status | PDF | Report | Notes |';
    const S = '|---|---|---|---|---|---|---|---|---|';
    writeFileSync(env.tracker, ['# T', '', H, S, ''].join('\n'));
    addTsv(env, '9-acme.tsv', ['9', '2026-06-25', 'Acme', 'Strategy Manager', 'Evaluated', '4.0/5', '❌', '[9](reports/9-acme.md)', 'n', 'https://acme.com/jobs/9']);
    runMerge(env);
    const rows = trackerRows(env);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].split('|').length, H.split('|').length, 'row stays 9-col');
    assert.ok(!/https?:\/\//.test(rows[0]), 'URL dropped (no column to hold it)');
    assert.ok(rows[0].includes('4.0/5') && rows[0].includes('Acme'));
  } finally { cleanup(env); }
});

// The next cases change only the URL pair, so the fuzzy company+role tier is the only one
// that can fire. An aggregator URL is not a requisition identity.
function mergeTwoWithUrls(existingUrl, additionUrl, existingStatus = 'Evaluated') {
  const env = makeEnv();
  try {
    writeTracker(env, [
      `| 1 | 2026-06-01 | Acme | Director of Marketing | 4.0/5 | ${existingStatus} | ❌ | [1](reports/1-acme.md) | n |${existingUrl ? ` ${existingUrl} ` : '  '}|`,
    ]);
    const cols = ['2', '2026-06-03', 'Acme', 'Director of Marketing', 'Evaluated', '4.1/5', '❌', '[2](reports/2-acme.md)', 'n'];
    if (additionUrl) cols.push(additionUrl);
    addTsv(env, '2-acme.tsv', cols);
    runMerge(env);
    return trackerRows(env);
  } finally { cleanup(env); }
}

// A skipped addition also leaves one row, so check the score and report it brought.
function assertMerged(rows, why) {
  assert.equal(rows.length, 1, `${why}: expected the row to be UPDATED, got ${rows.length} rows (duplicate)`);
  const cells = rows[0].split('|').map(s => s.trim());
  assert.equal(cells[5], '4.1/5',
    `${why}: merged row must carry the ADDITION's score 4.1/5, not the original's 4.0/5 — a skipped addition also leaves exactly one row`);
  // Substring: the link is rewritten relative to the tracker's folder.
  assert.ok(cells[8].includes('2-acme.md'),
    `${why}: merged row must carry the addition's report link 2-acme.md, got ${cells[8]}`);
}

ok('aggregator vs aggregator: one requisition, two boards, stays ONE row', () => {
  const rows = mergeTwoWithUrls(
    'https://www.linkedin.com/jobs/view/4001',
    'https://www.indeed.com/viewjob?jk=abc123');
  assertMerged(rows, 'one requisition re-listed on two aggregator boards');
});

ok('aggregator vs employer board: same requisition, stays ONE row', () => {
  const rows = mergeTwoWithUrls(
    'https://www.linkedin.com/jobs/view/4001',
    'https://boards.greenhouse.io/acme/jobs/7001');
  assertMerged(rows, 'aggregator vs employer board, same requisition');
});

// Hosts the providers really emit (remoteok, himalayas, remotive).
ok('scanner board vs scanner board: one requisition on two of our own boards stays ONE row', () => {
  const rows = mergeTwoWithUrls(
    'https://remoteok.com/remote-jobs/4001',
    'https://himalayas.app/jobs/acme-director-of-marketing');
  assertMerged(rows, 'one requisition re-listed on two boards this repo scans');
});

ok('scanner board vs employer board: same requisition, stays ONE row', () => {
  const rows = mergeTwoWithUrls(
    'https://remotive.com/remote-jobs/marketing/director-of-marketing-4001',
    'https://boards.greenhouse.io/acme/jobs/7001');
  assertMerged(rows, 'scanner board vs employer board, same requisition');
});

ok('REGRESSION: two employer-board URLs are still proof of two distinct openings', () => {
  const rows = mergeTwoWithUrls(
    'https://boards.greenhouse.io/acme/jobs/7001',
    'https://boards.greenhouse.io/acme/jobs/7002');
  assert.equal(rows.length, 2, 'employer-controlled URLs still block the fuzzy tier');
});

ok('one Workday posting with and without its /en-US/ locale stays ONE row', () => {
  const rows = mergeTwoWithUrls(
    'https://acme.wd5.myworkdayjobs.com/External/job/Remote-USA/Director-of-Marketing_R123',
    'https://acme.wd5.myworkdayjobs.com/en-US/External/job/Remote-USA/Director-of-Marketing_R123');
  assertMerged(rows, 'one Workday posting as the scanner stores it and as a browser shows it');
});

ok('one Greenhouse posting on boards. and job-boards.greenhouse.io stays ONE row', () => {
  const rows = mergeTwoWithUrls(
    'https://boards.greenhouse.io/acme/jobs/7001',
    'https://job-boards.greenhouse.io/acme/jobs/7001');
  assertMerged(rows, 'one Greenhouse id on its old and current board host');
});

ok('one posting with and without a channel param stays ONE row', () => {
  const WD = 'https://acme.wd5.myworkdayjobs.com/en-US/External/job/Remote-USA/Director-of-Marketing_R7001';
  assertMerged(mergeTwoWithUrls(WD, `${WD}?source=LinkedIn`), 'a Workday posting with ?source=LinkedIn');
  const LV = 'https://jobs.lever.co/acme/5ac21346-8e0c-4494-8e7a-3eb92ff77902';
  assertMerged(mergeTwoWithUrls(LV, `${LV}?lever-source%5B%5D=LinkedIn`), 'a Lever posting with lever-source[]');
  const IC = 'https://careers-acme.icims.com/jobs/7001/director-of-marketing/job';
  assertMerged(mergeTwoWithUrls(IC, `${IC}?in_iframe=1`), 'an iCIMS posting with ?in_iframe=1');
  const AB = 'https://jobs.ashbyhq.com/acme/5ac21346-8e0c-4494-8e7a-3eb92ff77902';
  assertMerged(mergeTwoWithUrls(AB, `${AB}?utm_source=x&source=LinkedIn`), 'an Ashby posting with a source param');
  assert.equal(mergeTwoWithUrls(WD, `${WD.replace('R7001', 'R7002')}?source=LinkedIn`).length, 2,
    'another Workday requisition with a channel param is still a second row');
});

ok('a re-evaluation of the same report updates the row across a channel param', () => {
  const env = makeEnv();
  try {
    const LV = 'https://jobs.lever.co/acme/5ac21346-8e0c-4494-8e7a-3eb92ff77902';
    writeTracker(env, [
      `| 1 | 2026-06-01 | Acme | Director of Marketing | 4.0/5 | Applied | ❌ | [1](reports/1-acme.md) | n | ${LV} |`,
    ]);
    addTsv(env, '1-acme.tsv', ['1', '2026-06-03', 'Acme', 'Director of Marketing', 'Evaluated', '4.1/5', '❌',
      '[1](reports/1-acme.md)', 're-eval', `${LV}?lever-source=LinkedIn`]);
    runMerge(env);
    const rows = trackerRows(env);
    assert.equal(rows.length, 1, `expected the row to be UPDATED through the report number, got ${rows.length} rows`);
    assert.ok(rows[0].includes('4.1/5'), 're-eval score written through');
  } finally { cleanup(env); }
});

ok('a re-evaluation of the same report updates the row across two spellings of one posting', () => {
  const env = makeEnv();
  try {
    writeTracker(env, [
      '| 1 | 2026-06-01 | Acme | Director of Marketing | 4.0/5 | Applied | ❌ | [1](reports/1-acme.md) | n | https://boards.greenhouse.io/acme/jobs/7001 |',
    ]);
    addTsv(env, '1-acme.tsv', ['1', '2026-06-03', 'Acme', 'Director of Marketing', 'Evaluated', '4.1/5', '❌',
      '[1](reports/1-acme.md)', 're-eval', 'https://careers.acme.example/jobs?gh_jid=7001']);
    runMerge(env);
    const rows = trackerRows(env);
    assert.equal(rows.length, 1, `expected the row to be UPDATED through the report number, got ${rows.length} rows`);
    assert.ok(rows[0].includes('4.1/5'), 're-eval score written through');
  } finally { cleanup(env); }
});

ok('UNCHANGED: an addition with no URL cannot claim a row whose posting is known', () => {
  const rows = mergeTwoWithUrls('https://www.linkedin.com/jobs/view/4001', '');
  assert.equal(rows.length, 2, 'an absent key stays UNKNOWN, so the unkeyed addition inserts');
});

// Across two boards the seniority words must agree: the URL proves nothing, and folding
// "Senior" into the other title puts a different posting on that row.
function mergeTitledPair(existing, addition) {
  const env = makeEnv();
  try {
    writeTracker(env, [
      `| 1 | 2026-06-01 | Acme | ${existing.role} | 4.0/5 | ${existing.status ?? 'Evaluated'} | ❌ | [1](reports/1-acme.md) | ${existing.notes ?? 'n'} |${existing.url ? ` ${existing.url} ` : '  '}|`,
    ]);
    addTsv(env, '2-acme.tsv', ['2', '2026-06-03', 'Acme', addition.role, 'Evaluated', '4.1/5', '❌',
      '[2](reports/2-acme.md)', 'n', addition.url]);
    runMerge(env);
    return trackerRows(env);
  } finally { cleanup(env); }
}

const rowNumbered = (rows, num) => rows.find(r => r.split('|')[1].trim() === String(num));

function assertKeptApart(rows, existingUrl, why) {
  assert.equal(rows.length, 2, `${why}: expected a second row, got ${rows.length} (the addition was folded in)`);
  const original = rowNumbered(rows, 1);
  assert.ok(original, `${why}: the original row #1 is still there`);
  const cells = original.split('|').map(s => s.trim());
  assert.equal(cells[5], '4.0/5', `${why}: original score kept, got ${cells[5]}`);
  assert.ok(cells[8].includes('1-acme.md'), `${why}: original report link kept, got ${cells[8]}`);
  assert.equal(urlHref(original), existingUrl, `${why}: original URL cell kept`);
}

ok('employer row with a req number vs a Built In row with "Senior" on one title only: TWO rows', () => {
  const workday = 'https://acme.wd5.myworkdayjobs.com/jobs/job/Remote-US/Senior-Technical-Account-Manager_R-000111-1';
  const rows = mergeTitledPair(
    { role: 'Senior Technical Account Manager', status: 'Discarded', notes: 'req R-000111; posting closed', url: workday },
    { role: 'Technical Account Manager', url: 'https://builtin.com/job/technical-account-manager/10000001' });
  assertKeptApart(rows, workday, 'employer vs aggregator, seniority on one side');
});

ok('Jobicy row vs a LinkedIn row with "Principal" on one title only: TWO rows', () => {
  const jobicy = 'https://jobicy.com/jobs/100001-customer-success-manager';
  const rows = mergeTitledPair(
    { role: 'Customer Success Manager', status: 'SKIP', url: jobicy },
    { role: 'Principal Customer Success Manager', url: 'https://www.linkedin.com/jobs/view/4000000001' });
  assertKeptApart(rows, jobicy, 'aggregator vs aggregator, seniority on one side');
});

ok('UNCHANGED: the same seniority on both titles across two boards stays ONE row', () => {
  const rows = mergeTitledPair(
    { role: 'Senior Technical Account Manager', url: 'https://boards.greenhouse.io/acme/jobs/7001' },
    { role: 'Senior Technical Account Manager (Remote)', url: 'https://www.linkedin.com/jobs/view/4001' });
  assertMerged(rows, 'one requisition seen on an aggregator, seniority on both titles');
});

ok('"Sr." on an aggregator and "Senior" on the employer board stay ONE row', () => {
  const rows = mergeTitledPair(
    { role: 'Senior Technical Account Manager', url: 'https://boards.greenhouse.io/acme/jobs/7001' },
    { role: 'Sr. Technical Account Manager', url: 'https://www.linkedin.com/jobs/view/4001' });
  assertMerged(rows, 'an abbreviated seniority word is the same word');
});

ok('a row keyed only by its report\'s URL line is kept apart the same way', () => {
  const env = makeEnv();
  try {
    const employer = 'https://boards.greenhouse.io/acme/jobs/7001';
    writeFileSync(join(env.reportsDir, '1-acme.md'), `# Acme\n**URL:** ${employer}\n`);
    writeTracker(env, [
      '| 1 | 2026-06-01 | Acme | Senior Technical Account Manager | 4.0/5 | Evaluated | ❌ | [1](../reports/1-acme.md) | n |  |',
    ]);
    addTsv(env, '2-acme.tsv', ['2', '2026-06-03', 'Acme', 'Technical Account Manager', 'Evaluated', '4.1/5', '❌',
      '[2](reports/2-acme.md)', 'n', 'https://builtin.com/job/technical-account-manager/10000001']);
    runMerge(env);
    const rows = trackerRows(env);
    assert.equal(rows.length, 2, `expected a second row, got ${rows.length} (the addition was folded in)`);
    assert.ok(rowNumbered(rows, 1).includes('| 4.0/5 |'), 'original score kept');
  } finally { cleanup(env); }
});

ok('a row added earlier in the same run is kept apart the same way', () => {
  const env = makeEnv();
  try {
    writeTracker(env, []);
    addTsv(env, '1-acme.tsv', ['1', '2026-06-01', 'Acme', 'Senior Technical Account Manager', 'Evaluated', '4.0/5', '❌',
      '[1](reports/1-acme.md)', 'n', 'https://boards.greenhouse.io/acme/jobs/7001']);
    addTsv(env, '2-acme.tsv', ['2', '2026-06-03', 'Acme', 'Technical Account Manager', 'Evaluated', '4.1/5', '❌',
      '[2](reports/2-acme.md)', 'n', 'https://builtin.com/job/technical-account-manager/10000001']);
    runMerge(env);
    assert.equal(trackerRows(env).length, 2, 'two postings queued in one run stay two rows');
  } finally { cleanup(env); }
});

ok('UNCHANGED: one board with no id extractor, "Senior" on one title only, stays ONE row', () => {
  // Dice has no posting-id rule, so these differ as keys. One board: no seniority check.
  const rows = mergeTitledPair(
    { role: 'Senior Technical Account Manager', url: 'https://www.dice.com/job-detail/acme-tam-0001' },
    { role: 'Technical Account Manager', url: 'https://www.dice.com/job-detail/acme-tam-0001?src=32' });
  assertMerged(rows, 'two URLs on the same aggregator board are not a cross-board pair');
});

ok('UNCHANGED: one LinkedIn job id with "Senior" on one title only stays ONE row', () => {
  const rows = mergeTitledPair(
    // Seven digits: a shorter number after a slug reads as a year (linkedin-url.mjs).
    { role: 'Senior Technical Account Manager', url: 'https://www.linkedin.com/jobs/view/4000001' },
    { role: 'Technical Account Manager', url: 'https://www.linkedin.com/jobs/view/senior-technical-account-manager-at-acme-4000001' });
  assertMerged(rows, 'the same aggregator id proves one posting');
});

ok('a row with no URL takes a posting with an equal title, and "Senior" on one title only makes a second row', () => {
  const merged = (role) => mergeTitledPair({ role: 'Senior Technical Account Manager', url: '' }, { role, url: 'https://www.linkedin.com/jobs/view/4001' });
  assertMerged(merged('Sr. Technical Account Manager'), 'one title in two spellings');
  assert.equal(merged('Technical Account Manager').length, 2, 'an unkeyed row has no URL pair to compare, so the title decides');
});

// The employer URL stays the row's key; an aggregator sighting goes to Notes.
const notesCell = (row) => row.split('|').map(s => s.trim())[9];

ok('THE BUG: an aggregator sighting keeps the employer URL as the key', () => {
  const employer = 'https://boards.greenhouse.io/acme/jobs/7001';
  const aggregator = 'https://www.linkedin.com/jobs/view/4001';
  const rows = mergeTwoWithUrls(employer, aggregator, 'Applied');
  assertMerged(rows, 'employer row, aggregator sighting');
  assert.equal(urlHref(rows[0]), employer, 'the employer URL stays in the URL column');
  assert.ok(notesCell(rows[0]).endsWith(`Also listed at ${aggregator}`),
    `the aggregator URL is recorded in Notes, got: ${notesCell(rows[0])}`);
  assert.ok(rows[0].includes('Applied'), 'status is untouched');
});

ok('WHY IT MATTERS: after a sighting, a different employer opening still gets its own row', () => {
  // Keyed on LinkedIn, the Applied row would fuzzy-match a second opening and take its data.
  const env = makeEnv();
  try {
    writeTracker(env, [
      '| 1 | 2026-06-01 | Acme | Director of Marketing | 4.0/5 | Applied | ❌ | [1](reports/1-acme.md) | n | https://boards.greenhouse.io/acme/jobs/7001 |',
    ]);
    addTsv(env, '2-acme.tsv', ['2', '2026-06-03', 'Acme', 'Director of Marketing', 'Evaluated', '4.1/5', '❌',
      '[2](reports/2-acme.md)', 'n', 'https://www.linkedin.com/jobs/view/4001']);
    runMerge(env);
    addTsv(env, '3-acme.tsv', ['3', '2026-06-05', 'Acme', 'Director of Marketing', 'Evaluated', '3.1/5', '❌',
      '[3](reports/3-acme.md)', 'second opening', 'https://boards.greenhouse.io/acme/jobs/7002']);
    runMerge(env);
    const rows = trackerRows(env);
    assert.equal(rows.length, 2, `the second opening must get its own row, got ${rows.length}`);
    const applied = rows.find(r => r.split('|')[1].trim() === '1');
    assert.equal(urlHref(applied), 'https://boards.greenhouse.io/acme/jobs/7001', 'the Applied row still names the job applied to');
    assert.ok(applied.includes('4.1/5') && applied.includes('Applied'), 'the Applied row is not overwritten by the other opening');
  } finally { cleanup(env); }
});

ok('UNCHANGED: an employer URL replaces an aggregator key', () => {
  const employer = 'https://boards.greenhouse.io/acme/jobs/7001';
  const rows = mergeTwoWithUrls('https://www.linkedin.com/jobs/view/4001', employer);
  assertMerged(rows, 'aggregator row, employer sighting');
  assert.equal(urlHref(rows[0]), employer, 'the row moves to the employer key');
  assert.ok(!notesCell(rows[0]).includes('Also listed at'), 'no sighting note in this direction');
});

ok('an empty URL cell keeps the employer URL from the row\'s report', () => {
  const env = makeEnv();
  try {
    const employer = 'https://boards.greenhouse.io/acme/jobs/7001';
    writeFileSync(join(env.reportsDir, '1-acme.md'), `# Eval\n**URL:** ${employer}\n`);
    writeTracker(env, [
      '| 1 | 2026-06-01 | Acme | Director of Marketing | 4.0/5 | Applied | ❌ | [1](reports/1-acme.md) | n |  |',
    ]);
    addTsv(env, '2-acme.tsv', ['2', '2026-06-03', 'Acme', 'Director of Marketing', 'SKIP', '4.1/5', '❌',
      '[2](reports/2-acme.md)', 'n', 'https://www.linkedin.com/jobs/view/4001']);
    runMerge(env);
    const rows = trackerRows(env);
    assertMerged(rows, 'report-keyed row, aggregator sighting');
    // The update replaces the report link, the only other place the employer URL was.
    assert.equal(urlHref(rows[0]), employer, 'the report\'s employer URL is written into the cell');
  } finally { cleanup(env); }
});

ok('a repeated aggregator sighting is recorded in Notes once', () => {
  const env = makeEnv();
  try {
    const aggregator = 'https://www.linkedin.com/jobs/view/4001';
    writeTracker(env, [
      '| 1 | 2026-06-01 | Acme | Director of Marketing | 4.0/5 | Evaluated | ❌ | [1](reports/1-acme.md) | n | https://boards.greenhouse.io/acme/jobs/7001 |',
    ]);
    addTsv(env, '2-acme.tsv', ['2', '2026-06-03', 'Acme', 'Director of Marketing', 'Evaluated', '4.1/5', '❌',
      '[2](reports/2-acme.md)', 'n', aggregator]);
    runMerge(env);
    addTsv(env, '3-acme.tsv', ['3', '2026-06-05', 'Acme', 'Director of Marketing', 'Evaluated', '4.2/5', '❌',
      '[3](reports/3-acme.md)', 'n', aggregator]);
    runMerge(env);
    const rows = trackerRows(env);
    assert.equal(rows.length, 1, `expected one row, got ${rows.length}`);
    assert.ok(rows[0].includes('4.2/5'), 'the second sighting merged too');
    assert.equal(notesCell(rows[0]).split(`Also listed at ${aggregator}`).length - 1, 1,
      `the sighting is noted once, got: ${notesCell(rows[0])}`);
  } finally { cleanup(env); }
});

ok('a sighting already in a Re-eval clause is not noted again', () => {
  // An addition whose own note is the sighting clause must be recorded once.
  const env = makeEnv();
  try {
    const aggregator = 'https://www.linkedin.com/jobs/view/4001';
    writeTracker(env, [
      '| 1 | 2026-06-01 | Acme | Director of Marketing | 4.0/5 | Evaluated | ❌ | [1](reports/1-acme.md) | n | https://boards.greenhouse.io/acme/jobs/7001 |',
    ]);
    addTsv(env, '2-acme.tsv', ['2', '2026-06-03', 'Acme', 'Director of Marketing', 'Evaluated', '4.1/5', '❌',
      '[2](reports/2-acme.md)', `Also listed at ${aggregator}`, aggregator]);
    runMerge(env);
    let rows = trackerRows(env);
    assertMerged(rows, 'employer row, sighting stated in the addition\'s Notes');
    const count = (row) => notesCell(row).split(`Also listed at ${aggregator}`).length - 1;
    assert.equal(count(rows[0]), 1, `same update: noted once, got: ${notesCell(rows[0])}`);
    addTsv(env, '3-acme.tsv', ['3', '2026-06-05', 'Acme', 'Director of Marketing', 'Evaluated', '4.2/5', '❌',
      '[3](reports/3-acme.md)', 'n', aggregator]);
    runMerge(env);
    rows = trackerRows(env);
    assert.equal(rows.length, 1, `expected one row, got ${rows.length}`);
    assert.ok(rows[0].includes('4.2/5'), 'the later sighting merged too');
    assert.equal(count(rows[0]), 1, `later update: still noted once, got: ${notesCell(rows[0])}`);
    assert.equal(urlHref(rows[0]), 'https://boards.greenhouse.io/acme/jobs/7001', 'the employer URL stays the key');
  } finally { cleanup(env); }
});

ok('a sighting is recorded even when an earlier noted URL contains it', () => {
  // By clause: `…/view/4001` is a substring of `…/view/40010`.
  const env = makeEnv();
  try {
    const noted = 'https://www.linkedin.com/jobs/view/40010';
    const aggregator = 'https://www.linkedin.com/jobs/view/4001';
    writeTracker(env, [
      `| 1 | 2026-06-01 | Acme | Director of Marketing | 4.0/5 | Evaluated | ❌ | [1](reports/1-acme.md) | n. Also listed at ${noted} | https://boards.greenhouse.io/acme/jobs/7001 |`,
    ]);
    addTsv(env, '2-acme.tsv', ['2', '2026-06-03', 'Acme', 'Director of Marketing', 'Evaluated', '4.1/5', '❌',
      '[2](reports/2-acme.md)', 'n', aggregator]);
    runMerge(env);
    const rows = trackerRows(env);
    assertMerged(rows, 'employer row, a second LinkedIn sighting');
    assert.equal(urlHref(rows[0]), 'https://boards.greenhouse.io/acme/jobs/7001', 'the employer URL stays the key');
    const notes = notesCell(rows[0]);
    assert.ok(notes.includes(`Also listed at ${noted}.`), `the earlier sighting stays, got: ${notes}`);
    assert.ok(notes.endsWith(`Also listed at ${aggregator}`), `the new sighting is recorded, got: ${notes}`);
  } finally { cleanup(env); }
});

ok('a sighting URL that reads as a req number is noted by host, not planted as a req', () => {
  // A "Jr." slug reads as req number `jr…` and would block later fuzzy matches.
  const aggregator = 'https://www.linkedin.com/jobs/view/jr-data-analyst-at-acme-4001';
  assert.ok(extractReqNumber(`Also listed at ${aggregator}`), 'precondition: the full URL reads as a req number');
  const rows = mergeTwoWithUrls('https://boards.greenhouse.io/acme/jobs/7001', aggregator);
  assertMerged(rows, 'employer row, LinkedIn "Jr." slug sighting');
  assert.equal(urlHref(rows[0]), 'https://boards.greenhouse.io/acme/jobs/7001', 'the employer URL stays the key');
  assert.ok(notesCell(rows[0]).endsWith('Also listed at www.linkedin.com'), `got: ${notesCell(rows[0])}`);
  assert.equal(extractReqNumber(notesCell(rows[0])), null, 'Notes carry no req number');
});

ok('a sighting whose host also reads as a req number is noted without the host', () => {
  // `jobg8.com` reads as req number `g8`.
  const aggregator = 'https://www.jobg8.com/jobs/4001';
  assert.ok(extractReqNumber('Also listed at www.jobg8.com'), 'precondition: the host reads as a req number');
  const rows = mergeTwoWithUrls('https://boards.greenhouse.io/acme/jobs/7001', aggregator);
  assertMerged(rows, 'employer row, JobG8 sighting');
  assert.equal(urlHref(rows[0]), 'https://boards.greenhouse.io/acme/jobs/7001', 'the employer URL stays the key');
  assert.ok(notesCell(rows[0]).endsWith('Also listed on an aggregator board'), `got: ${notesCell(rows[0])}`);
  assert.equal(extractReqNumber(notesCell(rows[0])), null, 'Notes carry no req number');
});

// Two different posting ids on one aggregator are two requisitions. The same id, or none,
// is left to the fuzzy tier.

ok('THE OVER-MERGE: two different LinkedIn job IDs stay TWO rows, Applied row intact', () => {
  const rows = mergeTwoWithUrls(
    'https://www.linkedin.com/jobs/view/4001',
    'https://www.linkedin.com/jobs/view/4002', 'Applied');
  assert.equal(rows.length, 2, 'two job IDs on one aggregator are two requisitions');
  const applied = rows.find(r => urlCell(r) === 'https://www.linkedin.com/jobs/view/4001');
  assert.ok(applied, 'the posting actually applied to keeps its own URL');
  assert.ok(applied.includes('Applied'), 'its status is untouched');
  assert.ok(applied.includes('1-acme.md'), 'its report is not orphaned');
});

ok('different IDs across the /jobs/view and ?currentJobId= shapes stay TWO rows', () => {
  const rows = mergeTwoWithUrls(
    'https://www.linkedin.com/jobs/view/4001',
    'https://www.linkedin.com/jobs/search/?currentJobId=4002&keywords=marketing');
  assert.equal(rows.length, 2, 'the id is the evidence, not the URL shape it arrived in');
});

ok('slug-vs-id spellings of ONE LinkedIn posting still collapse to ONE row', () => {
  const rows = mergeTwoWithUrls(
    'https://www.linkedin.com/jobs/view/4000001',
    'https://www.linkedin.com/jobs/view/director-of-marketing-at-acme-4000001');
  assertMerged(rows, 'same posting id → not evidence → fuzzy tier decides');
});

ok('uk. vs www. host variants of ONE Indeed posting still collapse to ONE row', () => {
  const rows = mergeTwoWithUrls(
    'https://uk.indeed.com/viewjob?jk=abc123',
    'https://www.indeed.com/viewjob?jk=abc123');
  assertMerged(rows, 'same posting id across regional hosts');
});

ok('two Himalayas postings at one company stay TWO rows, Applied row intact', () => {
  const rows = mergeTwoWithUrls(
    'https://himalayas.app/companies/acme/jobs/director-of-marketing?utm_source=api',
    'https://himalayas.app/companies/acme/jobs/director-of-marketing-emea?utm_source=api', 'Applied');
  assert.equal(rows.length, 2, 'two job slugs at one company are two requisitions');
  const applied = rows.find(r => urlHref(r).includes('/jobs/director-of-marketing?'));
  assert.ok(applied && applied.includes('Applied') && applied.includes('1-acme.md'),
    'the posting applied to keeps its URL, status and report');
});

ok('one Himalayas posting with and without the feed\'s utm param still collapses to ONE row', () => {
  const rows = mergeTwoWithUrls(
    'https://himalayas.app/companies/acme/jobs/director-of-marketing',
    'https://himalayas.app/companies/acme/jobs/director-of-marketing?utm_source=api');
  assertMerged(rows, 'same company and job slug → not evidence → fuzzy tier decides');
});

ok('two Jobicy job ids stay TWO rows; one id stays ONE row', () => {
  assert.equal(mergeTwoWithUrls(
    'https://jobicy.com/jobs/161691-director-of-marketing',
    'https://jobicy.com/jobs/161692-director-of-marketing').length, 2, 'two feed ids are two postings');
  assertMerged(mergeTwoWithUrls(
    'https://jobicy.com/jobs/161691-director-of-marketing',
    'https://www.jobicy.com/jobs/161691-director-of-marketing/'), 'same feed id');
});

ok('two builtin.com job ids stay TWO rows; one id stays ONE row', () => {
  // The national site puts the job id last.
  assert.equal(mergeTwoWithUrls(
    'https://builtin.com/job/senior-customer-success-manager/3300392',
    'https://builtin.com/job/senior-customer-success-manager/3300417').length, 2, 'two job ids are two postings');
  assertMerged(mergeTwoWithUrls(
    'https://builtin.com/job/senior-customer-success-manager/3300417',
    'https://www.builtin.com/job/senior-customer-success-manager/3300417/'), 'same job id');
});

ok('KNOWN LIMITATION: an unmapped aggregator id shape over-merges two requisitions', () => {
  // Pins today's behaviour, not a wish: with no verified id shape JV_1 and JV_2 fold into
  // one row. A guessed pattern could split one posting in two instead.
  const rows = mergeTwoWithUrls(
    'https://www.glassdoor.com/job-listing/director-of-marketing-acme-JV_1.htm',
    'https://www.glassdoor.com/job-listing/director-of-marketing-acme-JV_2.htm');
  assertMerged(rows, 'no id rule for this board yet → fuzzy tier still decides');
});

// A language param (Recruitee `?lang=`, Personio `?language=`): the bare URL's language is
// unknown, so only the report tiers may match it. Two different languages stay two rows.

ok('a SKIPped bare row does not swallow a new evaluation of the English version', () => {
  const rows = mergeTwoWithUrls(
    'https://acme.recruitee.com/o/director-of-marketing',
    'https://acme.recruitee.com/o/director-of-marketing?lang=en', 'SKIP');
  assert.equal(rows.length, 2, 'the English evaluation gets its own row');
  const skipped = rows.find(r => r.split('|')[1].trim() === '1');
  assert.ok(skipped && skipped.includes('SKIP') && skipped.includes('4.0/5') && skipped.includes('1-acme.md'),
    'the SKIP row is untouched');
});

ok('bare URL vs ?lang= with a new report is not folded by title (both directions)', () => {
  assert.equal(mergeTwoWithUrls(
    'https://acme.recruitee.com/o/director-of-marketing',
    'https://acme.recruitee.com/o/director-of-marketing?lang=de').length, 2, 'bare row, ?lang= addition');
  assert.equal(mergeTwoWithUrls(
    'https://acme.jobs.personio.de/job/7001?language=en',
    'https://acme.jobs.personio.de/job/7001').length, 2, '?language= row, bare addition');
});

ok('two known, different languages of one page stay TWO rows', () => {
  const rows = mergeTwoWithUrls(
    'https://acme.recruitee.com/o/director-of-marketing?lang=de',
    'https://acme.recruitee.com/o/director-of-marketing?lang=en');
  assert.equal(rows.length, 2, 'two language versions of one posting are two rows');
});

ok('a language param does not hide a different page: still TWO rows', () => {
  const rows = mergeTwoWithUrls(
    'https://acme.recruitee.com/o/director-of-marketing',
    'https://acme.recruitee.com/o/head-of-marketing?lang=de');
  assert.equal(rows.length, 2, 'different paths are different postings, whatever the language');
});

ok('a re-evaluation of the same report updates the row across bare URL vs ?lang=', () => {
  const env = makeEnv();
  try {
    writeTracker(env, [
      '| 1 | 2026-06-01 | Acme | Director of Marketing | 4.0/5 | Evaluated | ❌ | [1](reports/1-acme.md) | n | https://acme.recruitee.com/o/director-of-marketing?lang=en |',
    ]);
    addTsv(env, '1-acme.tsv', ['1', '2026-06-03', 'Acme', 'Director of Marketing', 'Evaluated', '4.1/5', '❌',
      '[1](reports/1-acme.md)', 're-eval', 'https://acme.recruitee.com/o/director-of-marketing']);
    runMerge(env);
    const rows = trackerRows(env);
    assert.equal(rows.length, 1, `expected the row to be UPDATED through the report number, got ${rows.length} rows`);
    assert.ok(rows[0].includes('4.1/5'), 're-eval score written through');
  } finally { cleanup(env); }
});

ok('row with `---` in its URL (Workday slug) stays visible to dedup', () => {
  const env = makeEnv();
  try {
    // Workday URLs encode `&` and spaces as `--` and `---`: not the table separator.
    const url = 'https://snapchat.wd1.myworkdayjobs.com/snap/job/LA/Senior-Specialist--Product-Strategy---Operations_R1';
    writeTracker(env, [
      `| 20 | 2026-06-01 | Snap | Senior Specialist, Product S&O | 3.0/5 | Evaluated | ❌ | [20](reports/20-snap.md) | n | ${url} |`,
    ]);
    addTsv(env, '20-snap.tsv', ['20', '2026-06-25', 'Snap', 'Senior Specialist, Product S&O', 'Evaluated', '4.0/5', '❌', '[20](reports/20-snap.md)', 're-eval', url]);
    runMerge(env);
    const rows = trackerRows(env);
    assert.equal(rows.length, 1, 'updated in place, not duplicated, despite --- in the URL');
    assert.ok(rows[0].includes('4.0/5'), 'the row was found and LWW-updated');
  } finally { cleanup(env); }
});

// A dropped fragment leaves two hash-routed postings the same key, so the role must agree.
const roleCell = (row) => row.split('|').map(s => s.trim())[4];
const statusCell = (row) => row.split('|').map(s => s.trim())[6];
const reportCell = (row) => row.split('|').map(s => s.trim())[8];

ok('two SPA postings on one host root with different roles stay two rows', () => {
  const env = makeEnv();
  try {
    writeTracker(env, [
      '| 1 | 2026-06-01 | Acme | Director of Platform Engineering | 4.3/5 | Applied | ✅ | [1](reports/1-acme-2026-06-01.md) | n | https://careers.acme.example/#/position/101 |',
    ]);
    addTsv(env, '2-acme.tsv', ['2', '2026-06-25', 'Acme', 'Senior Data Scientist', 'Evaluated', '3.6/5', '❌',
      '[2](reports/2-acme-2026-06-25.md)', 'n', 'https://careers.acme.example/#/position/202']);
    runMerge(env);
    const rows = trackerRows(env);
    assert.equal(rows.length, 2, `expected 2 rows, got ${rows.length}`);
    const applied = rowNumbered(rows, 1);
    assert.equal(roleCell(applied), 'Director of Platform Engineering', 'the Applied row keeps its role');
    assert.equal(statusCell(applied), 'Applied', 'the Applied row keeps its status');
    assert.equal(reportCell(applied), '[1](reports/1-acme-2026-06-01.md)', 'the Applied row keeps its report link');
  } finally { cleanup(env); }
});

ok('a re-evaluation of the same SPA posting still updates its row', () => {
  const env = makeEnv();
  try {
    writeTracker(env, [
      '| 1 | 2026-06-01 | Acme | Director of Platform Engineering | 4.3/5 | Evaluated | ❌ | [1](reports/1-acme-2026-06-01.md) | n | https://careers.acme.example/#/position/101 |',
    ]);
    addTsv(env, '9-acme.tsv', ['9', '2026-06-25', 'Acme', 'Director of Platform Engineering', 'Evaluated', '4.5/5', '❌',
      '[9](reports/9-acme-2026-06-25.md)', 'n', 'https://careers.acme.example/#/position/101']);
    runMerge(env);
    const rows = trackerRows(env);
    assert.equal(rows.length, 1, `expected 1 row, got ${rows.length}`);
    assert.match(rows[0], /4\.5\/5/, 'the row took the new score');
  } finally { cleanup(env); }
});

ok('two roles linked to the same careers index page stay two rows', () => {
  const env = makeEnv();
  try {
    writeTracker(env, [
      '| 1 | 2026-06-01 | Acme | Director of Platform Engineering | 4.3/5 | Applied | ✅ | [1](reports/1-acme-2026-06-01.md) | n | https://careers.acme.example/ |',
    ]);
    addTsv(env, '2-acme.tsv', ['2', '2026-06-25', 'Acme', 'Senior Data Scientist', 'Evaluated', '3.6/5', '❌',
      '[2](reports/2-acme-2026-06-25.md)', 'n', 'https://careers.acme.example/']);
    runMerge(env);
    const rows = trackerRows(env);
    assert.equal(rows.length, 2, `expected 2 rows, got ${rows.length}`);
    assert.equal(roleCell(rowNumbered(rows, 1)), 'Director of Platform Engineering', 'the Applied row keeps its role');
  } finally { cleanup(env); }
});
