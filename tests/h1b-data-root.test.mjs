// tests/h1b-data-root.test.mjs — the cache and the index of the H-1B check
// belong to the data root, not to the checkout: on a split install
// (CALLBACK_ROOT or the .callback-data marker) every other writer uses it too.
//
// Run:  node --test tests/h1b-data-root.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';

import { defaultCacheDir } from '../engine/lib/h1b/cache.mjs';
import { defaultIndexPath, preferredIndexPath } from '../engine/lib/h1b/index.mjs';

function withEnv(values, run) {
  const previous = new Map();
  for (const [name, value] of Object.entries(values)) {
    previous.set(name, process.env[name]);
    process.env[name] = value;
  }
  try {
    return run();
  } finally {
    for (const [name, value] of previous) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
}

function withDataRoot(root, run) {
  return withEnv({ CALLBACK_ROOT: root }, run);
}

function scratch(run) {
  const dir = mkdtempSync(join(tmpdir(), 'callback-h1b-root-'));
  try {
    return run(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('the cache directory follows CALLBACK_ROOT', () => {
  scratch((root) => {
    assert.equal(withDataRoot(root, () => defaultCacheDir()), join(root, 'data', 'cache', 'h1b'));
  });
});

test('the index path follows CALLBACK_ROOT', () => {
  scratch((root) => {
    assert.equal(withDataRoot(root, () => defaultIndexPath()), join(root, 'data', 'h1b', 'index.ndjson.gz'));
  });
});

test('without an override both defaults stay inside the resolved data root', () => {
  scratch((root) => {
    const cache = withDataRoot(root, () => defaultCacheDir());
    const index = withDataRoot(root, () => defaultIndexPath());
    assert.equal(cache.startsWith(root), true);
    assert.equal(index.startsWith(root), true);
  });
});

test('a split install keeps reading an index that is still inside the checkout', () => {
  scratch((dir) => {
    const dataRootCopy = join(dir, 'root', 'data', 'h1b', 'index.ndjson.gz');
    const checkoutCopy = join(dir, 'checkout', 'data', 'h1b', 'index.ndjson.gz');
    mkdirSync(dirname(checkoutCopy), { recursive: true });
    writeFileSync(checkoutCopy, 'installed');

    // Nothing at the data root yet: the copy the user already installed under
    // the checkout is the one to read.
    assert.equal(preferredIndexPath(dataRootCopy, checkoutCopy), checkoutCopy);

    // Once the data-root copy exists it wins, so a new install lands where a
    // split root expects it.
    mkdirSync(dirname(dataRootCopy), { recursive: true });
    writeFileSync(dataRootCopy, 'reinstalled');
    assert.equal(preferredIndexPath(dataRootCopy, checkoutCopy), dataRootCopy);
  });
});

test('with neither copy on disk the data-root path is reported, so the install target is the split root', () => {
  scratch((dir) => {
    const dataRootCopy = join(dir, 'root', 'data', 'h1b', 'index.ndjson.gz');
    const checkoutCopy = join(dir, 'checkout', 'data', 'h1b', 'index.ndjson.gz');
    assert.equal(preferredIndexPath(dataRootCopy, checkoutCopy), dataRootCopy);
  });
});
