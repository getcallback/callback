import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

test('counts what was finished each day, once each, however often it was written again', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'callback-finished-'));
  const put = (name, content) => { mkdirSync(path.dirname(path.join(root, name)), { recursive: true }); writeFileSync(path.join(root, name), content); };
  const at = (day) => new Date(2026, 0, day, 9).toISOString();
  try {
    const { finishedByDay } = await import('../../agent/finished.mjs');
    assert.deepEqual(finishedByDay(root), {});
    put('data/job-reads.jsonl', [['a', 5], ['a', 6], ['b', 6]].map(([id, day]) => JSON.stringify({ id, at: at(day), state: 'read', read: {} })).join('\n'));
    put('data/research/demo.json', JSON.stringify({ company: 'Demo', at: at(6) }));
    put('reports/001-demo-2026-01-06.md', '');
    for (const name of ['001-demo-cv-tara-quill-2026-01-06.pdf', '001-demo-old-cv-tara-quill-2026-01-06.pdf', '001-demo-cv-tara-quill-2026-01-06.html', 'approved-cv.pdf']) put(`output/${name}`, '');
    put('data/applications/001.json', JSON.stringify({ letter: 'Hello', cv: { pdf: 'output/001-demo-cv-tara-quill-2026-01-06.pdf' }, messages: [{ at: at(7) }] }));
    assert.deepEqual(finishedByDay(root), { '2026-01-06': { read: 2, researched: 1, studied: 1, cvs: 1, letters: 1 }, '2026-01-07': { messages: 1 } });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
