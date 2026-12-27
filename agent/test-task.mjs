/** A test or take-home: its deadline in the engine's own log, and a plan for the hours that are left. */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openTakeHomes, parseAssessments, resolveTimeZone } from '../engine/assessment-log.mjs';
import { localToday } from '../engine/lib/local-today.mjs';
import { getCallbackRoot, getProfilePath } from '../engine/path-resolver.mjs';
import { briefOf } from '../web/src/lib/their-task.mjs';
import { askClaude } from './claude.mjs';
import { whoHires } from './companies.mjs';
import { run } from './evaluate.mjs';
import { inventedNumber, plainPauses, problems, within } from './grounding.mjs';
import { loadKit, readText, saveKit, writeWhole } from './kits.mjs';
import { knownOf, theirWords } from './told.mjs';
import { list, shape } from './schema.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const log = (root, ...args) => run(process.execPath, [path.join(HERE, '..', 'engine/assessment-log.mjs'), ...args], { cwd: root, env: { ...process.env, CALLBACK_ROOT: root } });

/** The tests not sent in yet, by report number, each with the hours left. */
export function openTests(root = getCallbackRoot(), now = new Date()) {
  const { rows } = parseAssessments(readText(path.join(root, 'data', 'assessments.tsv')));
  return new Map(openTakeHomes(rows, { tz: resolveTimeZone(undefined, getProfilePath(root)).tz, now }).reverse().map((test) => [String(Number(test.reportNum)), test]));
}

/** @param {{ what: string, hand_in: string | null, on: string | null, at: string | null, starts: string | null }} test */
export async function addTest(n, test, root = getCallbackRoot()) {
  const { company, test: before } = loadKit(n, root);
  const same = test.what.replace(/\s+/g, ' ').trim().slice(0, 160);
  // The log knows a test by its words, so a second one in the same words would count as sent in already.
  const wentIn = parseAssessments(readText(path.join(root, 'data', 'assessments.tsv'))).rows.some((row) => row.submittedAt && Number(row.reportNum) === Number(n) && row.subject.toLowerCase().startsWith(same.toLowerCase()));
  const subject = (before && !before.sent && before.subject) || (wentIn ? `${same} (${localToday()})` : same);
  await log(root, 'add', '--kind', 'take-home', '--company', company, '--platform', 'From the company', '--subject', subject, '--report', String(Number(n)),
    ...(test.starts ? ['--deadline', test.starts] : []), ...(test.hand_in ? ['--deliverable', test.hand_in] : []));
  return saveKit(n, { test: { ...test, subject, plan: null, sent: null } }, root);
}

/** Take the last line about this test that `is` picks out of the log. */
function takeLine(n, root, is) {
  const file = path.join(root, 'data', 'assessments.tsv');
  const lines = readText(file).split('\n');
  const last = lines.findLastIndex((line) => { const [row] = parseAssessments(line).rows; return row && is(row) && Number(row.reportNum) === Number(n); });
  if (last !== -1) writeWhole(file, lines.toSpliced(last, 1).join('\n'));
}

/** It was no test after all, or not this one. */
export const dropTest = (n, root) => takeLine(n, root, (row) => !row.submittedAt);

/** They sent it in. */
export async function sentTest(n, root = getCallbackRoot()) {
  const { company, test } = loadKit(n, root) ?? {};
  if (!test) throw new Error('There is no test to send in here.');
  await log(root, 'submit', '--company', company, '--subject', test.subject, '--report', String(Number(n)), '--submitted-at', new Date().toISOString());
  return saveKit(n, (kit) => ({ test: { ...kit.test, sent: new Date().toLocaleDateString('en-CA') } }), root);
}

/** It has not gone in after all. The line that said so comes out of the log, so the deadline and the plan count again. */
export function unsentTest(n, root = getCallbackRoot()) {
  takeLine(n, root, (row) => row.submittedAt);
  return saveKit(n, (kit) => ({ test: { ...kit.test, sent: null } }), root);
}

const text = (description) => ({ type: 'string', description });
const PLAN_SCHEMA = shape({
  win: text('What a strong one looks like to the person marking it, in one or two sentences'),
  steps: { type: 'array', minItems: 2, maxItems: 8, items: shape({ do: text('One piece of work with a clear end, starting with a verb'), minutes: { type: 'integer', minimum: 10, maximum: 240 } }) },
  leave_out: list(4, text('Something people waste time on here')),
  ask_first: list(3, text('A question whose answer changes the work, for the engineer to send before starting')),
  explain: list(4, text('A choice to defend in the notes they hand in')),
});

/** Never more than half of the hours left, and never more than two working days. */
const mostMinutes = (hoursLeft) => Math.round(Math.min(16, Math.max(1, (hoursLeft ?? 32) / 2)) * 60);

export async function planTest({ n, kit, post = '', root = getCallbackRoot(), ask = askClaude }) {
  const hours = openTests(root).get(String(Number(n)))?.hoursLeft ?? null;
  const most = mostMinutes(hours);
  const brief = briefOf(kit);
  const about = knownOf(root);
  const facts = theirWords(about);
  const prompt = `${kit.title} at ${whoHires(kit.company)}. ${hours === null ? 'They gave no deadline.' : `${Math.floor(hours)} hours are left.`} The engineer has ${most} minutes at most for all of it.\n\n${within('their_test', brief)}\n\n<post>\n${post.slice(0, 9000)}\n</post>`;
  const plan = await ask({
    task: 'interview', schema: PLAN_SCHEMA, prompt, system: `${readFileSync(path.join(HERE, 'prompts', 'test-plan.md'), 'utf8')}\n\n<engineer>\n${about}\n</engineer>`,
    check: (made) => problems(
      made.steps.reduce((sum, step) => sum + step.minutes, 0) > most && `the steps add up to more than ${most} minutes. Cut the work, not the minutes.`,
      inventedNumber({ 'the plan': [made.win, ...made.explain].join('\n') }, `${facts} ${prompt}`),
    ),
  });
  return JSON.parse(plainPauses(JSON.stringify(plan)));
}
