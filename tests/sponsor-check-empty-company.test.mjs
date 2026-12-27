// tests/sponsor-check-empty-company.test.mjs — `--company ""` is a usage
// error, as `--company=` already is.
//
// requireOperand refuses `--company=` and a swallowed flag, but an empty
// string after the flag (a shell variable that expanded to nothing) read as a
// query for no company: the register was loaded and the run answered
// "not-found" at exit 0, a verdict about a company nobody named. A company of
// only spaces did the same, since the lookup trims it to nothing.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describeSpawn } from './helpers/describe-spawn.mjs';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const root = mkdtempSync(join(tmpdir(), 'sponsor-check-empty-company-'));
after(() => rmSync(root, { recursive: true, force: true, maxRetries: 10 }));
// A register fetched a moment ago, so nothing is downloaded.
const cache = join(root, 'data/cache/sponsor-register');
mkdirSync(cache, { recursive: true });
writeFileSync(join(cache, 'register.csv'), 'Organisation Name,Town/City,County,Type & Rating,Route\nCorvane Technologies Ltd,London,,Worker (A rating),Skilled Worker\n');
writeFileSync(join(cache, 'register.meta.json'), JSON.stringify({ fetchedAt: new Date().toISOString() }));

function run(...args) {
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (key.toUpperCase().startsWith('CALLBACK_')) delete env[key];
  env.CALLBACK_ROOT = root;
  const r = spawnSync(process.execPath, [join(ROOT, 'engine/sponsor-check.mjs'), ...args], { cwd: root, encoding: 'utf-8', env, timeout: 60_000 });
  assert.equal(r.error, undefined, describeSpawn(r));
  return r;
}

test('--company "" exits 1 instead of answering not-found for no company', () => {
  for (const args of [['--company', ''], ['--company='], ['--company', '', '--help'], ['--company', '   ']]) {
    const r = run(...args);
    assert.equal(r.status, 1, `${args.join(' ')}\n${describeSpawn(r)}`);
    assert.match(r.stderr, /--company requires a value/);
    assert.doesNotMatch(r.stdout, /"verdict"/);
  }
});

test('control: a named company is still checked, padded or not', () => {
  for (const company of ['Corvane Technologies', '  Corvane Technologies  ']) {
    const r = run('--company', company);
    assert.equal(r.status, 0, describeSpawn(r));
    assert.match(r.stdout, /"verdict"/);
  }
});
