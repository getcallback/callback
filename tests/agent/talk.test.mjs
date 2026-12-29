import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { told, takeBack } from '../../agent/questions.mjs';
import { answerTalk, asFact, askInTalk, checkPlan, planTalk, settleLines, startLines, startTalk, viewTalk, writeLines } from '../../agent/talk.mjs';
import { theirWords } from '../../agent/told.mjs';
import { listWork } from '../../agent/work.mjs';

// Nothing here may reach the real Claude: with no PATH a call fails at once.
process.env.PATH = '';

const LINE = '- Built the order screens in React';
const CV = `# CV -- Mira Example\n\n## Work Experience\n\n### Northwind -- Pune\n\n**Engineer**\n2024 - Now\n\n${LINE}\n- Moved the reports to Python\n\n## Projects\n\n- **Kite** (Open Source) -- A small thing\n`;
const JOB = 'Northwind -- Pune | Engineer';
const HOW_MANY = { ask: 'How many people use the order screens?', work: JOB, line: LINE, kind: 'size' };
const BEFORE = { ask: 'How long did the reports take before, and how long now?', work: JOB, line: '- Moved the reports to Python', kind: 'changed' };
const WHO = { ask: 'Who uses Kite?', work: 'Kite', line: '- **Kite** (Open Source) -- A small thing', kind: 'who' };

function home(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'callback-talk-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, 'data'));
  writeFileSync(path.join(root, 'cv.md'), CV);
  return root;
}
const digest = (root) => { const file = path.join(root, 'article-digest.md'); return existsSync(file) ? readFileSync(file, 'utf8') : ''; };
const states = (root) => viewTalk(root).questions.map(({ ask, state }) => [ask, state]);
const id = (root, ask) => viewTalk(root).questions.find((one) => one.ask === ask).id;
const heard = (known = [], more = null) => async () => ({ known, follow_up: more });

test('an answer settles what it says in passing, and one unclear answer gets one more question, right after it', async (t) => {
  const root = home(t);
  askInTalk([HOW_MANY, BEFORE, WHO], root);
  assert.deepEqual(viewTalk(root).questions.map(({ quote, state }) => [quote, state]), [['Built the order screens in React', 'open'], ['Moved the reports to Python', 'open'], ['Kite: A small thing', 'open']]);
  let prompt;
  await answerTalk(id(root, HOW_MANY.ask), { words: 'A lot more than before, and Kite is only for me' }, root, { ask: async (call) => { prompt = call.prompt; return { known: [2], follow_up: 'How many people used it before, and how many now?' }; } });
  assert.match(prompt, /<coming>\n1\. .*reports take before[^\n]*\n2\. Kite, .*: Who uses Kite\?/);
  assert.deepEqual(states(root), [[HOW_MANY.ask, 'answered'], ['How many people used it before, and how many now?', 'open'], [BEFORE.ask, 'open']]);
  await assert.rejects(answerTalk(id(root, HOW_MANY.ask), { words: 'word '.repeat(4_001) }, root), /I can take 20,000 characters/);
  // Changed: what followed from the first answer goes with it.
  await answerTalk(id(root, HOW_MANY.ask), { words: 'About 40' }, root, { ask: heard() });
  assert.deepEqual(states(root), [[HOW_MANY.ask, 'answered'], [BEFORE.ask, 'open']]);
  assert.match(digest(root), /About 40/);
  assert.doesNotMatch(digest(root), /A lot more than before/);
});

test('an answer keeps the question it was given to, which is no proof by itself', async (t) => {
  const root = home(t);
  askInTalk([{ ...WHO, kind: 'changed' }, HOW_MANY], root);
  await answerTalk(id(root, HOW_MANY.ask), { words: 'About 40' }, root, { ask: heard() });
  assert.match(theirWords(digest(root)), /^- Built the order screens in React: Said by them on [\d-]+: "About 40"$/m); // so a CV may say both in one line
  await answerTalk(id(root, WHO.ask), { words: 'Around 90 thousand on a Monday' }, root, { ask: heard() });
  assert.match(digest(root), /^- Kite: A small thing: Asked "Who uses Kite\?" Said by them on [\d-]+: "Around 90 thousand on a Monday"$/m);
  assert.doesNotMatch(theirWords(digest(root)), /Who uses/);
  assert.match(theirWords(digest(root)), /Around 90 thousand/);
});

test('a question about what they have just told me comes before the ones still open', (t) => {
  const root = home(t);
  askInTalk([HOW_MANY, BEFORE], root);
  askInTalk([{ ask: 'How many people use it?', line: '- A room finder' }, { ask: 'How often?', line: '- A room finder' }], root, { next: true });
  assert.deepEqual(states(root).map(([ask]) => ask), ['How many people use it?', 'How often?', HOW_MANY.ask, BEFORE.ask]);
});

test('"skip" and "I do not remember" keep nothing as a fact, are never asked again, and can still be answered', async (t) => {
  const root = home(t);
  askInTalk([HOW_MANY, BEFORE], root);
  await answerTalk(id(root, HOW_MANY.ask), {}, root);
  await answerTalk(id(root, BEFORE.ask), { words: 'I do not remember' }, root);
  assert.deepEqual(states(root).map(([, state]) => state), ['passed', 'unknown']);
  assert.equal(digest(root), '');
  startLines(root, () => assert.fail('there is nothing to write from'));
  askInTalk([HOW_MANY, BEFORE], root);
  assert.equal(viewTalk(root).questions.length, 2);
  await answerTalk(id(root, HOW_MANY.ask), { words: 'About 40' }, root, { ask: heard() });
  assert.deepEqual(states(root).map(([, state]) => state), ['answered', 'unknown']);
  // It is an answer like any other, under You.
  const kept = told(root).answers.find(({ what }) => what === HOW_MANY.ask);
  await takeBack(kept.id, root);
  assert.doesNotMatch(digest(root), /About 40/);
});

test('without Claude the talk goes on as it was planned, and a late reading leaves the question on the screen alone', async (t) => {
  const root = home(t);
  t.mock.method(console, 'error', () => {});
  askInTalk([HOW_MANY, BEFORE, WHO], root);
  await answerTalk(id(root, HOW_MANY.ask), { words: 'About 40' }, root, { ask: async () => { throw new Error('no Claude'); } });
  assert.deepEqual(states(root).map(([, state]) => state), ['answered', 'open', 'open']);
  let read;
  await answerTalk(id(root, HOW_MANY.ask), { words: 'About 50' }, root, { patienceMs: 5, ask: () => new Promise((resolve) => { read = resolve; }) });
  read({ known: [1, 2], follow_up: 'One more?' });
  await new Promise((resolve) => { setTimeout(resolve, 5); });
  assert.deepEqual(states(root), [[HOW_MANY.ask, 'answered'], [BEFORE.ask, 'open']]);
});

test('what they say to me alone is no fact for a CV', () => {
  for (const [said, fact] of [['not sure exactly, around 6,000 to 7,000, but i dont know', 'around 6,000 to 7,000'], ['dont remember', ''], ['No idea, never counted', ''], ['I didn’t measure it. It felt quicker', 'It felt quicker'], ['I just did my job. A failed run every month', 'A failed run every month'], ['Cut it from 3 hours to 10 minutes.', 'Cut it from 3 hours to 10 minutes.']]) assert.equal(asFact(said), fact);
});

test('a fact beside a doubt is kept, and so is the only part they did', () => {
  for (const [said, fact] of [['We never measured it but tickets fell by half', 'tickets fell by half'], ['I do not know how to say this but I built the whole pipeline', 'I built the whole pipeline'], ['I just did the deployment, the migration and the alerts', 'I just did the deployment, the migration and the alerts'], ['I only did the backend part.', 'I only did the backend part.'], ['It was small but used every day', 'It was small but used every day']]) assert.equal(asFact(said), fact);
});

test('a question names work that is on the CV, asks one thing, was not asked before, and brings no figure of its own', () => {
  const judge = (more) => checkPlan([{ ...HOW_MANY, ...more }], { works: [JOB, 'Kite'], cv: CV, told: '', asked: ['who uses kite'] });
  assert.equal(judge({}), null);
  assert.match(judge({ work: 'Harbour' }), /not on the list/);
  assert.match(judge({ line: '- Built screens' }), /not a line of the CV/);
  assert.match(judge({ ask: 'Did 300 people use it?' }), /300/);
  assert.match(judge({ ask: 'Tell me more.' }), /not one question/);
});

test('up to three questions about results come before the first CV', async (t) => {
  const root = home(t);
  writeFileSync(path.join(root, 'data/first-meeting.json'), JSON.stringify({ done: new Date().toISOString(), first: null }));
  askInTalk([{ ask: 'What did a wrong order cost?', line: 'Built the order screens', kind: 'changed', quick: true }], root);
  const size = (n) => ({ ...HOW_MANY, best: true, ask: `How big was part ${'abcde'[n]}?` });
  await planTalk(() => {}, root, async () => ({ questions: [WHO, size(0), size(1), size(2), size(3)] }));
  const { questions } = viewTalk(root);
  assert.deepEqual(questions.map(({ ask, quick }) => [ask, quick]), [['What did a wrong order cost?', true], [size(0).ask, true], [size(1).ask, true], [WHO.ask, false], [size(2).ask, false], [size(3).ask, false]]);
  await answerTalk(questions[0].id, { words: 'A day of work' }, root, { ask: heard([], 'How many days a month?') });
  assert.deepEqual(viewTalk(root).questions.map(({ state }) => state), ['answered', 'open', 'open', 'open', 'open', 'open'], 'and a quick one is never followed by another');
});

test('lines wait for their yes or no, and an answer makes a line once', async (t) => {
  const root = home(t);
  let started = 0;
  const start = () => { started += 1; };
  startTalk(root, { start });
  startTalk(root, { start });
  assert.deepEqual([viewTalk(root).planning, listWork(root).length, started], [true, 1, 2]);
  askInTalk([HOW_MANY], root);
  await answerTalk(id(root, HOW_MANY.ask), { words: 'About 40' }, root, { ask: heard() });
  assert.equal(viewTalk(root).writing, false, 'more questions may still come');
  startLines(root, start);
  assert.equal(viewTalk(root).writing, true);
  const lines = listWork(root).find(({ kind }) => kind === 'lines');
  const { at } = told(root).answers.find(({ what }) => what === HOW_MANY.ask).answer;
  writeFileSync(path.join(root, 'data/work', `${lines.id}.json`), JSON.stringify({ ...lines, status: 'done', result: { lines: [{ entry: '- x' }], from: [{ id: id(root, HOW_MANY.ask), at }] } }));
  assert.equal(viewTalk(root).lines.length, 1);
  settleLines(root, start);
  assert.deepEqual([viewTalk(root).lines, viewTalk(root).writing], [null, false]);
  assert.equal(states(root)[0][1], 'answered', 'what they told me stays');
});

test('what they said outside the talk makes lines for their CV too, once', async (t) => {
  const root = home(t);
  const asked = (kind, value, words = '', more = {}) => ({ q: { kind, id: `${kind}:${value}`, what: 'What have you done with this?', quote: 'Own one feature from start to end', choices: [], to: {}, ...more }, answer: { value, say: value, words, at: '2026-12-01T10:00:00.000Z' } });
  const all = [asked('proof', 'The search page took 9 seconds to load, and 2 after I rewrote it'), asked('result', 'yes', 'Pickers stopped calling us', { quote: 'Built the order screens in React' }), asked('skill', 'no'), asked('met', 'I like Java more')];
  writeFileSync(path.join(root, 'data/questions.json'), JSON.stringify(Object.fromEntries(all.map((one) => [one.q.id, one]))));
  let prompt;
  const { from } = await writeLines(() => {}, root, async (call) => { prompt = call.prompt; return { entries: [] }; });
  assert.match(prompt, /1\. I asked: Own one feature[^\n]*\nThey answered: The search page took 9 seconds/);
  assert.match(prompt, /The line on the CV: Built the order screens in React\nI asked: [^\n]*\nThey answered: Pickers stopped calling us/);
  assert.doesNotMatch(prompt, /Java more|They answered: (?:yes|no)\b/);
  assert.equal(from.length, 2);
  assert.deepEqual((await writeLines(() => {}, root, () => assert.fail('nothing is left to write'))).lines, []);
});

test('what they say while I choose the questions is not asked again', async (t) => {
  const root = home(t);
  writeFileSync(path.join(root, 'data/first-meeting.json'), JSON.stringify({ done: new Date().toISOString(), first: null }));
  t.mock.method(console, 'error', () => {});
  const quick = { ask: 'What did a wrong order cost?', line: LINE, kind: 'changed', quick: true };
  /** They answer the first question while the others are chosen. `reads`: how I hear that answer, with the new ones to come. */
  const planned = async (reads) => {
    askInTalk([quick], root);
    await planTalk(() => {}, root, async (call) => {
      if (!('questions' in call.schema.properties)) return reads(call);
      await answerTalk(id(root, quick.ask), { words: 'A day of work, and 40 people use the screens' }, root, { ask: heard() });
      return { questions: [{ ...HOW_MANY, best: true }, { ...BEFORE, best: true }] };
    });
    return states(root).map(([ask]) => ask);
  };
  let prompt;
  assert.deepEqual(await planned(async (call) => { prompt = call.prompt; return { known: [1], follow_up: null }; }), [quick.ask, BEFORE.ask]);
  assert.match(prompt, /40 people use the screens[\s\S]*<coming>\n1\. [^\n]*How many people use the order screens\?\n2\. /);
  rmSync(path.join(root, 'data/questions.json'));
  assert.deepEqual(await planned(async () => { throw new Error('no Claude'); }), [quick.ask, HOW_MANY.ask, BEFORE.ask], 'without Claude nothing is left out');
});
