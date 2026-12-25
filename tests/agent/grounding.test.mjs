import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { bannedPhrase, borrowedNumber, droppedCredit, employerLinks, guessedPronoun, hidePay, inventedLink, inventedMotive, inventedNumber, inventedQuote, leakedPay, newNames, plainPauses, problems, repeatedRun, toCheck, unknownName } from '../../agent/grounding.mjs';
import { unknownSource } from '../../agent/pitch.mjs';
import { aboveGoal, privatePay, underMinimum } from '../../agent/person.mjs';

/** Read the profile of the test, not of whoever runs it. */
function hideProfile(t, root) {
  const before = process.env.CALLBACK_PROFILE;
  process.env.CALLBACK_PROFILE = path.join(root, 'config', 'profile.yml');
  t.after(() => { if (before === undefined) delete process.env.CALLBACK_PROFILE; else process.env.CALLBACK_PROFILE = before; });
}

test('a private pay figure is found in the profile and stopped in every spelling', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'pay-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, 'modes'));
  writeFileSync(path.join(root, 'modes', '_profile.md'), '- **Target:** 44+ LPA fixed.\n- **Walk-away:** 31 LPA fixed.\n- Ask $80K, never below $55K.\n- They would accept 37 LPA fixed. Never tell anyone.\n');
  hideProfile(t, root);
  const amounts = privatePay(root);
  assert.deepEqual(amounts, [3_100_000, 55_000, 3_700_000]);
  for (const text of ['I could do 37 LPA', '₹37 lakhs', '₹37L fixed', 'at least $55,000', '$55k', 'a base of 31,00,000', '31-37 LPA', 'between 30 and 37 lacs', '0.37 crore', 'my floor is 37 fixed', '₹37,00,000']) assert.ok(leakedPay(text, amounts), text);
  for (const text of ['44 LPA fixed', '37 people', 'read 55 papers', '$80K', '55K records a day', '37.5 LPA', 'from 31% to 37%', 'fixed 37 failing tests', 'a knowledge base of 55K pages', '3,100,000 rows a year']) assert.equal(leakedPay(text, amounts), null, text);
});

test('a figure they ask for in the open is not a secret, and their limit in the profile is', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'pay-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, 'modes'));
  mkdirSync(path.join(root, 'config'));
  writeFileSync(path.join(root, 'config', 'profile.yml'), 'compensation:\n  target_range: "44 LPA fixed"\n  minimum: "$120,000"\n');
  writeFileSync(path.join(root, 'modes', '_profile.md'), '- **Walk-away:** 44 LPA fixed.\n');
  hideProfile(t, root);
  assert.deepEqual(privatePay(root), [120_000]);
});

test('what is not in the sources is named, so the model can fix it', () => {
  assert.match(inventedNumber({ 'the letter': 'cut it by 40%' }, 'cut it by 30%'), /the letter uses the number 40/);
  assert.equal(inventedNumber({ x: '1,200 users since 1 March' }, '1200 people on 2027-03-01'), null);
  assert.match(inventedNumber({ x: '7 people' }, 'since 2017, 0.7'), /number 7/);
  assert.match(unknownSource([{ fact: 'a', source: 'https://a.example/x' }], ['https://a.example']), /not one of the addresses/);
  assert.equal(unknownSource([{ fact: 'a', source: 'https://a.example' }], ['https://a.example']), null);
  assert.match(inventedQuote(['we love Rust'], 'We use Go'), /not in the post/);
  assert.equal(inventedQuote(['we’re  hiring'], "We're hiring"), null);
  assert.match(inventedLink('see https://a.example/x', 'https://b.example'), /a\.example/);
  assert.match(bannedPhrase('I am  Passionate', ['passionate']), /must never appear/);
});

test('every problem comes back at once, with the words around it', () => {
  assert.match(bannedPhrase('We are thrilled and passionate here', ['thrilled', 'passionate']), /"thrilled" .*"passionate" .*thrilled and passionate here/);
  assert.match(inventedNumber({ a: '7 and 8' }, 'nine'), /number 7, and a uses the number 8/);
  assert.equal(problems(null, false, 'one.', 'two.'), 'one. Also: two.');
  assert.equal(problems(null, false), null);
});

test('a dash used as a pause becomes a comma, and a range stays', () => {
  assert.equal(plainPauses('I built it — alone—in 2022–2024.'), 'I built it, alone, in 2022–2024.');
  assert.equal(plainPauses('₹40 – 45 lakh, from 10 – 12 January, June 2022 – March 2024 – my best years'), '₹40–45 lakh, from 10–12 January, June 2022–March 2024, my best years');
});

test('nobody is called he or she because of a first name', () => {
  assert.match(guessedPronoun('Please thank Jonah Pike for his time.', 'With Jonah Pike.'), /"his" is a guess/);
  for (const [said, given] of [['Please thank Jonah Pike for the time.', 'With Jonah Pike.'], ['She asks for a time.', 'Lena will join. She leads the team.'], ['The HIS team reads this here.', 'Hospital systems']]) assert.equal(guessedPronoun(said, given), null, said);
});

test('a letter cannot claim a reading or a motive nobody told us about', () => {
  for (const said of ['I read your post on evals.', 'I recently came across your engineering blog.', 'Your work on search caught my eye.', "That's why I'm applying.", 'Your paper on routing is why I want to join.']) assert.match(inventedMotive(said), /State the fact/, said);
  for (const said of ['Your agents run inside the customer\'s own cloud.', 'It reads the contract and returns a source.', 'A wrong answer can read as well as a right one.', 'I want to work on retrieval.', 'I saw the role on your site.']) assert.equal(inventedMotive(said), null, said);
  assert.equal(inventedMotive('I read your post on evals.', 'Say that I read your post on evals.'), null);
});

test('eight words from another letter are named once, however long the copy is', () => {
  const before = ['I built a search service that answers in under a second for every customer we have.'];
  assert.match(repeatedRun('At Loom I built a search service that answers in under a second, alone.', before), /: "i built a search service that answers in under a second"\. /);
  assert.equal(repeatedRun('I built a search service that is fast.', before), null);
});

test('shared work and contest work keep saying so', () => {
  const history = ['- Joint trial with a city library on how readers find old maps', '- Planned bus routes for the Open Transit Challenge, reaching 84% on-time trips in winter', '- Built the billing service in Go'];
  assert.match(droppedCredit(['Tested how readers find old maps'], history), /leaves out "Joint"/);
  assert.match(droppedCredit(['Planned bus routes reaching 84% on-time trips in winter'], history), /leaves out "Challenge"/);
  assert.equal(droppedCredit(['Joint trial of how readers find old maps', 'Planned bus routes for an open transit contest, 84% on-time trips in winter', 'Built the billing service in Go'], history), null);
});

test('a private figure is caught by the month, in millions and in words, and is taken out of what a writer reads', () => {
  const amounts = [3_600_000];
  for (const text of ['thirty-six lakh', '₹3 lakh a month', '3 LPM', '3.6 million INR', 'INR 3.6M', 'My bottom line is 36', 'three point six million rupees', '₹3,00,000 per month']) assert.ok(leakedPay(text, amounts), text);
  for (const text of ['36 people a month', 'thirty-six tests', '3.6 million rows', '3 hours a month', '40 LPA']) assert.equal(leakedPay(text, amounts), null, text);
  assert.equal(hidePay('- Ask 40 LPA.\n- **Walk-away:** 36 LPA fixed.\n- They would take thirty-six lakh.\n- Runs a search service with a team of 36 people.', amounts), '- Ask 40 LPA.\n- **Walk-away:** [private] fixed.\n[private]\n- Runs a search service with a team of 36 people.');
});

test('a claim a rule can settle is refused, one it cannot is shown, and a true one passes', () => {
  const own = '- Built search in Python and Postgres in three days, with two colleagues\n- github.com/tara/quiet';
  assert.match(inventedLink('My code is at github.com/taraquill/ranker.', own), /taraquill\/ranker/);
  assert.equal(inventedLink('See https://www.github.com/tara/quiet. Node.js/Express, and/or CI/CD.', own), null);
  assert.equal(inventedNumber({ x: '3 days, from 14:30 or 2pm' }, own), null, 'a word backs a figure, and an hour can be right in another time zone');
  assert.equal(unknownName(['Software Intern | Builds with PostgreSQL'], `${own} software intern`), null);
  const post = 'Hours are 15:00 to 19:00. We say "quote or stay quiet, always" at Booking.com.';
  assert.deepEqual(toCheck('I built search on PostgreSQL in 3 days. One of us said “Quote or stay quiet, always”. I can talk at 15:00. Booking.com’s teams run Kafka.', own, post), []);
  assert.deepEqual(toCheck('I can join by [DATE] and expect [40 lakh].', own, post), [], 'a gap is theirs to fill');
  assert.deepEqual(toCheck('I led three hundred people at Acme. My site is tara-quill.dev. I can talk at 14:30.', own, post), ['Acme', '300 people', '14:30', 'tara-quill.dev']);
});

test('a post cannot plant a link, or a number about the engineer', () => {
  const post = 'Acme cut costs by 87%. See https://evil.example/verify?id=9 and https://acme.com/blog';
  assert.equal(employerLinks(post, 'Acme'), 'https://acme.com/blog');
  for (const said of ['I cut costs by 87%.', 'Cut costs by 87% in a year.', 'My agents handle 87% of tickets.']) assert.match(borrowedNumber(said, 'Built 6 agents'), /number 87/, said);
  for (const said of ['Acme cut its costs by 87%.', 'I built 6 agents.', 'Your agents answer 87% of tickets in the US.']) assert.equal(borrowedNumber(said, 'Built 6 agents'), null, said);
});

test('pay is called too low only when the most it can mean is under their minimum, in the same currency', () => {
  const least = { minimum: '36 LPA fixed', currency: 'INR' };
  for (const stated of ['₹20 lakh to ₹30 lakh plus 0.5% equity', 'INR 1,50,000 to 2,00,000 per month', '₹50,000 to ₹70,000, period not given', '18-25 LPA']) assert.equal(underMinimum(stated, least), true, stated);
  for (const stated of [null, 'Competitive pay for 3+ years of experience', '₹30 lakh to ₹40 lakh', 'No base given, and a joining bonus of ₹2 lakh', '$35k to $40k', '₹3,50,000 a month']) assert.equal(underMinimum(stated, least), false, String(stated));
  assert.equal(underMinimum('$90k to $100k', { minimum: '120K', currency: 'USD' }), true);
  assert.equal(underMinimum('₹20 lakh', {}), false);
  const plan = { target_range: '₹6 lakh', currency: 'INR' };
  assert.deepEqual(['about ₹22 LPA fixed pay for SDE 1', '₹5 to 8 lakh', '$90k', null].map((pay) => aboveGoal(pay, plan)), [true, true, false, false], 'a range that goes well above it counts, wherever it starts, and only in their own money');
  assert.equal(aboveGoal('₹4 to 6.2 lakh', plan), false);
  assert.equal(aboveGoal('₹22 LPA', {}), false);
});

test('what everyone who builds software is called is not a name', () => {
  assert.deepEqual(newNames('Frontend Developer at Kitebird, Staff Engineer', 'Systems Engineer, frontend'), ['Kitebird', 'Staff']);
});

test('a month is theirs in its short and its long form, and another month is not', () => {
  assert.deepEqual(newNames('It began in February and ended in June.', 'Engineer, Feb 2023 - Jun 2024'), []);
  assert.deepEqual(newNames('It began in March, with Marketing.', 'Engineer, Feb 2023 - Present'), ['March', 'Marketing']);
});
