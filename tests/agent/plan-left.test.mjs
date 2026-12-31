/** A part of their Claude plan stays theirs: when my own work waits for it, when it goes on, and what never waits. */
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { awayIn, claudeIsAway, whyAway } from '../../agent/claude.mjs';
import { goOnAnyway, keepShare, keepsShare, pausedUntil, setShare, shareOn } from '../../agent/plan-left.mjs';
import { writeWhole } from '../../agent/kits.mjs';
import { doWork } from '../../agent/tasks.mjs';

const NOW = new Date(2026, 11, 28, 16, 0); // a Monday
const session = (percent, resets = '6:30pm (Europe/Lisbon)') => ({ label: 'Current session', percent, resets });
const week = (percent, resets, label = 'Current week (all models)') => ({ label, percent, resets });

function scratch(t) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'callback-plan-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

test('my own work waits under 30% of the five hours, or of a week with more than a day to go', () => {
  const until = (...rows) => pausedUntil({ at: NOW.toISOString(), rows }, NOW)?.toLocaleString('sv').slice(0, 16) ?? null;
  assert.equal(until(session(70), week(70, 'Jan 1 at 3am')), null, '30% is left');
  assert.equal(until(session(71)), '2026-12-28 18:30');
  assert.equal(until(session(10), week(71, 'Jan 1 at 2:30am (Europe/Lisbon)')), '2026-12-31 02:30', 'a day before the week starts again');
  assert.equal(until(week(95, 'Dec 29 at 3pm')), null, 'what is left would be lost tomorrow');
  assert.equal(until(session(90), week(90, 'Jan 1 at 3am')), '2026-12-31 03:00', 'the later one');
  assert.equal(until(week(99, 'Jan 1 at 3am', 'Current week (Opus)')), null, 'a limit of one model is not the plan');
  assert.equal(until(session(90, null)), null, 'I could not say when it goes on');
  assert.equal(pausedUntil({ at: NOW.toISOString(), rows: null }, NOW), null);
});

test('it says when it goes on, Claude Code is asked once in ten minutes, and an account that names no limits keeps nothing back', async (t) => {
  const root = scratch(t);
  const { CLAUDE_CONFIG_DIR } = process.env; // one from the shell would win over the account they chose here
  delete process.env.CLAUDE_CONFIG_DIR;
  t.after(() => { if (CLAUDE_CONFIG_DIR !== undefined) process.env.CLAUDE_CONFIG_DIR = CLAUDE_CONFIG_DIR; });
  let [asked, rows] = [0, [session(80)]];
  const read = async () => { asked += 1; return rows && { rows }; };
  const after = (minutes) => keepShare(root, { read, now: new Date(NOW.getTime() + minutes * 60_000) }).then(() => null, (err) => err);
  const [first, second] = await Promise.all([after(0), after(0)]);
  assert.equal(whyAway(first), 'I paused my own work, because less than 30% of your Claude plan is left. It goes on at 6:30 pm.');
  assert.deepEqual([whyAway(second), claudeIsAway(first), whyAway(awayIn(`Finding jobs: ${first.message}`))], [first.message, true, first.message]);
  rows = [week(80, 'Jan 1 at 2:30am')];
  assert.ok(await after(9));
  assert.equal(asked, 1);
  assert.match((await after(11)).message, /It goes on Thursday at 2:30 am\.$/);
  writeWhole(path.join(root, 'data', 'claude-accounts.json'), JSON.stringify({ active: '/other', accounts: [{ dir: '/other', email: 'mira@example.com' }] }));
  rows = null;
  assert.deepEqual([await after(12), await after(13), asked], [null, null, 3], 'another account is asked anew, and it has no limits');
});

test('they can let me go on for this time, or turn it off', async (t) => {
  const root = scratch(t);
  const read = async () => ({ rows: [session(80)] });
  const waits = (now = NOW) => keepShare(root, { read, now }).then(() => false, () => true);
  assert.equal(await waits(), true);
  goOnAnyway(root, NOW);
  assert.deepEqual([await waits(), shareOn(root)], [false, true]);
  const later = new Date(2026, 11, 28, 18, 45);
  assert.equal(keepsShare(root, later), true, 'only until it would have gone on by itself');
  setShare(false, root);
  assert.deepEqual([await waits(later), shareOn(root)], [false, false]);
  setShare(true, root);
  assert.equal(shareOn(root), true);
});

test('the work looks at it before it asks Claude, a search only once it has the pages, and what follows from a press or what a company waits for never', async (t) => {
  const before = process.env.CALLBACK_ROOT;
  t.after(() => { if (before === undefined) delete process.env.CALLBACK_ROOT; else process.env.CALLBACK_ROOT = before; });
  process.env.CALLBACK_ROOT = scratch(t); // and not the files of whoever runs this
  const stop = async () => { throw Object.assign(new Error('kept'), { paused: true }); };
  const [steps, step] = [[], (text) => steps.push(text)];
  await assert.rejects(doWork({ kind: 'research', subject: 'Harbour', input: { auto: true } }, step, { share: stop }), /kept/);
  assert.deepEqual(steps, []);
  const pages = { at: new Date().toISOString(), warnings: [] };
  await assert.rejects(doWork({ kind: 'find', subject: 'all', input: { auto: true }, kept: { pages } }, step, { share: stop }), /kept/);
  assert.deepEqual(steps, ['Reading the new jobs']);
  let asked = 0;
  for (const item of [{ kind: 'outcome', subject: 'none', input: { auto: true } }, { kind: 'message', subject: 'none', input: { auto: true } }, { kind: 'reply', subject: 'none', input: { auto: true } }, { kind: 'gmail', subject: 'look', input: { auto: true } }, { kind: 'research', subject: 'none', input: { auto: true, pressed: true } }, { kind: 'message', subject: 'none', input: {} }]) await doWork(item, step, { share: async () => { asked += 1; } }).catch(() => {});
  assert.equal(asked, 0);
});
