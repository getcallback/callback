// Every reader and writer of the tracker maps columns by header name, so each value stays in its own column.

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
import { loadDedupSnapshot } from '../engine/scan.mjs';
import { ADDITION_LABELS } from './helpers.mjs';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const NODE = process.execPath;


// Spawned async, never spawnSync: the handler below must be able to kill the children when the
// suite times out. It is `once`, so raising the signal again still ends the suite.
const children = new Set();
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.once(signal, () => {
    for (const child of children) child.kill('SIGKILL');
    process.kill(process.pid, signal);
  });
}

// stdout takes stderr too on failure, so an assertion message carries the reason.
function runScript(script, args, sandbox) {
  const env = {
    ...process.env,
    CALLBACK_TRACKER: sandbox.tracker,
    CALLBACK_ADDITIONS: sandbox.additions,
    CALLBACK_PDF_INDEX: '',
    CALLBACK_TRACKER_LOCK: sandbox.lock,
    // Pinned, so that no index is created next to real data.
    CALLBACK_TRACKER_DB: sandbox.db,
    CALLBACK_REPORTS: sandbox.reports,
  };
  return new Promise((resolvePromise) => {
    const child = spawn(NODE, [join(ROOT, script), ...args], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
    children.add(child);
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf-8').on('data', (d) => { stdout += d; });
    child.stderr.setEncoding('utf-8').on('data', (d) => { stderr += d; });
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

// merge-tracker exits 0 when it skips a bad addition and says so with console.warn, so keep every stream.
function captureLogger() {
  const lines = [];
  const push = (...parts) => { lines.push(format(...parts)); };
  return { logger: { log: push, warn: push, error: push, info: push }, text: () => lines.join('\n') };
}

async function merge(sb) {
  const { logger, text } = captureLogger();
  const code = await mergeTracker({
    appsFile: canonicalizeTrackerPath(sb.tracker),
    dataRoot: sb.dir,
    additionsDir: sb.additions,
    lockDir: sb.lock,
    logger,
  });
  return { code, stdout: text() };
}

function makeSandbox(trackerContent, additions = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'co-cols-'));
  const tracker = join(dir, 'applications.md');
  const additionsDir = join(dir, 'tracker-additions');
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
    // Not a valid CALLBACK_TRACKER_LOCK name, so a spawned script uses the lock of the tracker path instead.
    lock: join(dir, 'lock'),
    db: join(dir, 'applications.db'),
    reports: reportsDir,
  };
}

const removeSandbox = (sb) => rmSync(sb.dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });

// These paths default to the working folder: unpinned, an in-process call reads real data.
function sandboxSources(sb) {
  return {
    scanHistoryPath: join(sb.dir, 'scan-history.tsv'),
    pipelinePath: join(sb.dir, 'pipeline.md'),
    applicationsPath: sb.tracker,
  };
}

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

const WITH_LOCATION = ADDITION_LABELS.replace('url', 'location');
const WITH_VIA = ADDITION_LABELS.replace('url', 'via');
const TSV_WITH_LOCATION = WITH_LOCATION + '2\t2026-02-02\tGlobex\tManager\tApplied\tN/A\t✅\t—\tnew row\tSingapore\n';
const TSV_NO_LOCATION = ADDITION_LABELS + '2\t2026-02-02\tGlobex\tManager\tApplied\tN/A\t✅\t—\tnew row\n';

// Through the CLI: the one end-to-end merge (exit code, env paths, sync-pdf-flags child).
describe('merge-tracker CLI: 10-column tracker', () => {
  let sb, res, cells;
  before(async () => {
    sb = makeSandbox(HEADER_10, { '2-globex.tsv': TSV_WITH_LOCATION });
    res = await runScript('engine/merge-tracker.mjs', [], sb);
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


describe('scan.mjs seen-set: 10-column tracker', () => {
  let sb, seen;
  before(() => {
    sb = makeSandbox(HEADER_10);
    seen = loadDedupSnapshot(sandboxSources(sb)).seenCompanyRoles;
  });
  after(() => removeSandbox(sb));

  test('scan.mjs: seen-set keys company, role and place on 10-col tracker', () => {
    assert.deepEqual([...seen], ['acme::engineer@@remote']);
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
    seen = loadDedupSnapshot(sandboxSources(sb)).seenCompanyRoles;
  });
  after(() => removeSandbox(sb));

  test('contract: scan.mjs seen-set skips an unknown extra column', () => {
    assert.deepEqual([...seen], ['acme::engineer']);
  });
});

const HEADER_VIA = `# Applications Tracker

| # | Date | Company | Via | Role | Score | Status | PDF | Report | Notes |
|---|------|---------|-----|------|-------|--------|-----|--------|-------|
| 1 | 2026-01-01 | Acme | — | Engineer | 4.0/5 | Applied | ✅ | — | direct seed row |
| 2 | 2026-01-05 | ? | Hays | Data Engineer | 4.2/5 | Applied | ✅ | — | fintech, Leeds |
`;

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

test('merge: the agency lands in the Via column, ? company preserved', async (t) => {
  const TSV_VIA = WITH_VIA + '3\t2026-02-02\t?\tPlatform Engineer\tApplied\t4.1/5\t✅\t—\tblind agency listing\tHays\n';
  const sb = makeSandbox(HEADER_VIA, { '3-blind.tsv': TSV_VIA });
  t.after(() => removeSandbox(sb));
  const res = await merge(sb);
  const row = dataRows(sb.tracker).find(l => l.includes('Platform Engineer'));
  const cells = cellsOf(row);
  // cells: ['', num, date, company, via, role, score, status, pdf, report, notes, '']
  assert.equal(res.code, 0, res.stdout);
  assert.deepEqual([cells[3], cells[4], cells[6], cells[7]], ['?', 'Hays', '4.1/5', 'Applied'], `${row}\n${res.stdout}`);
});

// Same role through two agencies is two submissions; the same agency twice is one.
describe('merge: cross-channel guard for ? rows', () => {
  const OTHER_AGENCY = WITH_VIA + '6\t2026-02-02\t?\tData Engineer\tApplied\t4.5/5\t✅\t—\tsame role, other agency\tRandstad\n';
  const SAME_AGENCY = WITH_VIA + '7\t2026-02-03\t?\tData Engineer\tApplied\t4.6/5\t✅\t—\tre-blast, higher score\tHays\n';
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

// No Via column here: the via of the addition is cleared before matching, or a second row is added.
test('merge: legacy 9-col tracker — same-agency re-blast UPDATES the ? row (no duplicate)', async (t) => {
  const FIRST = WITH_VIA + '2\t2026-02-02\t?\tData Engineer\tApplied\t4.1/5\t✅\t—\tblind listing\tHays\n';
  const REBLAST = WITH_VIA + '3\t2026-02-10\t?\tData Engineer\tApplied\t4.3/5\t✅\t—\tre-blast, higher score\tHays\n';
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

test('merge: empty Notes cell does not shift a later Location', async (t) => {
  const EMPTY_NOTES = '| num | date | company | role | score | status | pdf | report | notes | location |\n'
    + '| 43 | 2026-01-02 | Baz | Platform Engineer | 4.1/5 | Evaluated | ✅ | [43](reports/043-baz-2026-01-02.md) |  | Singapore |';
  const sb = makeSandbox(HEADER_10, { '43-baz.tsv': EMPTY_NOTES });
  t.after(() => removeSandbox(sb));
  const res = await merge(sb);
  const cells = cellsOf(dataRows(sb.tracker).find(l => l.includes('Baz')));
  assert.equal(res.code, 0, res.stdout);
  assert.deepEqual([cells[5], cells[10]], ['Singapore', '']);
});

// `—` is both "no score" and Discarded, so only a header can say which cell is which.
const HEADED_SCORE_FIRST_DASHES =
  'num\tdate\tcompany\trole\tscore\tstatus\tpdf\treport\tnotes\n' +
  '2\t2026-02-02\tGlobex\tManager\t—\t—\t❌\t—\tdiscarded, never scored\n';
const HEADED_STATUS_FIRST_DASHES =
  'num\tdate\tcompany\trole\tstatus\tscore\tpdf\treport\tnotes\n' +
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
});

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

// The header wins: a row that contradicts it is refused, never swapped back by content.
test('headed addition whose values contradict its labels is refused', async () => {
  const swapped = await mergeOne(
    'num\tdate\tcompany\trole\tscore\tstatus\tpdf\treport\tnotes\n' +
    '2\t2026-02-02\tGlobex\tManager\tApplied\t4.5/5\t❌\t—\tlabels and values disagree\n',
  );
  assert.equal(swapped.row, null, swapped.row);
  assert.match(swapped.merge.stdout, /labelled "score"/);
});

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

  // The TSV carries a raw URL; only the tracker cell is a markdown link.
  test('headed addition fills Via / Location / URL by name, URL rendered as a markdown link', () => {
    assert.equal(res.code, 0, res.stdout);
    assert.deepEqual(
      [globex[4], globex[6], globex[7], globex[8], globex[12]],
      ['Hays', 'Singapore', '4.5/5', 'Applied', '[example.com](https://example.com/jobs/2)'],
      res.stdout,
    );
  });
  test('placeholder values in optional headed columns read as absent', () => {
    assert.deepEqual([initech[4], initech[12]], ['—', ''], res.stdout);
  });
});

test('pipe-delimited addition with a header resolves by name', async () => {
  const piped = await mergeOne(
    '| # | Date | Company | Role | Status | Score | PDF | Report | Notes |\n' +
    '| 2 | 2026-02-02 | Globex | Manager | Applied | 4.5/5 | ❌ | — | pipe-delimited header |\n',
  );
  assert.deepEqual([piped.cells[5], piped.cells[6]], ['4.5/5', 'Applied'], piped.merge.stdout);
});

// Writers like openrouter-runner end with an empty cell (`…\treport\t\n`): trimming the file would lose it.
// These are the exact bytes they write.
describe('headed additions: empty trailing cells', () => {
  test('headed row ending in an empty cell (trailing tab) merges', async () => {
    const trailingTab = await mergeOne(
      'num\tdate\tcompany\trole\tstatus\tscore\tpdf\treport\tnotes\n' +
      '2\t2026-02-02\tGlobex\t(see report)\tEvaluated\t4.5/5\t❌\t[2](reports/2.md)\t\n',
    );
    assert.deepEqual([trailingTab.cells[5], trailingTab.cells[6]], ['4.5/5', 'Evaluated'], trailingTab.merge.stdout);
  });
  test('headed row omitting its empty trailing cell merges the same way', async () => {
    const noTrailingTab = await mergeOne(
      'num\tdate\tcompany\trole\tstatus\tscore\tpdf\treport\tnotes\n' +
      '2\t2026-02-02\tGlobex\tManager\tEvaluated\t4.5/5\t❌\t[2](reports/2.md)\n',
    );
    assert.deepEqual([noTrailingTab.cells[5], noTrailingTab.cells[6]], ['4.5/5', 'Evaluated'], noTrailingTab.merge.stdout);
  });
  test('headed row missing required cells is refused, naming them', async () => {
    const shortRequired = await mergeOne(
      'num\tdate\tcompany\trole\tstatus\tscore\tpdf\treport\tnotes\n' +
      '2\t2026-02-02\tGlobex\tManager\tEvaluated\t4.0/5\n',
    );
    assert.equal(shortRequired.row, null, shortRequired.row);
    assert.match(shortRequired.merge.stdout, /missing the required cell\(s\): pdf, report/);
  });
  // An omitted inner cell shifts the values left. No `url` label, so only the score check can catch it.
  test('headed row with an omitted interior cell is caught by content, not width', async () => {
    const shifted = await mergeOne(
      'num\tdate\tcompany\trole\tstatus\tscore\tpdf\treport\tnotes\n' +
      '2\t2026-02-02\tGlobex\tEvaluated\t4.0/5\t❌\t[2](reports/2.md)\tnote\n',
    );
    assert.equal(shifted.row, null, shifted.row);
    assert.match(shifted.merge.stdout, /labelled "score"/);
  });
});

describe('headed additions: what optional-cell leniency must not accept', () => {
  // An empty status would become "Evaluated", a state the row never claimed.
  test('headed row with a blank required cell is refused, not defaulted', async () => {
    const blankStatus = await mergeOne(
      'num\tdate\tcompany\trole\tstatus\tscore\tpdf\treport\tnotes\n' +
      '2\t2026-02-02\tGlobex\tManager\t\t4.0/5\t❌\t[2](reports/2.md)\tnote\n',
    );
    assert.equal(blankStatus.row, null, blankStatus.row);
    assert.match(blankStatus.merge.stdout, /required cell\(s\) present but empty: status/);
  });
  // With one optional cell missing, a URL under another label shows the values have shifted.
  test('headed row whose optional tail is shifted (URL in notes) is refused', async () => {
    const shiftedTail = await mergeOne(
      'num\tdate\tcompany\trole\tstatus\tscore\tpdf\treport\tnotes\turl\n' +
      '2\t2026-02-02\tGlobex\tManager\tApplied\t4.5/5\t❌\t[2](reports/2.md)\thttps://example.com/jobs/2\n',
    );
    assert.equal(shiftedTail.row, null, shiftedTail.row);
    assert.match(shiftedTail.merge.stdout, /a URL sits under "notes"/);
  });
  test('headed row with an empty placeholder before a supplied URL merges', async () => {
    const placeheld = await mergeOne(
      'num\tdate\tcompany\trole\tstatus\tscore\tpdf\treport\tnotes\turl\n' +
      '2\t2026-02-02\tGlobex\tManager\tApplied\t4.1/5\t❌\t[2](reports/2.md)\t\thttps://example.com/jobs/2\n',
    );
    assert.deepEqual([placeheld.cells[5], placeheld.cells[6]], ['4.1/5', 'Applied'], placeheld.merge.stdout);
  });
  test('headed row omitting every optional cell merges', async () => {
    const bothAbsent = await mergeOne(
      'num\tdate\tcompany\trole\tstatus\tscore\tpdf\treport\tnotes\turl\n' +
      '2\t2026-02-02\tGlobex\tManager\tApplied\t4.2/5\t❌\t[2](reports/2.md)\n',
    );
    assert.deepEqual([bothAbsent.cells[5], bothAbsent.cells[6]], ['4.2/5', 'Applied'], bothAbsent.merge.stdout);
  });
  test('a note that merely mentions a URL is not read as a shifted cell', async () => {
    const urlInProse = await mergeOne(
      'num\tdate\tcompany\trole\tstatus\tscore\tpdf\treport\tnotes\turl\n' +
      '2\t2026-02-02\tGlobex\tManager\tApplied\t4.3/5\t❌\t[2](reports/2.md)\tsee https://example.com/jobs/2 for the req\n',
    );
    assert.equal(urlInProse.cells[5], '4.3/5', urlInProse.merge.stdout);
    assert.match(urlInProse.row ?? '', /for the req/);
  });
});

// normalizeUrl gives '' for a link it cannot read, which drops the row to fuzzy company and role matching.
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

  test('a linked URL cell and a bare one produce the same normalizeUrl key', () => {
    assert.notEqual(normalizeUrl(HREF), '');
    for (const cell of [`[ashby](${HREF})`, `[jobs.ashbyhq.com](${HREF})`, `[ashby](<${HREF}>)`, `[ashby · temporal](${HREF})`]) {
      assert.equal(keyOf(cell), normalizeUrl(HREF), cell);
    }
  });

  // `\(([^)]+)\)` would truncate this to a wrong key.
  test('a href containing balanced parens is extracted whole, not truncated', () => {
    const paren = 'https://example.com/jobs/eng(remote)';
    assert.equal(extractCellUrl(`[example.com](${paren})`), paren);
  });

  test('placeholders and non-http links still yield no key', () => {
    for (const v of ['', '—', 'N/A', 'local:jds/acme.md', '[jd](local:jds/acme.md)']) assert.equal(keyOf(v), '', v);
  });

  test('parseTrackerRow returns the href for both written forms', () => {
    const lines = trackerWith(
      `| 1 | 2026-01-01 | Temporal | Engineer | 4.0/5 | Applied | ✅ | — | linked | [ashby](${HREF}) |`,
      `| 2 | 2026-01-02 | Temporal | Engineer | 4.0/5 | Applied | ✅ | — | bare | ${HREF} |`,
    ).split('\n');
    const cols = resolveColumns(lines);
    assert.equal(parseTrackerRow(lines.find(l => l.startsWith('| 1 ')), cols)?.url, HREF);
    assert.equal(parseTrackerRow(lines.find(l => l.startsWith('| 2 ')), cols)?.url, HREF);
  });

  const PARITY_FIXTURE = join(ROOT, 'tests', 'fixtures', 'url-cell-parity.json');
  test('Node reader matches the shared URL-cell parity table (also asserted against the Go reader)',
    existsSync(PARITY_FIXTURE) ? {} : { skip: 'tests/fixtures/ not present (bootstrap-only install)' },
    () => {
      const { cases } = JSON.parse(readFileSync(PARITY_FIXTURE, 'utf-8'));
      assert.ok(cases?.length > 0, 'parity fixture has no cases');
      for (const { name, cell, href } of cases) assert.equal(extractCellUrl(cell), href, name);
    });

  // Another title and a tracking parameter: only the URL tier can match.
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

  // cell() turns `|` into ` / `, which would cut a link destination short, so such a URL stays bare.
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

  test('an already-linked incoming value with a pipe href is written bare, not as malformed markdown', async (t) => {
    const sb = makeSandbox(trackerWith(SEED_ACME), {
      '2-globex.tsv': tsvRow(2, 'Globex', 'Manager', '4.5/5', 'linked pipe url', '[Jobs](https://example.com/jobs?team=eng|ml)'),
    });
    t.after(() => removeSandbox(sb));
    const res = await merge(sb);
    assert.equal(res.code, 0, res.stdout);
    assert.doesNotMatch(urlCellOf(sb, 'Globex'), /\]\(/);
  });

  // new URL() encodes a space itself, so both spellings give the same key.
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

  // Readers match parens and unescape backslashes, so these would read back changed.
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
});
