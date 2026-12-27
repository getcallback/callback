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
  const check = (fact) => checkResearch({ ai_work: [fact] }, `${source} ${theirs.figures[0].quote}. ${customers.figures[0].quote}.`);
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
  for (const page of [`${source}?utm_source=x`, `${source}#search`, 'https://m.kestrel.example/blog', 'https://kestrel.example/jobs?team=3']) assert.equal(check({ ...theirs, source: page }), null, page);
  assert.equal(check(theirs, ''), 'You did not search. Search first, and report only what a search gave.');
});

test('a quote may leave words out or write a figure another way, and a figure of pay is one that a search gave', () => {
  const found = `Links: [{"title":"News","url":"${source}"}] Kestrel Maps raised **$40 million** in March 2026, led by Fern Capital, and has 1,200 employees. Senior engineers report ₹35-48 LPA fixed. ケストレルの売上高は1200億円に達した。`;
  const quoted = (quote) => checkResearch({ stage: [{ fact: 'They grow.', source, figures: [{ quote, whose: null }] }] }, found);
  for (const quote of ['raised $40M in March 2026', 'Kestrel Maps raised $40 million … 1200 employees', 'raised $40 million [...] led by Fern Capital', '売上高は1200億円']) assert.equal(quoted(quote), null, quote);
  for (const quote of ['raised $90M in March 2026', 'raised $40 billion', 'raised $40 million ... led by Oak Capital', '...', '']) assert.match(quoted(quote), /in no search result/, quote);
  const pay = (fact) => checkResearch({ pay: [{ fact, source }] }, found);
  assert.equal(pay('Senior engineers there report ₹35 to 48 lakh fixed.'), null);
  assert.match(pay('Senior engineers there report 62 lakh fixed.'), /says 62 lakh, which is not in what you were given/);
});

test('a wrong fact costs one more search and is then left out, and without any search nothing is kept', async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'research-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const invented = { fact: 'They raised 40 million dollars.', source: 'https://news.example/kestrel', figures: [{ quote: 'raised 40 million dollars', whose: null }] };
  const study = async (company, seen) => {
    const said = [];
    const answer = { ai_work: [theirs], stage: [invented], pay: [] };
    const { ai_work, stage, pay } = await researchCompany({ company }, { root, ask: async ({ check }) => { do said.push(check(answer, said.length, seen)); while (said.at(-1)); return answer; } });
    return { said, kept: [ai_work, stage, pay] };
  };
  const searched = await study('Kestrel Maps', seen);
  assert.match(searched.said[0], /news\.example/);
  assert.deepEqual([searched.said.length, searched.kept], [2, [[theirs], [], []]]);
  const guessed = await study('Kestrel Bank', '');
  assert.deepEqual([guessed.said.length, guessed.kept], [3, [[], [], []]]);
});

test('an employer I found nothing about is looked up again, and one I know something about is not', async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'research-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  let asked = 0;
  const look = (stage) => researchCompany({ company: 'Kestrel Maps' }, { root, ask: async ({ check }) => { asked += 1; const answer = { stage, pay: [] }; check(answer, 0, seen); return answer; } });
  await look([]);
  await look([theirs]);
  assert.equal(asked, 2);
  assert.deepEqual([(await look([])).stage, asked], [[theirs], 2]);
});

test('whoever writes to the company never sees a number of its customer', async () => {
  const kit = { title: 'AI Engineer', company: 'Kestrel Maps', evaluation: { needs: [], strengths: ['You cut latency, and they need under 800 milliseconds', 'You built search'] }, research: { ai_work: [theirs, customers] } };
  let asked;
  await writeAnswers({ kit, post: '', questions: [{ question: 'Why us?', options: [] }], ask: async (request) => { asked = request; return { answers: [{ question: 'Why us?', answer: 'You answer 4 million searches a day.', needs_you: false }] }; } });
  assert.match(asked.prompt, /You built search[\s\S]*4 million searches/);
  assert.doesNotMatch(asked.prompt, /800/);
  assert.match(asked.check({ answers: [{ question: 'Why us?', answer: 'You decide in under 800 milliseconds.', needs_you: false }] }), /the number 800/);
});
