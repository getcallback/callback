import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { habitsFound, keepEdit, lookForHabits, passPatterns, wrongHabit } from '../../agent/habits.mjs';
import { readJson } from '../../agent/kits.mjs';
import { voice } from '../../agent/person.mjs';
import { answerQuestion, openQuestions, questionsNow, takeBack } from '../../agent/questions.mjs';

const job = (id, over = {}) => ({ id, company: `Co ${id}`, title: 'ML Engineer', city: 'Pune', view: 'best', read: { workplace: 'remote', employer_type: 'product_company' }, ...over });
const office = (id, over) => job(id, { read: { workplace: 'office', office_days: 5, employer_type: 'product_company' }, ...over });

test('a pattern is what they pass on and the rest of the list is not', () => {
  const others = ['g', 'h', 'i', 'j'].map((id) => job(id));
  const passed = ['a', 'b', 'c'].map((id) => office(id, { view: 'passed', city: id }));
  const [rule, ...more] = passPatterns([...passed, office('d', { city: 'Goa' }), ...others]);
  assert.deepEqual([rule.rule, rule.passed.length, rule.hides.map((j) => j.id), more.length], ['No jobs with 5 days in the office', 3, ['d'], 0]);
  assert.deepEqual(passPatterns([...passed.slice(1), ...others]), [], 'twice is not a pattern');
  assert.deepEqual(passPatterns([...passed, office('e', { view: 'applied', tracked: { status: 'Applied' } }), ...others]), [], 'they applied to one like it');
  assert.deepEqual(passPatterns(['a', 'b', 'c'].map((id) => job(id, { view: 'passed' })).concat(others)), [], 'every job here is like that');
});

const root = mkdtempSync(path.join(tmpdir(), 'habits-'));
test.after(() => rmSync(root, { recursive: true, force: true }));
const letter = (company, opening) => `${opening}Your team at ${company} reads a million pages a day.\n\nI have done that for five years.`;
const cut = 'I am writing to apply for this role. ';

test('the same change to my words three times is worth one question, and only Yes changes how I write', async () => {
  let asked = 0;
  const found = { habits: [{ seen: 'You cut the first sentence of three letters.', rule: 'Start the letter with the company, not with why they are writing.', examples: [1, 2, 3].map((edit) => ({ edit, before: cut.trim(), after: '' })) }] };
  const ask = async ({ check, prompt }) => { asked += 1; assert.equal(check(found), null); assert.match(prompt, /<before>\nI am writing/); return found; };
  for (const [n, company] of ['Orbit', 'Kite'].entries()) keepEdit({ key: `letter-${n}`, what: 'a letter', company, before: letter(company, cut), after: letter(company, '') }, root);
  assert.deepEqual(await lookForHabits(root, { ask }), []);
  assert.equal(asked, 0, 'two edits are not worth a call');
  keepEdit({ key: 'letter-3', what: 'a letter', company: 'Sol', before: letter('Sol', cut), after: letter('Sol', 'Hello. ') }, root);
  keepEdit({ key: 'letter-3', what: 'a letter', company: 'Sol', before: letter('Sol', 'Hello. '), after: letter('Sol', '') }, root);
  assert.equal(readJson(path.join(root, 'data', 'edits.json'))['letter-3'].before, letter('Sol', cut), 'saving twice while typing is one edit from my words to theirs');
  await lookForHabits(root, { ask });
  assert.equal(habitsFound(root).length, 1);
  await lookForHabits(root, { ask });
  assert.equal(asked, 1, 'nothing new to look at');

  const none = { applications: [], jobs: [] };
  assert.equal(openQuestions(none, root)[0].what, 'You cut the first sentence of three letters. Shall I do that from now on?');
  const [q] = questionsNow(none, root).waiting;
  assert.equal(voice(root).includes(q.quote), false, 'nothing is learned before they say so');
  await answerQuestion(q.id, { value: 'yes' }, root);
  assert.ok(voice(root).includes(q.quote));
  await takeBack(q.id, root);
  assert.equal(voice(root).includes(q.quote), false);
  await answerQuestion(q.id, { value: 'no' }, root);
  assert.deepEqual([questionsNow(none, root).waiting, voice(root).includes(q.quote)], [[], false]);
});

test('the example voice that setup gives everyone is nobody’s voice', (t) => {
  const file = path.join(root, 'voice-dna.md');
  t.after(() => rmSync(file));
  copyFileSync(new URL('../../templates/voice-dna.template.md', import.meta.url), file);
  assert.match(voice(root), /^They have not shown how they write yet/);
  writeFileSync(file, 'Short sentences. British spelling.');
  assert.match(voice(root), /^Short sentences/);
});

test('a habit needs three real changes behind it, and one that is really a fact is dropped', async () => {
  const edits = ['a', 'b', 'c'].map((id) => ({ before: `${cut}${id}`, after: id }));
  const habit = (examples) => ({ rule: 'Start with the company.', examples });
  const ex = (edit, before = cut.trim(), after = '') => ({ edit, before, after });
  assert.equal(wrongHabit(habit([ex(1), ex(2), ex(3)]), edits), null);
  assert.match(wrongHabit(habit([ex(1), ex(2), ex(2)]), edits), /3 different edits/);
  assert.match(wrongHabit(habit([ex(1), ex(2), ex(3, 'I never wrote this')]), edits), /is not something they took out/);
  assert.match(wrongHabit(habit([ex(1), ex(2), ex(9)]), edits), /no edit 9/);
  const signed = ['a', 'b', 'c'].map((id) => ({ before: `${id}. Tara Quill`, after: `${id}. Tara` }));
  assert.equal(wrongHabit(habit([1, 2, 3].map((n) => ex(n, 'Tara Quill', 'Tara'))), signed), null, 'a phrase made shorter is a change');
  assert.match(wrongHabit(habit([1, 2, 3].map((n) => ex(n, 'Tara', 'Tara'))), signed), /no change/);
  const other = mkdtempSync(path.join(tmpdir(), 'habits-'));
  for (const id of ['a', 'b', 'c']) keepEdit({ key: id, what: 'a letter', company: id, before: `${cut}${id}`, after: `${id} and more` }, other);
  assert.deepEqual(await lookForHabits(other, { ask: async () => ({ habits: [{ seen: 'You add a figure.', rule: 'Say that I led a team of 12 engineers and cut costs by 40%.', examples: [ex(1), ex(2), ex(3)] }] }) }), []);
  assert.ok(existsSync(path.join(other, 'data', 'habits.json')), 'looked at, so the same edits are not looked at again');
  rmSync(other, { recursive: true, force: true });
});
