import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { writeAnswers } from '../../agent/application.mjs';
import { checkResearch, researchCompany, tellable } from '../../agent/research.mjs';

const source = 'https://kestrel.example/blog';
const theirs = { fact: 'Kestrel Maps answers 4 million searches a day.', source, figures: [{ quote: 'We answer 4 million searches a day', whose: null }] };
const customers = { fact: 'Fern Bank, a customer, gets each answer in under 800 milliseconds.', source, figures: [{ quote: 'Fern Bank now decides in under 800 ms', whose: 'Fern Bank' }] };

test('a number goes to the company only when the page says it of the company itself', () => {
  const told = (fact, figures) => tellable({ fact, source, figures });
  assert.deepEqual([tellable(theirs), tellable(customers)], [true, false]);
  assert.equal(told('They answer in under 800 milliseconds.', [{ quote: 'in under 800 ms', whose: 'not clear' }]), false);
  assert.equal(told('They answer in under 800 milliseconds.'), false, 'an older fact, which does not say whose number it is');
  assert.equal(told('They answer in under 90 milliseconds.', theirs.figures), false, 'no quote has this number');
  assert.equal(told('On 3 March 2026 they opened GPT-4 search to 4 million people.', theirs.figures), true, 'a date and a name are no figures');
});

test('a fact with a number of somebody else says whose it is', () => {
  const check = (fact) => checkResearch({ ai_work: [fact] });
  assert.deepEqual([check(theirs), check(customers), check({ fact: 'They write about search.', source, figures: [] })], [null, null, null]);
  assert.match(check({ ...customers, fact: 'Kestrel Maps answers in under 800 milliseconds.' }), /is about Fern Bank.*does not say so/);
  for (const page of ['their blog', 'https://www.kestrel.example (interviews)', 'https://kestrel.example/blog (interviews)', 'https://kestrel.example:x/blog']) assert.match(check({ ...theirs, source: page }), /no page address/, page);
});

/** What a search gives back: the pages it found, and what it says of them. */
const seen = `\nLinks: [{"title":"Blog","url":"${source}/"},{"title":"Jobs","url":"https://www.kestrel.example/jobs?team=2"}]\\n\\nWe answer 4 million searches a day, says **Kestrel Maps**. It is hiring in Pune.`;

test('a page and a quote that no search gave are refused, and what a search gave in another form is not', () => {
  const check = (fact, found = seen) => checkResearch({ ai_work: [fact] }, found);
  assert.equal(check(theirs), null);
  assert.equal(check({ fact: 'They hire in Pune.', source: 'https://kestrel.example/jobs?team=2', figures: [{ quote: 'says Kestrel Maps. It is', whose: null }] }), null, 'without www, and without the bold');
  assert.match(check({ ...theirs, source: 'https://kestrel.example/press' }), /no search result gave the page https:\/\/kestrel\.example\/press/);
  assert.match(check({ ...theirs, figures: [{ quote: 'We answer 9 million searches a day', whose: null }] }), /the quote "We answer 9 million searches a day".*is in no search result/);
  assert.equal(check({ ...theirs, source: 'https://kestrel.example/press' }, ''), null, 'what the search said was not kept, so nothing can be compared');
});

test('a fact that is still wrong after the last try is left out, and the rest is kept', async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'research-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const invented = { fact: 'They raised 40 million dollars.', source: 'https://news.example/kestrel', figures: [{ quote: 'raised 40 million dollars', whose: null }] };
  const said = [];
  const ask = async ({ check, retries }) => {
    const answer = { ai_work: [theirs], stage: [invented], pay: [] };
    for (let attempt = 0; attempt <= retries; attempt += 1) said.push(check(answer, attempt, seen));
    return answer;
  };
  const { ai_work, stage, pay } = await researchCompany({ company: 'Kestrel Maps' }, { root, ask });
  assert.match(said[0], /news\.example/);
  assert.deepEqual([said.length, said.at(-1), ai_work, stage, pay], [3, null, [theirs], [], []]);
});

test('whoever writes to the company never sees a number of its customer', async () => {
  const kit = { title: 'AI Engineer', company: 'Kestrel Maps', evaluation: { needs: [], strengths: ['You cut latency, and they need under 800 milliseconds', 'You built search'] }, research: { ai_work: [theirs, customers] } };
  let asked;
  await writeAnswers({ kit, post: '', questions: [{ question: 'Why us?', options: [] }], ask: async (request) => { asked = request; return { answers: [{ question: 'Why us?', answer: 'You answer 4 million searches a day.', needs_you: false }] }; } });
  assert.match(asked.prompt, /You built search[\s\S]*4 million searches/);
  assert.doesNotMatch(asked.prompt, /800/);
  assert.match(asked.check({ answers: [{ question: 'Why us?', answer: 'You decide in under 800 milliseconds.', needs_you: false }] }), /the number 800/);
});
