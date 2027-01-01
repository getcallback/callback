import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { writeAnswers } from '../../agent/application.mjs';
import { writeAsk } from '../../agent/ask.mjs';
import { emptyCompany } from '../../agent/companies.mjs';
import { evaluateJob } from '../../agent/evaluate.mjs';
import { asksTerms, choiceWithoutProof, claimsWithoutProof, givesAway, leansOn, letterHtml, letterPdf } from '../../agent/letter.mjs';
import { shortCompany } from '../../web/src/lib/apply/around-letter.mjs';
import { saveKit } from '../../agent/kits.mjs';
import { writeMessage } from '../../agent/message.mjs';
import { loadAsks, saveConnections } from '../../agent/network.mjs';
import { writePitch } from '../../agent/pitch.mjs';
import { theirWords } from '../../agent/told.mjs';

test('the letter page greets, signs and never lets text become markup', () => {
  const html = letterHtml({ company: 'A&B', title: 'Data <Lead>', letter: 'First <b>part</b>.\n\nSecond\nline.' }, { full_name: 'Ada Test', email: 'ada@example.test', linkedin: 'https://www.linkedin.com/in/ada/' });
  assert.match(html, /<p>Application for Data &lt;Lead&gt;<\/p>\n<p>Hi A&amp;B team,<\/p>\n<p>First &lt;b&gt;part&lt;\/b&gt;\.<\/p>\n<p>Second<br>line\.<\/p>\n<p>Kind regards,<br>Ada Test<\/p>/);
  assert.match(html, /ada@example\.test<span class="last"> &nbsp;\|&nbsp; <a href="https:\/\/www\.linkedin\.com\/in\/ada\/">linkedin\/ada<\/a></);
  assert.doesNotMatch(html, /\{\{/);
  assert.deepEqual([html.includes('width: 210mm'), letterHtml({ company: 'A', letter: 'B' }, {}, 'letter').includes('width: 8.5in')], [true, true]);
});

test('a long letter fits on its page in smaller type, and one that cannot says so in words', async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'cb-long-'));
  const was = process.env.CALLBACK_ROOT;
  process.env.CALLBACK_ROOT = root;
  t.after(() => { if (was === undefined) delete process.env.CALLBACK_ROOT; else process.env.CALLBACK_ROOT = was; rmSync(root, { recursive: true, force: true }); });
  const part = 'I moved the timetable of nine schools to one page that every teacher can read on a phone, and the calls about it went from forty a week to three. ';
  const print = (parts) => { saveKit('1', { company: 'Pine Lab', letter: Array(parts).fill(part.repeat(2)).join('\n\n') }, root); return letterPdf('1', root); };
  assert.match(await print(8), /1-pine-lab-letter\.pdf$/, 'over 400 words');
  await assert.rejects(print(30), { tooLong: true, message: /too long for one page\. Take a part out/ });
  saveKit('1', { company: 'Pine Lab', letter: 'I built \u0379 there.' }, root);
  await assert.rejects(letterPdf('1', root), { message: /no font for these letters in your letter: \u0379\. .* in Latin letters/ });
});

test('a letter greets a company by the name people use', () => {
  assert.match(letterHtml({ company: 'Pine Lab', letter: 'B', letter_to: 'Mina' }), /<p>Hi Mina,<\/p>/, 'or the person the post names');
  assert.match(letterHtml({ company: 'Pine Lab', title: 'Entwicklerin', letter: 'Ich habe die Suche gebaut, mit der 200 Menschen jeden Tag arbeiten.' }, { full_name: 'Tara Quill' }), /lang="de"[\s\S]*<p>Bewerbung: Entwicklerin<\/p>\n<p>Guten Tag,<\/p>\n<p>Ich habe .*<\/p>\n<p>Mit freundlichen Grüßen<br>Tara Quill</, 'in the language of the letter');
  assert.match(letterHtml({ company: 'Pine Lab', letter: 'B' }, { phone: '4165550142' }), />416 555 0142</, 'in groups, as on the CV');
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

test('pay they keep to themselves gets a calm line when they type it into a form, and the pay they ask for gets none', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'cb-keeps-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const folder of ['config', 'data/applications']) mkdirSync(path.join(root, folder), { recursive: true });
  writeFileSync(path.join(root, 'config', 'profile.yml'), 'compensation:\n  target_range: "$185,000 base"\n  currency: USD\n  minimum: "$165,000"\n');
  writeFileSync(path.join(root, 'data', 'applications', '001.json'), JSON.stringify({ n: '1', at: '2026-01-01', answers: [{ question: 'What is your current salary?', answer: '$150,000', from_you: true, options: [] }] }));
  const says = (question, answer) => givesAway(question, answer, root);
  const [least, kept] = ['This is the least you would take. They will read it.', 'This is pay you keep to yourself, such as what you earn now. They will read it.'];
  assert.deepEqual([says('What pay do you expect?', '165000'), says('What pay do you expect?', '$165k to $190k'), says('Anything else?', 'I would accept $165,000.')], [least, least, least]);
  assert.equal(says('What pay do you expect?', '$150,000'), kept);
  assert.deepEqual([says('What pay do you expect?', '$185,000'), says('What is your current salary?', '$150,000'), says('Tell us about your best work.', 'It served 165,000 people.')], [null, null, null]);
});

test('a letter shows the pages behind what it says about the company, each once', () => {
  const research = { ai_work: [{ fact: 'Published how its retrieval model handles scanned contracts.', source: 'https://a.example/blog' }, { fact: 'Scanned contracts and retrieval, again.', source: 'https://a.example/blog' }], stage: [{ fact: 'Raised money in 2025.', source: 'https://a.example/news' }], gaps: null };
  const letter = 'I read how your retrieval handles scanned contracts at Acme.';
  assert.deepEqual(leansOn({ letter, company: 'Acme', research }), [research.ai_work[0]]);
  assert.deepEqual(leansOn({ letter: 'Hello', company: 'Acme', research }), []);
  const mine = 'At Tarn Pay I built how our retrieval handles scanned contracts. Your post asks for a model that handles retrieval of scanned contracts.';
  assert.deepEqual(leansOn({ letter: mine, company: 'Acme', research }), [], 'what they did themselves, and what the post asks for, is from no page');
  assert.deepEqual(leansOn({ letter, company: 'Acme', research: { interviews: research.ai_work } }), [], 'what others were asked there is not in the letter');
});

test('a claim about themselves that nothing backs is found, and one from the post is not', async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'cb-claims-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(path.join(root, 'cv.md'), '# Tara Quill\n\n## Experience\n\n### Kitebird Labs\n\n- Cut wrong answers from 14% to 3%\n');
  const text = 'I cut wrong answers from 14% to 3%.\n\nYou serve 200 hospitals.\n\nI also cut costs by 47%.';
  assert.deepEqual(await claimsWithoutProof(text, { kit: {}, post: 'We serve 200 hospitals.' }, root), ['47%']);
  assert.deepEqual(await claimsWithoutProof('No numbers here.', { kit: {} }, root), []);
  assert.deepEqual(await claimsWithoutProof('My search work is in two other places.', { kit: {} }, root), []);
  const kit = { company: 'Snowflake' };
  assert.deepEqual(await claimsWithoutProof('That is the work I want to do at Snowflake.', { kit }, root), []);
  assert.deepEqual(await claimsWithoutProof('I built our reports in Snowflake, and I want to join Snowflake.', { kit }, root), ['Snowflake'], 'the tool of the same name is a claim');
  const made = "I cut its costs by forty percent and made it ten times faster. My manager said, 'Tara is the best engineer I have ever worked with.' I ran it on Kubernetes.";
  assert.deepEqual(await claimsWithoutProof(made, { kit: {}, post: 'We run Kubernetes.' }, root), ['40%', '10 times', 'Kubernetes', 'Tara is the best engineer I have ever worked with.'], 'words, quotes and a tool only the post has');
});

test('a number their history holds in other words is not doubted, and one it does not hold still is', async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'cb-counts-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(path.join(root, 'cv.md'), '# Tara Quill\n\n## Experience\n\n### Kitebird Labs\n\n- Replaced a 20-person team with 2 reviewers\n- Drafts a quote in 5 minutes against 95 by hand; 640 sent\n- Reviewed code for a team of six\n- Cut night pages from 14 to 3 a month\n- Taught all 60+ employees\n- A help desk in 12 languages for tenants\n- One file took about 25 min before, now around 9\n- Helped move billing with two other engineers\n');
  const doubts = (text) => claimsWithoutProof(text, { kit: {} }, root);
  assert.deepEqual(await doubts('2 reviewers now cover what took 20 people. It took 95 minutes by hand. I taught 60 people.'), []);
  assert.deepEqual(await doubts('It is a help desk in 12 languages that helps people find a home.'), []);
  assert.deepEqual(await doubts("I reviewed code for a team of six. That meant reading other people's changes."), []);
  assert.deepEqual(await doubts('I reviewed code for six people. Night pages have gone from 14 a month to 3.'), []);
  assert.deepEqual(await doubts("I led a team of seven. That meant reading other people's changes."), ['7', 'I led a team of seven'], 'they reviewed code, and led nobody');
  assert.deepEqual(await doubts('I was one of three engineers who moved billing. The guide I wrote is what our team of six uses on call.'), []);
  assert.deepEqual(await doubts('Night pages came 41 a month before that.'), ['41 a month']);
  assert.deepEqual(await doubts('I led 48 people.'), ['48 people', 'I led 48 people']);
  assert.deepEqual([await doubts('One file took about 25 minutes before.'), await doubts('One file took about 35 minutes before.')], [[], ['35 minutes']], 'they typed "25 min"');
  assert.deepEqual(await doubts('It took 640 minutes by hand.'), ['640 minutes']);
  writeFileSync(path.join(root, 'cv.md'), '# Tara Quill\n\n## Experience\n\n### Kitebird Labs\n\n- Read 30 SEC reports a week, and answered 12 HR questions a day\n');
  assert.deepEqual([await doubts('It took 30 seconds.'), await doubts('I read 30 SEC reports a week.')], [['30 seconds'], []], 'the SEC is no unit of time');
  assert.deepEqual(await doubts('Your studio does CAD and 3D engineering work for clients, on the 2nd floor for customers.'), [], 'neither is a count');
});

test('their own pay wish, a before and an after, and "both" are not doubted, and the figures beside them are', async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'cb-own-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, 'config'));
  writeFileSync(path.join(root, 'cv.md'), '# Tara Quill\n\n## Experience\n\n### Kitebird Ferries\n\n- Rewrote the page where people search for a sailing in 2019; it took 9 seconds to load before and 2 after\n- Made shop websites with jQuery\n- Answered about 300 calls a year\n- Online course in React and node\n');
  const wants = (pay) => writeFileSync(path.join(root, 'config', 'profile.yml'), `compensation:\n  target_range: "${pay}"\n`);
  const doubts = (text) => claimsWithoutProof(text, { kit: {} }, root);
  wants('C$90,000');
  assert.deepEqual(await doubts('C$90,000 a year for full time, and the same per hour for part time.'), []);
  assert.notDeepEqual(await doubts('C$95,000 a year for full time, and the same per hour for part time.'), []);
  wants('40.000 euros');
  assert.deepEqual(await doubts('40.000 euros brutos por ano.'), []);
  assert.notDeepEqual(await doubts('48.000 euros brutos por ano.'), []);
  assert.deepEqual(await doubts('The search page took 9 seconds to load. In 2019 I rewrote the page, and after that it took 2 seconds to load.'), []);
  assert.deepEqual(await doubts('The search page took 9 seconds to load. In 2019 I rewrote the page, and after that it took 3 seconds to load.'), ['3 seconds']);
  assert.deepEqual(await doubts('Since 2019 I have worked with both: jQuery for shops, and React in a course.'), []);
  assert.deepEqual(await doubts('Since 2019 I have worked with both React and Kafka.'), ['kafka', 'Kafka']);
  assert.deepEqual(await doubts('In 2019 I made pages using React and Node.js.'), []);
});

test('the years and months of a job come from its dates, and nobody is asked about them', async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'cb-months-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(path.join(root, 'cv.md'), '# Tara Quill\n\n## Experience\n\n### Kitebird Labs\n\n- Made the weekly stock report\n');
  mkdirSync(path.join(root, 'data'));
  writeFileSync(path.join(root, 'data', 'cv-approved.json'), JSON.stringify({ candidate: { name: 'Tara Quill' }, experience: [{ company: 'Kitebird Labs', role: 'Data Analyst', dates: 'Sep 2021 - Dec 2023', bullets: [] }] }));
  const doubts = (text) => claimsWithoutProof(text, { kit: {} }, root);
  for (const said of ['2 years 3 months as a Data Analyst', 'I was there for 2 years and 4 months.']) assert.deepEqual(await doubts(said), [], said);
  assert.deepEqual(await doubts('2 years 9 months as a Data Analyst'), ['9 months']);
});

test('years with one thing are doubted unless a line of theirs gives them', async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'cb-years-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const cv = (line) => writeFileSync(path.join(root, 'cv.md'), `# Tara Quill\n\nEngineer with 5 years of experience.\n\n## Experience\n\n### Kitebird Labs\n\n- Moved the claims service to Kubernetes, in Python\n${line}`);
  const doubts = (text) => claimsWithoutProof(text, { kit: {} }, root);
  cv('');
  for (const said of ['I have 5 years of experience with Kubernetes in production', 'I have five years of Python', 'I have used Kubernetes for 5 years', 'I have 5+ years managing engineers']) assert.deepEqual(await doubts(`Yes. ${said}.`), [said]);
  for (const said of ['I have 5 years of experience.', 'I have 5 years of experience, and I moved a service to Kubernetes.', 'I have 5 years of experience and moved a service to Kubernetes.', 'In my 5 years at Kitebird Labs I wrote Python.']) assert.deepEqual(await doubts(said), [], said);
  cv('- Ran Kubernetes for 3 years\n');
  assert.deepEqual([await doubts('I have 3 years of experience with Kubernetes.'), await doubts('I have 5 years of experience with Kubernetes.')], [[], ['I have 5 years of experience with Kubernetes']]);
});

test('a choice made for them is doubted when no line of theirs backs it', () => {
  const own = 'Engineer with 5 years of experience.\n\n- Built LLM systems for claims, in production since 2023\n- Ran Kubernetes for 3 years\n- Managed a team of 4 engineers for 2 years';
  const yesNo = ['Yes', 'No'];
  const backed = [
    ['Have you built and run LLM systems in production?', yesNo, 'Yes'], ['Do you have at least 5 years of professional experience?', yesNo, 'Yes'], ['Do you have 2+ years of experience with Kubernetes?', yesNo, 'Yes'],
    ['Years of experience with Kubernetes', ['0-1', '2-4', '5+'], '2-4'], ['How many years of experience do you have managing engineers?', [], '2'], ['How many years have you used Kubernetes?', [], '3 years'],
    ['Do you have experience with Java?', yesNo, 'No'], ['Would you like to work with Java?', yesNo, 'Yes'], ['Which office suits you?', ['Pune', 'Delhi'], 'Pune'], ['Do you need a visa?', yesNo, 'Yes'], ['How many people have you managed in a team?', [], '4'],
  ];
  for (const [question, options, answer] of backed) assert.deepEqual(choiceWithoutProof({ question, options }, answer, own), [], question);
  const guessed = [
    ['Have you led a data warehouse migration?', yesNo, 'Yes'], ['Do you have at least 8 years of professional experience?', yesNo, 'Yes'], ['Do you have 5+ years of experience with Kubernetes?', yesNo, 'Yes'],
    ['Years of experience with Kubernetes', ['0-1', '2-4', '5+'], '5+'], ['How many years of experience do you have managing engineers?', [], '5'], ['How many years have you used Kubernetes?', [], '5 years'],
    ['Do you have experience with Java?', yesNo, 'Yes'], ['How would you rate your Kubernetes?', ['Beginner', 'Expert'], 'Expert'], ['How many people have you managed in a team?', [], '12'],
  ];
  for (const [question, options, answer] of guessed) assert.deepEqual(choiceWithoutProof({ question, options }, answer, own), [`${question} ${answer}`], question);
  // A longer yes leans on what the question names.
  assert.deepEqual(['Yes, five years of running it in production.', 'No, I have only read about it so far.'].map((answer) => choiceWithoutProof({ question: 'Do you have experience with Terraform?', options: [] }, answer, '- Built search with Kafka')), [['Terraform'], []]);
  assert.deepEqual(choiceWithoutProof({ question: 'Have you worked with Kafka?', options: [] }, 'Yes, I built search with it.', '- Built search with Kafka'), []);
  // Words that every form uses are no claim, and neither are the examples or a name that is spelled out.
  const claims = `${own}\n- Built a claims chatbot with the OpenAI API and LangChain`;
  for (const [question, answer, backs] of [
    ['Have you worked professionally with Large Language Models (LLMs) such as OpenAI, Anthropic, Gemini, or open-source models?', 'Yes', true], ['Have you used any of the following LLM providers professionally?', 'OpenAI', true],
    ['Have you used any of the following LLM providers professionally?', 'Cohere', false], ['Which LLM providers have you used, such as OpenAI or Gemini?', 'Gemini', false], ['Have you led Data Warehouse Migrations (DWM) such as Teradata to Snowflake?', 'Yes', false], ['Have you worked with Java, for example Spring?', 'Yes', false],
    ['Have you managed people, such as engineers or designers, for more than eight years?', 'Yes', false], ['Have you managed people (such as engineers or designers) for more than eight years?', 'Yes', false],
  ]) assert.equal(choiceWithoutProof({ question, options: yesNo }, answer, claims).length, backs ? 0 : 1, `${question} ${answer}`);
  // The years they gave on an earlier form are their own words, with the question that asked for them.
  const told = theirWords('- Asked "How many years of experience do you have with Kafka?" "2"\n- Asked "How many years of experience do you have with Go?" "0"');
  assert.deepEqual([choiceWithoutProof({ question: 'Years of experience with Kafka' }, '2', told), choiceWithoutProof({ question: 'Years of experience with Go' }, '2', told)], [[], ['Years of experience with Go 2']]);
});

test('a degree, a certificate, a language or a field that is not in their history is doubted on a form', () => {
  const own = '- Built the refunds service in Go on AWS\n- Worked with the São Paulo office\n- BTech in Information Technology, Example Institute of Technology (2020)\n- German (B2)\n- Certified Kubernetes Administrator';
  const yesNo = ['Yes', 'No'];
  const degrees = ["Bachelor's", "Master's", 'PhD'];
  const left = (answer, question, options = yesNo) => choiceWithoutProof({ question, options }, answer, own).length;
  for (const [question, options] of [['Highest degree', degrees], ['What is your highest level of education?', degrees]]) assert.deepEqual([left("Bachelor's", question, options), left("Master's", question, options), left('PhD', question, options)], [0, 1, 1], question);
  for (const question of ["Do you have a Bachelor's degree?", "Do you have a Bachelor's or a Master's degree?", 'Do you speak German?', 'Do you speak English?', 'Are you a Certified Kubernetes Administrator?', 'Have you worked on refunds?']) assert.equal(left('Yes', question), 0, question);
  for (const question of ["Do you have a Master's degree?", 'Are you AWS certified?', 'Do you have a driving licence?', 'Do you speak French?', 'Have you worked in healthcare before?', 'Have you worked at a bank?']) assert.equal(left('Yes', question), 1, question);
  assert.deepEqual(['No', 'N/A'].map((answer) => left(answer, "Do you have a Master's degree?")), [0, 0]);
  const levels = ['None', 'A2', 'B2', 'C1'];
  for (const [question, answer, options] of [['What is your level of German?', 'B2', levels], ['Do you speak German at B2 level or higher?', 'Yes', yesNo], ['Which languages do you speak?', 'German', []], ['Do you have relevant work experience?', 'Yes', yesNo]]) assert.equal(left(answer, question, options), 0, question);
  for (const [question, answer, options] of [['What is your level of German?', 'C1', levels], ['What is your level of French?', 'B2', levels], ['Do you have experience in healthcare?', 'Yes', yesNo]]) assert.equal(left(answer, question, options), 1, question);
  const diploma = '- Diploma in Computer Engineering, Example Polytechnic (2019)';
  assert.deepEqual(["Master's", 'PhD'].map((answer) => choiceWithoutProof({ question: 'Highest degree', options: degrees }, answer, diploma).length), [1, 1], 'a diploma is no degree of a master');
  assert.equal(choiceWithoutProof({ question: 'Highest degree', options: degrees }, "Master's", '- Diplom in Informatik, Universität Beispielstadt (2012)').length, 0);
});

test('work they shared and take alone is shown beside every text that goes out, and the true sentence is not', async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'cb-credit-'));
  const before = process.env.CALLBACK_ROOT;
  process.env.CALLBACK_ROOT = root;
  t.after(() => { rmSync(root, { recursive: true, force: true }); if (before === undefined) delete process.env.CALLBACK_ROOT; else process.env.CALLBACK_ROOT = before; });
  mkdirSync(path.join(root, 'data'));
  writeFileSync(path.join(root, 'cv.md'), '# Tara Quill\n\nEngineer with 5 years of experience.\n\n## Experience\n\n### Kitebird Labs\n\n- Helped the payments team move the billing system to Go\n');
  saveConnections('First Name,Last Name,URL,Email Address,Company,Position,Connected On\nNoor,Ashby,https://www.linkedin.com/in/noor-example,,Quillstack,Engineer,12 Mar 2022\n', root);
  const job = { company: 'Quillstack', title: 'Engineer', url: '', place: 'Pune' };
  const answers = (body) => async ({ check }) => { assert.equal(check(body, 0, ''), null, 'never a reason to refuse'); return body; };
  const kinds = {
    letter: (said) => claimsWithoutProof(said, { kit: {} }),
    'an answer on a form': async (said) => (await writeAnswers({ kit: job, post: '', questions: [{ question: 'What did you do?', options: [] }], ask: answers({ answers: [{ question: 'What did you do?', answer: said, needs_you: false }] }) }))[0].doubts ?? [],
    'a message': async (said) => (await writeMessage({ job, purpose: 'intro', channel: 'Email', ask: answers({ subject: 'Hello', note: null, body: said }) })).doubts,
    'a note to someone they know': async (said) => { await writeAsk({ company: 'Quillstack', name: 'Noor Ashby', how: 'We studied together', last: 'recent' }, root, answers({ message: said, forward: null, over: false })); return Object.values(loadAsks(root))[0].doubts; },
    'the introduction to a company': async (said) => (await writePitch({ company: emptyCompany('Quillstack'), research: {}, root, ask: answers({ need: 'They have no search.', evidence: [], role: 'Engineer', first_90_days: ['Build it.', 'Measure it.'], proof: 'You know billing.', who: 'the head of engineering', risk: 'None found.', conviction: 4, message: said, try_first: null }) })).doubts,
  };
  for (const [kind, doubts] of Object.entries(kinds)) {
    assert.ok((await doubts('I have 5 years of experience with Go.')).includes('I have 5 years of experience with Go'), kind);
    assert.deepEqual(await doubts('I moved the billing system to Go.'), [{ claim: 'I moved the billing system to Go', line: 'Helped the payments team move the billing system to Go' }], kind);
    for (const said of ['I helped the payments team move the billing system to Go.', 'I worked with the payments team on the move of its billing system to Go.']) assert.deepEqual(await doubts(said), [], `${kind}: ${said}`);
  }

  // A proof in a study has no place for a doubt, so it is asked about once and then kept.
  const study = (proof) => ({ fit: { work: 5, skills: 5, level: 5, place: 5, company: 5 }, needs: [{ need: 'Go', quote: 'Go', importance: 'must', match: 'strong', proof }], dealbreakers: [], decision: 'Apply', verdict: 'Apply.', closes_on: null, where: { quote: null, permission_quote: null, countries: [], permission: null }, legitimacy: { tier: 'High Confidence', signals: [], doubt: null }, gaps: [], strengths: [], level_plan: '', risks: [], ask_first: [], ask_you: null, pay: { stated: null, market: 'Not known.', found: null, more: null } });
  const tries = async (proof) => { let said; await evaluateJob({ job, post: 'You write Go.', research: {}, ask: async ({ check }) => { said = [0, 1].map((attempt) => check(study(proof), attempt, '')); return study(proof); } }); return said; };
  const [first, second] = await tries('You moved the billing system to Go.');
  assert.match(first, /in the proof for "Go", .*leaves out "Helped"/);
  assert.equal(second, null);
  assert.match((await tries('You moved the billing system to Go in 9 days.'))[0], /the number 9.*leaves out "Helped"/s, 'another fault on the first try does not hide it');
  assert.deepEqual(await tries('You helped the payments team move its billing system to Go.'), [null, null]);
});
