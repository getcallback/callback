// tests/add-entry-crlf.test.mjs: add-entry.mjs on a CRLF cv.md
// must insert CRLF lines, not a bare LF among CRLF lines.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addEntry } from '../engine/add-entry.mjs';

const CV = ['# CV', '', '## Experience', '', '- Job A', '', '## Projects', '', '- **Old** thing', '', '## Skills', '', '- x', ''].join('\r\n');
const noBareLf = (text) => !/[^\r]\n/.test(text);

test('a CRLF cv.md keeps CRLF after an insert, and dedup still sees the old entry', () => {
  const out = addEntry(CV, { section: 'Projects', dedupKey: 'New', entry: '- **New** thing' });
  assert.ok(out);
  assert.ok(out.includes('- **New** thing'));
  assert.ok(noBareLf(out), 'every cv.md line must still end in CRLF');
  assert.equal(addEntry(CV, { section: 'Projects', dedupKey: 'Old', entry: '- **Old** thing' }), null);
});

test('an LF file stays LF', () => {
  const out = addEntry(CV.replace(/\r\n/g, '\n'), { section: 'Projects', dedupKey: 'New', entry: '- **New** thing' });
  assert.ok(!out.includes('\r'));
});

test('a CRLF entry in the payload is not doubled to CR CR LF', () => {
  const out = addEntry(CV, { section: 'Projects', dedupKey: 'New', entry: '- **New** thing\r\n  detail' });
  assert.ok(!out.includes('\r\r'));
  assert.ok(noBareLf(out));
});
