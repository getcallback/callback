// tests/bom-readers.test.mjs: a UTF-8 byte-order mark (Windows Notepad,
// PowerShell Set-Content -Encoding UTF8) must not change what a reader finds.
//
// The BOM sits in front of the first character of the file, so it breaks any
// reader that treats the first line specially: the first outcome journal entry
// header, the scan-runs header, a `## Pending` heading on line 1 and a scan
// history header row.
//
// Run:  node --test tests/bom-readers.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseOutcomeJournal } from '../engine/calibrate.mjs';
import { computeRunStats } from '../engine/stats.mjs';
import { scanHistoryDataLines } from '../engine/lib/scan-history-columns.mjs';
import { loadYaml } from '../engine/lib/yaml-document.mjs';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const BOM = '\uFEFF';

test('calibrate: the first journal entry of a BOM file is read', () => {
  const journal = '## Entry: 2026-01-09\n- **Outcome Type**: rejected\n- **Verbatim Feedback**:\n> no thanks\n- **Notes**: n\n';
  const want = parseOutcomeJournal(journal);
  assert.equal(want.latestType, 'rejected');
  assert.deepEqual(parseOutcomeJournal(BOM + journal), want);
  // The BOM only ever leads the file: one inside a quote is left alone.
  assert.deepEqual(parseOutcomeJournal(journal.replace('no thanks', `a${BOM}b`)).feedback, [`a${BOM}b`]);
});

test('scan history: a BOM header row is a header, not a posting', () => {
  const tsv = 'url\tfirst_seen\tportal\ttitle\tcompany\tstatus\nhttps://boards.greenhouse.io/x/jobs/1\t2026-01-01\tgh\tEng\tX\tadded\n';
  assert.equal(scanHistoryDataLines(BOM + tsv)[0].startsWith('https://'), true);
  // a headerless file keeps its first row
  const headerless = 'https://boards.greenhouse.io/x/jobs/1\t2026-01-01\tgh\tEng\tX\tadded\n';
  assert.equal(scanHistoryDataLines(BOM + headerless)[0].startsWith('https://'), true);
});

test('stats: a BOM scan-runs header still names its columns', () => {
  const runs = 'timestamp\tstatus\tfound\tnew_added\tfiltered_title\n2026-12-01T10:00:00Z\tcompleted\t10\t4\t2\n';
  const want = computeRunStats(runs);
  assert.equal(want.totalRuns, 1);
  assert.deepEqual(computeRunStats(BOM + runs), want);
  assert.equal(computeRunStats(BOM), null);
  assert.equal(computeRunStats(''), null);
});

test('yaml: a BOM before a leading comment does not hide the document', () => {
  // portals.yml and profile.yml both open with a comment line from their templates.
  const text = '# Portal Scanner Configuration\ntitle_filter:\n  positive: [Operations]\n';
  const want = loadYaml(text);
  assert.deepEqual(loadYaml(BOM + text), want);
  assert.deepEqual(loadYaml(BOM + text.replace(/\n/g, '\r\n')), want);
  // A BOM-only or BOM-plus-comments file is still an empty document.
  assert.equal(loadYaml(BOM), null);
  assert.equal(loadYaml(BOM + '# only a comment\n'), null);
  // The BOM only ever leads the file: one inside a value is left alone.
  assert.equal(loadYaml(`a: "x${BOM}y"\n`).a, `x${BOM}y`);
});

test('validate-portals: the portals.yml template saved with a BOM validates', (t) => {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  const dataRoot = mkdtempSync(join(tmpdir(), 'co-bom-portals-'));
  t.after(() => rmSync(dataRoot, { recursive: true, force: true, maxRetries: 10 }));
  writeFileSync(join(dataRoot, 'portals.yml'), BOM + readFileSync(join(root, 'templates', 'portals.example.yml'), 'utf8'));
  const r = spawnSync(process.execPath, [join(root, 'engine/validate-portals.mjs')], {
    cwd: dataRoot, encoding: 'utf8', timeout: 60_000, windowsHide: true,
    env: { ...process.env, CALLBACK_ROOT: dataRoot, CALLBACK_DATA_DIR: '', CALLBACK_PORTALS: join(dataRoot, 'portals.yml') },
  });
  assert.equal(r.status, 0, `validate-portals exited ${r.status}: ${r.stdout}${r.stderr}`);
});
