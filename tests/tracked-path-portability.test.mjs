// Every tracked path must check out the same on Linux, macOS and Windows. A CRLF blob shows as
// modified in every checkout that applies .gitattributes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

/**
 * NUL-separated git output, split into entries.
 *
 * @param {string[]} args - Arguments to `git`.
 * @returns {string[]}
 */
function gitList(args) {
  const out = execFileSync('git', args, { cwd: ROOT, encoding: 'utf-8', maxBuffer: 64 * 1024 * 1024 });
  return out.split('\0').filter(Boolean);
}

/**
 * Paths whose index blob holds CRLF. CRLF only on disk does not count.
 *
 * @param {string[]} entries - `git ls-files --eol -z` entries.
 * @returns {string[]} Offending paths, each with its index state.
 */
export function crlfBlobs(entries) {
  const offenders = [];
  for (const entry of entries) {
    const tab = entry.indexOf('\t');
    if (tab === -1) continue;
    const index = entry.slice(0, tab).trim().split(/\s+/)[0];
    if (index === 'i/crlf' || index === 'i/mixed') offenders.push(`${entry.slice(tab + 1)} (${index})`);
  }
  return offenders;
}

/**
 * Groups of tracked paths (and folders) that a case-insensitive filesystem would merge.
 * NFC first: macOS also treats composed and decomposed accents as one name.
 *
 * @param {string[]} paths - Tracked paths, `/`-separated.
 * @returns {string[][]} Each group of colliding spellings, sorted.
 */
export function caseCollisions(paths) {
  const spellings = new Map();
  for (const path of paths) {
    const parts = path.split('/');
    for (let i = 1; i <= parts.length; i += 1) {
      const prefix = parts.slice(0, i).join('/');
      const key = prefix.normalize('NFC').toLowerCase();
      if (!spellings.has(key)) spellings.set(key, new Set());
      spellings.get(key).add(prefix);
    }
  }
  return [...spellings.values()].filter((set) => set.size > 1).map((set) => [...set].sort());
}

// Microsoft's list of reserved device names, unusable also with an extension: COM0, LPT0 and
// superscript digits count.
const WINDOWS_RESERVED = /^(con|prn|aux|nul|conin\$|conout\$|com[0-9¹²³]|lpt[0-9¹²³]) *(\..*)?$/i;
// NTFS rejects these. A backslash is an ordinary character to git on Linux.
const WINDOWS_ILLEGAL_CHAR = /[<>:"|?*\\\u0000-\u001f]/;

/**
 * Tracked paths with a component Windows cannot create.
 *
 * @param {string[]} paths - Tracked paths, `/`-separated.
 * @returns {string[]} Offending paths, each with the reason.
 */
export function windowsUnsafePaths(paths) {
  const offenders = [];
  for (const path of paths) {
    for (const part of path.split('/')) {
      let reason = null;
      if (WINDOWS_RESERVED.test(part)) reason = `"${part}" is a reserved device name`;
      else if (WINDOWS_ILLEGAL_CHAR.test(part)) reason = `"${part}" contains a character Windows rejects`;
      else if (/[. ]$/.test(part)) reason = `"${part}" ends in a dot or space`;
      if (reason) {
        offenders.push(`${path}: ${reason}`);
        break;
      }
    }
  }
  return offenders;
}

/**
 * Tracked `.sh` files without the executable bit. Symlinks are skipped: the target carries the mode.
 *
 * @param {string[]} entries - `git ls-files -s -z` entries.
 * @returns {string[]} Offending paths, each with its recorded mode.
 */
export function nonExecutableShellScripts(entries) {
  const offenders = [];
  for (const entry of entries) {
    const tab = entry.indexOf('\t');
    if (tab === -1) continue;
    const mode = entry.slice(0, tab).split(' ')[0];
    const path = entry.slice(tab + 1);
    if (!path.toLowerCase().endsWith('.sh') || mode === '120000') continue;
    if (mode !== '100755') offenders.push(`${path} (${mode})`);
  }
  return offenders;
}

const eolEntries = gitList(['ls-files', '--eol', '-z']);
const stageEntries = gitList(['ls-files', '-s', '-z']);
const paths = [...new Set(stageEntries.map((e) => e.slice(e.indexOf('\t') + 1)))];

test('git listed the tracked tree', () => {
  // An empty listing would pass every check below.
  assert.ok(paths.length > 100, `expected to read the tracked tree, got ${paths.length} paths`);
  assert.ok(eolEntries.length > 100, `expected line-ending info for the tracked tree, got ${eolEntries.length} entries`);
});

test('no tracked blob is stored with CRLF line endings', () => {
  const offenders = crlfBlobs(eolEntries);
  assert.deepEqual(
    offenders,
    [],
    `CRLF in the index: ${offenders.join(', ')}\n`
      + 'Renormalize with `git add --renormalize <path>` and commit the result. '
      + '`git ls-files --eol <path>` should then report i/lf.',
  );
});

test('no two tracked paths differ only by case', () => {
  const groups = caseCollisions(paths);
  assert.deepEqual(
    groups,
    [],
    `paths that collide on a case-insensitive filesystem (macOS, Windows): ${groups.map((g) => g.join(' vs ')).join('; ')}\n`
      + 'Rename one of them with `git mv`, so each name has one spelling.',
  );
});

test('every tracked path can be checked out on Windows', () => {
  const offenders = windowsUnsafePaths(paths);
  assert.deepEqual(offenders, [], `Git for Windows cannot check out: ${offenders.join('; ')}`);
});

test('every tracked .sh file is executable', () => {
  const offenders = nonExecutableShellScripts(stageEntries);
  assert.deepEqual(
    offenders,
    [],
    `shell scripts committed without the executable bit: ${offenders.join(', ')}\n`
      + 'Fix with `git update-index --chmod=+x <path>`, which also works on Windows.',
  );
});

// Controls: each check must fire on an offender.

test('control: crlfBlobs flags CRLF and mixed blobs only', () => {
  assert.deepEqual(
    crlfBlobs([
      'i/lf    w/lf    attr/text eol=lf      \tok.mjs',
      'i/crlf  w/crlf  attr/text eol=lf      \tbad.mjs',
      'i/mixed w/mixed attr/text eol=lf      \tmixed.md',
      'i/-text w/-text attr/-text            \timage.png',
      'i/      w/      attr/text eol=lf      \tlink/SKILL.md',
    ]),
    ['bad.mjs (i/crlf)', 'mixed.md (i/mixed)'],
  );
});

test('control: caseCollisions flags files and directories', () => {
  assert.deepEqual(caseCollisions(['README.md', 'docs/a.md', 'docs/b.md']), []);
  assert.deepEqual(caseCollisions(['README.md', 'readme.md']), [['README.md', 'readme.md']]);
  assert.deepEqual(caseCollisions(['Docs/a.md', 'docs/b.md']), [['Docs', 'docs']]);
  // Composed "é" against "e" plus a combining accent.
  assert.deepEqual(caseCollisions(['caf\u00e9.md', 'cafe\u0301.md']), [['cafe\u0301.md', 'caf\u00e9.md']]);
});

test('control: windowsUnsafePaths flags reserved names, bad characters and trailing dots', () => {
  assert.deepEqual(windowsUnsafePaths(['docs/console.md', 'lib/aux-tools.mjs', 'com10.txt']), []);
  assert.deepEqual(windowsUnsafePaths(['docs/nul', 'Aux.md', 'x/LPT1.txt', 'COM0', 'nul .txt']).length, 5);
  assert.deepEqual(windowsUnsafePaths(['CONIN$', 'conout$.log', 'conin$x.md']).length, 2);
  assert.deepEqual(windowsUnsafePaths(['a:b.md', 'q?.md', 'back\\slash.md', 'tab\there.md']).length, 4);
  assert.deepEqual(windowsUnsafePaths(['trailing./x.md', 'space .md ']).length, 2);
});

test('control: nonExecutableShellScripts flags a 100644 script and skips symlinks', () => {
  assert.deepEqual(
    nonExecutableShellScripts([
      '100755 0123456789abcdef0123456789abcdef01234567 0\tok.sh',
      '100644 0123456789abcdef0123456789abcdef01234567 0\tbad.sh',
      '120000 0123456789abcdef0123456789abcdef01234567 0\tlink.sh',
      '100644 0123456789abcdef0123456789abcdef01234567 0\tnot-a-script.mjs',
    ]),
    ['bad.sh (100644)'],
  );
});
