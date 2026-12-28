import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { copyBeforeUpdate } from '../engine/lib/copy-before-update.mjs';
import { listTree } from '../engine/lib/walk-tree.mjs';

const put = (root, files) => { for (const [file, text] of Object.entries(files)) { mkdirSync(path.dirname(path.join(root, file)), { recursive: true }); writeFileSync(path.join(root, file), text); } };
const read = (root, file) => readFileSync(path.join(root, file), 'utf8');
function folders(t) {
  const top = mkdtempSync(path.join(tmpdir(), 'before-update-'));
  t.after(() => rmSync(top, { recursive: true, force: true }));
  const [root, base] = [path.join(top, 'mine'), path.join(top, 'copies')];
  mkdirSync(root);
  return { top, root, base };
}

test('everything of theirs is in the copy, and an empty install has nothing to copy', (t) => {
  const { root, base } = folders(t);
  put(root, { 'data/.gitkeep': '', 'reports/.gitkeep': '', '.env': 'KEY=1' });
  assert.deepEqual(copyBeforeUpdate(root, base, 'v1.0.0'), { folder: null, left: [] });
  assert.deepEqual(readdirSync(base), []);
  put(root, { 'cv.md': 'cv', 'config/profile.yml': 'name: "Tara\n  bad: [', 'config/benchmarks.yml': 'mine', 'batch/tracker-additions/1.tsv': 'row', 'data/contacts.tsv': 'Asha', 'applications.md': 'a tracker in the main folder', 'data/cache/x': 'x', 'package.json': 'not theirs' });
  const { folder, left } = copyBeforeUpdate(root, base, 'v1.0.0');
  assert.deepEqual(left, []);
  assert.deepEqual(listTree(folder).map((file) => path.basename(file)).sort(), ['1.tsv', 'How to bring this back.txt', 'applications.md', 'benchmarks.yml', 'contacts.tsv', 'cv.md', 'profile.yml']);
});

test('the last two versions they left have one copy each, and half a copy never stays', (t) => {
  const { root, base } = folders(t);
  const update = (version, cv) => { put(root, { 'cv.md': cv }); return copyBeforeUpdate(root, base, version).folder; };
  const kept = () => readdirSync(base).map((name) => `${name.split(' ')[1]}: ${read(base, `${name}/cv.md`)}`).sort();
  update('v1.8.0', 'good');
  put(base, { 'half/documents/big.pdf': 'a try that a power cut ended' });
  update('v1.8.0', 'spoiled by the version that did not start');
  assert.deepEqual(kept(), ['v1.8.0: good']);
  renameSync(path.join(base, readdirSync(base)[0]), path.join(base, '2026-01-01 v1.8.0'));
  update('v1.8.0', 'good, another day');
  assert.deepEqual(kept(), ['v1.8.0: good, another day']);
  update('v1.9.0', 'two');
  update('v1.10.0', 'three');
  assert.deepEqual(kept(), ['v1.10.0: three', 'v1.9.0: two']);
  update('v1.11.0', 'four');
  assert.deepEqual(kept(), ['v1.10.0: three', 'v1.11.0: four']);

  rmSync(base, { recursive: true });
  writeFileSync(base, 'no folder can be here');
  assert.throws(() => copyBeforeUpdate(root, base, 'v1.12.0'), /EEXIST|ENOTDIR/);
});

test('a data folder on another disk is copied, and what is not in the copy is named with the reason', { skip: process.platform === 'win32' || process.getuid() === 0 }, (t) => {
  const { top, root, base } = folders(t);
  put(top, { 'disk/applications.md': 'rows', 'elsewhere/thesis.txt': 'long' });
  put(root, { 'documents/old.pdf': 'x', 'documents/new.pdf': 'y' });
  symlinkSync(path.join(top, 'disk'), path.join(root, 'data'));
  symlinkSync(path.join(top, 'elsewhere'), path.join(root, 'documents', 'thesis'));
  chmodSync(path.join(root, 'documents', 'old.pdf'), 0);
  const { folder, left } = copyBeforeUpdate(root, base, 'v1.0.0');
  assert.deepEqual([read(folder, 'data/applications.md'), read(folder, 'documents/new.pdf'), existsSync(path.join(folder, 'documents', 'thesis'))], ['rows', 'y', false]);
  assert.deepEqual(left.sort(), ['documents/old.pdf (EACCES: permission denied)', 'documents/thesis (a link to another place)']);
});
