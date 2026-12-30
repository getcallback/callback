import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { fullWords, writeOut } from '../../agent/full-words.mjs';
import { inFull } from '../../agent/grounding.mjs';
import { cpuMs } from '../helpers/cpu-ms.mjs';

test('a contraction is written out when it can only mean one thing, and a possessive never is', () => {
  for (const [short, full] of [
    ["it's been quiet", 'it has been quiet'], ["it's own page", 'its own page'], ["She'd better go", 'She had better go'], ["they'd built it", 'they had built it'],
    ["I'd've gone", 'I would have gone'], ['I’d’ve gone', 'I would have gone'], ["I'd like that", 'I would like that'], ["who's hiring now?", 'who is hiring now?'],
    ["DON'T STOP. IT'S LATE.", 'DO NOT STOP. IT IS LATE.'], ["Can't stop", 'Cannot stop'], ["Don't you agree?", 'Do you not agree?'], ["Why won't they say?", 'Why will they not say?'],
    ["She's led two teams, and she's proud", 'She has led two teams, and she is proud'], ["We’re open, and you’ll see", 'We are open, and you will see'],
    ["The team'd be glad", 'The team would be glad'], ["The role's not remote", 'The role is not remote'], ["'It’s ready', and it's fine", "'It’s ready', and it is fine"],
  ]) assert.deepEqual(writeOut(short), { text: full, unsure: [] }, short);
  for (const same of ["O'Brien's team", "the engineers' room", "Rock 'n' roll", "She OK'd the plan", "a month's notice", "everyone's favourite", '"I\'m in," they wrote', '“We’re hiring”', '[I\'m not sure]', "`don't`", "https://x.example/it's"]) assert.deepEqual(writeOut(same), { text: same, unsure: [] }, same);
});

test('one that can mean two things is named for its writer, and left alone', () => {
  for (const [text, open] of [["the company's hiring", "company's hiring"], ["who's", "who's"], ["Let's talk", "Let's talk"], ["it's closed", "it's closed"], ["I'd put two years in", "I'd put two"], ["Why isn't the list here?", "isn't the list"]]) assert.deepEqual(writeOut(text), { text, unsure: [open] }, text);
});

test('what they copied stays: a quote, a choice on a form, a name', () => {
  const given = 'The post: "We\'re hiring." Choices: ["I don\'t know","Yes"]. Company: Let\'s Encrypt';
  const answer = { quote: "We've changed", pick: "I don't know", note: ["I've read that Let's Encrypt is open", { solution: "x = 'it's'" }] };
  assert.deepEqual(inFull(answer, given, ['solution']), { answer: { ...answer, note: ["I have read that Let's Encrypt is open", { solution: "x = 'it's'" }] }, unsure: null });
  assert.match(inFull({ note: "Let's talk" }, given).unsure, /"Let's talk"\. Write them in full/);
});

test('a text with thousands of loose quotes is read at once, and its words are still written out', () => {
  const loose = "'a ".repeat(60_000);
  const from = cpuMs();
  assert.equal(fullWords(`${loose}\nI'm here, 'we're "in"' and it's fine`), `${loose}\nI am here, 'we're "in"' and it is fine`);
  assert.equal(fullWords("we'd agree ".repeat(20_000)), 'we would agree '.repeat(20_000));
  assert.ok(cpuMs() - from < 3_000, `it took ${Math.round(cpuMs() - from)} ms`);
});

// Any mark an apostrophe is written with: straight, curly, escaped in a string, or as HTML.
const MARK = String.raw`(?:\\?['’]|&(?:apos|rsquo|#39|#x27);)`;
const SHORT = new RegExp(String.raw`(?<![\p{L}\p{N}_])(?:\p{L}+n${MARK}t|I${MARK}m|\p{L}+${MARK}(?:re|ve|ll)|(?:I|you|we|they|he|she|it|that|there|here|what|who|where|when|how|why|let|this)${MARK}[sd]|\p{L}+${MARK}(?:s (?:been|not|an?|the|got|going to)|d (?:be|have|like|love|rather)))(?![\p{L}\p{N}])`, 'giu');
const READ = [':!tests', ':!web/tests'];
/** Somebody else's words, and lists of what others write. Everything else is ours. */
const THEIRS = {
  'agent/claude.mjs': ["can't help with this"], // what Claude says when it refuses
  'web/src/lib/apply/blank-unknown.mjs': ["|don't|"], // how a form asks
  'web/src/lib/apply/told-once.mjs': [" what's "], // and this
  // What a company, a job board or a CV says, for the engine to know it by.
  'engine/invite-match.mjs': ["|don't|"],
  'engine/learn.mjs': ["|I've|"],
  'engine/lib/invite-evidence.mjs': ["Don't forget to schedule", "|we're)"],
  'engine/liveness-core.mjs': ["we're|", "can't|", "can't view this job because it's not"],
  'engine/posting-guard.mjs': [`"Don't", 'Don\\u2019t'`, `anyCase("don't")`, "|don't|"],
  'engine/verify-cv-facts.mjs': ["I'd built"],
};

test('nothing a person can read here has a contraction', () => {
  const root = fileURLToPath(new URL('../..', import.meta.url));
  for (const short of ["'It’s ready'", "'no, I don't'", "you\\'re", 'I&rsquo;m', 'It&apos;s', "the role's not", "they'd"]) assert.equal(short.match(SHORT)?.length, 1, `the check misses ${short}`);
  assert.equal("the company's own page, O'Brien's team, the engineers' room, one's".match(SHORT), null);
  const files = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', '.', ...READ], { cwd: root, encoding: 'utf8' }).split('\0').filter((file) => /\.(?:mjs|js|tsx?|md|html|css|json|ya?ml|sh|ps1|swift|webmanifest|gitignore)$/.test(file) && file !== 'agent/full-words.mjs');
  assert.ok(files.length > 400);
  const found = files.flatMap((file) => {
    const text = (THEIRS[file] ?? []).reduce((all, words) => all.replaceAll(words, ''), readFileSync(path.join(root, file), 'utf8'));
    return text.split('\n').flatMap((line, i) => (line.match(SHORT) ?? []).map((words) => `${file}:${i + 1}: ${words}`));
  });
  assert.deepEqual(found, [], 'write these in full, or say them another way');
  assert.equal(fullWords("it's here"), 'it is here');
});
