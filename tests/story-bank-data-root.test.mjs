// tests/story-bank-data-root.test.mjs — interview-prep/story-bank.md follows
// the user's data root, in every reader. It used to be read from the working
// directory or from the folder of the code, while cv.md came from the data root:
// the two halves of one comparison, taken from two different installs.
//
// Each check runs with the data root and the cwd pointed at DIFFERENT
// directories; from the data root the bug is invisible.
//
// Run:  node --test tests/story-bank-data-root.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describeSpawn } from './helpers/describe-spawn.mjs';
import { trackedFiles } from '../engine/lib/mjs-files.mjs';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

const STORY_BANK = [
  '# Story Bank',
  '',
  '### [Delivery] Cut deploy time',
  '**Situation:** Releases took four hours of manual steps.',
  '**Task:** Make releases routine.',
  '**Action:** Built a pipeline with staged rollout.',
  '**Result:** Cut deploy time by 40 minutes per release.',
  '**Tags:** ci, automation',
  '',
].join('\n');

const CV = '# CV\n\n- Cut deploy time by 40 minutes per release.\n';

function fixture() {
  const dataRoot = mkdtempSync(join(tmpdir(), 'callback-storybank-'));
  const decoyCwd = mkdtempSync(join(tmpdir(), 'callback-storydecoy-'));
  mkdirSync(join(dataRoot, 'interview-prep'), { recursive: true });
  writeFileSync(join(dataRoot, 'interview-prep', 'story-bank.md'), STORY_BANK);
  writeFileSync(join(dataRoot, 'cv.md'), CV);
  return { dataRoot, decoyCwd };
}

const cleanup = (f) => {
  for (const d of [f.dataRoot, f.decoyCwd]) rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
};

function run(script, args, f) {
  const r = spawnSync(process.execPath, [join(ROOT, script), ...args], {
    cwd: f.decoyCwd, encoding: 'utf-8', timeout: 60_000,
    env: { ...process.env, CALLBACK_ROOT: f.dataRoot, CALLBACK_DATA_DIR: '' },
  });
  assert.equal(r.error, undefined, `spawn failed: ${r.error?.message}`);
  return { ...r, all: `${r.stdout ?? ''}${r.stderr ?? ''}` };
}

test('story-provenance-check reads the data root story bank and cv.md', () => {
  const f = fixture();
  try {
    const r = run('engine/story-provenance-check.mjs', ['--summary'], f);
    assert.doesNotMatch(
      r.all,
      /story-bank\.md not found|No story bank/i,
      `it looked somewhere else:\n${r.all.slice(0, 300)}`,
    );
  } finally { cleanup(f); }
});

test('--story-bank and --cv still override', () => {
  // story-provenance-check documents both flags; anchoring the DEFAULT must not
  // take the explicit path away.
  const f = fixture();
  const other = mkdtempSync(join(tmpdir(), 'callback-storyalt-'));
  try {
    writeFileSync(join(other, 'sb.md'), STORY_BANK);
    writeFileSync(join(other, 'cv.md'), CV);
    const r = spawnSync(process.execPath, [
      join(ROOT, 'engine/story-provenance-check.mjs'), '--summary',
      '--story-bank', join(other, 'sb.md'), '--cv', join(other, 'cv.md'),
    ], {
      cwd: f.decoyCwd, encoding: 'utf-8', timeout: 60_000,
      env: { ...process.env, CALLBACK_ROOT: f.dataRoot, CALLBACK_DATA_DIR: '' },
    });
    assert.equal(r.status, 0, describeSpawn(r, `explicit paths were not honoured`));
  } finally {
    cleanup(f);
    rmSync(other, { recursive: true, force: true, maxRetries: 10 });
  }
});

// Readers are found, not listed, so the next one is checked too.

const isComment = (line) => /^\s*(\/\/|\*|\/\*)/.test(line);

/** The bases that are not the data root: the code root under any name, and the cwd. */
function offRootBases(src) {
  const names = new Set(['__dirname', 'import.meta.dirname', 'process.cwd()']);
  const BINDING = /(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:(?:path\.)?dirname\(\s*fileURLToPath\(\s*import\.meta\.url\s*\)\s*\)|__dirname\b|import\.meta\.dirname\b|process\.cwd\(\))/g;
  for (const m of src.matchAll(BINDING)) names.add(m[1]);
  return [...names];
}

/** Code lines that resolve story-bank.md or cv.md somewhere other than the data root. */
function offDataRootPaths(src) {
  const bases = offRootBases(src).map((n) => n.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')).join('|');
  const ONTO_BASE = new RegExp(`(?:^|[^\\w$.])(?:path\\.)?(?:join|resolve)\\(\\s*(?:${bases})\\s*,`);
  const CWD_RESOLVE = /(?:^|[^\w$.])(?:path\.)?resolve\(\s*['"`](?:\.\/)?(?:interview-prep|cv\.md)/;
  const BARE_LITERAL = /=\s*['"`](?:\.\/)?(?:interview-prep|cv\.md)/;
  return src.split('\n').filter((line) => /story-bank\.md|['"`]cv\.md['"`]/.test(line) && !isComment(line)
    && (ONTO_BASE.test(line) || CWD_RESOLVE.test(line) || BARE_LITERAL.test(line)));
}

test('the off-root detector catches each spelling and passes the data root', () => {
  const flagged = (src) => offDataRootPaths(src).length;
  assert.equal(flagged("const ROOT = dirname(fileURLToPath(import.meta.url));\nconst P = join(ROOT, 'interview-prep', 'story-bank.md');"), 1);
  assert.equal(flagged("const P = join(__dirname, 'interview-prep', 'story-bank.md');"), 1);
  assert.equal(flagged("const P = join(process.cwd(), 'interview-prep', 'story-bank.md');"), 1);
  assert.equal(flagged("const P = path.resolve('interview-prep/story-bank.md');"), 1);
  assert.equal(flagged("const P = 'interview-prep/story-bank.md';"), 1);
  assert.equal(flagged("const CV = join(__dirname, 'cv.md');"), 1);
  assert.equal(flagged("const P = join(DATA_ROOT, 'interview-prep', 'story-bank.md');"), 0);
  assert.equal(flagged("const P = join(getCallbackRoot(), 'interview-prep', 'story-bank.md');"), 0);
  assert.equal(flagged("// join(__dirname, 'interview-prep', 'story-bank.md') was the bug"), 0);
});

test('no reader of story-bank.md resolves it from the code root or the cwd', () => {
  // Readers are found, not listed: any tracked script with story-bank.md as a
  // string of its own on a code line.
  const READS = /['"`](?:interview-prep\/)?story-bank\.md['"`]/;
  const readers = trackedFiles(ROOT, (rel) => rel.endsWith('.mjs') && !rel.startsWith('tests/') && !rel.startsWith('web/tests/'))
    .map((abs) => ({ file: abs.slice(ROOT.length + 1).split('\\').join('/'), src: readFileSync(abs, 'utf-8') }))
    .filter(({ src }) => src.split('\n').some((line) => !isComment(line) && READS.test(line)));
  const names = readers.map((r) => r.file);
  // Premise: discovery still sees the readers there are.
  for (const known of ['engine/story-provenance-check.mjs', 'agent/offer.mjs']) {
    assert.ok(names.includes(known), `reader discovery lost ${known}: found ${names.join(', ')}`);
  }
  const offenders = [];
  for (const { file, src } of readers) {
    for (const line of offDataRootPaths(src)) offenders.push(`${file}: ${line.trim().slice(0, 76)}`);
  }
  assert.deepEqual(offenders, [], `story-bank/cv.md resolved off the data root:\n${offenders.join('\n')}`);
});
