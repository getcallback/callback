/**
 * The talk about their work: about ten minutes, one question at a time, spoken or typed. Claude chooses the questions once, from what the CV and everything they told me leave open.
 * Each one is an entry of data/questions.json with its place in the talk (`turn`), so a closed lid loses nothing. The first three, about their strongest work, are asked while I look
 * for the first job (`quick`). What they said becomes lines for the CV, and none of them goes on it before they say yes.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { localToday } from '../engine/lib/local-today.mjs';
import { getCallbackRoot } from '../engine/path-resolver.mjs';
import { askClaude } from './claude.mjs';
import { plain } from './cv-text.mjs';
import { firstCv, DOUBTS_SELF, proposeFromAnswers, readGaps, rolesOf } from './grow.mjs';
import { flat, inventedNumber } from './grounding.mjs';
import { readJson, readText } from './kits.mjs';
import { answerQuestion, changeAsked, isOpen, loadAsked, slug, takeBack } from './questions.mjs';
import { addFound, loadFound } from './found.mjs';
import { loadStories } from './interview.mjs';
import { list, shape } from './schema.mjs';
import { everythingTold } from './told.mjs';
import { addWork, listWork, removeWork, startWorker, workId } from './work.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const text = { type: 'string' };
const maybe = { type: ['string', 'null'] };

/** A longer talk is one nobody finishes. */
const MOST = 8;
/** Before the first CV. More than this and it is a form. */
const QUICK = 3;
/** Questions about an answer of theirs, in one talk. */
const MORE = 3;
/** Someone who has just spoken waits this long for the next question, and no longer. */
const PATIENCE_MS = 7_000;
const SUBJECT = 'your work';

export const KINDS = ['who', 'part', 'changed', 'size', 'proof', 'story'];
const inTalk = (state) => Object.values(state).filter(({ turn }) => turn).sort((a, b) => a.turn - b.turn);

/** A line of the CV as somebody reads it: "Kite: A small thing". */
const asRead = (line) => plain(line).replace(/^[-*•]\s+/, '').replace(/(?: \([^)]*\))? -- /, ': ');

/** One entry of the talk. An answer is kept with the line of their CV it is about, so that a CV may say both in one sentence. Not who used it and what their part was: a line with an answer is not asked for its result any more. */
const entryFor = ({ ask, work = null, line: exact = null, kind = null, quick = false }, line = exact && asRead(exact)) => ({
  q: { kind: 'talk', id: `talk:${slug(ask)}`, by: null, company: '', href: '/you/talk', what: ask, ...(line && { quote: line }), work, why: 'I asked in our talk about your work.', choices: [{ value: 'none', say: 'I do not know' }], words: { label: 'Your answer', type: 'text' }, otherwise: 'I leave it out.', done: 'It is in your history, and I use it whenever I write for you.', to: { ask, line: /^(?:who|part)$/.test(kind) ? null : line } },
  ...(quick && { quick: true }),
});

/** Put questions at the end of the talk, or in front of what is still open when they come of what they have just told me (`next`). One that was asked before is not asked again. */
export const askInTalk = (questions, root = getCallbackRoot(), { next = false } = {}) => changeAsked(root, (state) => {
  const all = inTalk(state);
  // The quick ones and what I choose while they answer those are one talk.
  const last = all.filter(({ round }) => round === all.at(-1).round);
  const round = last.some(isOpen) || (last.length && last.every(({ quick }) => quick)) ? last[0].round : (last[0]?.round ?? 0) + 1;
  const before = next && all.find(isOpen)?.turn;
  const step = before ? 1 / (questions.length + 1) : 1;
  let turn = before ? before - 1 : Math.floor(all.at(-1)?.turn ?? 0);
  for (const question of questions) {
    const entry = entryFor(question);
    if (!state[entry.q.id]?.answer && !state[entry.q.id]?.turn) state[entry.q.id] = { ...entry, turn: turn += step, round };
  }
});

const PLAN_SCHEMA = shape({ questions: list(MOST, shape({ work: maybe, line: maybe, kind: { enum: KINDS }, ask: text, best: { type: 'boolean' } })) });
const bare = (line) => flat(line).replace(/^- /, '');

/** What is wrong with these questions, or null. */
export function checkPlan(questions, { works, cv, told, asked }) {
  const lines = new Set(cv.split('\n').map(bare));
  const wrong = questions.map(({ work, line, ask }) => (work && !works.includes(work) ? `"${work}" is not on the list of jobs and projects. Copy one exactly, or use null.`
    : line && !lines.has(bare(line)) ? `"${line}" is not a line of the CV. Copy it exactly, or use null.`
      : asked.includes(flat(ask)) ? `"${ask}" was asked before. Leave it out.`
        : (ask.match(/\?/g) ?? []).length !== 1 && !/\?[^?]*\?$/.test(ask) ? `"${ask}" is not one question.` : null)).find(Boolean);
  return wrong ?? inventedNumber(Object.fromEntries(questions.map(({ ask }) => [`"${ask}"`, ask])), `${cv}\n${told}`);
}

/** Read what is known and choose what to ask. The questions about one job stand together, whatever order they came in. */
export async function planTalk(step = () => {}, root = getCallbackRoot(), ask = askClaude) {
  step('Reading your CV for what it does not say');
  const cv = readText(path.join(root, 'cv.md'));
  const works = [...rolesOf(cv), ...(firstCv(cv)?.projects ?? []).map(({ name }) => plain(name))];
  const told = everythingTold(root);
  const before = Object.values(loadAsked(root)).filter(({ q }) => /^(result|talk|skill|study|proof)$/.test(q?.kind)).map(({ q }) => [q.quote, q.what].filter(Boolean).join(' '));
  const heard = new Set(inTalk(loadAsked(root)).map(({ answer }) => answer?.at));
  const { questions } = await ask({
    task: 'message', schema: PLAN_SCHEMA, exact: ['work', 'line'], system: readFileSync(path.join(HERE, 'prompts', 'talk-plan.md'), 'utf8'),
    prompt: `Jobs and projects on the CV:\n${works.map((name) => `- ${name}`).join('\n') || '- none'}\n\n<cv>\n${cv}\n</cv>\n\n<told>\n${told}\n</told>\n\n<asked>\n${before.map((one) => `- ${one}`).join('\n')}\n</asked>\n\n<stories>\n${loadStories(root).map(({ theme, title }) => `- ${theme}: ${title}`).join('\n')}\n</stories>\n\n<jobs_ask_for>${readGaps(root, 5).gaps.map(({ skill }) => skill).join(', ')}</jobs_ask_for>`,
    check: (made) => checkPlan(made.questions, { works, cv, told, asked: Object.values(loadAsked(root)).map(({ q }) => flat(q?.what ?? '')) }),
  });
  // They answer the first ones while I choose the others, so what they said meanwhile may settle one of these.
  const since = inTalk(loadAsked(root)).filter((entry) => heardOf(entry) && !heard.has(entry.answer.at));
  const settled = (await Promise.all(since.map(({ q }) => listen(q.id, root, ask, questions.map((one) => entryFor(one))).then(({ known }) => known, (err) => { console.error(new Date().toISOString(), 'talk', err); return []; })))).flat();
  const together = [...Map.groupBy(questions.filter((_, i) => !settled.includes(i + 1)), ({ work }) => work).values()].flat();
  // The best ones are asked while they wait for the first job. Once that is over, all of them are the talk.
  const first = quickNow(root) ? together.filter(({ best }) => best).slice(0, QUICK - inTalk(loadAsked(root)).filter(({ quick }) => quick).length) : [];
  askInTalk([...first.map((one) => ({ ...one, quick: true })), ...together.filter((one) => !first.includes(one))], root);
}

/** The first meeting is over and its first job is not here yet. */
const quickNow = (root) => { const met = readJson(path.join(root, 'data', 'first-meeting.json')); return Boolean(met?.done && !met.first); };

/** Have the questions chosen, by the worker. */
export const queuePlan = (root = getCallbackRoot()) => addWork({ kind: 'talk', subject: SUBJECT, input: { auto: true, pressed: true } }, root);

/** They are here for the talk. */
export function startTalk(root = getCallbackRoot(), { again = false, start = startWorker } = {}) {
  const plan = listWork(root).find(({ id }) => id === workId('talk', SUBJECT));
  if (again ? !inTalk(loadAsked(root)).some(isOpen) : !plan || plan.status === 'failed') queuePlan(root);
  if (viewTalk(root).planning) start(root); // also when the one that had it is gone
  finishTalk(root, start);
}

const READ_SCHEMA = shape({ known: list(MOST + QUICK, { type: 'integer' }), follow_up: maybe });

const FOR_ME = /^\W*(?:(?:but|and|so)\b[\s,]*)?i (?:just|only) (?:did|do) (?:what\b|(?:my (?:job|work|part|bit|duty|best)|the (?:job|work|usual))\W*$)|\bno idea\b|\b(?:never|not|n['’]?t) (?:really )?(?:count|measur)/i;
/** What they said, without what is for me alone: "not sure exactly, around 6,000 to 7,000" is "around 6,000 to 7,000", and "I do not remember" is nothing. What follows a "but" is a fact of its own: "we never measured it but tickets fell by half". */
export const asFact = (words) => words.split(/(?<=[,.;])\s+|\s+(?=but\b)/i).filter((part) => !(DOUBTS_SELF.test(part) || FOR_ME.test(part)) || /\d/.test(part)).join(' ').replace(/^but\b[\s,]*|[\s,;]+$/gi, '');

/** What they said to a question. Empty when they do not know, or have not been asked. */
const heardOf = ({ answer }) => (!answer || answer.value === 'none' ? '' : answer.words || answer.value);

/** Which of the questions to come this answer has settled already, and one more about it when it needs one. */
async function listen(id, root, ask, coming = inTalk(loadAsked(root)).filter(isOpen)) {
  const state = loadAsked(root);
  const { q, answer } = state[id];
  const words = answer.value;
  const before = inTalk(state).filter((entry) => entry !== state[id] && heardOf(entry)).map((entry) => `- ${entry.q.what} ${heardOf(entry)}`);
  return { coming, at: answer.at, ...await ask({
    task: 'talk_answer', schema: READ_SCHEMA, system: readFileSync(path.join(HERE, 'prompts', 'talk-read.md'), 'utf8'), retries: 1,
    prompt: `<work>${q.work ?? ''}</work>\n${q.quote ? `<cv_line>${q.quote}</cv_line>\n` : ''}<question>${q.what}</question>\n<answer>\n${words}\n</answer>\n\n<said_before>\n${before.join('\n')}\n</said_before>\n\n<coming>\n${coming.map((entry, i) => `${i + 1}. ${[entry.q.work, entry.q.quote && `the line "${entry.q.quote}"`].filter(Boolean).join(', ')}: ${entry.q.what}`).join('\n')}\n</coming>`,
    check: ({ follow_up: more }) => more && inventedNumber({ follow_up: more }, `${words}\n${q.quote ?? ''}\n${q.what}`),
  }) };
}

/** Keep an answer before anything is done with it. No words is "skip", which is never asked again. Then I read it, so that the next question is not about something they have just said. Without Claude the talk goes on as planned. */
export async function answerTalk(id, { words = '' } = {}, root = getCallbackRoot(), { ask = askClaude, patienceMs = PATIENCE_MS } = {}) {
  const entry = loadAsked(root)[id];
  if (!entry?.turn) throw new Error('That question is no longer open.');
  const said = asFact(words.replace(/\s+/g, ' ').trim());
  if (words.trim()) await answerQuestion(id, { value: said ? 'typed' : 'none', words: said }, root);
  else await takeBack(id, root);
  changeAsked(root, (state) => {
    const { used, passed, known, ...rest } = state[id];
    state[id] = { shown: localToday(), ...rest, ...(!rest.answer && { passed: localToday() }) };
    // What followed from another answer goes with it.
    for (const [other, { follows, answer }] of Object.entries(state)) if (follows === id && !answer) delete state[other];
  });
  removeWork(workId('lines', SUBJECT), root); // lines from the answer before this one
  if (!said) return;
  let late = false;
  const reading = listen(id, root, ask).then(({ coming, at: heard, known, follow_up: more }) => changeAsked(root, (state) => {
    if (state[id]?.answer?.at !== heard) return; // they have changed it since
    // What they have on the screen by now stays there.
    for (const n of known) { const at = state[coming[n - 1]?.q.id]; if (at && isOpen(at) && !(late && at === inTalk(state).find(isOpen))) at.known = true; }
    if (late || !more || entry.quick || entry.follows || inTalk(state).filter(({ follows, round }) => follows && round === entry.round).length >= MORE) return;
    const next = entryFor({ ask: more, work: entry.q.work });
    if (!state[next.q.id]) state[next.q.id] = { ...next, follows: id, turn: entry.turn + 0.5, round: entry.round };
  })).catch((err) => console.error(new Date().toISOString(), 'talk', err));
  let timer;
  await Promise.race([reading, new Promise((resolve) => { timer = setTimeout(() => { late = true; resolve(); }, patienceMs); })]);
  clearTimeout(timer);
}

/** Questions about their work that they answer outside the talk: beside a need, a doubt, a skill or a line of their CV. */
const ELSEWHERE = /^(?:proof|result|study|skill)$/;
/** What they told me, wherever they said it, that no line was proposed from yet. */
const toWrite = (state) => [...inTalk(state), ...Object.values(state).filter(({ q, turn, answer }) => !turn && ELSEWHERE.test(q?.kind) && answer?.value !== 'no')].filter((entry) => heardOf(entry) && !entry.used);

export function startLines(root = getCallbackRoot(), start = startWorker) {
  if (!toWrite(loadAsked(root)).length || listWork(root).some(({ id, status }) => id === workId('lines', SUBJECT) && status === 'done')) return;
  addWork({ kind: 'lines', subject: SUBJECT }, root);
  start(root);
}

/** Nothing is left to ask, so what they said becomes lines by itself. */
export function finishTalk(root = getCallbackRoot(), start = startWorker) {
  const { planning, questions } = viewTalk(root);
  if (!planning && !questions.some(({ state }) => state === 'open')) startLines(root, start);
}

/** One they have changed meanwhile is a new answer, and still makes a line. */
const markUsed = (from, root) => changeAsked(root, (state) => { for (const { id, at } of from) if (state[id]?.answer?.at === at) state[id].used = true; });

/** The lines wait with the work that wrote them, until they have said yes or no. `from`: the answers they come from. */
export async function writeLines(step = () => {}, root = getCallbackRoot(), ask = askClaude) {
  const told = toWrite(loadAsked(root));
  if (!told.length) return { lines: [], from: [] };
  step('Writing lines for your CV from what you told me');
  // Beside a proof stands what an employer asked for, and no line of theirs.
  const answers = told.map(({ q, answer }) => ({ question: q.kind === 'proof' ? `${q.quote} ${q.what}` : q.what, work: q.work, line: q.kind === 'proof' ? null : q.quote ?? null, answer: heardOf({ answer }) }));
  const { entries, stories = [] } = await proposeFromAnswers(answers, root, ask);
  const from = told.map(({ q, answer }) => ({ id: q.id, at: answer.at }));
  addFound({ stories }, root); // they wait with everything else for an interview, under Your work
  if (!entries.length) markUsed(from, root); // no line waits for a yes
  return { lines: entries, stories: stories.length, from };
}

/** They have said yes or no to the lines. Their answers stay in their history, and are not offered as lines again. */
export function settleLines(root = getCallbackRoot(), start = startWorker) {
  const id = workId('lines', SUBJECT);
  markUsed(listWork(root).find((item) => item.id === id && item.status === 'done')?.result?.from ?? [], root);
  removeWork(id, root);
  finishTalk(root, start); // what they said while I was writing
}

const show = ({ q, answer, passed, follows, quick }) => ({ id: q.id, quick: Boolean(quick), ask: q.what, quote: q.quote ?? null, follows: Boolean(follows), known: false, state: answer ? (answer.value === 'none' ? 'unknown' : 'answered') : passed ? 'passed' : 'open', said: heardOf({ answer }) });
const busy = (item) => /^(queued|running)$/.test(item?.status);

/** Where the talk is. Nothing here is kept: it is worked out from the answers and from the work under way. */
export function viewTalk(root = getCallbackRoot()) {
  const state = loadAsked(root);
  const all = inTalk(state).filter(({ known }) => !known);
  const [plan, lines] = ['talk', 'lines'].map((kind) => listWork(root).find(({ id }) => id === workId(kind, SUBJECT)));
  const round = (all.find(isOpen) ?? all.at(-1))?.round;
  const stopped = [plan, lines].find((item) => /^(waiting|failed)$/.test(item?.status));
  return {
    questions: all.filter((entry) => entry.round === round).map(show),
    planning: busy(plan), writing: busy(lines), lines: lines?.status === 'done' ? lines.result.lines : null, stories: loadFound(root).stories.length,
    problem: stopped ? { limit: stopped.status === 'waiting', final: Boolean(stopped.final), message: stopped.error, plan: stopped === plan } : null,
  };
}
