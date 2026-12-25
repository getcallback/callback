/**
 * tracker-columns.test.mjs — regression tests for header-name column mapping.
 *
 * merge-tracker.mjs used to parse applications.md by fixed column position.
 * Inserting a column (e.g. a Location column after Role) shifted every later
 * index by one — Location was read as Score, Score as Status — so it wrote
 * malformed rows. It now maps columns by header NAME.
 *
 * Every case provisions a throwaway tracker + additions dir and asserts that
 * each reader and writer keeps every value in its own column, across layouts.
 *
 * In-process by default: mergeTracker takes its paths, so a case does not need a
 * process of its own. What still spawns is what process isolation is FOR: exit
 * codes and command line flags.
 */

import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync, mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { format } from 'node:util';
import { fileURLToPath } from 'node:url';
import { resolveColumns, parseTrackerRow, extractCellUrl } from '../engine/tracker-parse.mjs';
import { normalizeUrl } from '../engine/url-key.mjs';
import { canonicalizeTrackerPath } from '../engine/path-resolver.mjs';
import { mergeTracker } from '../engine/merge-tracker.mjs';
import { loadSeenCompanyRoles } from '../engine/scan.mjs';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const NODE = process.execPath;


// ── child processes ────────────────────────────────────────────────────────
// The few cases that need a real process. Spawned async, never spawnSync:
// test-all caps this suite at 30s and on timeout SIGTERMs `node --test`, which
// forwards it here — and a child started by a process that dies is not killed
// with it. A blocking spawnSync would leave no chance to run the handler below;
// awaiting a spawn does, so a timeout leaves no stray node processes behind.
// The handler is `once`, so re-raising the signal afterwards gets the default
// action and the suite still dies of the signal it was sent.
const children = new Set();
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.once(signal, () => {
    for (const child of children) child.kill('SIGKILL');
    process.kill(process.pid, signal);
  });
}

// Run a script with tracker/additions redirected to a sandbox. Returns
// { code, stdout, stderr }. `stdout` folds in stderr on the failure path so an
// assertion message carries the reason; `stderr` is always the raw stream.
function runScript(script, args, sandbox) {
  const env = {
    ...process.env,
    CALLBACK_TRACKER: sandbox.tracker,
    CALLBACK_ADDITIONS: sandbox.additions,
    CALLBACK_BATCH_STATE: sandbox.batchState,
    CALLBACK_PDF_INDEX: '',
    CALLBACK_TRACKER_LOCK: sandbox.lock,
    // The derived SQLite index defaults to sitting beside the tracker it was
    // built from — pin it into the sandbox so a test run can never create one
    // next to the developer's real data.
    CALLBACK_TRACKER_DB: sandbox.db,
    // Pinned for the same reason as the tracker: keep the fixture isolated from
    // the real reports/ dir. See makeSandbox.
    CALLBACK_REPORTS: sandbox.reports,
  };
  return new Promise((resolvePromise) => {
    const child = spawn(NODE, [join(ROOT, script), ...args], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
    children.add(child);
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf-8').on('data', (d) => { stdout += d; });
    child.stderr.setEncoding('utf-8').on('data', (d) => { stderr += d; });
    // Bounded per child, well inside the suite's own cap, so one hung script
    // fails its case with a reason instead of consuming the whole budget.
    const timer = setTimeout(() => child.kill('SIGKILL'), 20_000);
    const done = (code, why = '') => {
      clearTimeout(timer);
      children.delete(child);
      resolvePromise(code === 0
        ? { code, stdout, stderr }
        : { code: code ?? 1, stdout: `${stdout}${stderr}${why}`, stderr: `${stderr}${why}` });
    };
    child.on('error', (err) => done(1, err.message));
    child.on('close', (code, signal) => done(code, signal ? `(signal ${signal})` : ''));
  });
}

// ── in-process entry points ────────────────────────────────────────────────

// A logger that keeps what merge-tracker printed, every stream in one string:
// merge-tracker exits 0 when it SKIPS a malformed addition (other files in the
// run still merge), and every refusal message is a console.warn, so the
// assertions below need warn/error as much as log.
function captureLogger() {
  const lines = [];
  const push = (...parts) => { lines.push(format(...parts)); };
  return { logger: { log: push, warn: push, error: push, info: push }, text: () => lines.join('\n') };
}

// Merge a sandbox's pending additions in-process: the same paths the CLI
// would resolve from the env runScript sets, and the same code path, the
// post-merge PDF flag sync included.
async function merge(sb, flags = {}) {
  const { logger, text } = captureLogger();
  const code = await mergeTracker({
    appsFile: canonicalizeTrackerPath(sb.tracker),
    dataRoot: sb.dir,
    additionsDir: sb.additions,
    batchStateFile: sb.batchState,
    lockDir: sb.lock,
    // This suite exercises column-mapping behaviour using headerless fixtures;
    // every merge here opts into that legacy path. Callers can pass
    // allowHeaderless: false to exercise the new refusal path.
    flags: { allowHeaderless: true, ...flags },
    logger,
  });
  return { code, stdout: text() };
}

// ── fixtures ───────────────────────────────────────────────────────────────

// Create a sandbox dir holding a tracker file and an additions dir.
function makeSandbox(trackerContent, additions = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'co-cols-'));
  const tracker = join(dir, 'applications.md');
  const additionsDir = join(dir, 'tracker-additions');
  // An empty reports dir belongs in the sandbox alongside the tracker, so no
  // script looks at the REAL reports/ dir.
  const reportsDir = join(dir, 'reports');
  mkdirSync(additionsDir, { recursive: true });
  mkdirSync(reportsDir, { recursive: true });
  writeFileSync(tracker, trackerContent);
  for (const [name, content] of Object.entries(additions)) {
    writeFileSync(join(additionsDir, name), content);
  }
  return {
    dir,
    tracker,
    additions: additionsDir,
    // Not a valid CALLBACK_TRACKER_LOCK (those must carry the
    // callback-merge-tracker- prefix), so a spawned script falls back to the
    // lock derived from the sandbox tracker's own path. In-process callers take
    // it as given. Either way it is unique to this sandbox.
    lock: join(dir, 'lock'),
    batchState: join(dir, 'batch-state.tsv'),
    db: join(dir, 'applications.db'),
    reports: reportsDir,
  };
}

const removeSandbox = (sb) => rmSync(sb.dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });

// Pin scan.mjs's extra dedupe sources inside the sandbox. The module-level
// paths are relative to process.cwd(), so an in-process call would otherwise
// read the developer's real data/scan-history.tsv and data/pipeline.md — CI
// only escapes that because both files are gitignored.
function sandboxSources(sb) {
  return {
    scanHistoryPath: join(sb.dir, 'scan-history.tsv'),
    pipelinePath: join(sb.dir, 'pipeline.md'),
  };
}

// Return the data rows of a tracker (pipe lines that are not header/separator).
function dataRows(trackerPath) {
  return readFileSync(trackerPath, 'utf-8')
    .split('\n')
    .filter(l => l.startsWith('|') && !l.includes('---') && !/\bScore\b/.test(l));
}

const cellsOf = (row) => (row ? row.split('|').map(s => s.trim()) : []);

const HEADER_10 = `# Applications Tracker

| # | Date | Company | Role | Location | Score | Status | PDF | Report | Notes |
|---|------|---------|------|----------|-------|--------|-----|--------|-------|
| 1 | 2026-01-01 | Acme | Engineer | Remote | 4.0/5 | Applied | ✅ | — | seed row |
`;

const HEADER_9 = `# Applications Tracker

| # | Date | Company | Role | Score | Status | PDF | Report | Notes |
|---|------|---------|------|-------|--------|-----|--------|-------|
| 1 | 2026-01-01 | Acme | Engineer | 4.0/5 | Applied | ✅ | — | seed row |
`;

// TSV column order (status BEFORE score): num,date,company,role,status,score,pdf,report,notes[,location]
const TSV_WITH_LOCATION = '2\t2026-02-02\tGlobex\tManager\tApplied\tN/A\t✅\t—\tnew row\tSingapore\n';
const TSV_NO_LOCATION = '2\t2026-02-02\tGlobex\tManager\tApplied\tN/A\t✅\t—\tnew row\n';

// ── Test 1: 10-column tracker merges into the correct columns ──────────────
// Through the CLI: the one end-to-end merge, covering the exit code, the env
// resolution in merge-tracker's CLI branch, and the sync-pdf-flags child.
describe('merge-tracker CLI: 10-column tracker', () => {
  let sb, res, cells;
  before(async () => {
    sb = makeSandbox(HEADER_10, { '2-globex.tsv': TSV_WITH_LOCATION });
    res = await runScript('engine/merge-tracker.mjs', ['--allow-headerless'], sb);
    // cells: ['', num, date, company, role, location, score, status, pdf, report, notes, '']
    cells = cellsOf(dataRows(sb.tracker).find(l => l.includes('Globex')));
  });
  after(() => removeSandbox(sb));

  test('merge into 10-col tracker exits 0', () => {
    assert.equal(res.code, 0, res.stdout);
  });
  test('Location column populated (not shifted into Score)', () => {
    assert.equal(cells[5], 'Singapore', cells.join(' | '));
  });
  test('Score sits in the Score column', () => {
    assert.equal(cells[6], 'N/A', cells.join(' | '));
  });
  test('Status sits in the Status column', () => {
    assert.equal(cells[7], 'Applied', cells.join(' | '));
  });
});

// ── Test 3: legacy 9-column layout still works (back-compat) ───────────────
describe('legacy 9-column tracker', () => {
  let sb, mergeRes, cells;
  before(async () => {
    sb = makeSandbox(HEADER_9, { '2-globex.tsv': TSV_NO_LOCATION });
    mergeRes = await merge(sb);
    // cells: ['', num, date, company, role, score, status, pdf, report, notes, '']
    cells = cellsOf(dataRows(sb.tracker).find(l => l.includes('Globex')));
  });
  after(() => removeSandbox(sb));

  test('9-col tracker still merges into correct columns', () => {
    assert.equal(mergeRes.code, 0, mergeRes.stdout);
    assert.equal(cells[5], 'N/A', cells.join(' | '));
    assert.equal(cells[6], 'Applied', cells.join(' | '));
  });
});


// ── Test 5: removeRowByNum resolves the Report column by header ─────────────
// ── Test 6: scan.mjs seen-set maps company/role by header ───────────────────
// loadSeenCompanyRoles used a positional regex, so a 10-col tracker produced
// keys like "engineer::remote" and scan dedup missed real matches.
describe('scan.mjs seen-set: 10-column tracker', () => {
  let sb, seen;
  before(() => {
    sb = makeSandbox(HEADER_10);
    seen = loadSeenCompanyRoles(sb.tracker, undefined, sandboxSources(sb));
  });
  after(() => removeSandbox(sb));

  test('scan.mjs: seen-set keys company::role on 10-col tracker', () => {
    assert.ok(seen.has('acme::engineer'), `got [${[...seen].join(', ')}]`);
  });
  test('scan.mjs: seen-set has no shifted-column garbage keys', () => {
    assert.ok(![...seen].some(k => k.includes('remote') || k.includes('4.0/5')), `got [${[...seen].join(', ')}]`);
  });
});

describe('contract: an unknown extra column', () => {
  const HEADER_UNKNOWN = `# Applications Tracker

| # | Date | Company | Priority | Role | Score | Status | PDF | Report | Notes |
|---|------|---------|----------|------|-------|--------|-----|--------|-------|
| 1 | 2026-01-01 | Acme | high | Engineer | 4.0/5 | Applied | ✅ | — | seed row |
`;
  let sb, seen;
  before(async () => {
    sb = makeSandbox(HEADER_UNKNOWN);
    seen = loadSeenCompanyRoles(sb.tracker, undefined, sandboxSources(sb));
  });
  after(() => removeSandbox(sb));

  test('contract: scan.mjs seen-set skips an unknown extra column', () => {
    assert.deepEqual([...seen], ['acme::engineer']);
  });
});

// ═══ Stage 2: Via column ════════════════════════════════════════════

const HEADER_VIA = `# Applications Tracker

| # | Date | Company | Via | Role | Score | Status | PDF | Report | Notes |
|---|------|---------|-----|------|-------|--------|-----|--------|-------|
| 1 | 2026-01-01 | Acme | — | Engineer | 4.0/5 | Applied | ✅ | — | direct seed row |
| 2 | 2026-01-05 | ? | Hays | Data Engineer | 4.2/5 | Applied | ✅ | — | fintech, Leeds |
`;

// ── Test 9: parseTrackerRow surfaces the Via column ─────────────────────────
describe('parseTrackerRow: Via column', () => {
  const lines = HEADER_VIA.split('\n');
  const colmap = resolveColumns(lines);
  const rows = lines.map(l => parseTrackerRow(l, colmap)).filter(Boolean);

  test('parseTrackerRow: Via column mapped, later columns not shifted', () => {
    const direct = rows.find(r => r.num === 1);
    assert.ok(direct);
    assert.deepEqual([direct.via, direct.role, direct.score], ['—', 'Engineer', '4.0/5']);
  });
  test('parseTrackerRow: unknown-employer (?) row carries via', () => {
    const blind = rows.find(r => r.num === 2);
    assert.ok(blind);
    assert.deepEqual([blind.company, blind.via, blind.status], ['?', 'Hays', 'Applied']);
  });
});

// ── Test 10: TSV `via=` tagged field merges into the Via column ──────────────
// The batch TSV is header-less and positional; Via travels as a tagged extra
// field (`via=Hays`) instead of another positional slot, so a stale writer
// omitting the empty-location pad cannot silently shift columns.
test('merge: via= tag lands in the Via column, ? company preserved', async (t) => {
  const TSV_VIA = '3\t2026-02-02\t?\tPlatform Engineer\tApplied\t4.1/5\t✅\t—\tblind agency listing\tvia=Hays\n';
  const sb = makeSandbox(HEADER_VIA, { '3-blind.tsv': TSV_VIA });
  t.after(() => removeSandbox(sb));
  const res = await merge(sb);
  const row = dataRows(sb.tracker).find(l => l.includes('Platform Engineer'));
  const cells = cellsOf(row);
  // cells: ['', num, date, company, via, role, score, status, pdf, report, notes, '']
  assert.equal(res.code, 0, res.stdout);
  assert.deepEqual([cells[3], cells[4], cells[6], cells[7]], ['?', 'Hays', '4.1/5', 'Applied'], `${row}\n${res.stdout}`);
});

// ── Test 11: ambiguous TSV extras are rejected loudly, never merged ─────────
test('merge: ambiguous extras (two untagged / duplicate via=) rejected, not merged', async (t) => {
  const TWO_UNTAGGED = '4\t2026-02-02\tGlobex\tManager\tApplied\tN/A\t✅\t—\tnote\tSingapore\tHays\n';
  const TWO_TAGS = '5\t2026-02-02\tGlobex\tManager\tApplied\tN/A\t✅\t—\tnote\tvia=Hays\tvia=Randstad\n';
  const sb = makeSandbox(HEADER_VIA, { '4-a.tsv': TWO_UNTAGGED, '5-b.tsv': TWO_TAGS });
  t.after(() => removeSandbox(sb));
  const res = await merge(sb);
  const rows = dataRows(sb.tracker);
  assert.ok(!rows.some(l => l.includes('Globex')), rows.join('\n'));
  assert.match(res.stdout, /2 skipped/);
});

// ── Test 12: cross-channel guard — ? rows never fuzzy-merge across agencies ─
// Two blind listings for the same role via DIFFERENT agencies are distinct
// submissions: merging them silently is exactly the double-submission
// hazard the Via column exists to surface. Same agency + same role IS the
// re-blast duplicate and must still merge/update.
describe('merge: cross-channel guard for ? rows', () => {
  const OTHER_AGENCY = '6\t2026-02-02\t?\tData Engineer\tApplied\t4.5/5\t✅\t—\tsame role, other agency\tvia=Randstad\n';
  const SAME_AGENCY = '7\t2026-02-03\t?\tData Engineer\tApplied\t4.6/5\t✅\t—\tre-blast, higher score\tvia=Hays\n';
  let sb, res1, rowsAfter1, res2, hays;
  before(async () => {
    sb = makeSandbox(HEADER_VIA, { '6-other.tsv': OTHER_AGENCY });
    res1 = await merge(sb);
    rowsAfter1 = dataRows(sb.tracker).filter(l => l.includes('Data Engineer'));
    writeFileSync(join(sb.additions, '7-same.tsv'), SAME_AGENCY);
    res2 = await merge(sb);
    hays = dataRows(sb.tracker).filter(l => l.includes('Hays') && l.includes('Data Engineer'));
  });
  after(() => removeSandbox(sb));

  test('merge: ? row via a different agency added as a NEW row (no cross-channel merge)', () => {
    assert.equal(res1.code, 0, res1.stdout);
    assert.equal(rowsAfter1.length, 2, rowsAfter1.join('\n'));
    assert.ok(rowsAfter1.some(l => l.includes('Randstad')), rowsAfter1.join('\n'));
  });
  test('merge: same-agency re-blast updates the existing ? row (Via preserved)', () => {
    assert.equal(res2.code, 0, res2.stdout);
    assert.equal(hays.length, 1, hays.join(' / '));
    assert.ok(hays[0].includes('4.6/5'), hays[0]);
  });
});

// ── Test 12b: legacy 9-col tracker — via= tag dropped WITHOUT breaking dedup ─
// The tracker has no Via column, so existing rows parse with via=''. The
// addition's via must be cleared before duplicate matching, or the
// cross-channel guard would see 'Hays' ≠ '' and add a second ? row instead of
// updating the same-agency re-blast.
test('merge: legacy 9-col tracker — via= re-blast UPDATES the ? row (no duplicate)', async (t) => {
  const FIRST = '2\t2026-02-02\t?\tData Engineer\tApplied\t4.1/5\t✅\t—\tblind listing\tvia=Hays\n';
  const REBLAST = '3\t2026-02-10\t?\tData Engineer\tApplied\t4.3/5\t✅\t—\tre-blast, higher score\tvia=Hays\n';
  const sb = makeSandbox(HEADER_9, { '2-first.tsv': FIRST });
  t.after(() => removeSandbox(sb));
  const res1 = await merge(sb);
  writeFileSync(join(sb.additions, '3-reblast.tsv'), REBLAST);
  const res2 = await merge(sb);
  const blind = dataRows(sb.tracker).filter(l => l.includes('Data Engineer'));
  assert.equal(res1.code, 0, res1.stdout);
  assert.equal(res2.code, 0, res2.stdout);
  assert.equal(blind.length, 1, blind.join(' / '));
  assert.ok(blind[0].includes('4.3/5'), blind[0]);
  assert.match(res2.stdout, /1 updated/);
});

// ── Test 13: --migrate-via inserts the column, idempotently ─────────────────
// The first run goes through the CLI (the flag is parsed there); the second
// runs in-process, so this also pins the two entry points to one behaviour.
describe('--migrate-via', () => {
  let sb, first, content, second;
  before(async () => {
    sb = makeSandbox(HEADER_9);
    first = await runScript('engine/merge-tracker.mjs', ['--migrate-via'], sb);
    content = readFileSync(sb.tracker, 'utf-8');
    second = await merge(sb, { migrateVia: true });
  });
  after(() => removeSandbox(sb));

  test('--migrate-via: Via column inserted after Company, rows padded with —', () => {
    const headCells = cellsOf(content.split('\n').find(l => l.includes('Company')));
    const seedCells = cellsOf(content.split('\n').find(l => l.includes('Acme')));
    assert.equal(first.code, 0, first.stdout);
    assert.deepEqual([headCells[3], headCells[4], seedCells[4], seedCells[6]], ['Company', 'Via', '—', '4.0/5'], content);
  });
  test('--migrate-via: idempotent (second run changes nothing)', () => {
    assert.equal(second.code, 0, second.stdout);
    assert.equal(readFileSync(sb.tracker, 'utf-8'), content);
  });
});

// ── Test 17: pipe rows preserve empty interior cells ──────────────────────
describe('merge: empty interior cells', () => {
  const EMPTY_PDF = '| 42 | 2026-01-01 | Foo | Bar Engineer | 4.0/5 | Evaluated |  | [42](reports/042-foo-2026-01-01.md) | some note |';
  const EMPTY_NOTES = '| 43 | 2026-01-02 | Baz | Platform Engineer | 4.1/5 | Evaluated | ✅ | [43](reports/043-baz-2026-01-02.md) |  | Singapore';
  let sb, res, fooCells, bazCells;
  before(async () => {
    sb = makeSandbox(HEADER_10, { '42-foo.tsv': EMPTY_PDF, '43-baz.tsv': EMPTY_NOTES });
    res = await merge(sb);
    fooCells = cellsOf(dataRows(sb.tracker).find(l => l.includes('Foo')));
    bazCells = cellsOf(dataRows(sb.tracker).find(l => l.includes('Baz')));
  });
  after(() => removeSandbox(sb));

  test('merge: empty PDF cell does not shift Report or Notes', () => {
    assert.equal(res.code, 0, res.stdout);
    assert.deepEqual([fooCells[8], fooCells[9], fooCells[10]], ['', '[42](reports/042-foo-2026-01-01.md)', 'some note']);
  });
  test('merge: empty Notes cell does not shift a later Location', () => {
    assert.equal(res.code, 0, res.stdout);
    assert.deepEqual([bazCells[5], bazCells[10]], ['Singapore', '']);
  });
});

// ── Headed tracker additions ───────────────────────────────────────
// The TSV ingest format wrote status BEFORE score while applications.md shows
// score BEFORE status, and the two were reconciled by identifying the score
// cell by CONTENT (`looksLikeScoreCell`). That discriminator has an
// undecidable case in this repo's own conventions: `—` is a score sentinel AND a status meaning Discarded, so a
// discarded, never-scored row carries `—` in both cells and no content rule can
// order them. Additions may now carry a HEADER row, after which columns resolve
// by NAME through the same alias table as the tracker, and no order is
// privileged. Headerless files keep the legacy positional path untouched.
const HEADED_SCORE_FIRST_DASHES =
  'num\tdate\tcompany\trole\tscore\tstatus\tpdf\treport\tnotes\n' +
  '2\t2026-02-02\tGlobex\tManager\t—\t—\t❌\t—\tdiscarded, never scored\n';
const HEADED_STATUS_FIRST_DASHES =
  'num\tdate\tcompany\trole\tstatus\tscore\tpdf\treport\tnotes\n' +
  '2\t2026-02-02\tGlobex\tManager\t—\t—\t❌\t—\tdiscarded, never scored\n';
const HEADERLESS_DASHES =
  '2\t2026-02-02\tGlobex\tManager\t—\t—\t❌\t—\tdiscarded, never scored\n';

// Merge one addition into a 9-column tracker and return { merge, row, cells }.
// cells: ['', num, date, company, role, score, status, pdf, report, notes, '']
async function mergeOne(tsv, name = '2-globex.tsv') {
  const sb = makeSandbox(HEADER_9, { [name]: tsv });
  try {
    const res = await merge(sb);
    const row = dataRows(sb.tracker).find(l => l.includes('Globex')) || null;
    return { merge: res, row, cells: cellsOf(row) };
  } finally {
    removeSandbox(sb);
  }
}

// The exact case the maintainer named: `—` / `—` in BOTH orders. Both merge
// under a header; neither is decidable without one.
describe('headed additions: — / — in both cells', () => {
  test('headed addition, score-first, — / — in both cells merges', async () => {
    const scoreFirst = await mergeOne(HEADED_SCORE_FIRST_DASHES);
    assert.equal(scoreFirst.merge.code, 0, scoreFirst.merge.stdout);
    assert.ok(scoreFirst.row, scoreFirst.merge.stdout);
  });
  test('headed addition, status-first, — / — in both cells merges', async () => {
    const statusFirst = await mergeOne(HEADED_STATUS_FIRST_DASHES);
    assert.equal(statusFirst.merge.code, 0, statusFirst.merge.stdout);
    assert.ok(statusFirst.row, statusFirst.merge.stdout);
  });
  // Same bytes without the header: still refused, loudly. This is the
  // regression the header form exists to remove — pinned so the headerless
  // path is never "fixed" by guessing an order.
  test('headerless — / — is still refused, not guessed', async () => {
    const headerless = await mergeOne(HEADERLESS_DASHES);
    assert.equal(headerless.row, null, headerless.row);
    assert.match(headerless.merge.stdout, /cannot tell score from status/);
  });
});

// Distinguishable values, both header orders: the header alone decides which
// tracker column each value lands in.
describe('headed additions: header decides the column', () => {
  test('headed score-first: Score and Status land in their own columns', async () => {
    const scoreFirst = await mergeOne(
      'num\tdate\tcompany\trole\tscore\tstatus\tpdf\treport\tnotes\n' +
      '2\t2026-02-02\tGlobex\tManager\t4.5/5\tApplied\t❌\t—\tscore-first\n',
    );
    assert.deepEqual([scoreFirst.cells[5], scoreFirst.cells[6]], ['4.5/5', 'Applied'], scoreFirst.merge.stdout);
  });
  test('headed status-first: Score and Status land in their own columns', async () => {
    const statusFirst = await mergeOne(
      'num\tdate\tcompany\trole\tstatus\tscore\tpdf\treport\tnotes\n' +
      '2\t2026-02-02\tGlobex\tManager\tApplied\t4.5/5\t❌\t—\tstatus-first\n',
    );
    assert.deepEqual([statusFirst.cells[5], statusFirst.cells[6]], ['4.5/5', 'Applied'], statusFirst.merge.stdout);
  });
});

// An emitter whose LABELS and VALUES disagree is the silent swap in a new
// costume. The header is authoritative, so the row is refused rather than
// quietly un-swapped by content — the same answer the headerless path gives.
test('headed addition whose values contradict its labels is refused', async () => {
  const swapped = await mergeOne(
    'num\tdate\tcompany\trole\tscore\tstatus\tpdf\treport\tnotes\n' +
    '2\t2026-02-02\tGlobex\tManager\tApplied\t4.5/5\t❌\t—\tlabels and values disagree\n',
  );
  assert.equal(swapped.row, null, swapped.row);
  assert.match(swapped.merge.stdout, /labelled "score"/);
});

// Malformed headers report at the header instead of merging a shifted row.
describe('headed additions: malformed headers', () => {
  test('headed addition missing a required column is refused at the header', async () => {
    const missing = await mergeOne(
      'num\tdate\tcompany\trole\tstatus\tpdf\treport\tnotes\n' +
      '2\t2026-02-02\tGlobex\tManager\tApplied\t❌\t—\tno score column\n',
    );
    assert.equal(missing.row, null, missing.row);
    assert.match(missing.merge.stdout, /missing required column\(s\): score/);
  });
  test('headed addition labelling one field twice is refused', async () => {
    const duplicated = await mergeOne(
      'num\tdate\tcompany\trole\tstatus\tscore\tpdf\treport\tscore\n' +
      '2\t2026-02-02\tGlobex\tManager\tApplied\t4.5/5\t❌\t—\t4.0/5\n',
    );
    assert.equal(duplicated.row, null, duplicated.row);
    assert.match(duplicated.merge.stdout, /same column twice/);
  });
  test('headed addition with two data rows is refused, not silently truncated', async () => {
    const twoRows = await mergeOne(
      'num\tdate\tcompany\trole\tstatus\tscore\tpdf\treport\tnotes\n' +
      '2\t2026-02-02\tGlobex\tManager\tApplied\t4.5/5\t❌\t—\tfirst\n' +
      '3\t2026-02-03\tInitech\tArchitect\tApplied\t4.0/5\t❌\t—\tsecond\n',
    );
    assert.equal(twoRows.row, null, twoRows.row);
    assert.match(twoRows.merge.stdout, /one addition per file/);
  });
});

// Optional columns resolve by name too: no positional trailing-field rules, and
// a placeholder in an optional column reads as absent rather than as content.
describe('headed additions: optional columns by name', () => {
  let sb, res, globex, initech;
  before(async () => {
    sb = makeSandbox(
      `# Applications Tracker

| # | Date | Company | Via | Role | Location | Score | Status | PDF | Report | Notes | URL |
|---|------|---------|-----|------|----------|-------|--------|-----|--------|-------|-----|
| 1 | 2026-01-01 | Acme | — | Engineer | Remote | 4.0/5 | Applied | ✅ | — | seed row | — |
`,
      {
        '2-globex.tsv':
          'num\tdate\tcompany\trole\tstatus\tscore\tpdf\treport\tnotes\tvia\tlocation\turl\n' +
          '2\t2026-02-02\tGlobex\tManager\tApplied\t4.5/5\t❌\t—\tvia a header\tHays\tSingapore\thttps://example.com/jobs/2\n',
        '3-initech.tsv':
          'num\tdate\tcompany\trole\tstatus\tscore\tpdf\treport\tnotes\tvia\turl\n' +
          '3\t2026-02-03\tInitech\tArchitect\tApplied\t4.0/5\t❌\t—\tno agency\tN/A\tTBD\n',
      },
    );
    res = await merge(sb);
    const rows = dataRows(sb.tracker);
    // cells: ['', num, date, company, via, role, location, score, status, pdf, report, notes, url, '']
    globex = cellsOf(rows.find(l => l.includes('Globex')));
    initech = cellsOf(rows.find(l => l.includes('Initech')));
  });
  after(() => removeSandbox(sb));

  // The TSV's url field stays a RAW URL (that boundary is the whole reason the
  // first-party web, which writes these TSVs, needed no change); the
  // tracker cell it lands in is written as a markdown link.
  test('headed addition fills Via / Location / URL by name, URL rendered as a markdown link', () => {
    assert.equal(res.code, 0, res.stdout);
    assert.deepEqual(
      [globex[4], globex[6], globex[7], globex[8], globex[12]],
      ['Hays', 'Singapore', '4.5/5', 'Applied', '[example.com](https://example.com/jobs/2)'],
      res.stdout,
    );
  });
  // Via fills with '—'; the URL column's documented empty form is a blank cell.
  test('placeholder values in optional headed columns read as absent', () => {
    assert.deepEqual([initech[4], initech[12]], ['—', ''], res.stdout);
  });
});

// A pasted markdown table row may carry a header too — same resolution.
test('pipe-delimited addition with a header resolves by name', async () => {
  const piped = await mergeOne(
    '| # | Date | Company | Role | Status | Score | PDF | Report | Notes |\n' +
    '| 2 | 2026-02-02 | Globex | Manager | Applied | 4.5/5 | ❌ | — | pipe-delimited header |\n',
  );
  assert.deepEqual([piped.cells[5], piped.cells[6]], ['4.5/5', 'Applied'], piped.merge.stdout);
});

// Back-compat: the documented headerless 9-column form is untouched.
test('headerless 9-column addition still merges unchanged', async () => {
  const legacy = await mergeOne(TSV_NO_LOCATION);
  assert.deepEqual([legacy.cells[5], legacy.cells[6]], ['N/A', 'Applied'], legacy.merge.stdout);
});

// ── an empty trailing cell is not a missing cell ────────────
// A writer whose last value is empty routinely stops at the last tab —
// openrouter-runner emits `…\treport\t\n` for an absent note — and the whole
// file used to be trimmed before parsing, so that tab (which IS the final
// empty cell) was gone and the row read as one cell short of its own header.
// These are the exact bytes the converted writers emit.
describe('headed additions: empty trailing cells', () => {
  test('headed row ending in an empty cell (trailing tab) merges', async () => {
    const trailingTab = await mergeOne(
      'num\tdate\tcompany\trole\tstatus\tscore\tpdf\treport\tnotes\n' +
      '2\t2026-02-02\tGlobex\t(see report)\tEvaluated\t4.5/5\t❌\t[2](reports/2.md)\t\n',
    );
    assert.deepEqual([trailingTab.cells[5], trailingTab.cells[6]], ['4.5/5', 'Evaluated'], trailingTab.merge.stdout);
  });
  // Absent and empty must read the same, which is what the batch and web
  // prompts already promise: "leave the last field empty".
  test('headed row omitting its empty trailing cell merges the same way', async () => {
    const noTrailingTab = await mergeOne(
      'num\tdate\tcompany\trole\tstatus\tscore\tpdf\treport\tnotes\n' +
      '2\t2026-02-02\tGlobex\tManager\tEvaluated\t4.5/5\t❌\t[2](reports/2.md)\n',
    );
    assert.deepEqual([noTrailingTab.cells[5], noTrailingTab.cells[6]], ['4.5/5', 'Evaluated'], noTrailingTab.merge.stdout);
  });
  // Only OPTIONAL cells may be absent. A row short of a required one is still
  // refused, and says which.
  test('headed row missing required cells is refused, naming them', async () => {
    const shortRequired = await mergeOne(
      'num\tdate\tcompany\trole\tstatus\tscore\tpdf\treport\tnotes\n' +
      '2\t2026-02-02\tGlobex\tManager\tEvaluated\t4.0/5\n',
    );
    assert.equal(shortRequired.row, null, shortRequired.row);
    assert.match(shortRequired.merge.stdout, /missing the required cell\(s\): pdf, report/);
  });
  // The width rule is not the shift defense, so prove the shift is still
  // caught: omit an INTERIOR cell (role) and every later value slides one
  // column left, which the score corroboration sees by content. No `url` label
  // here, so the misplaced-URL guard below cannot be what catches it — this
  // pins the score check specifically.
  test('headed row with an omitted interior cell is caught by content, not width', async () => {
    const shifted = await mergeOne(
      'num\tdate\tcompany\trole\tstatus\tscore\tpdf\treport\tnotes\n' +
      '2\t2026-02-02\tGlobex\tEvaluated\t4.0/5\t❌\t[2](reports/2.md)\tnote\n',
    );
    assert.equal(shifted.row, null, shifted.row);
    assert.match(shifted.merge.stdout, /labelled "score"/);
  });
});

// ── what the optional-cell leniency must NOT wave through ───
// Accepting a short row (absent optional cells read as empty) buys two new
// ambiguities, and both corrupt exactly the mapping the header protects.
describe('headed additions: what optional-cell leniency must not accept', () => {
  // A blank REQUIRED cell is not "none": every required field has a documented
  // value, and the no-data cases have sentinels. Left through, an empty status
  // reaches validateStatus(''), which returns "Evaluated" — a real evaluation
  // state the row never claimed.
  test('headed row with a blank required cell is refused, not defaulted', async () => {
    const blankStatus = await mergeOne(
      'num\tdate\tcompany\trole\tstatus\tscore\tpdf\treport\tnotes\n' +
      '2\t2026-02-02\tGlobex\tManager\t\t4.0/5\t❌\t[2](reports/2.md)\tnote\n',
    );
    assert.equal(blankStatus.row, null, blankStatus.row);
    assert.match(blankStatus.merge.stdout, /required cell\(s\) present but empty: status/);
  });
  // "notes omitted, url written" and "notes written, url omitted" are both one
  // cell short, so position cannot tell them apart. The typed column is the
  // corroboration: a cell that IS a URL under a non-url label, while `url` has
  // no cell, means every optional value sits one column left of its label.
  test('headed row whose optional tail is shifted (URL in notes) is refused', async () => {
    const shiftedTail = await mergeOne(
      'num\tdate\tcompany\trole\tstatus\tscore\tpdf\treport\tnotes\turl\n' +
      '2\t2026-02-02\tGlobex\tManager\tApplied\t4.5/5\t❌\t[2](reports/2.md)\thttps://example.com/jobs/2\n',
    );
    assert.equal(shiftedTail.row, null, shiftedTail.row);
    assert.match(shiftedTail.merge.stdout, /a URL sits under "notes"/);
  });
  // ...and the shapes that are NOT ambiguous still merge. Written placeholder
  // for the omitted note:
  test('headed row with an empty placeholder before a supplied URL merges', async () => {
    const placeheld = await mergeOne(
      'num\tdate\tcompany\trole\tstatus\tscore\tpdf\treport\tnotes\turl\n' +
      '2\t2026-02-02\tGlobex\tManager\tApplied\t4.1/5\t❌\t[2](reports/2.md)\t\thttps://example.com/jobs/2\n',
    );
    assert.deepEqual([placeheld.cells[5], placeheld.cells[6]], ['4.1/5', 'Applied'], placeheld.merge.stdout);
  });
  // Both optional cells simply absent — nothing is shifted, nothing is lost:
  test('headed row omitting every optional cell merges', async () => {
    const bothAbsent = await mergeOne(
      'num\tdate\tcompany\trole\tstatus\tscore\tpdf\treport\tnotes\turl\n' +
      '2\t2026-02-02\tGlobex\tManager\tApplied\t4.2/5\t❌\t[2](reports/2.md)\n',
    );
    assert.deepEqual([bothAbsent.cells[5], bothAbsent.cells[6]], ['4.2/5', 'Applied'], bothAbsent.merge.stdout);
  });
  // A note that MENTIONS a url in prose is a note. The guard is anchored to the
  // whole cell, so only a cell that IS a URL trips it.
  test('a note that merely mentions a URL is not read as a shifted cell', async () => {
    const urlInProse = await mergeOne(
      'num\tdate\tcompany\trole\tstatus\tscore\tpdf\treport\tnotes\turl\n' +
      '2\t2026-02-02\tGlobex\tManager\tApplied\t4.3/5\t❌\t[2](reports/2.md)\tsee https://example.com/jobs/2 for the req\n',
    );
    assert.equal(urlInProse.cells[5], '4.3/5', urlInProse.merge.stdout);
    assert.match(urlInProse.row ?? '', /for the req/);
  });
});

// ═══ tracker.mjs export: the round-trip carries the LAYOUT ══════════
// `sync` read the tracker by header NAME and `export` wrote it back by fixed
// POSITION, so a customized layout round-tripped every VALUE correctly and lost
// the COLUMN — silently, and `--out data/applications.md` writes that result
// back over the user's own tracker. Losing the URL column also disables
// merge-tracker's deterministic dedup pass, which is invisible in the file.


// ── Test 24: an indented table reads and writes the same layout ────────────
// ── Test 25: a header Callback cannot name is still preserved ─────────────
// ── Test 26: CRLF line endings survive ─────────────────────────────────────
// ── The URL cell is a markdown link, and BOTH forms key the same ───────
//
// The dangerous half of this change is invisible: `normalizeUrl` returns '' for
// a markdown-wrapped cell, and '' means "this row has no URL", so a reader that
// never learned the link form does not fail — it silently drops the row out of
// merge-tracker's exact-URL dedup tier and into fuzzy company+role matching,
// where two distinct postings at one employer merge into one row. These pin the
// key parity first, then the rendering, then the --migrate-urls migration.
describe('tracker URL cell as a markdown link', () => {
  const HREF = 'https://jobs.ashbyhq.com/temporal/8a65908d';
  const HEADER_URL = `# Applications Tracker

| # | Date | Company | Role | Score | Status | PDF | Report | Notes | URL |
|---|------|---------|------|-------|--------|-----|--------|-------|-----|
`;
  const trackerWith = (...rows) => HEADER_URL + rows.join('\n') + '\n';
  const SEED_ACME = '| 1 | 2026-01-01 | Acme | Engineer | 4.0/5 | Applied | ✅ | — | seed | — |';
  const tsvRow = (num, company, role, score, notes, url, date = '2026-02-02') =>
    'num\tdate\tcompany\trole\tstatus\tscore\tpdf\treport\tnotes\turl\n' +
    `${num}\t${date}\t${company}\t${role}\tApplied\t${score}\t✅\t—\t${notes}\t${url}\n`;
  // The cell under URL (index 10 in split space) for the row naming `company`.
  const urlCellOf = (sb, company) => cellsOf(dataRows(sb.tracker).find(l => l.includes(company)))[10] ?? '';
  const keyOf = (cell) => normalizeUrl(extractCellUrl(cell));

  // ── key parity, no I/O ──
  test('a linked URL cell and a bare one produce the same normalizeUrl key', () => {
    assert.notEqual(normalizeUrl(HREF), '');
    for (const cell of [`[ashby](${HREF})`, `[jobs.ashbyhq.com](${HREF})`, `[ashby](<${HREF}>)`, `[ashby · temporal](${HREF})`]) {
      assert.equal(keyOf(cell), normalizeUrl(HREF), cell);
    }
  });

  // A `\(([^)]+)\)` extraction truncates this, and a truncated href still
  // parses — a WRONG key rather than none.
  test('a href containing balanced parens is extracted whole, not truncated', () => {
    const paren = 'https://example.com/jobs/eng(remote)';
    assert.equal(extractCellUrl(`[example.com](${paren})`), paren);
  });

  // normalizeUrl's "no key is not a key" rule is what stops every placeholder
  // row keying equal to every other one.
  test('placeholders and non-http links still yield no key', () => {
    for (const v of ['', '—', 'N/A', 'local:jds/acme.md', '[jd](local:jds/acme.md)']) assert.equal(keyOf(v), '', v);
  });

  // The shared row parser — not merge-tracker alone — returns the href, so
  // every script reading `.url` off a parsed row gets the key without knowing
  // the form (scan.mjs's same-title requisition dedup among them).
  test('parseTrackerRow returns the href for both written forms', () => {
    const lines = trackerWith(
      `| 1 | 2026-01-01 | Temporal | Engineer | 4.0/5 | Applied | ✅ | — | linked | [ashby](${HREF}) |`,
      `| 2 | 2026-01-02 | Temporal | Engineer | 4.0/5 | Applied | ✅ | — | bare | ${HREF} |`,
    ).split('\n');
    const cols = resolveColumns(lines);
    assert.equal(parseTrackerRow(lines.find(l => l.startsWith('| 1 ')), cols)?.url, HREF);
    assert.equal(parseTrackerRow(lines.find(l => l.startsWith('| 2 ')), cols)?.url, HREF);
  });

  // One table of cells and the address each one holds. merge-tracker keys on this reading.
  const PARITY_FIXTURE = join(ROOT, 'tests', 'fixtures', 'url-cell-parity.json');
  test('Node reader matches the shared URL-cell parity table (also asserted against the Go reader)',
    existsSync(PARITY_FIXTURE) ? {} : { skip: 'tests/fixtures/ not present (bootstrap-only install)' },
    () => {
      const { cases } = JSON.parse(readFileSync(PARITY_FIXTURE, 'utf-8'));
      assert.ok(cases?.length > 0, 'parity fixture has no cases');
      for (const { name, cell, href } of cases) assert.equal(extractCellUrl(cell), href, name);
    });

  // ── dedup across both forms ──
  // A tracker still carrying the OLD bare form keeps its exact-URL dedup; only
  // the URL tier can match this (different title, a tracking param).
  test('a pre-existing bare URL row still dedups on URL, and is rewritten as a link', async (t) => {
    const sb = makeSandbox(
      trackerWith(`| 1 | 2026-01-01 | Temporal | Engineer | 4.0/5 | Applied | ✅ | — | seed | ${HREF} |`),
      { '9-temporal.tsv': tsvRow(9, 'Temporal', 'Staff Engineer', '4.6/5', 're-eval', `${HREF}?utm_source=newsletter`, '2026-03-01') },
    );
    t.after(() => removeSandbox(sb));
    const res = await merge(sb);
    const rows = dataRows(sb.tracker);
    assert.equal(res.code, 0, res.stdout);
    assert.equal(rows.length, 1, rows.join('\n'));
    assert.match(rows[0], /\[ashby\]\(/);
  });

  // The regression the issue predicted: convert the column without teaching
  // the reader and this merge adds a second row instead of updating the first.
  test('a linked row dedups on URL instead of falling through to fuzzy matching', async (t) => {
    const sb = makeSandbox(
      trackerWith(`| 1 | 2026-01-01 | Temporal | Engineer | 4.0/5 | Applied | ✅ | — | seed | [ashby](${HREF}) |`),
      { '9-temporal.tsv': tsvRow(9, 'Temporal', 'Staff Engineer', '4.6/5', 're-eval', HREF, '2026-03-01') },
    );
    t.after(() => removeSandbox(sb));
    const res = await merge(sb);
    const rows = dataRows(sb.tracker);
    assert.equal(res.code, 0, res.stdout);
    assert.equal(rows.length, 1, rows.join('\n'));
    assert.ok(rows[0].includes('4.6/5'), rows[0]);
  });

  // ── what the writer emits ──
  // The merge path passes the extracted HREF back into the writer; without the
  // previous-cell check a hand-written label is re-derived on every rebuild.
  test('a hand-written URL label survives a merge-driven row rebuild', async (t) => {
    const sb = makeSandbox(
      trackerWith(`| 1 | 2026-01-01 | Temporal | Engineer | 4.0/5 | Applied | ✅ | — | seed | [Temporal · platform team](${HREF}) |`),
      { '9-temporal.tsv': tsvRow(9, 'Temporal', 'Engineer', '4.6/5', 're-eval', HREF, '2026-03-01') },
    );
    t.after(() => removeSandbox(sb));
    const res = await merge(sb);
    const row = dataRows(sb.tracker).find(l => l.includes('Temporal')) ?? '';
    assert.equal(res.code, 0, res.stdout);
    assert.ok(row.includes(`[Temporal · platform team](${HREF})`) && row.includes('4.6/5'), row);
  });

  // Pass 0 matches a re-eval on the NORMALIZED key, so the incoming URL often
  // differs from the stored one by a tracking param or trailing slash — the
  // same posting, and no reason to discard the label or churn the href.
  test('a custom label survives a re-eval whose URL differs only by normalization', async (t) => {
    const sb = makeSandbox(
      trackerWith(`| 1 | 2026-01-01 | Temporal | Engineer | 4.0/5 | Applied | ✅ | — | seed | [Temporal · platform team](${HREF}) |`),
      { '9-temporal.tsv': tsvRow(9, 'Temporal', 'Engineer', '4.6/5', 're-eval', `${HREF}/?utm_source=newsletter`, '2026-03-01') },
    );
    t.after(() => removeSandbox(sb));
    const res = await merge(sb);
    const row = dataRows(sb.tracker).find(l => l.includes('Temporal')) ?? '';
    assert.equal(res.code, 0, res.stdout);
    assert.ok(row.includes(`[Temporal · platform team](${HREF})`) && row.includes('4.6/5'), row);
  });

  // cell() rewrites a literal `|` to ` / `; in a link destination the reader
  // would truncate at the injected space — a shorter, still-parseable key for a
  // different posting scope. Bare is the honest form.
  test('a pipe-bearing URL is written bare, never as a link whose destination would be truncated', async (t) => {
    const sb = makeSandbox(trackerWith(SEED_ACME), {
      '2-globex.tsv': tsvRow(2, 'Globex', 'Manager', '4.5/5', 'pipe in url', 'https://example.com/jobs?team=eng|ml'),
    });
    t.after(() => removeSandbox(sb));
    const res = await merge(sb);
    const cells = cellsOf(dataRows(sb.tracker).find(l => l.includes('Globex')));
    assert.equal(res.code, 0, res.stdout);
    assert.equal(cells.length, 12, cells.join(' | '));
    assert.doesNotMatch(cells[10] ?? '', /\]\(/);
  });

  // ...and the rule fires on an ALREADY-LINKED incoming value too, ahead of the
  // passthrough that would keep it.
  test('an already-linked incoming value with a pipe href is written bare, not as malformed markdown', async (t) => {
    const sb = makeSandbox(trackerWith(SEED_ACME), {
      '2-globex.tsv': tsvRow(2, 'Globex', 'Manager', '4.5/5', 'linked pipe url', '[Jobs](https://example.com/jobs?team=eng|ml)'),
    });
    t.after(() => removeSandbox(sb));
    const res = await merge(sb);
    assert.equal(res.code, 0, res.stdout);
    assert.doesNotMatch(urlCellOf(sb, 'Globex'), /\]\(/);
  });

  // A space CAN be fixed without touching the key: new URL() encodes it to %20
  // itself, so both spellings normalize alike.
  test('whitespace in a href is percent-encoded, keeping the destination whole and the key identical', async (t) => {
    const SPACED = 'https://example.com/jobs/a b';
    const sb = makeSandbox(trackerWith(SEED_ACME), { '2-globex.tsv': tsvRow(2, 'Globex', 'Manager', '4.5/5', 'space in url', SPACED) });
    t.after(() => removeSandbox(sb));
    const res = await merge(sb);
    const written = urlCellOf(sb, 'Globex');
    assert.equal(res.code, 0, res.stdout);
    assert.equal(written, '[example.com](https://example.com/jobs/a%20b)');
    assert.notEqual(normalizeUrl(SPACED), '');
    assert.equal(keyOf(written), normalizeUrl(SPACED));
  });

  // Both readers end a destination by MATCHING parens, so an unmatched one
  // changes the href on read-back; a backslash is unescaped by both. Each is
  // written bare. Balanced parens round-trip and stay linked.
  test('an unlinkable href (unmatched paren, backslash) is written bare; balanced parens stay linked — all four round-trip to the same key', async () => {
    const cases = [
      ['unmatched close paren', 'https://example.com/jobs/a)b', false],
      ['unmatched open paren', 'https://example.com/jobs/a(b', false],
      ['backslash', 'https://example.com/jobs/a\\b', false],
      ['balanced parens', 'https://example.com/jobs/eng(remote)', true],
    ];
    for (const [name, url, shouldLink] of cases) {
      const sb = makeSandbox(trackerWith(SEED_ACME), { '2-globex.tsv': tsvRow(2, 'Globex', 'Manager', '4.5/5', name, url) });
      try {
        const res = await merge(sb);
        const written = urlCellOf(sb, 'Globex');
        assert.equal(res.code, 0, `${name}: ${res.stdout}`);
        assert.notEqual(normalizeUrl(url), '', name);
        assert.equal(keyOf(written), normalizeUrl(url), `${name}: wrote ${JSON.stringify(written)}`);
        assert.equal(/^\[[^\]]*\]\(/.test(written), shouldLink, `${name}: wrote ${JSON.stringify(written)}`);
      } finally {
        removeSandbox(sb);
      }
    }
  });

  // ── the export round-trip the maintainer's decision listed ──

  // ── --migrate-urls ──
  const ASHBY = HREF;
  const OWN = 'https://careers.snowflake.com/us/en/job/4735b223/Director-of-Engineering';
  const MIGRATE_FIXTURE = trackerWith(
    `| 1 | 2026-01-01 | Temporal | Engineer | 4.0/5 | Applied | ✅ | — | vendor board | ${ASHBY} |`,
    `| 2 | 2026-01-02 | Snowflake | Director | 4.2/5 | Applied | ✅ | — | own careers page | ${OWN} |`,
    '| 3 | 2026-01-03 | Initech | PM | 3.0/5 | Applied | ❌ | — | no url | — |',
    `| 4 | 2026-01-04 | Globex | Lead | 3.5/5 | Applied | ❌ | — | hand-labelled | [my note](${ASHBY}2) |`,
  );

  // The one case run as a real CLI process, deliberately: KNOWN_FLAGS
  // validation and the argv → flags.migrateUrls wiring exist only on the CLI
  // path, and an allowlist that omitted the flag once made the script advertise
  // --migrate-urls in --help and then refuse it.
  test('--migrate-urls --dry-run reports without writing', async (t) => {
    const sb = makeSandbox(MIGRATE_FIXTURE);
    t.after(() => removeSandbox(sb));
    const res = await runScript('engine/merge-tracker.mjs', ['--migrate-urls', '--dry-run'], sb);
    assert.equal(res.code, 0, res.stdout);
    assert.match(res.stdout, /would be rendered/);
    assert.equal(readFileSync(sb.tracker, 'utf-8'), MIGRATE_FIXTURE);
  });

  test('--migrate-urls labels a vendor board by vendor, a careers page by host, keeps placeholders and hand-written labels', async (t) => {
    const sb = makeSandbox(MIGRATE_FIXTURE);
    t.after(() => removeSandbox(sb));
    const res = await merge(sb, { migrateUrls: true });
    const text = readFileSync(sb.tracker, 'utf-8');
    assert.equal(res.code, 0, res.stdout);
    assert.ok(text.includes(`[ashby](${ASHBY})`), text);
    assert.ok(text.includes(`[careers.snowflake.com](${OWN})`), text);
    assert.match(text, /\| no url \| — \|/);
    assert.ok(text.includes(`[my note](${ASHBY}2)`), text);
  });

  test('--migrate-urls is idempotent', async (t) => {
    const sb = makeSandbox(MIGRATE_FIXTURE);
    t.after(() => removeSandbox(sb));
    await merge(sb, { migrateUrls: true });
    const once = readFileSync(sb.tracker, 'utf-8');
    const again = await merge(sb, { migrateUrls: true });
    assert.equal(again.code, 0, again.stdout);
    assert.equal(readFileSync(sb.tracker, 'utf-8'), once);
    assert.match(again.stdout, /rendered 0 URL cell/);
  });

  // A literal `|` in a hand-typed URL splits the row one cell wider than the
  // header for every reader; linking the fragment under URL would bury the
  // original. Left byte for byte and named — while a row missing only its
  // trailing pipe is complete and migrates.
  test('--migrate-urls leaves a pipe-split row byte for byte and names it; a row missing only its trailing pipe still migrates', async (t) => {
    const PIPED = '| 1 | 2026-01-01 | Acme | Eng | 4.0/5 | Applied | ✅ | — | pipe in url | https://example.com/jobs?team=eng|ml |';
    const sb = makeSandbox(HEADER_URL + [
      PIPED,
      '| 2 | 2026-01-02 | Globex | PM | 3.5/5 | Applied | ❌ | — | normal | https://jobs.ashbyhq.com/globex/2 |',
      '| 3 | 2026-01-03 | Initech | Lead | 3.0/5 | Applied | ❌ | — | no trailing pipe | https://careers.initech.example/3',
    ].join('\n') + '\n');
    t.after(() => removeSandbox(sb));
    const res = await merge(sb, { migrateUrls: true });
    const text = readFileSync(sb.tracker, 'utf-8');
    assert.equal(res.code, 0, res.stdout);
    assert.ok(text.includes(PIPED), text);
    assert.match(res.stdout, /Left 1 row\(s\) untouched[^]*line\(s\) 5\b/);
    assert.match(res.stdout, /rendered 2 URL cell/);
    assert.ok(text.includes('[ashby](https://jobs.ashbyhq.com/globex/2)'), text);
    assert.ok(text.includes('[careers.initech.example](https://careers.initech.example/3)'), text);
  });

  // A tab is the one whitespace character whose encoding is NOT key-neutral:
  // URL parsing strips it, so `a<TAB>b` keys as `ab` and `a%09b` as `a%09b`.
  // The writer verifies each rendered cell's key and keeps such a URL bare.
  test('--migrate-urls keeps a tab-bearing URL bare (its key would change); a spaced URL is linked with %20 and keeps its key', async (t) => {
    const TABBED = 'https://example.com/jobs/a\tb';
    const SPACED = 'https://example.com/jobs/a b';
    const sb = makeSandbox(trackerWith(
      `| 1 | 2026-01-01 | Acme | Eng | 4.0/5 | Applied | ✅ | — | tab in url | ${TABBED} |`,
      `| 2 | 2026-01-02 | Globex | PM | 3.5/5 | Applied | ❌ | — | space in url | ${SPACED} |`,
    ));
    t.after(() => removeSandbox(sb));
    const keysOf = () => {
      const lines = readFileSync(sb.tracker, 'utf-8').split('\n');
      const cols = resolveColumns(lines);
      return ['1', '2'].map(n => normalizeUrl(parseTrackerRow(lines.find(l => l.startsWith(`| ${n} `)), cols).url));
    };
    const before = keysOf();
    const res = await merge(sb, { migrateUrls: true });
    const text = readFileSync(sb.tracker, 'utf-8');
    assert.equal(res.code, 0, res.stdout);
    assert.ok(before.every(k => k !== ''), JSON.stringify(before));
    assert.deepEqual(keysOf(), before);
    assert.ok(text.includes(`| tab in url | ${TABBED} |`), text);
    assert.ok(text.includes('[example.com](https://example.com/jobs/a%20b)'), text);
    assert.match(res.stdout, /rendered 1 URL cell/);
  });
});
