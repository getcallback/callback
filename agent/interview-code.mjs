/** Rounds where they write code: what the interviewer returns, and the checks on it. interview-ai.mjs asks, run-code.mjs runs it. */
import { nextPattern } from './rounds.mjs';
import { shape } from './schema.mjs';

const text = { type: 'string' };
const maybe = { type: ['string', 'null'] };
const rating = { type: 'integer', minimum: 1, maximum: 5 };

export const CODE_QUESTION = shape({ question: text, shown: maybe, follow_up: { type: 'boolean' }, tests: text });
export const CODE_FEEDBACK = shape({
  traces: { type: 'array', maxItems: 3, items: shape({ input: text, gives: text, should: text }) },
  works: { enum: ['yes', 'no', 'unfinished', 'no_code'] }, breaks_at: { type: ['integer', 'null'] }, breaks: maybe, cost: maybe, wrong: maybe,
  scores: shape({ solution: rating, cost: rating, edges: rating, explained: rating }), verdict: text, fix: text, adds: text, pattern: maybe, practise: text, solution: maybe,
});

/* When their code can be run: the question comes with tests, and the verdict rests on them. */
const TEST = {
  run: { ...text, description: 'Code in their language that calls theirs and ends with the expression whose value is checked. For SQL: the CREATE TABLE and INSERT statements to run before their query, each on its own line.' },
  expect: { ...maybe, description: 'The right value, as an expression in their language. For SQL: the rows, as a JSON list of lists. Null only for an input too large to work out by hand.' },
};
const CASE = shape({ what: { ...text, description: 'What this input is, in a few plain words, such as "One outage inside another"' }, ...TEST, shown: { type: 'boolean', description: 'True for an example that is on the screen' } });
export const TESTED_QUESTION = shape({ ...CODE_QUESTION.properties, changes_task: { type: 'boolean' }, solution: maybe, cases: { anyOf: [{ type: 'null' }, { type: 'array', minItems: 2, maxItems: 8, items: CASE }] } });
const { traces: _, ...JUDGED } = CODE_FEEDBACK.properties;
export const TESTED_FEEDBACK = shape({ ...JUDGED, breaks_with: { anyOf: [{ type: 'null' }, shape(TEST)] } });

const numbered = (code) => code.split('\n').map((line, i) => `${String(i + 1).padStart(3)}  ${line}`).join('\n');
/** An answer as the interviewer sees it. Code that has not changed since the turn before is only mentioned. */
export function withCode(turn, before) {
  if (!turn.code) return turn.answer;
  const said = turn.answer || '(They said nothing.)';
  if (turn.code.text === before?.code?.text) return `${said}\n(Their code is the same as before.)`;
  const failed = turn.ran && failures(turn.ran);
  return `${said}\n<code language="${turn.code.language}">\n${numbered(turn.code.text)}\n</code>${failed ? `\n(${failed.length ? `When it ran, it failed on: ${failed.map((test) => test.what).join('; ')}.` : 'When it ran, it passed every test.'})` : ''}`;
}

/** What makes this problem fit this person: the language, the level, and the technique to test. */
export function problemRules(round, session, seen) {
  const pattern = round.patterns ? nextPattern(seen, session.level) : null;
  return { pattern, text: [
    `They write in ${session.language ?? 'Python'}. ${round.who}`,
    pattern && `A new problem needs this technique: ${pattern}.`,
    'These are practice questions, so never say or hint that this company asks them.',
  ].filter(Boolean).join('\n') };
}

const TECHNIQUES = /sliding window|two.?pointers?|binary search|dynamic programming|memoi[sz]|\bheap|priority queue|\btrie\b|union.?find|disjoint set|topological|backtrack|breadth.first|depth.first|\b[bd]fs\b|monotonic|hash ?(?:map|table)|prefix sum|greedy|linked list cycle|dijkstra/i;
const KNOWN = /leetcode|hacker ?rank|codility|geeksforgeeks|neetcode/i;

/** `first`: nothing has been asked yet. The rest is the round's own. */
export function checkProblem(data, { patterns, starts, one, first }) {
  const words = data.question.split(/\s+/).length;
  if (words > (data.follow_up ? 60 : 140)) return `the question is ${words} words, too long to say out loud. ${data.follow_up ? 'Use under 45.' : 'Use under 110, and put the details in \`shown\`.'}`;
  if (KNOWN.test(`${data.question} ${data.shown ?? ''}`)) return 'it names a practice site. Write your own problem.';
  if (data.follow_up) return first || !one ? 'this has to be a new problem, not a follow-up.' : null;
  const named = patterns && `${data.question} ${data.shown ?? ''}`.match(TECHNIQUES)?.[0];
  if (named) return `it says "${named}", which gives the technique away. Describe only the situation.`;
  if ((first || patterns) && !data.shown) return '`shown` is empty. Give them what belongs on the shared screen.';
  return starts && first && data.shown.split('\n').length < 8 ? '`shown` must be the code to read, 15 to 40 lines.' : null;
}

const bare = (output) => output.replace(/[\s"'`]/g, '');
const same = (a, b) => bare(a) === bare(b);

/** The verdict has to agree with its own traces: "right" with a wrong output beside it helps nobody. */
export function checkCodeFeedback(data, { code }) {
  const off = data.traces.filter((trace) => !same(trace.gives, trace.should));
  const lines = code ? code.split('\n').length : 0;
  if (!code && data.works !== 'no_code') return '`works` must be "no_code": they sent no code.';
  if (data.works === 'yes' && off.length) return `\`works\` is "yes", but for ${off[0].input} you wrote that it gives ${off[0].gives} and should give ${off[0].should}. Trace it again and change whichever is wrong. If both mean the same, write them the same way.`;
  if (data.works === 'yes' && data.traces.length < 2) return 'trace at least two inputs before saying it is right: the example, and the input most likely to break it.';
  if (data.works === 'no' && !off.length) return '`works` is "no", but no trace shows an output that differs from the right one. Give the input that breaks it, or change `works`.';
  if (data.works === 'no' && !data.breaks) return '`breaks` is empty. Say what happens on the input that breaks it.';
  return data.breaks_at !== null && (data.breaks_at < 1 || data.breaks_at > lines) ? `their code has ${lines} lines, so \`breaks_at\` cannot be ${data.breaks_at}.` : null;
}

const failures = (ran) => ran.filter((test) => !test.ok && !test.skipped);
const NOT_RUN = 'because the ones before it took too much time or memory';
const outcome = (test) => (test.skipped ? `was not run, ${NOT_RUN}` : test.error ? `stops with ${test.error}${test.line ? ` on line ${test.line}` : ''}` : test.stopped ? `was still running after ${test.stopped} seconds, so I stopped it` : `gives ${test.got}${test.mixed ? ', the same in another order' : ''}`);

/** No test fits this question, not even the ones before it. */
export const UNTESTED = Object.freeze({ language: null, solution: null, cases: [] });

/** The tests a turn answers to: its own, or those of the problem it follows up on. */
export function checksFor(turns, index) {
  for (let i = index; i >= 0; i -= 1) {
    if (turns[i].checks) return turns[i].checks;
    if (!turns[i].follow_up && !turns[i].again) break;
  }
  return UNTESTED;
}

const FREE = /\b(?:return|output|result|answer)\w*\b.*\bany order\b|\border (?:of|in) (?:the |your )?(?:result|output|answer)\w*\b.*\b(?:matter|important)\b|[(#/-]\s*(?:in )?any order\b/i;
/** Whether the problem says that what they return may come in any order. The order of ties, or of what goes in, is another thing. */
const anyOrder = (words) => words.split(/[.;\n]/).some((said) => FREE.test(said) && !/\b(?:ties?|tied|equal|with the same|arriv\w+|input|com(?:e|es|ing) in)\b/i.test(said));

/** Keep the tests where the interviewer's solution, when run, gives the answer worked out beside it. `problem` says what to put right. `any_order`: the problem before this one said so. */
export async function proveTests({ question = '', shown, solution, cases }, { language, needed, any_order = false }, run) {
  if (!solution || !cases) return { checks: null, problem: needed ? '`solution` and `cases` are empty. Their code is run, so this question needs both.' : null };
  const free = (any_order || anyOrder(`${question}\n${shown ?? ''}`)) && { any_order: true };
  const ran = await run({ language, code: solution, cases, ...free });
  const kept = cases.filter((_, i) => ran[i].ok);
  const off = cases.map((test, i) => ({ ...test, ...ran[i] })).filter((test) => !test.ok);
  const worst = off.find((test) => test.shown) ?? off[0];
  if (!worst || (!worst.shown && kept.length > 2)) return { checks: { language, solution, cases: kept, ...free }, problem: null };
  return { checks: null, problem: `I ran your \`solution\`. For the test "${worst.what}", which is \`${worst.run}\`, ${worst.broken ?? `it ${outcome(worst)}${worst.expect === null ? '' : `, and you wrote that it should give ${worst.expect}`}`}. Put right whichever is wrong, and the example on the screen too if it has the same mistake.` };
}

/** Their code on every test, as the screen and the interviewer see it. */
export async function runTests(code, { cases, ...checks }, run) {
  const ran = await run({ ...checks, code, cases });
  return cases.map(({ what, run: input, shown }, i) => ({ what, input, shown, ...ran[i] }));
}

/** Why the tests say nothing about their code: it needs something I do not have. SQL written for another database is not wrong for that. */
export function cannotRun(ran, language) {
  const needs = { Python: /^ModuleNotFoundError: No module named '([\w.]+)|^RuntimeError: can.t start new (thread)/, SQL: /^\w+: (.+)/ }[language] ?? /(?:^ReferenceError: (require|document|window|React|process|Buffer|setImmediate|localStorage|prompt)\b|Cannot use (import statement))/;
  // A list with nothing in it often needs no thread, so what passed says little. A query is the same for every test.
  const [first, ...rest] = (language === 'SQL' ? ran : failures(ran)).map((test) => test.error?.match(needs));
  const found = rest.every(Boolean) && first;
  return found ? (language === 'SQL' ? `SQLite said "${found[1]}"` : `it needs ${(found[1] ?? found[2]).replace(/^thread$/, 'threads')}, which I do not have here`) : null;
}

export const testResults = (ran) => `${ran.length} tests, ${failures(ran).length} failed.\n${ran.map((test) => `- ${test.skipped ? `Not run, ${NOT_RUN}` : test.ok ? 'Passed' : 'FAILED'}. ${test.what}: ${test.input}${test.skipped ? '' : ` ${outcome(test)}${test.ok ? '' : `, and should give ${test.should}`}`}`).join('\n')}`;

/** The tests settle what passed. What the interviewer adds, an input that still breaks it or a better version, is run before anyone hears it. */
export async function checkTested(data, { code, changed, ran, checks, found }, run) {
  const failed = failures(ran);
  const lines = code.split('\n').length;
  found.length = 0;
  if (data.works === 'no_code') return changed ? '`works` cannot be "no_code": they changed their code.' : null;
  if (failed.some((test) => !test.mixed) && data.works === 'yes') return `\`works\` cannot be "yes": it failed ${failed.length} of the tests.`;
  if (!failed.length && data.works === 'unfinished') return '`works` cannot be "unfinished": it passed every test.';
  if (data.works === 'no' && !data.breaks) return '`breaks` is empty. Say what happens on the input that breaks it.';
  if (!failed.length && data.works === 'no') {
    if (!data.breaks_with) return 'it passed every test. Give the input that still breaks it in `breaks_with`, or change `works` to "yes".';
    const test = { what: 'One more that I tried', ...data.breaks_with, shown: false };
    const [own] = await run({ ...checks, code: checks.solution, solution: null, cases: [test] });
    if (!own.ok) return `I ran a right answer on \`${test.run}\` and it ${own.broken ?? outcome(own)}, not ${test.expect}. So that input does not show a mistake of theirs.`;
    const [theirs] = await runTests(code, { ...checks, cases: [test] }, run);
    if (theirs.ok) return `I ran their code on \`${test.run}\` and it gives ${theirs.got}, which is right. Change \`works\` to "yes", or find an input that really breaks it.`;
    found.push(theirs);
  }
  if (data.breaks_at !== null && (data.breaks_at < 1 || data.breaks_at > lines)) return `their code has ${lines} lines, so \`breaks_at\` cannot be ${data.breaks_at}.`;
  if (!data.solution) return null;
  const wrong = failures(await runTests(data.solution, checks, run))[0];
  return wrong ? `I ran your \`solution\`. For ${wrong.input} it ${outcome(wrong)}, and it should give ${wrong.should}.` : null;
}

const WEIGHTS = { solution: 0.5, cost: 0.15, edges: 0.2, explained: 0.15 };
/** Code that gives a wrong answer is never better than thin, however well it was explained. */
function codeScore({ scores, works }) {
  const total = Object.entries(WEIGHTS).reduce((sum, [part, weight]) => sum + scores[part] * weight, 0);
  return Math.round(Math.min(total, works === 'no' || works === 'unfinished' ? 2.9 : 5) * 10) / 10;
}

export const graded = ({ breaks_with: _, traces = [], ...data }) => ({ ...data, traces: traces.map((trace) => ({ ...trace, ok: same(trace.gives, trace.should) })), score: codeScore(data) });
