// A pipe in Notes (`C|C++`) must fold back into Notes, not shift the cells after it.

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveColumns, parseTrackerRow } from '../engine/tracker-parse.mjs';

const HEADER = '| # | Date | Company | Role | Score | Status | PDF | Report | Notes | URL |';

function parse(lines, row) {
  return parseTrackerRow(row, resolveColumns(lines));
}

describe('a stray pipe in a Notes cell, read through parseTrackerRow', () => {
  test('keeps the note, the report link and the URL in the shipped layout', () => {
    const row = '| 1 | 2026-12-01 | Acme | Backend Engineer | 4.2/5 | Applied | ✅ | [1](reports/1-acme.md) | asked about C|C++ | https://acme.test/jobs/1 |';
    const r = parse([HEADER, row], row);
    assert.equal(r.notes, 'asked about C | C++', 'the whole note survives');
    assert.equal(r.report, '[1](reports/1-acme.md)', 'the report link keeps its column');
    assert.equal(r.url, 'https://acme.test/jobs/1', 'the URL is not the note tail');
  });

  test('keeps the URL on an unclosed row (no trailing pipe)', () => {
    const row = '| 1 | 2026-12-01 | Acme | Backend Engineer | 4.2/5 | Applied | ✅ | [1](reports/1-acme.md) | asked about C|C++ | https://acme.test/jobs/1';
    const r = parse([HEADER, row], row);
    assert.equal(r.notes, 'asked about C | C++');
    assert.equal(r.url, 'https://acme.test/jobs/1');
  });

  test('folds into Notes in the legacy headerless layout too', () => {
    const row = '| 1 | 2026-12-01 | Acme | Backend Engineer | 4.2/5 | Applied | ✅ | [1](reports/1-acme.md) | asked about C|C++ |';
    const r = parseTrackerRow(row, resolveColumns([row]));
    assert.equal(r.notes, 'asked about C | C++');
    assert.equal(r.url, '', 'the legacy layout has no URL column');
  });

  test('two pipes in one note both survive', () => {
    const row = '| 1 | 2026-12-01 | Acme | Backend Engineer | 4.2/5 | Applied | ✅ | [1](reports/1-acme.md) | remote|hybrid|onsite | https://acme.test/jobs/1 |';
    const r = parse([HEADER, row], row);
    assert.equal(r.notes, 'remote | hybrid | onsite');
    assert.equal(r.url, 'https://acme.test/jobs/1');
  });

  test('a trailing column no field claims is not folded into Notes', () => {
    // A user's own column (`| Contact |`) maps to no field and must not be folded away.
    const header = '| # | Date | Company | Role | Score | Status | PDF | Report | Notes | Contact |';
    const row = '| 7 | 2026-10-12 | Acme | Engineer | 4.0/5 | Applied | ❌ | — | Recruiter promised an interview | recruiter@example.test |';
    const r = parse([header, row], row);
    assert.equal(r.notes, 'Recruiter promised an interview', 'Notes keeps its own value');
  });

  test('a row with no stray pipe is untouched', () => {
    const row = '| 1 | 2026-12-01 | Acme | Backend Engineer | 4.2/5 | Applied | ✅ | [1](reports/1-acme.md) | asked about C++ | https://acme.test/jobs/1 |';
    const r = parse([HEADER, row], row);
    assert.equal(r.notes, 'asked about C++');
    assert.equal(r.url, 'https://acme.test/jobs/1');
    assert.equal(r.status, 'Applied');
    assert.equal(r.score, '4.2/5');
  });
});

describe('a stray pipe in Notes when Notes is left of the number', () => {
  // Notes before the number: `num` must be read after the fold.
  const REORDERED = '| Notes | # | Date | Company | Role | Score | Status | PDF | Report | URL |';
  const row = '| asked about C|C++ | 1 | 2026-12-01 | Acme | Backend Engineer | 4.2/5 | Applied | ✅ | [1](reports/1-acme.md) | https://acme.test/jobs/1 |';

  test('reads the number from the folded row, not the note tail', () => {
    const r = parse([REORDERED, row], row);
    assert.ok(r, 'the row is read at all');
    assert.equal(r.num, 1, 'the number comes from the folded cells');
    assert.equal(r.notes, 'asked about C | C++');
    assert.equal(r.url, 'https://acme.test/jobs/1');
  });
});

describe('a row that a person wrote by hand', () => {
  const short = '| 5 | 2026-10-01 | Acme | Backend Engineer | 4.2/5 | Applied | ❌ | — | nice team |';

  test('is read when only the URL cell at its end is missing', () => {
    for (const row of [short, short.replace(/ \|$/, ''), `${short}\r`, short.replace('—', '[5](reports/005-acme.md)'), short.replace('4.2/5', '4,2/5')]) {
      const r = parse([HEADER, row], row);
      assert.deepEqual([r?.status, r?.notes, r?.url], ['Applied', 'nice team', ''], row);
    }
  });

  test('is not read when the missing cell is another one, or two are missing', () => {
    const linked = short.replace('—', '[5](reports/005-acme.md)').replace('nice team', '');
    for (const row of [short, linked].flatMap((line) => ['2026-10-01', 'Backend Engineer', '4.2/5', 'Applied', '❌'].map((cell) => `${line} https://acme.test/jobs/1 |`.replace(` ${cell} |`, ''))).concat(short.replace(' nice team |', ''))) {
      assert.equal(parse([HEADER, row], row), null, row);
    }
  });

  test('keeps a pipe with a backslash before it in its cell', () => {
    const row = '| 5 | 2026-10-01 | Acme \\| Labs | Backend Engineer | 4.2/5 | Applied | ❌ | — | C\\|C++ | https://acme.test/jobs/1 |';
    const r = parse([HEADER, row], row);
    assert.deepEqual([r.company, r.role, r.score, r.status, r.notes, r.url], ['Acme | Labs', 'Backend Engineer', '4.2/5', 'Applied', 'C|C++', 'https://acme.test/jobs/1']);
  });
});
