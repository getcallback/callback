import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { askNewest, newerVersion } from '../../agent/newest.mjs';
import { newestIn } from '../../engine/lib/releases.mjs';

const ANSWER = 'ccc\trefs/tags/v9.0-rc1\nbbb\trefs/tags/v1.10.0\nabc\trefs/tags/v1.10.0^{}\naaa\trefs/tags/v1.9.0\n';

test('the newest release is the highest version, with the commit a signed one stands on', () => {
  assert.deepEqual(newestIn(ANSWER), { version: '1.10.0', commit: 'abc' });
  assert.equal(newestIn('ccc\trefs/tags/v9.0-rc1\n'), null);
  assert.equal(newestIn(''), null);
});

test('I ask once a day whether there is a newer version, and without a connection I say nothing', async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'newest-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, 'data'));
  let asked = 0;
  const on = (day, answer) => askNewest(root, { day, ask: async () => { asked += 1; if (answer === undefined) throw new Error('Could not resolve host'); return answer; } });
  await on('2026-01-05');
  assert.equal(newerVersion(root, '1.9.0'), null, 'no connection');
  await on('2026-01-05', ANSWER);
  await on('2026-01-05', '');
  assert.equal(asked, 2, 'an answer holds for the day');
  assert.deepEqual(['1.9.0', '1.2', '1.10.0', '1.10.1', '2.0.0'].map((here) => newerVersion(root, here)), ['1.10.0', '1.10.0', null, null, null]);
  await on('2026-01-06');
  assert.equal(newerVersion(root, '1.9.0'), '1.10.0', 'what I knew is still true');
});
