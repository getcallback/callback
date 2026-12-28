// A UTF-8 byte-order mark (Windows Notepad, PowerShell) must not change what a reader finds.
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseOutcomeJournal } from '../engine/calibrate.mjs';
import { scanHistoryDataLines } from '../engine/lib/scan-history-columns.mjs';
import { loadYaml } from '../engine/lib/yaml-document.mjs';

const BOM = '\uFEFF';

test('calibrate: the first journal entry of a BOM file is read', () => {
  const journal = '## Entry: 2026-01-09\n- **Outcome Type**: rejected\n- **Verbatim Feedback**:\n> no thanks\n- **Notes**: n\n';
  const want = parseOutcomeJournal(journal);
  assert.equal(want.latestType, 'rejected');
  assert.deepEqual(parseOutcomeJournal(BOM + journal), want);
  assert.deepEqual(parseOutcomeJournal(journal.replace('no thanks', `a${BOM}b`)).feedback, [`a${BOM}b`]);
});

test('scan history: a BOM header row is a header, not a posting', () => {
  const tsv = 'url\tfirst_seen\tportal\ttitle\tcompany\tstatus\nhttps://boards.greenhouse.io/x/jobs/1\t2026-01-01\tgh\tEng\tX\tadded\n';
  assert.equal(scanHistoryDataLines(BOM + tsv)[0].startsWith('https://'), true);
  const headerless = 'https://boards.greenhouse.io/x/jobs/1\t2026-01-01\tgh\tEng\tX\tadded\n';
  assert.equal(scanHistoryDataLines(BOM + headerless)[0].startsWith('https://'), true);
});

test('yaml: a BOM before a leading comment does not hide the document', () => {
  const text = '# Portal Scanner Configuration\ntitle_filter:\n  positive: [Operations]\n';
  const want = loadYaml(text);
  assert.deepEqual(loadYaml(BOM + text), want);
  assert.deepEqual(loadYaml(BOM + text.replace(/\n/g, '\r\n')), want);
  assert.equal(loadYaml(BOM), null);
  assert.equal(loadYaml(BOM + '# only a comment\n'), null);
  // The BOM only ever leads the file: one inside a value stays.
  assert.equal(loadYaml(`a: "x${BOM}y"\n`).a, `x${BOM}y`);
});
