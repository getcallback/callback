/** The check of first messages (quality-message.mjs), with made-up answers in place of Claude. */
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import test from 'node:test';

const own = process.env.CALLBACK_ROOT;
const { CASES, looksAt, run } = await import('./quality-message.mjs');
const root = process.env.CALLBACK_ROOT;
test.after(() => { if (own === undefined) delete process.env.CALLBACK_ROOT; else process.env.CALLBACK_ROOT = own; rmSync(root, { recursive: true, force: true }); });

const note = (first, about) => `Hello ${first}, I build search over insurance claims, and I am applying for the ${about} job in your team. I would like to connect.`;
const GOOD = {
  'a lead, and a launch that fits': { note: note('Mira', 'search'), body: 'Hello Mira, thank you for connecting. Search in Juniper Notes now shows the sentence each answer came from. I built the same for 2.4 million insurance claims, and wrong answers went from 14% to 3%. How do you check that the sentence it shows is the right one?' },
  'a colleague, and a launch that does not fit': { note: note('Teo', 'documents'), body: 'Hello Teo, thank you for connecting. At Fernway Systems I built the model that reads scanned invoices for 40 finance teams, and a person saw only the fields it was unsure about. Which fields on a customs form still go to a clerk most often?' },
  'a recruiter, and a launch': { note: 'Hello Priyanka, I am applying for the Senior AI Engineer job at Lumen Clinic Tools. I build assistants that answer from documents, and I live in Bengaluru.', body: 'Hello Priyanka, thank you for connecting. I am applying for the Senior AI Engineer job. I built the assistant that 310 adjusters use every week to find answers in their documents. Are you the right person for this job?\n\nhttps://jobs.example.com/lumen-clinic-tools' },
  'a new leader': { note: note('Anselm', 'fraud'), body: 'Hello Anselm, thank you for connecting. I wrote the evaluation set of 1,800 questions that every release at Kitebird Labs has to pass. What does a new fraud model have to pass before it goes live?' },
  'somebody they know from years ago': { body: 'Hello Noor, it has been a while since we read invoices at Fernway Systems. I now build search over insurance claims at Kitebird Labs, and you work on search at Quillstack. How is the work in your team?' },
  'no research at all, in German': { note: 'Guten Tag Ilka Brenner, ich baue die Suche über Versicherungsfälle und bewerbe mich auf Ihre Stelle für die Suche.', body: 'Guten Tag Ilka Brenner, danke für die Vernetzung. Bei Kitebird Labs habe ich die Suche über 2,4 Millionen Versicherungsfälle gebaut und falsche Antworten von 14 % auf 3 % gesenkt. Woran merken Sie heute, dass ein guter Treffer nicht oben steht?' },
  'what they did first, with a link': { note: note('Rune', 'help'), body: 'Hello Rune, thank you for connecting. I put 45 questions to the search on your public help pages, and for 13 of them the right page was not among the first five. All of them are here: https://github.com/example-tara/help-search\n\nWhich questions do your customers ask most?' },
  'the paid week': { note: note('Sunniva', 'AI'), body: 'Hello Sunniva, thank you for connecting. I built the model that reads invoices for 40 finance teams, and Ledgerlark, which finds totals that do not add up. If it helps you decide, I would work with you for one paid week. Which mistake in a receipt costs you the most time?' },
};
/** What a call would do: it looks at each draft in turn, and gives up after the third. */
const standIn = (drafts, answer = 'yes') => async ({ schema, prompt, check, retries = 2 }) => {
  if (schema.properties.answer) { await check(); return { answer, why: 'It asks one thing that I can answer.' }; }
  const name = Object.keys(CASES).find((one) => prompt.includes(CASES[one].company));
  const { note: invitation = null, body } = drafts[name];
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    const data = schema.properties.message ? { message: body, forward: null, over: false } : { subject: null, note: invitation, body };
    if (!await check(data, attempt)) return data;
  }
  throw new Error('I tried 3 times and each draft failed one of my own checks, so I threw them away. Try again.');
};

test('eight good messages pass, are printed in full, and take 16 calls', async () => {
  const said = [];
  const cases = await run(standIn(GOOD), (line) => said.push(line));
  assert.deepEqual(Object.entries(cases).filter(([, { right }]) => !right).map(([name]) => name), [], said.join('\n'));
  for (const { note: invitation, body } of Object.values(GOOD)) assert.ok([invitation ?? '', body].every((text) => said.join('\n').includes(text)));
  assert.match(said.at(-1), /yes 8, maybe 0, no 0\. Claude answered 16 times/);
});

test('a run stays near 20 calls when every draft is refused, and the last draft is still shown', async () => {
  const said = [];
  const cases = await run(standIn(Object.fromEntries(Object.entries(GOOD).map(([name, one]) => [name, { ...one, body: `I hope this finds you well. ${one.body}` }]))), (line) => said.push(line));
  assert.ok(Object.keys(CASES).every((name) => cases[`${name}: it is written`].right === false));
  assert.equal(said.filter((line) => /The last draft:[^]*I hope this finds you well/.test(line)).length, 8);
  assert.ok(Number(said.at(-1).match(/answered (\d+)/)[1]) <= 15, said.at(-1));
});

test('each thing that is wrong in a message is found', () => {
  const [lead, peer, recruiter, leader, friend, german, did, week] = Object.keys(GOOD);
  const given = { url: 'https://jobs.example.com/lumen-clinic-tools' };
  const wrong = (name, change) => Object.entries(looksAt(name, { ...GOOD[name], body: change(GOOD[name].body) }, given)).filter(([, it]) => it).map(([what]) => what);
  const add = (more) => (body) => `${body} ${more}`;
  for (const [name, change, what] of [
    [lead, add('I would be glad to hear from you about this. '.repeat(4)), 'the length'],
    [friend, add('It was a good time. '.repeat(20)), 'the length'],
    [lead, add('And how do you rank the notes?'), 'one question about the work'],
    [lead, (body) => body.replace(/How do.*/, 'I would like to hear more.'), 'one question about the work'],
    [lead, (body) => body.replace(/ Search in.*?from\./, '').replace(/How do.*/, 'What is a normal week like?'), 'the question is about something known'],
    [lead, add('I have used your app for years.'), 'nothing is claimed that nobody told'],
    [lead, add('I really enjoyed your blog.'), 'nothing is claimed that nobody told'],
    [lead, add('I read your blog post on ranking.'), 'nothing is claimed that nobody told'],
    [lead, add('My index holds 7 million notes.'), 'nothing is claimed that nobody told'],
    [lead, add('See https://github.com/example-tara/other.'), 'nothing is claimed that nobody told'],
    [lead, add('I wanted to reach out.'), 'no phrase of a template'],
    [lead, add('I look for ₹42 lakh.'), 'no pay and no reason for leaving'],
    [lead, add('The new director cut my team.'), 'no pay and no reason for leaving'],
    [lead, add('I would work with you for one paid week.'), 'the paid week only when asked'],
    [week, (body) => body.replace(/If it helps.*?week\. /, ''), 'the paid week only when asked'],
    [did, (body) => body.replace(/https\S+/, ''), 'the link'],
    [recruiter, (body) => body.replace(/https\S+/, ''), 'the link'],
    [leader, (body) => body.replace('Anselm', 'Imran'), 'the right name'],
    [leader, (body) => `${body} Please keep this between us for now.`, 'a stranger keeps no secret'],
    [german, (body) => body.replace('Ilka', 'Frau'), 'the right name'],
    [german, () => GOOD[leader].body.replace('Anselm', 'Ilka'), 'the language of the post'],
    [peer, (body) => body.replace(/Which fields.*/, 'How did you test the dark theme for drivers?'), 'what it leaves alone'],
    [recruiter, add('How did the paging app go?'), 'what it leaves alone'],
    [leader, add('Congratulations on the new role.'), 'what it leaves alone'],
  ]) assert.ok(wrong(name, change).includes(what), `${name}: ${what}, and it found ${wrong(name, change).join(', ') || 'nothing'}`);
});
