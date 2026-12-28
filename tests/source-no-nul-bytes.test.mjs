// A raw NUL byte makes a file "binary": grep and ripgrep then report no match, silently.
// Write it as the `\u0000` escape.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { join, extname, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

// An allowlist, so a new binary format does not fail the test.
const TEXT_EXTENSIONS = new Set([
  '.mjs', '.js', '.ts', '.tsx', '.go', '.sh', '.nix',
  '.md', '.txt', '.tex', '.html', '.css', '.svg',
  '.json', '.yml', '.yaml', '.tsv', '.cff', '.mod', '.sum', '.example', '.lock',
]);

function trackedTextFiles() {
  const out = execFileSync('git', ['ls-files', '-z'], { cwd: ROOT, encoding: 'utf-8' });
  return out.split('\0').filter(Boolean).filter((f) => TEXT_EXTENSIONS.has(extname(f).toLowerCase()));
}

test('no tracked text file contains a raw NUL byte', () => {
  const files = trackedTextFiles();

  // Or an empty file list would pass.
  assert.ok(files.length > 100, `expected to scan the tracked source tree, got ${files.length} files`);

  const offenders = [];
  for (const f of files) {
    const abs = join(ROOT, f);
    try {
      if (!statSync(abs).isFile()) continue;
    } catch {
      continue; // listed but absent (submodule, sparse checkout)
    }
    const buf = readFileSync(abs);
    const at = buf.indexOf(0);
    if (at !== -1) {
      const line = buf.subarray(0, at).toString('utf-8').split('\n').length;
      offenders.push(`${f}:${line}`);
    }
  }

  assert.deepEqual(
    offenders,
    [],
    `raw NUL byte in tracked text file(s): ${offenders.join(', ')}\n`
      + 'A NUL makes the file "binary": grep reports no match for every pattern in it, '
      + 'silently and with the same exit code as a real absence. '
      + 'Write it as the \\u0000 escape instead — identical value at runtime, file stays greppable.',
  );
});

test('the check actually detects a NUL (control)', () => {
  const bad = Buffer.from([0x61, 0x00, 0x62]);
  assert.equal(bad.indexOf(0), 1, 'the detection used above must find an embedded NUL');

  const good = Buffer.from('a\\u0000b', 'utf-8'); // the escape, as source text
  assert.equal(good.indexOf(0), -1, 'the escape form must NOT trip the check');
});
