// url-key.mjs is imported by almost every script, so whatever it imports loads
// with them. The Himalayas URL parser is pure, so the graph must not carry
// himalayas-posting.mjs or node:fs/promises.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

// Static relative imports, followed; bare specifiers collected per file.
function importGraph(entry) {
  const files = new Set();
  const bare = new Map();
  const queue = [join(ROOT, entry)];
  const spec = /(?:from\s+|import\s*\(\s*|import\s+)['"]([^'"]+)['"]/g;
  while (queue.length) {
    const file = queue.pop();
    if (files.has(file) || !existsSync(file)) continue;
    files.add(file);
    for (const [, s] of readFileSync(file, 'utf8').matchAll(spec)) {
      if (s.startsWith('.')) queue.push(join(dirname(file), s));
      else bare.set(s, relative(ROOT, file).replaceAll('\\', '/'));
    }
  }
  return { files: [...files].map((f) => relative(ROOT, f).replaceAll('\\', '/')), bare };
}

test('control: the walker sees what himalayas-posting.mjs imports', () => {
  const { files } = importGraph('engine/himalayas-posting.mjs');
  assert.ok(files.includes('engine/himalayas-posting.mjs'));
  assert.ok(files.includes('engine/lib/himalayas-url.mjs'), 'himalayas-posting.mjs re-exports the URL parser');
});

// What himalayas-posting.mjs used to drag in: itself and its markup stripper.
const POSTING_ONLY = ['engine/himalayas-posting.mjs', 'engine/lib/jd-parse.mjs'];

test('url-key.mjs loads the Himalayas URL parser without himalayas-posting.mjs', () => {
  const { files } = importGraph('engine/url-key.mjs');
  assert.ok(files.includes('engine/lib/himalayas-url.mjs'));
  for (const f of POSTING_ONLY) assert.ok(!files.includes(f), `url-key.mjs reaches ${f}`);
});

test('url-key.mjs no longer reaches node:fs/promises', () => {
  const { bare } = importGraph('engine/url-key.mjs');
  assert.ok(!bare.has('node:fs/promises'), `url-key.mjs reaches node:fs/promises through ${bare.get('node:fs/promises')}`);
});

test('himalayas-posting.mjs re-exports the same resolver', async () => {
  const posting = await import('../engine/himalayas-posting.mjs');
  const url = await import('../engine/lib/himalayas-url.mjs');
  assert.equal(posting.resolveHimalayasPosting, url.resolveHimalayasPosting);
});
