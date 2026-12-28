// On Windows a bare renameSync over a file that a reader holds open fails with EPERM, EACCES or
// EBUSY. No shipped module may call it directly. The files are derived from git, not listed.

import { readFileSync } from 'fs';
import { dirname, join, posix } from 'path';
import { pass, fail, ROOT } from './helpers.mjs';
import { trackedFiles } from './helpers/mjs-files.mjs';

console.log('\n📝 rename contention: no shipped core module calls bare renameSync');

const ok = (cond, msg) => (cond ? pass(msg) : fail(msg));

const DEFINITIONS = ['engine/lib/rename-retry.mjs', 'engine/tracker-utils.mjs'];

// Tests are left out (they rename by hand on purpose), and so is web/: safe-write-temp-cleanup.test.mjs watches its one rename.
const shipped = trackedFiles(ROOT, (rel) => rel.endsWith('.mjs')
  && !rel.startsWith('tests/') && !rel.startsWith('web/'))
  .map((abs) => abs.slice(ROOT.length + 1).replace(/\\/g, '/'));

// Comments are stripped. Strings are kept, so the `//` in 'https://...' swallows nothing.
function withoutComments(src) {
  let out = '';
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (c === '/' && src[i + 1] === '/') {
      while (i < src.length && src[i] !== '\n') i++;
      out += '\n';
    } else if (c === '/' && src[i + 1] === '*') {
      const end = src.indexOf('*/', i + 2);
      i = end === -1 ? src.length : end + 1;
      out += ' ';
    } else if (c === "'" || c === '"' || c === '`') {
      const start = i;
      for (i++; i < src.length && src[i] !== c; i++) if (src[i] === '\\') i++;
      out += src.slice(start, i + 1);
    } else {
      out += c;
    }
  }
  return out;
}

const DIRECT_CALL = /(?<![\w$])renameSync\s*\(|\brenameSync\s+as\s+[\w$]+|\brenameSync\s*:\s*[\w$]+/;
const SEAM_CALL = /\b(?:renameSyncWithRetry|writeFileAtomic)\s*\(/;

ok(shipped.length > 100, `scanned ${shipped.length} shipped .mjs files (the guard can see the tree)`);
ok(DIRECT_CALL.test('fs.renameSync(tmp, file)'), 'the scan recognizes fs.renameSync(');
ok(DIRECT_CALL.test('disk.renameSync(tmp, file)'), 'the scan recognizes a namespace alias (disk.renameSync()');
ok(DIRECT_CALL.test('const { renameSync: mv } = fs;'), 'the scan recognizes a destructured rename binding');
ok(!DIRECT_CALL.test('renameSyncWithRetry(tmp, file)'), 'the scan does not flag renameSyncWithRetry(');
ok(
  DIRECT_CALL.test(withoutComments("const url = 'https://example.com'; renameSync(tmp, file);")),
  'a // inside a string does not hide the call after it',
);
ok(
  DIRECT_CALL.test(withoutComments('void/* publish */renameSync(tmp, file);')),
  'a removed block comment does not glue the tokens around it',
);
ok(!DIRECT_CALL.test(withoutComments('// renameSync(tmp, file)\n/* renameSync(a, b) */')), 'comments are not calls');

const directCallers = shipped.filter((rel) =>
  DIRECT_CALL.test(withoutComments(readFileSync(join(ROOT, rel), 'utf-8'))));

for (const rel of directCallers) {
  fail(`${rel} calls renameSync directly — use renameSyncWithRetry or writeFileAtomic from ${DEFINITIONS.join(' or ')}`);
}
if (!directCallers.length) pass('no shipped core module calls renameSync directly');

// Callers must use the one definition, not a copy. A lazy `await import(...)` counts too.
const seamCallers = shipped.filter((f) => !DEFINITIONS.includes(f)
  && SEAM_CALL.test(withoutComments(readFileSync(join(ROOT, f), 'utf-8'))));
ok(seamCallers.length >= 10, `found ${seamCallers.length} modules that rename through the helper (the scan can see them)`);
const strays = [];
for (const rel of seamCallers) {
  const src = withoutComments(readFileSync(join(ROOT, rel), 'utf-8'));
  if (/\bfunction\s+renameSyncWithRetry\b|\brenameSyncWithRetry\s*=\s*(?:\(|function|async)/.test(src)) {
    strays.push(`${rel} (defines its own renameSyncWithRetry)`);
    continue;
  }
  const specs = DEFINITIONS.map((def) => {
    const spec = posix.relative(dirname(rel) || '.', def);
    return spec.startsWith('.') ? spec : `./${spec}`;
  });
  const quoted = `['"](?:${specs.map((spec) => spec.replace(/[./]/g, (c) => `\\${c}`)).join('|')})['"]`;
  const names = '\\{[^}]*\\b(?:renameSyncWithRetry|writeFileAtomic)\\b[^}]*\\}';
  const imports = new RegExp(`import\\s*${names}\\s*from\\s*${quoted}`).test(src)
    || new RegExp(`(?:const|let|var)\\s*${names}\\s*=\\s*await\\s+import\\(\\s*${quoted}\\s*\\)`).test(src);
  if (!imports) strays.push(`${rel} (no import from ${specs.join(' or ')})`);
}
ok(strays.length === 0, `every helper caller imports it from ${DEFINITIONS.join(' or ')}${strays.length ? `: ${strays.join(', ')}` : ''}`);
