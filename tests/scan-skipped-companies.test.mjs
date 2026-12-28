// The scan names the companies it skips or cannot match, instead of one count. No network:
// a local parser, and URLs on boards.example.com that no provider claims.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describeSpawn } from './helpers/describe-spawn.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SCAN = join(ROOT, 'engine/scan.mjs');

const PORTALS = [
  'title_filter:',
  '  positive:',
  '    - "Engineer"',
  'tracked_companies:',
  '  - name: Brassbound Freight',
  '    careers_url: https://boards.example.com/brassbound',
  '  - name: Acme Labs',
  '    careers_url: https://self-hosted.example.com/jobs',
  '    parser:',
  '      command: node',
  '      script: tests/providers/_fixture-local-parser.mjs',
  '  - name: Pinecrest Tools, LLC',
  '    careers_url: https://self-hosted.example.com/pinecrest',
  '    parser:',
  '      command: node',
  '      script: tests/providers/_fixture-local-parser.mjs',
  '  - name: Closed Co',
  '    careers_url: https://boards.example.com/closed',
  '    enabled: false',
  '  - name: String Off',
  '    careers_url: https://boards.example.com/string-off',
  '    enabled: "false"',
  '  - name: Tilework',
  '    careers_url: https://jobs.sap.com/tilework',
  '    parser:',
  '      command: node',
  '      script: tests/providers/_fixture-local-parser.mjs',
  'job_boards: []',
  '',
].join('\n');

function runScan(args) {
  const dir = mkdtempSync(join(tmpdir(), 'co-scan-skipped-'));
  mkdirSync(join(dir, 'data'), { recursive: true });
  mkdirSync(join(dir, 'config'), { recursive: true });
  writeFileSync(join(dir, 'config', 'profile.yml'), '{}\n');
  writeFileSync(join(dir, 'portals.yml'), PORTALS);
  const env = { ...process.env };
  for (const name of Object.keys(env)) if (name.toUpperCase().startsWith('CALLBACK_')) delete env[name];
  const result = spawnSync(process.execPath, [SCAN, '--dry-run', '--quiet', ...args], {
    cwd: dir,
    env: { ...env, CALLBACK_ROOT: dir, CALLBACK_PORTALS: join(dir, 'portals.yml') },
    encoding: 'utf-8',
    timeout: 20000,
  });
  rmSync(dir, { recursive: true, force: true });
  return { ...result, text: `${result.stdout || ''}${result.stderr || ''}` };
}

test('names each company no provider claims, and warns when enabled is not a boolean', () => {
  const result = runScan([]);
  assert.equal(result.status, 0, describeSpawn(result));
  assert.match(result.text, /2 skipped — no provider matched \(Brassbound Freight, String Off\)/);
  assert.match(result.text, /enabled is "false"/);
  assert.match(result.text, /stays in the run and is scanned if a provider matches it/);
  assert.doesNotMatch(result.text, /still scanned/);
  assert.doesNotMatch(result.text, /Closed Co/);
});

test('a place whose rules keep software out is named and not read', () => {
  const result = runScan(['--company', 'Tilework']);
  assert.equal(result.status, 0, describeSpawn(result));
  assert.match(result.text, /I do not read these, because their sites keep software out: Tilework\./);
  assert.match(result.text, /Scanning 0 companies/);
});

test('--company with no matching tracked company exits non-zero', () => {
  const result = runScan(['--company', 'Nope Labs']);
  assert.equal(result.status, 1, describeSpawn(result));
  assert.match(result.text, /no tracked company matches "Nope Labs"/);
  assert.doesNotMatch(result.text, /New offers/);
});

test('--company matches a row when only the legal suffix differs', () => {
  const result = runScan(['--company', 'Acme Labs, Inc.']);
  assert.equal(result.status, 0, describeSpawn(result));
  assert.match(result.text, /Scanning 1 companies/);
  assert.doesNotMatch(result.text, /Brassbound Freight/);
  assert.doesNotMatch(result.text, /no tracked company matches/);
});

test('--company does not treat a place name as a legal suffix', () => {
  const result = runScan(['--company', 'Acme Labs Canada']);
  assert.equal(result.status, 1, describeSpawn(result));
  assert.match(result.text, /no tracked company matches "Acme Labs Canada"/);
});

test('--company matches a row whose name differs only in punctuation', () => {
  const result = runScan(['--company', 'Pinecrest Tools LLC']);
  assert.equal(result.status, 0, describeSpawn(result));
  assert.match(result.text, /Scanning 1 companies/);
  assert.doesNotMatch(result.text, /no tracked company matches/);
});
