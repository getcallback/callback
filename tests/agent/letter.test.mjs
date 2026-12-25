import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { asksTerms, claimsWithoutProof, leansOn, letterHtml, shortCompany } from '../../agent/letter.mjs';

test('the letter page greets, signs and never lets text become markup', () => {
  const html = letterHtml({ company: 'A&B', title: 'Data <Lead>', letter: 'First <b>part</b>.\n\nSecond\nline.' }, { full_name: 'Ada Test', email: 'ada@example.test', linkedin: 'https://www.linkedin.com/in/ada/' });
  assert.match(html, /<p>Application for Data &lt;Lead&gt;<\/p>\n<p>Hi A&amp;B team,<\/p>\n<p>First &lt;b&gt;part&lt;\/b&gt;\.<\/p>\n<p>Second<br>line\.<\/p>\n<p>Ada Test<\/p>/);
  assert.match(html, /ada@example\.test &nbsp;\|&nbsp; linkedin\.com\/in\/ada</);
  assert.doesNotMatch(html, /\{\{/);
});

test('a letter greets a company by the name people use', () => {
  assert.deepEqual(['Acme Labs Private Limited', 'Acme Pvt. Ltd.', 'Acme, Inc.', 'The Browser Company', 'Ltd'].map(shortCompany), ['Acme Labs', 'Acme', 'Acme', 'The Browser Company', 'Ltd']);
});

test('what they typed about their own pay, notice and hours is not doubted, and a result still is', async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'cb-terms-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, 'config'));
  writeFileSync(path.join(root, 'cv.md'), '# Tara Quill\n\n## Experience\n\n### Kitebird Labs\n\n- Cut wrong answers from 14% to 3%\n');
  writeFileSync(path.join(root, 'config', 'profile.yml'), 'compensation:\n  target_range: 62 LPA fixed\n  currency: INR\n');
  const typed = (question, text) => claimsWithoutProof(text, { kit: {}, said: asksTerms(question) ? text : '' }, root);
  assert.deepEqual(await typed('What is your expected CTC?', '₹65L fixed'), []);
  assert.deepEqual(await typed('What is your notice period?', '45 days, and I can ask for less.'), []);
  assert.deepEqual(await typed('When can we call you?', '14:30 for me, which is 09:00 in Lisbon.'), []);
  assert.deepEqual(await typed('Tell us about your best work.', 'I am looking for ₹62L.'), [], 'the pay they want, written another way');
  assert.deepEqual(await typed('Tell us about your best work.', 'I saved the company ₹90 lakh.'), ['₹90 lakh']);
});

test('a letter shows the pages behind what it says about the company, each once', () => {
  const research = { ai_work: [{ fact: 'Published how its retrieval model handles scanned contracts.', source: 'https://a.example/blog' }, { fact: 'Scanned contracts and retrieval, again.', source: 'https://a.example/blog' }], stage: [{ fact: 'Raised money in 2025.', source: 'https://a.example/news' }], gaps: null };
  const letter = 'I read how your retrieval handles scanned contracts at Acme.';
  assert.deepEqual(leansOn({ letter, company: 'Acme', research }), [research.ai_work[0]]);
  assert.deepEqual(leansOn({ letter: 'Hello', company: 'Acme', research }), []);
});

test('a claim about themselves that nothing backs is found, and one from the post is not', async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'cb-claims-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(path.join(root, 'cv.md'), '# Tara Quill\n\n## Experience\n\n### Kitebird Labs\n\n- Cut wrong answers from 14% to 3%\n');
  const text = 'I cut wrong answers from 14% to 3%.\n\nYou serve 200 hospitals.\n\nI also cut costs by 47%.';
  assert.deepEqual(await claimsWithoutProof(text, { kit: {}, post: 'We serve 200 hospitals.' }, root), ['47%']);
  assert.deepEqual(await claimsWithoutProof('No numbers here.', { kit: {} }, root), []);
  const kit = { company: 'Snowflake' };
  assert.deepEqual(await claimsWithoutProof('That is the work I want to do at Snowflake.', { kit }, root), []);
  assert.deepEqual(await claimsWithoutProof('I built our reports in Snowflake, and I want to join Snowflake.', { kit }, root), ['Snowflake'], 'the tool of the same name is a claim');
  const made = "I cut its costs by forty percent and made it ten times faster. My manager said, 'Tara is the best engineer I have ever worked with.' I ran it on Kubernetes.";
  assert.deepEqual(await claimsWithoutProof(made, { kit: {}, post: 'We run Kubernetes.' }, root), ['40%', '10 times', 'Kubernetes', 'Tara is the best engineer I have ever worked with.'], 'words, quotes and a tool only the post has');
});

test('a number their history holds in other words is not doubted, and one it does not hold still is', async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'cb-counts-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(path.join(root, 'cv.md'), '# Tara Quill\n\n## Experience\n\n### Kitebird Labs\n\n- Replaced a 20-person team with 2 reviewers\n- Drafts a quote in 5 minutes against 95 by hand; 640 sent\n- Reviewed code for a team of six\n- Cut night pages from 14 to 3 a month\n- Taught all 60+ employees\n- A help desk in 12 languages for tenants\n- One file took about 25 min before, now around 9\n');
  const doubts = (text) => claimsWithoutProof(text, { kit: {} }, root);
  assert.deepEqual(await doubts('2 reviewers now cover what took 20 people. It took 95 minutes by hand. I taught 60 people.'), []);
  assert.deepEqual(await doubts('It is a help desk in 12 languages that helps people find a home.'), []);
  assert.deepEqual(await doubts("I reviewed code for a team of six. That meant reading other people's changes."), []);
  assert.deepEqual(await doubts('I reviewed code for six people. Night pages have gone from 14 a month to 3.'), []);
  assert.deepEqual(await doubts("I led a team of seven. That meant reading other people's changes."), ['7']);
  assert.deepEqual(await doubts('Night pages came 41 a month before that.'), ['41 a month']);
  assert.deepEqual(await doubts('I led 48 people.'), ['48 people']);
  assert.deepEqual([await doubts('One file took about 25 minutes before.'), await doubts('One file took about 35 minutes before.')], [[], ['35 minutes']], 'they typed "25 min"');
  assert.deepEqual(await doubts('It took 640 minutes by hand.'), ['640 minutes']);
  writeFileSync(path.join(root, 'cv.md'), '# Tara Quill\n\n## Experience\n\n### Kitebird Labs\n\n- Read 30 SEC reports a week, and answered 12 HR questions a day\n');
  assert.deepEqual([await doubts('It took 30 seconds.'), await doubts('I read 30 SEC reports a week.')], [['30 seconds'], []], 'the SEC is no unit of time');
  assert.deepEqual(await doubts('Your studio does CAD and 3D engineering work for clients, on the 2nd floor for customers.'), [], 'neither is a count');
});
