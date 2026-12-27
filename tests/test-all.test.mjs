// The runner of these tests: a file that fails, crashes or hangs makes the run red, and every test file is run somewhere.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { trackedFiles } from '../engine/lib/mjs-files.mjs';

const ROOT = join(import.meta.dirname, '..');
const RUNNER = pathToFileURL(join(ROOT, 'tests', 'test-all.mjs'));
const HELPERS = new URL('helpers.mjs', RUNNER).href;
const dir = realpathSync(mkdtempSync(join(tmpdir(), 'test-all-')));
after(() => rmSync(dir, { recursive: true, force: true }));

// The real runner, in a folder with other test files.
const source = readFileSync(RUNNER, 'utf8')
  .replace(/from '(\.[^']+)'/g, (_, path) => `from '${new URL(path, RUNNER).href}'`);

let runs = 0;
function runOn(files, args = [], runner = source) {
  const tests = join(dir, String(++runs), 'tests');
  for (const [name, body] of Object.entries({ 'test-all.mjs': runner, ...files })) {
    mkdirSync(join(tests, name, '..'), { recursive: true });
    writeFileSync(join(tests, name), body);
  }
  const theirs = join(dir, String(runs), 'theirs');
  mkdirSync(join(theirs, 'data'), { recursive: true });
  const temp = join(dir, String(runs), 'temp');
  mkdirSync(temp);
  const env = { ...process.env, CALLBACK_ROOT: theirs, CALLBACK_DATA_DIR: '', CALLBACK_TEST_DATA_ROOT: '', TMPDIR: temp, TEMP: temp, TMP: temp };
  delete env.NODE_TEST_CONTEXT;
  const r = spawnSync(process.execPath, [join(tests, 'test-all.mjs'), '--jobs', '2', ...args], { encoding: 'utf8', env, timeout: 60_000 });
  assert.deepEqual(readdirSync(temp), [], 'the run left something in the temporary folder');
  return { status: r.status, out: r.stdout + r.stderr };
}
const check = (line) => `import { pass, fail, warn } from '${HELPERS}';\n${line}\n`;
const nodeTest = (body) => `import { test } from 'node:test';
import { mkdtempSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
test('one', () => { mkdtempSync(tmpdir() + '/left-'); ${body} });
`;
const GOOD = { 'a.test.mjs': check("pass('fine'); warn('no browser here');"), 'sub/b.test.mjs': nodeTest('') };

test('a run where every file passes is green, and shows what was left out', () => {
  const { status, out } = runOn(GOOD);
  assert.equal(status, 0, out);
  assert.match(out, /no browser here/);
  assert.match(out, /All passed: 2 test files/);
});

for (const [what, file, said] of [
  ['a failed check', check("fail('the sum is wrong'); pass('fine');"), /the sum is wrong/],
  ['a failed node:test', nodeTest("throw new Error('the sum is wrong');"), /the sum is wrong/],
  ['a crash', check("pass('fine'); throw new Error('no such file');"), /no such file/],
  ['an error after the last check', check("setTimeout(() => { throw new Error('too late'); }, 50); pass('fine');"), /too late/],
]) {
  test(`${what} makes the run red`, () => {
    const { status, out } = runOn({ ...GOOD, 'c.test.mjs': file });
    assert.equal(status, 1, out);
    assert.match(out, said);
    assert.match(out, /1 failed: 3 test files/);
  });
}

test('a failed check is also an error when a person runs that one file', () => {
  const file = join(dir, 'alone.test.mjs');
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const status = (body, ...args) => { writeFileSync(file, body); return spawnSync(process.execPath, [...args, file], { env }).status; };
  for (const args of [[], ['--test']]) {
    assert.equal(status(check("fail('the sum is wrong'); pass('fine');"), ...args), 1);
    assert.equal(status(check("fail('the sum is wrong'); process.exit(0);"), ...args), 1);
    assert.equal(status(check("pass('fine');"), ...args), 0);
  }
});

test('a file that never ends makes the run red', () => {
  const impatient = source.replace('LIMIT_MS = 5 * 60_000', 'LIMIT_MS = 3_000');
  assert.notEqual(impatient, source);
  const { status, out } = runOn({ 'c.test.mjs': check("pass('fine'); setInterval(() => {}, 1000);") }, [], impatient);
  assert.equal(status, 1, out);
  assert.match(out, /c\.test\.mjs \(stopped after/);
});

test('a write to the files of the person makes the run red', () => {
  const theirs = join(dir, String(runs + 1), 'theirs', 'data', 'applications.md');
  const { status, out } = runOn({ 'c.test.mjs': `import { writeFileSync } from 'node:fs';\nwriteFileSync(${JSON.stringify(theirs)}, 'x');\n` });
  assert.equal(status, 1, out);
  assert.match(out, /changed the real data root/);
  assert.doesNotMatch(out, /All passed/);
});

test('tests that do not use the runner or the helpers leave nothing behind either', () => {
  const temp = join(dir, 'temp');
  mkdirSync(temp);
  const env = { ...process.env, TMPDIR: temp, TEMP: temp, TMP: temp };
  delete env.NODE_TEST_CONTEXT;
  const run = (body) => {
    writeFileSync(join(dir, 'left.test.mjs'), nodeTest(body));
    const r = spawnSync(process.execPath, ['--import', new URL('temp-folder.mjs', RUNNER).href, '--test', join(dir, 'left.test.mjs')], { encoding: 'utf8', env });
    assert.deepEqual(readdirSync(temp), []);
    return r;
  };
  assert.match(run("throw new Error('in ' + tmpdir());").stdout, /in .*cb-test-/);
  // agent/claude.mjs looks into the folder when the process ends.
  const late = run("process.on('exit', () => rmdirSync(mkdtempSync(tmpdir() + '/late-')));");
  assert.equal(late.status, 0, late.stdout);
});

test('a mistyped name or option is an error, not a green run', () => {
  assert.match(runOn(GOOD, ['--only', 'sub/']).out, /All passed: 1 test files/);
  for (const args of [['--only', 'no-such-file'], ['--onyl', 'a'], ['--jobs', '0']]) assert.equal(runOn(GOOD, args).status, 1, args.join(' '));
});

test('every test file in git is one that a check runs', () => {
  const lost = trackedFiles(ROOT, (rel) => rel.endsWith('.test.mjs'))
    .map((file) => relative(ROOT, file).split(sep).join('/'))
    // tests/ runs here, but its agent/ folder runs with a command that does not look into folders.
    .filter((rel) => !/^(web\/tests\/|tests\/(?!agent\/.*\/))/.test(rel));
  assert.deepEqual(lost, []);
  assert.match(JSON.parse(readFileSync(join(ROOT, 'web', 'package.json'), 'utf8')).scripts.test, /"tests\/\*\*\/\*\.test\.mjs"/);
});
