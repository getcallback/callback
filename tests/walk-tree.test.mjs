import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, sep } from 'node:path';
import { walkTree, listTree, isNestedCheckout, SCRATCH_PREFIX } from '../engine/lib/walk-tree.mjs';

/** Build a tree from a {relPath: contents} map; a `null` value makes a directory. */
function tree(spec) {
  const dir = mkdtempSync(join(tmpdir(), 'walk-tree-'));
  for (const [rel, contents] of Object.entries(spec)) {
    const abs = join(dir, ...rel.split('/'));
    if (contents === null) { mkdirSync(abs, { recursive: true }); continue; }
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, contents);
  }
  return dir;
}
const rel = (dir, paths) => paths.map((p) => relative(dir, p).split(sep).join('/')).sort();

test('nothing below a nested checkout is ever returned, at any depth or marker type', () => {
  // A `.git` file (worktree or submodule) and a `.git` folder (clone), at depths 1 to 3.
  const dir = tree({
    'keep.mjs': 'ok',
    'src/keep.mjs': 'ok',
    'src/deep/keep.mjs': 'ok',

    'wt/.git': 'gitdir: /elsewhere/.git/worktrees/wt',   // depth 1, file marker
    'wt/stale.mjs': 'STALE',
    'wt/nested/stale.mjs': 'STALE',

    'src/clone/.git/HEAD': 'ref: refs/heads/main',        // depth 2, dir marker
    'src/clone/stale.mjs': 'STALE',

    'src/deep/wt2/.git': 'gitdir: /elsewhere',            // depth 3, file marker
    'src/deep/wt2/stale.mjs': 'STALE',
  });
  try {
    const found = rel(dir, walkTree(dir));
    assert.deepEqual(found, ['keep.mjs', 'src/deep/keep.mjs', 'src/keep.mjs']);
    for (const p of found) {
      assert.ok(!/(^|\/)(wt|wt2|clone)\//.test(p), `${p} came from a nested checkout`);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('the walk ROOT is never tested — a gate run from inside a worktree checks that worktree', () => {
  // The root's own `.git` must not empty the walk, or a check run in a linked worktree passes on 0 files.
  const dir = tree({ '.git': 'gitdir: /elsewhere/.git/worktrees/self', 'a.mjs': 'ok' });
  try {
    assert.equal(isNestedCheckout(dir), true, 'the fixture root really is marked');
    assert.deepEqual(rel(dir, walkTree(dir)), ['.git', 'a.mjs']);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('allowNestedCheckouts descends anyway — the exemption is a call-site argument', () => {
  // A check that must see every file: a planted `.git` marker must not hide code.
  const dir = tree({ 'plug/.git': 'gitdir: /elsewhere', 'plug/index.mjs': 'x' });
  try {
    assert.deepEqual(rel(dir, walkTree(dir)), [], 'guarded by default');
    assert.deepEqual(
      rel(dir, walkTree(dir, { allowNestedCheckouts: true })),
      ['plug/.git', 'plug/index.mjs'],
    );
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a leftover scratch copy is skipped like a checkout — directories only, at any depth', () => {
  // A leftover scratch copy is known only by its name. A file with that prefix is source.
  const dir = tree({
    'keep.mjs': 'ok',
    [`${SCRATCH_PREFIX}OP9Bzd/tests/stale.test.mjs`]: 'STALE',
    [`sub/${SCRATCH_PREFIX}tBjFgy/stale.mjs`]: 'STALE',
    [`${SCRATCH_PREFIX}named-like-one.mjs`]: 'a real source file',
  });
  try {
    assert.deepEqual(rel(dir, walkTree(dir)), [`${SCRATCH_PREFIX}named-like-one.mjs`, 'keep.mjs']);
    assert.ok(
      rel(dir, walkTree(dir, { allowNestedCheckouts: true })).includes(`sub/${SCRATCH_PREFIX}tBjFgy/stale.mjs`),
      'allowNestedCheckouts must descend into a scratch-named directory too',
    );
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('listTree carries the same guard, so a one-call walk cannot forget it', () => {
  const dir = tree({ 'a.md': 'x', 'wt/.git': 'gitdir: /e', 'wt/b.md': 'x', 'sub/c.md': 'x', 'sub/d.txt': 'x' });
  try {
    assert.deepEqual(rel(dir, listTree(dir, { match: /\.md$/ })), ['a.md', 'sub/c.md']);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('skip sees files and directories, and depth 0 means "directly inside the root"', () => {
  const dir = tree({ 'data/x.mjs': 'x', 'sub/data/y.mjs': 'y', 'skipme.mjs': 'z', 'keep.mjs': 'k' });
  try {
    const found = rel(dir, walkTree(dir, {
      skip: (entry, _d, depth) =>
        (depth === 0 && entry.isDirectory() && entry.name === 'data') || entry.name === 'skipme.mjs',
    }));
    assert.deepEqual(found, ['keep.mjs', 'sub/data/y.mjs']);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('onDir materialises directories the file callback never sees, including empty ones', () => {
  const dir = tree({ 'empty': null, 'sub/f.txt': 'x' });
  try {
    const dirs = [];
    walkTree(dir, { onDir: (abs) => dirs.push(abs) });
    assert.deepEqual(rel(dir, dirs), ['empty', 'sub']);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('entries are sorted at every level, so run order does not depend on the filesystem', () => {
  const dir = tree({ 'b/2.txt': 'x', 'b/1.txt': 'x', 'a.txt': 'x', 'c.txt': 'x' });
  try {
    assert.deepEqual(rel(dir, walkTree(dir)).length, 4);
    const order = walkTree(dir).map((p) => relative(dir, p).split(sep).join('/'));
    assert.deepEqual(order, ['a.txt', 'b/1.txt', 'b/2.txt', 'c.txt']);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a missing ROOT throws whatever onError says; a vanished child does not', () => {
  // Below the root a missing folder is a race. At the root it is a bad argument and must throw.
  assert.throws(() => walkTree(join(tmpdir(), 'walk-tree-does-not-exist-3818')), { code: 'ENOENT' });
  assert.throws(
    () => walkTree(join(tmpdir(), 'walk-tree-does-not-exist-3818'), { onError: 'ignore' }),
    { code: 'ENOENT' },
    'onError is about children; it must not be able to silence a bad root',
  );
});

test('symlink policy: skip by default, follow on request, reject when a hash depends on it', (t) => {
  const dir = tree({ 'real/f.txt': 'x', 'here.txt': 'y' });
  try {
    try {
      symlinkSync(join(dir, 'real'), join(dir, 'link'), 'dir');
    } catch {
      t.skip('this machine cannot create directory symlinks (Windows without Developer Mode)');
      return;
    }
    assert.deepEqual(rel(dir, walkTree(dir)), ['here.txt', 'real/f.txt'], 'default skips links');
    assert.deepEqual(
      rel(dir, walkTree(dir, { links: 'follow' })),
      ['here.txt', 'link/f.txt', 'real/f.txt'],
    );
    assert.throws(() => walkTree(dir, { links: 'reject' }), /refusing to follow symlink/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a symlinked FILE is dropped by default and returned under links: follow', (t) => {
  // A symlinked file must be listed, or a link hides it from the plugin scans.
  const dir = tree({ 'outside/evil.mjs': 'x', 'plug/index.mjs': 'y' });
  try {
    try {
      symlinkSync(join(dir, 'outside', 'evil.mjs'), join(dir, 'plug', 'linked.mjs'), 'file');
    } catch {
      t.skip('this machine cannot create symlinks (Windows without Developer Mode)');
      return;
    }
    const plug = join(dir, 'plug');
    assert.deepEqual(rel(plug, walkTree(plug)), ['index.mjs']);
    assert.deepEqual(rel(plug, walkTree(plug, { links: 'follow' })), ['index.mjs', 'linked.mjs']);
    assert.deepEqual(rel(plug, listTree(plug, { links: 'follow', match: /\.mjs$/ })), ['index.mjs', 'linked.mjs']);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('links: follow survives a link onto an ancestor, and still follows sibling aliases', (t) => {
  // A link back up its own tree needs a cycle guard.
  const dir = tree({ 'docs/a.txt': 'x', 'docs/deep/b.txt': 'y' });
  try {
    try {
      symlinkSync(join(dir, 'docs'), join(dir, 'docs', 'loop'), 'dir');
      symlinkSync(join(dir, 'docs'), join(dir, 'alias'), 'dir');
    } catch {
      t.skip('this machine cannot create directory symlinks (Windows without Developer Mode)');
      return;
    }
    const found = rel(dir, walkTree(dir, { links: 'follow' }));
    assert.ok(found.length > 0 && found.length < 20, `walk did not terminate cleanly: ${found.length} paths`);
    assert.ok(found.includes('docs/a.txt') && found.includes('docs/deep/b.txt'));
    // The guard follows the ancestors only: a second route to a folder is not a cycle.
    assert.ok(found.includes('alias/a.txt'), `a sibling alias must still be followed: ${found.join(', ')}`);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
