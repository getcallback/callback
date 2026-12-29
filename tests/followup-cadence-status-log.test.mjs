#!/usr/bin/env node

/**
 * followup-cadence.mjs measures an application's age from the apply date that
 * set-status.mjs records in status-log.tsv, not from the evaluation date.
 *
 * Run: node tests/test-all.mjs --only followup-cadence-status-log
 */

import { execFileSync } from 'child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { pass, fail, ROOT } from './helpers.mjs';
import { statusLogAppliedDates } from '../engine/followup-cadence.mjs';
import { localToday } from '../engine/lib/local-today.mjs';

console.log('\nfollowup-cadence.mjs — apply date from status-log.tsv');

const NODE = process.execPath;
const DEFAULT_CADENCE_PROFILE = join(ROOT, 'tests', 'fixtures', 'profile-default-cadence.yml');

function eq(label, actual, expected) {
  if (JSON.stringify(actual) === JSON.stringify(expected)) pass(label);
  else fail(`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

function daysAgo(n) {
  const d = new Date(`${localToday()}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10);
}

function makeRoot(notes) {
  const dir = mkdtempSync(join(tmpdir(), 'co-cadence-status-log-'));
  mkdirSync(join(dir, 'data'));
  writeFileSync(join(dir, 'data', 'applications.md'), [
    '# Applications Tracker',
    '',
    '| # | Date | Company | Role | Score | Status | PDF | Report | Notes |',
    '|---|------|---------|------|-------|--------|-----|--------|-------|',
    `| 1 | ${localToday()} | Fabrikam Robotics | Platform Engineer | 4.1/5 | Evaluated | ❌ | — | ${notes} |`,
    '',
  ].join('\n'));
  return dir;
}

function run(script, args, dir) {
  const env = {
    ...process.env,
    CALLBACK_ROOT: dir,
    CALLBACK_TRACKER: join(dir, 'data', 'applications.md'),
    CALLBACK_FOLLOWUPS: join(dir, 'data', 'follow-ups.md'),
    CALLBACK_FOLLOWUPS_LOCK: join(dir, 'followups.lock'),
    CALLBACK_PROFILE: DEFAULT_CADENCE_PROFILE,
  };
  return execFileSync(NODE, [join(ROOT, script), ...args], { cwd: ROOT, env, encoding: 'utf-8', timeout: 30000 });
}

function entryAfterApplying(notes, appliedOn) {
  const dir = makeRoot(notes);
  try {
    run('engine/set-status.mjs', ['1', 'Applied', '--on', appliedOn], dir);
    return JSON.parse(run('engine/followup-cadence.mjs', [], dir)).entries.find(e => e.num === 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

{
  const appliedOn = daysAgo(17);
  const entry = entryAfterApplying('careers page', appliedOn);
  eq('the apply date comes from set-status --on', entry?.appliedDate, appliedOn);
  eq('the apply date is labelled as read from status-log.tsv', entry?.appDateSource, 'status-log');
  eq('the follow-up is due 7 days after the apply date', entry?.nextFollowupDate, daysAgo(10));
}

{
  const notesDate = daysAgo(20);
  const entry = entryAfterApplying(`Applied ${notesDate} via careers page`, daysAgo(3));
  eq('an apply date written in the notes still wins', entry?.appliedDate, notesDate);
  eq('the notes date keeps its notes label', entry?.appDateSource, 'notes');
}

{
  const dir = makeRoot('careers page');
  try {
    run('engine/set-status.mjs', ['1', 'Applied'], dir);
    writeFileSync(join(dir, 'data', 'status-log.tsv'), '1\t2026-02-30\tEvaluated\tApplied\tset-status\t\n');
    const entry = JSON.parse(run('engine/followup-cadence.mjs', [], dir)).entries.find(e => e.num === 1);
    eq('an impossible ledger date falls back to the evaluation date', entry?.appDateSource, 'evaluation-date-fallback');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

{
  const line = (date, from, to) => `1\t${date}\t${from}\t${to}\tweb\t\n`;
  const day = (...lines) => statusLogAppliedDates(lines.join('')).get(1);
  const sent = line('2026-02-03', 'Evaluated', 'Applied');
  eq('a no that was a mistake keeps the day it was sent', day(sent, line('2026-02-20', 'Applied', 'Rejected'), line('2026-02-21', 'Rejected', 'Applied')), '2026-02-03');
  eq('an application sent once more months after a no counts from then', day(sent, line('2026-02-20', 'Applied', 'Rejected'), line('2026-08-21', 'Rejected', 'Applied')), '2026-08-21');
  eq('one they had set aside before it was sent counts from the day it goes out', day(line('2026-02-01', 'Evaluated', 'Discarded'), line('2026-02-05', 'Discarded', 'Applied')), '2026-02-05');
  eq('a wrong status put right keeps the day it was sent', day(sent, line('2026-02-11', 'Applied', 'Interview'), line('2026-02-11', 'Interview', 'Applied')), '2026-02-03');
  eq('sent on a later day after all counts from that day', day(sent, line('2026-02-05', 'Applied', 'Evaluated'), line('2026-02-09', 'Evaluated', 'Applied')), '2026-02-09');
  eq('with no other day known, the day it was put back still counts', day(line('2026-02-11', 'Interview', 'Applied')), '2026-02-11');
}
