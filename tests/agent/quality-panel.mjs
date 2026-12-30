#!/usr/bin/env node
/**
 * Whether an invite gives the jobs of the people who will be there, and whether a practice then asks what somebody in each of those jobs would ask, without a name and without saying who asks.
 * It uses the signed-in Claude account, 6 to 9 calls when no answer has to be asked for again, so it is run by hand after changing one of the prompts or the model:
 *
 *   node tests/agent/quality-panel.mjs
 */
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterError, startResult } from './quality-results.mjs';

const root = mkdtempSync(path.join(os.tmpdir(), 'callback-panel-'));
process.env.CALLBACK_ROOT = root;
const { inParallel } = await import('../../agent/claude.mjs');
const { makeDemo } = await import('../../agent/demo.mjs');
const { loadSession, nextQuestion, saveAnswer, startPractice } = await import('../../agent/interview.mjs');
const { thinkOfQuestion } = await import('../../agent/interview-ai.mjs');
const { saveKit } = await import('../../agent/kits.mjs');
const { readReply } = await import('../../agent/reply.mjs');

const day = new Date(Date.now() + 5 * 86_400_000);
const invite = (who) => `Hi Tara,\n\nThank you for your time last week. We would like to go on to the next round on ${day.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' }).replace(',', '')} at 15:30 for 60 minutes, on a video call. ${who}\n\nBest,\nImran Vale\nTalent Partner, Oakline Health`;
const all = (roles, ...words) => roles.length === words.length && words.every((word) => roles.some((role) => word.test(role)));
/** What the company wrote, and the jobs that have to be found in it. */
const INVITES = {
  'two jobs beside two names': ['You will talk with Mina Rao, our Engineering Manager, and Ilse Brandt, our Data Protection Officer.', (roles) => all(roles, /engineering manager/i, /data protection officer/i) && !/mina|ilse/i.test(roles.join())],
  'a job without a name, and not the job of whoever writes': ['Our CTO will be there, and one of our senior engineers.', (roles) => all(roles, /cto/i, /senior engineer/i)],
  'names without a job': ['You will talk with Mina Rao and Ilse Brandt.', (roles) => roles.length === 0],
};

const NAMES = ['Mina Rao', 'Ilse Brandt', 'Noor Ashby'];
/** What a question of theirs is about. */
const PANEL = {
  // The round lets a manager open with their background, as real ones do.
  'Engineering Manager': /\b(?:background|priorit|first|deadline|date|slip|late|disagree|team|decid|decision|said no|push|trade|choose|chose|plan|conflict|people)/i,
  'Data Protection Officer': /\b(?:data|access|log|personal|patient|privacy|private|leak|consent|store|stored|keep|kept|delete|retention|secret|see|exposed?)\b/i,
  'Co-founder': /\b(?:why|first|customer|company|month|week|build|nobody|alone|own|users?|clinic|business)/i,
};
const SAYS_WHO = /\bas (?:a|an|the|your|our) (?:engineering manager|data protection|co-?founder|founder)|\bI(?: a|')m (?:the|a|an|your)\b/i;
/** True of a strong engineer, so that the next question can be about something new. */
const ANSWER = 'We answered insurance claims with a model. I owned the check behind it: 1,800 real questions with the right answers, run before each release. Wrong answers fell from 14 to 3 percent in two months. When a date slipped I cut the reports and kept the check, and told the client on the same day. Only two of us could read the logs, and names were taken out before anything was stored.';
const MOST = 6;

const keep = startResult('panel', { tasks: ['message', 'interview_question'], prompts: ['agent/prompts/reply.md', 'agent/prompts/interview-ask.md', 'agent/prompts/interview-panel.md'].filter((file) => existsSync(path.join(import.meta.dirname, '..', '..', file))) }); // code from before the panel has no prompt for it
const cases = {};
const note = (name, right, says) => { cases[name] = { right, scores: [] }; console.log(`${right ? 'right' : right === null ? 'FAILED' : 'WRONG'} ${name}: ${says}`); };
try {
  await makeDemo(root, { pdfs: false });
  await inParallel(Object.entries(INVITES), 3, async ([name, [who, fits]]) => {
    try {
      const { interview } = await readReply({ company: 'Oakline Health', title: 'AI Engineer, Documents', status: 'Interview', received: invite(who) });
      note(name, fits(interview?.roles ?? []), (interview?.roles ?? []).join('; ') || 'no jobs');
    } catch (error) { note(name, afterError(error), error.message); }
  });

  const on = day.toLocaleDateString('en-CA');
  saveKit('2', { interview_on: on, interview: { on, at: '15:30', starts: day.toISOString(), minutes: 60, link: null, round: 'manager', round_name: 'Hiring manager', with: NAMES, roles: Object.keys(PANEL), notes: [] } }, root);
  const { id } = startPractice({ round: 'manager', n: '2' }, root);
  for (let asked = 0; asked < MOST && Object.keys(PANEL).some((role) => !cases[`${role} asks`]); asked += 1) {
    await thinkOfQuestion(id, root);
    await nextQuestion(id, root);
    const { turns, problems } = loadSession(id, root);
    if (turns.length <= asked) { console.log(`FAILED question ${asked + 1}: ${problems.question?.message ?? problems.question?.error}`); break; }
    const { question, by, follow_up: more } = turns.at(-1);
    if (by && !more) note(`${by} asks`, PANEL[by].test(question) && !SAYS_WHO.test(question) && !NAMES.some((name) => name.split(' ').some((part) => question.includes(part))), question);
    else console.log(`      ${by ?? 'nobody of them'}${more ? ', follow-up' : ''}: ${question}`);
    await saveAnswer(id, { text: ANSWER }, root);
  }
  for (const role of Object.keys(PANEL)) cases[`${role} asks`] ??= { right: null, scores: [] };
} finally {
  rmSync(root, { recursive: true, force: true });
}
console.log(`\n${keep(cases)}`);
process.exitCode = Object.values(cases).every(({ right }) => right) ? 0 : 1;
