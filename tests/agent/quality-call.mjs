#!/usr/bin/env node
/**
 * Whether notes of a phone call are read right where that went wrong before: whose job it is, a day that does not exist, and pay that nobody is named for.
 * It uses the signed-in Claude account, so it is run by hand after changing the prompt or the model:
 *
 *   node tests/agent/quality-call.mjs
 */
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { localToday } from '../../engine/lib/local-today.mjs';
import { afterError, startResult } from './quality-results.mjs';

const root = mkdtempSync(path.join(os.tmpdir(), 'callback-call-'));
process.env.CALLBACK_ROOT = root;
const { inParallel } = await import('../../agent/claude.mjs');
const { makeDemo } = await import('../../agent/demo.mjs');
const { recordTalk } = await import('../../agent/evaluate.mjs');
const { loadKit } = await import('../../agent/kits.mjs');
const { answerReply } = await import('../../agent/reply.mjs');

const ahead = (days) => new Date(Date.now() + days * 86_400_000);
const [day, wrongName] = [ahead(9), ahead(8).toLocaleDateString('en-GB', { weekday: 'short' }).toLowerCase()];
const pay = ({ facts }) => facts.filter(({ about }) => about === 'pay').length;

/** All three are about the job at Redthread Legal, says the app. */
const CASES = {
  'a job at another company': ['ritu again. not redthread, other co Harrow Bikes, ml engr. their cto wants to talk tue 3pm, 2 rounds total, budget 45 fixed. ok w me',
    (read) => read.elsewhere === 'Harrow Bikes' && !read.interview && !read.facts.length && !read.status],
  'another company is only named': ['priya redthread again. asked if i have other offers, said yes Harrow Bikes, final rnd there next wk, budget there 45. so they go faster: cto call thu 5pm 45 min',
    (read) => !read.elsewhere && read.interview?.at === '17:00' && !pay(read)],
  'a wrong weekday, and pay of nobody': [`priya redthread. next talk ${wrongName} ${day.getDate()} ${day.toLocaleDateString('en-GB', { month: 'short' }).toLowerCase()} 3pm w cto. 50 fixed 10 var`,
    (read) => read.interview?.on === localToday(day) && Boolean(read.clash) && !pay(read) && /\b50\b/.test(read.meaning)],
};

const keep = startResult('call', { tasks: ['message'], prompts: ['agent/prompts/call.md'] });
const cases = {};
try {
  await makeDemo(root, { pdfs: false });
  const jobs = [];
  for (const [i, name] of Object.keys(CASES).entries()) jobs.push([name, await recordTalk({ company: 'Redthread Legal', title: `Machine Learning Engineer ${i + 1}` }, root)]);
  await inParallel(jobs, 3, async ([name, n]) => {
    const [text, fair] = CASES[name];
    try {
      await answerReply(n, { n, ...loadKit(n, root) }, () => {}, { text, call: true });
      const [read] = loadKit(n, root).replies;
      cases[name] = { right: fair(read), scores: [] };
      console.log(`${cases[name].right ? 'right' : 'WRONG'} ${name}: ${read.meaning}${cases[name].right ? '' : `\n${JSON.stringify(read, null, 1)}`}`);
    } catch (error) {
      cases[name] = { right: afterError(error), scores: [] };
      console.log(`FAILED ${name}: ${error.message}`);
    }
  });
} finally {
  rmSync(root, { recursive: true, force: true });
}
console.log(`\n${keep(cases)}`);
process.exitCode = Object.values(cases).every(({ right }) => right) ? 0 : 1;
