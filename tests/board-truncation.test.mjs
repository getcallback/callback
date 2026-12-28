// tests/board-truncation.test.mjs — engine/lib/board-truncation.mjs, the one reading
// of "this board was only partly read" that scan.mjs puts in its receipt (Google AIP-217: report what was not reached).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { describeSpawn } from './helpers/describe-spawn.mjs';
import { boardTruncation, markTruncated } from '../engine/lib/board-truncation.mjs';

test('a whole board reads as not truncated', () => {
  assert.equal(boardTruncation([{ title: 'a' }]), null);
  assert.equal(boardTruncation([]), null);
  assert.equal(boardTruncation(undefined), null);
});

test('canonical truncated object carries reason and counts', () => {
  const jobs = markTruncated([{ title: 'a' }], 'page-cap', { fetched: 100, total: 340 });
  assert.deepEqual(boardTruncation(jobs), { reason: 'page-cap', fetched: 100, total: 340, source: 'truncated' });
});

test('markTruncated keeps its reason argument even if counts carries one', () => {
  const jobs = markTruncated([], 'page-cap', /** @type {any} */ ({ fetched: 5, reason: 'other' }));
  assert.equal(boardTruncation(jobs)?.reason, 'page-cap');
});

test('legacy per-provider tags are recognized without provider changes', () => {
  const eightfold = Object.assign([{ title: 'a' }], { eightfoldTruncated: true });
  assert.deepEqual(boardTruncation(eightfold), { reason: 'cap-or-fetch-error', source: 'eightfoldTruncated' });
  const workday = Object.assign([], { workdayTruncated: 'transient' });
  assert.equal(boardTruncation(workday)?.reason, 'transient');
  const jobstreet = Object.assign([], { jobstreetTruncated: { reason: 'cap' } });
  assert.equal(boardTruncation(jobstreet)?.reason, 'cap');
  const peoplesoft = Object.assign([{ title: 'a' }], { peoplesoftIncomplete: { complete: false, reason: 'load-more-failed' } });
  assert.deepEqual(boardTruncation(peoplesoft), { reason: 'load-more-failed', source: 'peoplesoftIncomplete' });
});

test('a falsy legacy tag and unrelated properties are ignored', () => {
  assert.equal(boardTruncation(Object.assign([], { workdayTruncated: false })), null);
  assert.equal(boardTruncation(Object.assign([], { Truncated: true, somethingElse: 3 })), null);
});

const ORDER = ['Capped Board', 'Empty Tagged Board', 'Refused Board', 'Capped And Refused Board', 'Broken Board'];
test('scan names a partly-read board in the --json receipt, even when it read nothing', () => {
  const dataRoot = mkdtempSync(join(tmpdir(), 'callback-partial-board-'));
  try {
    mkdirSync(join(dataRoot, 'config'));
    writeFileSync(join(dataRoot, 'config', 'profile.yml'), '{}\n');
    writeFileSync(join(dataRoot, 'portals.yml'), [
      'tracked_companies:',
      '  - name: Capped Board',
      '    provider: nodesk',
      '  - name: Empty Tagged Board',
      '    provider: nodesk',
      '  - name: Refused Board',
      '    provider: nodesk',
      '  - name: Capped And Refused Board',
      '    provider: nodesk',
      '  - name: Broken Board',
      '    provider: nodesk',
      '  - name: Whole Board',
      '    provider: nodesk',
      'job_boards: []',
      '',
    ].join('\n'));
    const preload = join(dataRoot, 'stub-provider.mjs');
    writeFileSync(preload, [
      `import provider from ${JSON.stringify(new URL('../engine/providers/nodesk.mjs', import.meta.url).href)};`,
      `globalThis.fetch = async (url) => new Response('', { status: String(url).includes('Broken') ? 500 : 403 });`,
      `provider.fetch = async (entry, ctx) => {`,
      `  const job = { title: 'Some Role', url: 'https://nodesk.co/remote-jobs/' + encodeURIComponent(entry.name), company: entry.name, location: 'Remote' };`,
      `  if (entry.name === 'Capped Board') return Object.assign([job], { truncated: { reason: 'page-cap', fetched: 1, total: 40 } });`,
      `  if (/Refused|Broken/.test(entry.name)) await ctx.fetchText('https://nodesk.co/' + encodeURIComponent(entry.name)).catch(() => {});`,
      `  if (entry.name === 'Capped And Refused Board') return Object.assign([job], { truncated: { reason: 'page-cap' } });`,
      `  if (/Refused|Broken/.test(entry.name)) return Object.assign([job], { truncated: { reason: 'fetch-error' } });`,
      `  if (entry.name === 'Empty Tagged Board') return Object.assign([], { workdayTruncated: 'transient' });`,
      `  return [job];`,
      `};`,
    ].join('\n'));
    // Drop every inherited CALLBACK_* override (pipeline, scan history,
    // tracker, profile, data dir, cache, ...) so the scan reads and writes only
    // inside dataRoot, never a developer's real files. Case-insensitive, since
    // Windows environment names are.
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.toUpperCase().startsWith('CALLBACK_')));
    const result = spawnSync(process.execPath, [
      '--import', pathToFileURL(preload).href, fileURLToPath(new URL('../engine/scan.mjs', import.meta.url)), '--json', '--quiet',
    ], {
      cwd: dataRoot,
      env: { ...env, CALLBACK_ROOT: dataRoot, CALLBACK_PORTALS: join(dataRoot, 'portals.yml') },
      encoding: 'utf8',
      timeout: 30000,
    });
    assert.equal(result.status, 0, describeSpawn(result));
    const receipt = JSON.parse(result.stdout);
    assert.deepEqual(receipt.partial.sort((a, b) => ORDER.indexOf(a.company) - ORDER.indexOf(b.company)), [
      { company: 'Capped Board', reason: 'page-cap', fetched: 1, total: 40 },
      { company: 'Empty Tagged Board', reason: 'transient' },
      { company: 'Refused Board', reason: 'rate-limited' },
      { company: 'Capped And Refused Board', reason: 'page-cap' },
      { company: 'Broken Board', reason: 'fetch-error' },
    ]);
  } finally {
    rmSync(dataRoot, { recursive: true, force: true });
  }
});
