// build-cv-html never takes a flag for a file path: a mistyped flag must not become the output file.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROOT } from './helpers.mjs';
import { describeSpawn } from './helpers/describe-spawn.mjs';

const PAYLOAD = {
  lang: 'en',
  candidate: { name: 'Test Candidate', title: 'Senior Engineer', email: 'test@example.com', location: 'Remote' },
  summary: 'Builds things.',
  competencies: ['Testing'],
  experience: [{ company: 'Acme Corp', role: 'Senior Engineer', location: 'Remote', dates: '2021 – Present', bullets: ['Shipped things.'] }],
  projects: [],
  education: [{ title: 'BSc', org: 'Test University', year: '2015' }],
  certifications: [],
  awards: [],
  skills: [{ category: 'Tools', items: ['Node.js'] }],
};

const dirs = [];
after(() => { for (const dir of dirs) rmSync(dir, { recursive: true, force: true, maxRetries: 10 }); });

function workspace() {
  const dir = mkdtempSync(join(tmpdir(), 'build-cv-html-flags-'));
  dirs.push(dir);
  mkdirSync(join(dir, 'output'));
  writeFileSync(join(dir, 'in.json'), JSON.stringify(PAYLOAD));
  const env = { ...process.env };
  // Environment names are case insensitive on Windows.
  for (const key of Object.keys(env)) if (key.toUpperCase().startsWith('CALLBACK_')) delete env[key];
  env.CALLBACK_ROOT = dir;
  const run = (...args) => spawnSync(process.execPath, [join(ROOT, 'engine/build-cv-html.mjs'), ...args], { cwd: dir, env, encoding: 'utf8', timeout: 30000 });
  const stray = () => readdirSync(dir).filter((name) => name.startsWith('-'));
  return { dir, run, stray };
}

test('a flag in a path slot is refused, not written to', () => {
  for (const args of [['in.json', '--preview'], ['in.json', 'output/cv.html', '--frobnicate']]) {
    const { dir, run, stray } = workspace();
    const r = run(...args);
    assert.equal(r.status, 1, describeSpawn(r));
    assert.match(r.stderr, /Unknown flag: --/, describeSpawn(r));
    assert.deepEqual(stray(), []);
    assert.equal(existsSync(join(dir, 'output', 'cv.html')), false);
  }
});

test('the documented form still builds', () => {
  const { dir, run } = workspace();
  const html = run('in.json', 'output/cv.html');
  assert.equal(html.status, 0, describeSpawn(html));
  assert.match(readFileSync(join(dir, 'output', 'cv.html'), 'utf8'), /^<!DOCTYPE html>/i);
});
