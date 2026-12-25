import assert from 'node:assert/strict';
import { test } from 'node:test';
import { writeAnswers } from '../../agent/application.mjs';
import { checkResearch, tellable } from '../../agent/research.mjs';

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
  assert.match(check({ ...theirs, source: 'their blog' }), /no page address/);
});

test('whoever writes to the company never sees a number of its customer', async () => {
  const kit = { title: 'AI Engineer', company: 'Kestrel Maps', evaluation: { needs: [], strengths: ['You cut latency, and they need under 800 milliseconds', 'You built search'] }, research: { ai_work: [theirs, customers] } };
  let asked;
  await writeAnswers({ kit, post: '', questions: [{ question: 'Why us?', options: [] }], ask: async (request) => { asked = request; return { answers: [{ question: 'Why us?', answer: 'You answer 4 million searches a day.', needs_you: false }] }; } });
  assert.match(asked.prompt, /You built search[\s\S]*4 million searches/);
  assert.doesNotMatch(asked.prompt, /800/);
  assert.match(asked.check({ answers: [{ question: 'Why us?', answer: 'You decide in under 800 milliseconds.', needs_you: false }] }), /the number 800/);
});
