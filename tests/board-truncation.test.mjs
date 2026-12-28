// tests/board-truncation.test.mjs — engine/lib/board-truncation.mjs, the one reading
// of "this board was only partly read" that scan.mjs uses to log a board
// `partial` instead of `reachable` (Google AIP-217: report what was not reached).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { describeSpawn } from './helpers/describe-spawn.mjs';
import { boardTruncation, markTruncated, describeTruncation, partialBoardsNote, partialRepeatHints } from '../engine/lib/board-truncation.mjs';
import { computeConsecutiveFailures, computePartialStreaks } from '../engine/scan.mjs';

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

test('summary fragment names counts when known', () => {
  assert.equal(describeTruncation('Apple', { reason: 'page-cap', fetched: 100, total: 340, source: 'truncated' }), 'Apple (page-cap, 100 of 340)');
  assert.equal(describeTruncation('Netflix', { reason: 'rate-limited', fetched: 100, source: 'truncated' }), 'Netflix (rate-limited, 100 read)');
  assert.equal(describeTruncation('X', { reason: 'incomplete', source: 'xTruncated' }), 'X (incomplete)');
  assert.equal(
    describeTruncation('Stripe', { reason: 'descriptions-omitted', fetched: 0, total: 3, source: 'truncated' }),
    'Stripe (descriptions omitted, 0 of 3 with descriptions)',
  );
});

test('a descriptions-only partial board does not use the unread-postings headline', () => {
  const omitted = { reason: 'descriptions-omitted', fetched: 0, total: 3, source: 'truncated' };
  const capped = { reason: 'page-cap', fetched: 100, total: 340, source: 'truncated' };
  assert.equal(partialBoardsNote([omitted]), 'board(s) returned without some job descriptions');
  assert.equal(partialBoardsNote([capped]), 'board(s) only PARTLY read — postings beyond the cut were not scanned');
  assert.equal(partialBoardsNote([omitted, capped]), 'board(s) only PARTLY read — postings beyond the cut were not scanned');
});

test('a repeated descriptions-omitted board points at fetchDetails, not max_pages', () => {
  const omitted = partialRepeatHints(['descriptions-omitted']);
  assert.equal(omitted.length, 1);
  assert.match(omitted[0], /greenhouse\.fetchDetails/);
  assert.match(omitted[0], /when it is off/);
  assert.match(omitted[0], /already on/);
  assert.doesNotMatch(omitted[0], /max_pages/);
  const capped = partialRepeatHints(['page-cap']);
  assert.match(capped[0], /max_pages/);
  assert.equal(capped.some((line) => /fetchDetails/.test(line)), false);
  const mixed = partialRepeatHints(['descriptions-omitted', 'page-cap']);
  assert.equal(mixed.length, 2);
  assert.match(mixed[0], /fetchDetails/);
  assert.match(mixed[1], /max_pages/);
});

test('a partial board is not a dead-board failure; it has its own streak', () => {
  const records = [
    { company: 'Apple', status: 'partial' },
    { company: 'Apple', status: 'partial' },
    { company: 'Apple', status: 'partial' },
    { company: 'Cisco', status: 'partial' },
    { company: 'Cisco', status: 'reachable' },
    { company: 'Dead', status: 'slug_gone' },
    { company: 'Dead', status: 'partial' },
  ];
  const dead = computeConsecutiveFailures(records);
  assert.equal(dead.get('Apple'), 0);
  assert.equal(dead.get('Dead'), 0); // the board answered again
  const partial = computePartialStreaks(records);
  assert.equal(partial.get('Apple'), 3);
  assert.equal(partial.get('Cisco'), 0);
  assert.equal(partial.get('Dead'), 1);
});

const ORDER = ['Capped Board', 'Empty Tagged Board', 'Refused Board', 'Capped And Refused Board', 'Broken Board'];
test('scan logs a partly-read board `partial` in health and the --json receipt, even when it read nothing', () => {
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
    const health = readFileSync(join(dataRoot, 'data', 'portal-health.tsv'), 'utf8');
    assert.match(health, /\tCapped Board\tpartial(?:\r?\n|$)/);
    assert.match(health, /\tEmpty Tagged Board\tpartial(?:\r?\n|$)/);
    assert.match(health, /\tWhole Board\treachable(?:\r?\n|$)/);
  } finally {
    rmSync(dataRoot, { recursive: true, force: true });
  }
});

// A board capped on purpose (apple.mjs's own example: max_pages 2 on a 2,000+
// record query) is partial on every run. That must never reach the 🚨 dead-board
// line, whose remedies (verify-portals, a new slug) cannot clear it. It gets its own repeat line instead.
test('a board capped on purpose for 3+ runs gets its own repeat line, not the 🚨', () => {
  const dataRoot = mkdtempSync(join(tmpdir(), 'callback-capped-streak-'));
  try {
    mkdirSync(join(dataRoot, 'config'));
    writeFileSync(join(dataRoot, 'config', 'profile.yml'), '{}\n');
    const portals = ['tracked_companies:', '  - name: Capped Board', '    provider: nodesk', 'job_boards: []', ''].join('\n');
    writeFileSync(join(dataRoot, 'portals.yml'), portals);
    const preload = join(dataRoot, 'stub-provider.mjs');
    writeFileSync(preload, [
      `import provider from ${JSON.stringify(new URL('../engine/providers/nodesk.mjs', import.meta.url).href)};`,
      `provider.fetch = async (entry) => Object.assign([{ title: 'Some Role', url: 'https://nodesk.co/remote-jobs/1', company: entry.name, location: 'Remote' }], { truncated: { reason: 'page-cap', fetched: 40, total: 2372 } });`,
    ].join('\n'));
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.toUpperCase().startsWith('CALLBACK_')));
    let result;
    for (let run = 0; run < 3; run++) {
      result = spawnSync(process.execPath, [
        '--import', pathToFileURL(preload).href, fileURLToPath(new URL('../engine/scan.mjs', import.meta.url)),
      ], {
        cwd: dataRoot,
        env: { ...env, CALLBACK_ROOT: dataRoot, CALLBACK_PORTALS: join(dataRoot, 'portals.yml') },
        encoding: 'utf8',
        timeout: 30000,
      });
      assert.equal(result.status, 0, describeSpawn(result));
    }
    assert.doesNotMatch(result.stdout, /FIX NEEDED/);
    assert.match(result.stdout, /Partly read for 3\+ runs in a row: Capped Board/);
    const health = readFileSync(join(dataRoot, 'data', 'portal-health.tsv'), 'utf8');
    assert.equal((health.match(/\tCapped Board\tpartial/g) || []).length, 3);
  } finally {
    rmSync(dataRoot, { recursive: true, force: true });
  }
});
