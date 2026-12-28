// tests/followup-seed.test.mjs: a job marked Applied gets its first follow-up day, once, from the right date.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseNextOverrides } from '../engine/followup-cadence.mjs';
import { clearNextPin, FOLLOWUPS_HEADER, replaceNextPin, resolveAppliedDate, restorePins, retractSeededPin, seedFollowup } from '../engine/followup-seed.mjs';
import { localToday } from '../engine/lib/local-today.mjs';
import { ROOT } from './helpers.mjs';

const PROFILE = join(ROOT, 'tests', 'fixtures', 'profile-default-cadence.yml'); // the first follow-up after 7 days
const row = (num, { date = '2026-05-01', status = 'Applied', notes = 'Applied 2026-06-20.' } = {}) => `| ${num} | ${date} | Acme | Engineer | 4.0/5 | ${status} | ❌ | — | ${notes} |`;

/** A tracker with these rows, a follow-ups file with this text, and what seeding needs to stay inside the folder. */
function scratch(t, rows, followups = null) {
  const dir = mkdtempSync(join(tmpdir(), 'co-seed-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const options = { trackerPath: join(dir, 'applications.md'), followupsPath: join(dir, 'follow-ups.md'), profilePath: PROFILE, lockDir: join(dir, 'callback-followups-test.lock'), lockTimeoutMs: 300, lockRetryMs: 20 };
  const write = (list) => writeFileSync(options.trackerPath, ['# Applications Tracker', '', '| # | Date | Company | Role | Score | Status | PDF | Report | Notes |', '|---|---|---|---|---|---|---|---|---|', ...list, ''].join('\n'));
  write(rows);
  if (followups !== null) writeFileSync(options.followupsPath, followups);
  return { options, write, read: () => readFileSync(options.followupsPath, 'utf8') };
}

test('the first follow-up is counted from the apply date in the notes, not from the date column', async (t) => {
  const { options, read, write } = scratch(t, [row(1)]);
  assert.equal((await seedFollowup(1, options)).seeded, true);
  assert.equal(read().trimEnd(), `${FOLLOWUPS_HEADER}\n- next #1 2026-06-27 (set ${localToday()})`);
  assert.deepEqual([parseNextOverrides(read()).get(1).date, parseNextOverrides(read()).get(1).setDate], ['2026-06-27', localToday()]);

  const before = read();
  write([row(1), row(2, { notes: 'Applied 2026-06-15.' })]);
  await seedFollowup(2, options);
  assert.ok(read().startsWith(before), 'what was there stays, byte for byte');
  assert.equal(parseNextOverrides(read()).get(2).date, '2026-06-22');
});

for (const [name, followups, seeded] of [
  ['a pin', '- next #1 2026-06-27 (set 2026-06-20)\n', false],
  ['a follow-up in the table', `${FOLLOWUPS_HEADER}\n| 1 | 1 | 2026-06-10 | Acme | Engineer | email | | sent |\n`, false],
  ['a follow-up in the older list form', '- 2026-10-10 · #1 Acme — sent follow-up\n', false],
  ['a follow-up of another application', '- 2026-10-10 · #2 Acme — sent follow-up\n', true],
]) {
  test(`${name} ${seeded ? 'does not stop' : 'stops'} a new pin`, async (t) => {
    const { options, read } = scratch(t, [row(1), row(2)], followups);
    const result = await seedFollowup(1, options);
    assert.equal(result.seeded, seeded);
    if (seeded) assert.ok(read().startsWith(followups) && parseNextOverrides(read()).has(1));
    else assert.deepEqual([result.reason, read()], ['already-seeded', followups]);
  });
}

test('every change puts a whole new file in place, and a file closed to others stays closed', { skip: process.platform === 'win32' && 'POSIX file modes' }, async (t) => {
  const { options, read } = scratch(t, [row(1)], `${FOLLOWUPS_HEADER}\n`);
  chmodSync(options.followupsPath, 0o600);
  let taken;
  for (const [name, change] of [
    ['seed', () => seedFollowup(1, options)],
    ['take back', async () => { taken = await retractSeededPin(1, { ...options, since: '2026-06-20', beforeWrite: true }); }],
    ['put back', () => restorePins(1, taken, options)],
    ['another day', () => replaceNextPin(1, { ...options, date: '2026-07-10' })],
    ['clear', () => clearNextPin(1, options)],
  ]) {
    const [before, { ino }] = [read(), statSync(options.followupsPath)];
    await change();
    const after = statSync(options.followupsPath);
    assert.notEqual(read(), before, name);
    assert.deepEqual([after.mode & 0o777, after.ino !== ino], [0o600, true], name);
  }
});

test('the apply date says where it comes from', () => {
  const noDate = { notes: 'no date here', date: '2026-01-01' };
  for (const [name, given, expected] of [
    ['a day the person says wins', [{ notes: 'Applied 2026-06-20.', date: '2026-01-01' }, '2026-07-01'], ['2026-07-01', 'explicit']],
    ['then the notes', [{ notes: 'Applied 2026-06-20.', date: '2026-01-01' }, null, '2026-06-25'], ['2026-06-20', 'notes']],
    ['then the day the status changed', [noDate, null, '2026-06-25'], ['2026-06-25', 'status-change']],
    ['then the day of the evaluation', [noDate, null], ['2026-01-01', 'evaluation-date']],
    // Falling back to today made an old application look new, with nothing on screen to say so.
    ['a date that belongs to another application does not count', [{ notes: 'Same posting as #140 (applied 2026-07-20); sibling #141 applied 2026-07-21. Not yet submitted.', date: '2026-01-01' }, null], ['2026-01-01', 'evaluation-date']],
    ['today only when there is nothing else', [{ notes: 'no date here', date: '' }, null], [localToday(), 'today']],
  ]) {
    const { appliedDate, appDateSource } = resolveAppliedDate(...given);
    assert.deepEqual([appliedDate, appDateSource], expected, name);
  }
});

test('a day that does not exist is refused, and nothing is written', async (t) => {
  const { options } = scratch(t, [row(1, { notes: 'Applied 2026-02-31. Bad date.' })]);
  await assert.rejects(seedFollowup(1, options), { code: 'INVALID_DATE', message: /impossible/ });
  await assert.rejects(seedFollowup(1, { ...options, date: '2026-02-31' }), { code: 'INVALID_DATE' });
  assert.equal(existsSync(options.followupsPath), false);
  assert.equal((await seedFollowup(1, { ...options, date: '2026-06-20' })).nextDate, '2026-06-27', 'a real day from the person settles it');
});

test('only an Applied row gets a follow-up, and a preview writes nothing', async (t) => {
  const { options } = scratch(t, [row(1, { status: 'Evaluated' })]);
  await assert.rejects(seedFollowup(1, options), { code: 'NOT_APPLIED' });
  await assert.rejects(seedFollowup(9, options), { code: 'ROW_NOT_FOUND' });
  assert.equal(existsSync(options.followupsPath), false);
  const applied = scratch(t, [row(1)]).options;
  assert.equal((await seedFollowup(1, { ...applied, dryRun: true })).seeded, true);
  assert.equal(existsSync(applied.followupsPath), false);
});

test('the day it was set is the local day, not the UTC one', async (t) => {
  // UTC+14 and UTC-12 are never on the same day, so a UTC stamp cannot pass by accident.
  const { options } = scratch(t, [row(1)]);
  const saved = process.env.TZ;
  try {
    for (const zone of ['Etc/GMT-14', 'Etc/GMT+12']) {
      process.env.TZ = zone;
      assert.equal((await seedFollowup(1, { ...options, dryRun: true })).setDate, new Date().toLocaleDateString('en-CA', { timeZone: zone }), zone);
    }
  } finally {
    if (saved === undefined) delete process.env.TZ; else process.env.TZ = saved;
  }
});

// The lock: one that somebody holds is waited for, one that a dead process left is taken over.
const age = (dir, ms) => { const when = new Date(Date.now() - ms); utimesSync(dir, when, when); };
for (const [name, hold, staleMs, taken] of [
  ['a lock of a live process', (lock) => { mkdirSync(lock); writeFileSync(join(lock, 'owner.json'), JSON.stringify({ pid: process.pid, token: 'x', startedAt: new Date().toISOString() })); }, 600_000, false],
  ['an old lock without an owner', (lock) => { mkdirSync(lock); age(lock, 60_000); }, 10, true],
  // A lock has no owner for the instant between its folder and its owner file.
  ['a new lock without an owner yet', (lock) => mkdirSync(lock), 10, false],
  ['an old lock whose rescue was cut off too', (lock) => { mkdirSync(lock); mkdirSync(`${lock}.recover`); age(lock, 3_600_000); age(`${lock}.recover`, 3_600_000); }, 10, true],
  ['an old lock that another process rescues now', (lock) => { mkdirSync(lock); mkdirSync(`${lock}.recover`); age(lock, 7_200_000); }, 60_000, false],
]) {
  test(`${name} is ${taken ? 'taken over' : 'left alone'}`, async (t) => {
    const { options } = scratch(t, [row(1)]);
    hold(options.lockDir);
    const seed = seedFollowup(1, { ...options, lockStaleMs: staleMs, ...(taken ? { lockTimeoutMs: 3000 } : {}) });
    if (taken) assert.equal((await seed).seeded, true);
    else {
      await assert.rejects(seed, { code: 'LOCK_TIMEOUT' });
      assert.deepEqual([existsSync(options.lockDir), existsSync(options.followupsPath)], [true, false]);
    }
  });
}
