// Text cut to a length must not end on half a surrogate pair.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { cutText } from '../engine/lib/cut-text.mjs';
import { captureJd } from '../engine/capture-jd.mjs';
const wellFormed = (s) => s.isWellFormed();

test('cutText keeps a pair whole, and cuts plain text exactly', () => {
  const s = `${'a'.repeat(9)}😀tail`;
  assert.equal(cutText(s, 10), 'a'.repeat(9)); // the cut would split the pair
  assert.equal(cutText(s, 11), `${'a'.repeat(9)}😀`);
  assert.equal(cutText('abcdef', 3), 'abc');
  assert.equal(cutText('abc', 10), 'abc');
  assert.equal(cutText('', 5), '');
  assert.equal(cutText('\ud83d', 1), '\ud83d');
});

const JD = [
  'Senior Platform Engineer at Fixture Labs.',
  'You will own the deploy pipeline across three regions, review infrastructure changes,',
  'and mentor two engineers. We want five or more years of experience running production',
  'systems on Kubernetes, solid Go or Rust, and a habit of writing things down.',
  'The role is remote within Europe and reports to the Head of Infrastructure.',
].join(' ');

test('a capture label that ends on an emoji is not stored with a broken character', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'cut-text-'));
  const company = `${'a'.repeat(79)}😀`; // the 80-unit cut lands inside the emoji
  const result = await captureJd({
    text: JD, company, role: 'Engineer', dataRoot: root, date: '2026-11-20',
  });
  assert.equal(result.ok, true);
  assert.equal(wellFormed(result.company), true);
  assert.equal(readFileSync(result.capture, 'utf-8').includes('\ufffd'), false);
});
