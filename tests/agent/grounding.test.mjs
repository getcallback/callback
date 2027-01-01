import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { bannedPhrase, historyParts, inOnePart, newWording, borrowedNumber, droppedCredit, employerLinks, endedOtherwise, foreignName, guessedPronoun, hidePay, inventedLink, inventedMotive, inventedNumber, inventedQuote, isTheirTrade, leakedPay, ledNobody, newNames, opensAsDuty, overclaims, plainPauses, problems, repeatedRun, sameCount, sentences, toCheck, unknownName } from '../../agent/grounding.mjs';
import { unknownSource } from '../../agent/pitch.mjs';
import { aboveGoal, belowMinimum, privatePay, underMinimum } from '../../agent/person.mjs';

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

test('a private figure alone, without a unit or a word for pay, is stopped, and a count of something stays', () => {
  const amounts = [2_800_000, 28_000];
  for (const text of ['I make 28 now.', 'I am at 28 right now.', '- I get 28, all fixed.', 'My company gives me 28.', 'Now 28, looking for 45.', 'I would join at 28.', '28 or more would work.', 'CCTC 28, ECTC 45', 'I am on 28 plus bonus.', 'Ich verdiene jetzt 28.', 'Unter 28.000 wechsle ich nicht.', 'My salary is 28,000 of the 40,000 in my band.']) assert.ok(leakedPay(text, amounts), text);
  assert.match(leakedPay('I built the search. My first flat was on floor 28. Then I moved.', amounts), /in “[^”]*on floor 28/, 'the writer reads which words, also when they are about no pay');
  for (const text of ['We are at 28 now, up from 12 services.', 'I was 28 when I moved to Pune.', 'I will be 28 in May.', 'I took the error rate from 28 to 4.', 'I make 28 dashboards refresh.', 'I currently maintain 28 pipelines.', 'Now 28 pass, and 3 fail.', 'At least 28 teams use it.', 'At a minimum 28 of the 40 teams use it.', 'We got it down to 28.', 'Ich habe jetzt 28 Dienste.', '28']) assert.equal(leakedPay(text, amounts), null, text);
});

test('a sum among their notes on pay is private unless they ask for it or it is what others pay', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'pay-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const folder of ['modes', 'config']) mkdirSync(path.join(root, folder));
  writeFileSync(path.join(root, 'config', 'profile.yml'), 'compensation:\n  target_range: "45 LPA"\n');
  hideProfile(t, root);
  const secret = (note) => { writeFileSync(path.join(root, 'modes', '_profile.md'), `## Your Comp Targets\n\n- ${note}\n`); return privatePay(root); };
  for (const note of ['Below 36 LPA is a no', '36 LPA or I stay', 'Tarn pays 36 LPA', 'Nothing under 36, please', '36 or more', 'I need 36 to move', '36 is my bottom line']) assert.ok(secret(note).includes(3_600_000), note);
  for (const note of ['I want 45 LPA, and 50 LPA in big cities', '45 LPA works for me', 'Market: 50 to 70 LPA', 'Relocation up to 5 lakh', 'At least 25 days of leave', 'I need 30 days to move', 'A team of 5 or more']) assert.deepEqual(secret(note), [], note);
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
  assert.equal(inventedNumber({ x: '1,200,000 users' }, '1.2 million users'), null);
  assert.match(inventedNumber({ x: '500,000 users' }, 'a team of 5'), /number 500,000/);
  // A letter in German writes 210.000. An English source keeps its point.
  assert.equal(inventedNumber({ x: '210.000 Nutzer, 4,1 s und 1.200 Testfälle' }, '210,000 users, 4.1 s, 1,200 test cases'), null);
  assert.match(inventedNumber({ x: '310.000 Nutzer' }, '210,000 users'), /number 310\.000/);
  assert.match(inventedNumber({ x: '1250 s' }, 'p99 of 1.250 s'), /number 1250/);
  assert.match(unknownSource([{ fact: 'a', source: 'https://a.example/x' }], ['https://a.example']), /not one of the addresses/);
  assert.equal(unknownSource([{ fact: 'a', source: 'https://a.example' }], ['https://a.example']), null);
  assert.match(inventedQuote(['we love Rust'], 'We use Go'), /not in the post/);
  assert.equal(inventedQuote(['we’re  hiring'], "We're hiring"), null);
  assert.match(inventedLink('see https://a.example/x', 'https://b.example'), /a\.example/);
  const cut = 'Tara Quill, linkedin.com/in/tara-\n quill-engineer, github.com/tara\nPune';
  assert.equal(inventedLink('linkedin.com/in/tara-quill-engineer', cut), null, 'a PDF broke it over two lines');
  assert.match(inventedLink('github.com/tarapune', cut), /tarapune/, 'the next word is no part of the address');
  assert.match(bannedPhrase('I am  Passionate', ['passionate']), /must never appear/);
});

test('every wrong quote is named at once, and a true one beside them is not', () => {
  assert.equal(inventedQuote(['We use Go', 'we love Rust', null, 'we pay well', 'we love Rust'], 'We use Go'), 'the quote "we love Rust", and the quote "we pay well" is not in the post. Copy the words exactly, or use null.');
});

test('the name of a permit is no number', () => {
  assert.equal(inventedNumber({ x: 'No company that will not do an H-1B transfer, or an E-3.' }, 'I hold a visa.'), null);
  assert.match(inventedNumber({ x: 'They raised $1B for 3 teams.' }, 'I hold an H-1B.'), /1B.*3|3.*1B/s);
});

test('a number in the digits of another script is the same number', () => {
  assert.equal(inventedNumber({ a: 'since 2021, 40 people' }, '٢٠٢١, ４０ 人'), null);
  assert.match(inventedNumber({ a: 'since 2019' }, '٢٠٢١'), /number 2019/);
  assert.match(inventedNumber({ a: '५० लोग' }, '40 people'), /number 50/);
});

test('a day that was given may be said in any form, and backs no other number', () => {
  const says = (a) => inventedNumber({ a }, 'We use Go', ['2025-10-03', null, 'soon']);
  assert.deepEqual(['posted on 3 October 2025', 'October 3rd, 2025', '2025-10-03', 'since 3 Oct.', 'open since October 2025'].map(says), [null, null, null, null, null]);
  for (const [text, n] of [['3 years of Go', 3], ['30 October 2025', 30], ['October 4', 4], ['3 October 2024', 2024], ['142 people in 2025', 142]]) assert.match(says(text), new RegExp(`number ${n}\\b`), text);
});

test('every problem comes back at once, with the words around it', () => {
  assert.match(bannedPhrase('We are thrilled and passionate here', ['thrilled', 'passionate']), /"thrilled" .*"passionate" .*thrilled and passionate here/);
  assert.equal(inventedNumber({ a: '5 years 0 months, or 5 years and 0 months' }, '5 years as an engineer'), null, 'the way a form asks for it');
  assert.match(inventedNumber({ a: '0 months of notice, 5 years 3 months' }, '5 years'), /number 0, and a uses the number 3/);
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
  for (const said of ['I read your post on evals.', 'I recently came across your engineering blog.', 'Your work on search caught my eye.', "That's why I'm applying.", 'Your paper on routing is why I want to join.', 'This is why I wrote to you.']) assert.match(inventedMotive(said), /State the fact/, said);
  for (const said of ['Your agents run inside the customer\'s own cloud.', 'It reads the contract and returns a source.', 'A wrong answer can read as well as a right one.', 'I want to work on retrieval.', 'I saw the role on your site.', 'That is why I wrote the checking tool as well as the copying tool.']) assert.equal(inventedMotive(said), null, said);
  assert.equal(inventedMotive('I read your post on evals.', 'Say that I read your post on evals.'), null);
  const own = '- I sat with the log for two days until I saw that it was always two bookings in the same second';
  assert.equal(inventedMotive('I sat with the log, until I saw that it was always two bookings.', '', own), null);
  assert.match(inventedMotive('I saw that your team books in the same second.', '', own), /"i saw that"/i, 'the rest of the sentence is not theirs');
});

test('"my job ended" is never told as more than that', () => {
  const told = 'Asked "What makes you look now?" Said by them on 2026-12-30: "My job ended"';
  for (const said of ['I was laid off in October.', 'My role was cut.', 'After the layoffs I took a month.', 'I was let go.', 'My contract ended in May.', 'I resigned in May.', 'I decided to leave.', 'I was fired.', 'Mir wurde betriebsbedingt gekündigt.', 'The company let me go last May.', 'My contract with Acme came to an end.', 'My fixed-term contract has now ended.', 'My role at Acme was cut.', 'I handed in my notice.', 'My employment was terminated.', 'It was part of a workforce reduction.']) assert.match(endedOtherwise(said, told) ?? '', /says how a job of theirs ended/, said);
  for (const said of ['My job ended in October.', 'I built the retry queue, so no event fired twice.', 'I left Acme in May.', 'Our contract tests ended the outages.', 'My role covered two teams, and the build was cut from 9 minutes to 2.', 'I added redundancy.', 'My contract work ended up saving two days.', 'My role at Acme was to cut costs.', 'Let me go through my work.', 'My team at Acme cut costs.']) assert.equal(endedOtherwise(said, told), null, said);
  for (const said of ['I lost my job in October.', 'My role ended in a restructuring.', 'My job at Acme ended because of a company-wide reorganisation.', 'Meine Stelle wurde gestrichen.', 'Meine Stelle fiel im Mai weg.']) assert.match(endedOtherwise(said, told) ?? '', /says how a job of theirs ended/, said);
  for (const said of ['I led the restructuring of the billing code.', 'My role ended up in the platform team.', 'Meine Stelle war im Team für Zahlungen.']) assert.equal(endedOtherwise(said, told), null, said);
  assert.equal(endedOtherwise('I was laid off in October.', '"My team was cut"'), null, 'and what they said themselves can be said');
  for (const [said, own] of [['My role was cut.', 'Meine Stelle wurde gestrichen'], ['I lost my job in May.', 'I was laid off'], ['I was laid off.', 'my role ended in a restructuring']]) assert.equal(endedOtherwise(said, own), null, own);
  assert.match(endedOtherwise('I was fired in May.', 'I lost my job'), /fired/, 'a job that is lost does not say how');
});

test('eight words from another letter are named once, however long the copy is', () => {
  const before = ['I built a search service that answers in under a second for every customer we have.'];
  assert.match(repeatedRun('At Loom I built a search service that answers in under a second, alone.', before), /: "i built a search service that answers in under a second"\. /);
  assert.equal(repeatedRun('I built a search service that is fast.', before), null);
  assert.equal(repeatedRun('Read it: https://example.com/a/long/way/to/one/small/page/of/mine', ['See https://example.com/a/long/way/to/one/small/page/of/mine now']), null);
});

test('shared work and contest work keep saying so', () => {
  const history = ['- Joint trial with a city library on how readers find old maps', '- Planned bus routes for the Open Transit Challenge, reaching 84% on-time trips in winter', '- Built the billing service in Go'];
  assert.match(droppedCredit(['Tested how readers find old maps'], history), /leaves out "Joint"/);
  assert.match(droppedCredit(['Planned bus routes reaching 84% on-time trips in winter'], history), /leaves out "Challenge"/);
  assert.equal(droppedCredit(['Joint trial of how readers find old maps', 'Planned bus routes for an open transit contest, 84% on-time trips in winter', 'Built the billing service in Go'], history), null);
  assert.equal(droppedCredit(['Built an assistant that books lab time'], ['- Built an AI co-scientist, an assistant that books lab time']), null, 'a co-scientist is a tool');
  assert.equal(droppedCredit(['Wrote 12 modules for the move to AWS', 'One of three engineers who moved the billing system'], ['- Supported the move to AWS by writing 12 modules', '- Helped move the billing system with two other engineers']), null, 'both say what they did and with whom');
  assert.match(droppedCredit(['Led the search rewrite for 40 shops'], ['- Co-led the search rewrite for 40 shops']), /leaves out "Co-led"/);
  const part = ['- Involved in migration of the billing monolith to services, wrote the rollback scripts', '- Contributed to the search service by building its cache', '- Built the login service, which supported three million people'];
  assert.match(droppedCredit(['Migrated the billing monolith to services'], part), /leaves out "Involved in"/);
  assert.match(droppedCredit(['Owned the search service cache'], part), /leaves out "Contributed to"/);
  assert.equal(droppedCredit(['Took part in the migration of the billing monolith to services', 'Wrote the rollback scripts for the billing migration', 'Built the cache of the search service', 'Opened the login service to three million people'], part), null);
});

test('a private figure is caught by the month, in millions and in words, and is taken out of what a writer reads', () => {
  const amounts = [3_600_000];
  for (const text of ['thirty-six lakh', '₹3 lakh a month', '3 LPM', '3.6 million INR', 'INR 3.6M', 'My bottom line is 36', 'three point six million rupees', '₹3,00,000 per month']) assert.ok(leakedPay(text, amounts), text);
  for (const text of ['36 people a month', 'thirty-six tests', '3.6 million rows', '3 hours a month', '40 LPA']) assert.equal(leakedPay(text, amounts), null, text);
  assert.equal(hidePay('- Ask 40 LPA.\n- **Walk-away:** 36 LPA fixed.\n- They would take thirty-six lakh.\n- Runs a search service with a team of 36 people.', amounts), '- Ask 40 LPA.\n- **Walk-away:** [private] fixed.\n[private]\n- Runs a search service with a team of 36 people.');
});

test('a limit for their pay is hidden without a word for pay, and a true line with the same number stays', () => {
  const amounts = [62_000];
  for (const note of [
    'Never go below 62k for any job', 'Not under 62,000.', 'At least 62k', '- At least 62,000 gross', 'I would not go below 62,000.', "I won't work for less than 62k.", 'Nothing under 62k please.', 'Never below sixty-two thousand.', 'I would move for 62,000 at the very least.', 'Never below 62', 'I did not want to go below 62k.', 'Below 62k I say no.', 'At least 62k in Berlin',
    'Nie unter 62.000 für eine Stelle', 'Mindestens 62.000 brutto', 'Unter 62.000 gehe ich nicht.', 'Mein Gehalt soll 62.000 sein.',
    'Unter 62k würde ich nicht wechseln.', 'Ich würde nicht unter 62k wechseln.', 'Für weniger als 62k will ich nicht wechseln.', 'Alles unter 62k lehne ich ab.', 'Schmerzgrenze: 62k', 'Anything below 62k I turn down.',
    'Asked "What pay do you expect from your next job, wherever in the world it is?" "62,000"', 'Asked "Gehaltsvorstellung" Said by them on 2027-01-02: "62.000"', 'Asked "What pay do you expect?" "It depends. Sixty-two thousand."',
  ]) assert.doesNotMatch(hidePay(note, amounts), /62|sixty/i, note);
  for (const line of [
    'At least 62,000 users', 'Serves at least 62,000 users', 'Grew the list to at least 62,000', 'Latency under 62 ms', 'Errors below 62 percent', '62k requests a day', 'Never below 62k requests a second', 'Not under 62,000 rows', 'At least 62k a day', 'Load never fell below 62k', 'Load does not go below 62k.', 'At least 62,000 in one day', 'At least 62 in Berlin', 'At least 62,000 in Berlin used it', 'The score was not below 62.', 'Below 62 I pass the test', 'Cut open tickets from 62 to 40', 'A team of 62',
    'Mindestens 62.000 Nutzer', 'Antwortzeit unter 62 ms', 'Nie unter 62.000 Anfragen am Tag', 'Unter 62.000 Zeilen läuft es nicht langsamer', 'Unter 62.000 Zeilen würde ich nicht umbauen', 'Den Dienst unter 62.000 Anfragen nicht wechseln', 'Fehlerquote unter 62 Prozent', 'Tickets von 62 auf 40 gesenkt', 'Gehaltsabrechnung für 62.000 Mitarbeiter',
    'Asked "How many people used it?" "62,000"',
  ]) assert.deepEqual([hidePay(line, amounts), leakedPay(line, amounts)], [line, null]);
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

test('every fault of a kind is named at once, so one more try can mend them all', () => {
  assert.match(borrowedNumber('I run 25 services. I like that you have 300 shops. You have 40 people.', 'Built 6 agents'), /number 25.*number 300(?!.*number 40)/s);
  assert.match(foreignName(['Mess app: Flask', 'Mess app', 'Mess app: speed'], ['- **Mess app** (Flask) -- Counts meals']), /"Mess app: Flask", and "Mess app: speed" is not a project/);
  assert.equal(foreignName(['Mess app'], ['- **Mess app** (Flask) -- Counts meals']), null);
});

test('a count in other words is the same count, and another count is not', () => {
  const own = 'It began as a 2 week experiment. Latency 95 s -> 31 s. Food thrown away was 40 kg a day and now it is around 25 kg. Before this we had 200 tickets per week for wrong status, after this it is about 15\nA crew of 7 nodes.';
  const same = (claim, text) => sameCount(claim, text, own);
  assert.deepEqual([same('2 weeks', 'a 2-week experiment'), same('95 seconds', 'from 95 seconds'), same('25 kg a day', 'to 25 kg a day'), same('15 tickets', 'about 15 of these tickets')], [true, true, true, true]);
  assert.deepEqual([same('3 weeks', 'a 3-week trial'), same('95 minutes', 'from 95 minutes'), same('30 kg a day', 'to 30 kg a day'), same('25 kg a week', 'to 25 kg a week'), same('25 lb a day', 'to 25 lb a day'), same('7 tickets', '7 tickets'), same('15 parcels', '15 parcels')], Array(7).fill(false));
  const spoken = (claim, own) => sameCount(claim, '', own);
  assert.deepEqual([spoken('45 requests', 'vLLM on 2 GPUs, 45 req/s'), spoken('45 requests', 'vLLM on 45 GPUs')], [true, false]);
  assert.deepEqual([spoken('84%', 'in the first three 71 percent of the time, now it is 84. That was four months'), spoken('84%', '71 percent of the time, and 84 people use it'), spoken('84%', 'It was 71 before, now 84')], [true, false, false], 'a number takes the sign of the one it is held against');
});

test('a count that stands a few words away is theirs, and so are a short form and two words written as one', () => {
  const own = '- Designed all 9 microservices of the outward payment flow. Coded 3 of the 9 (validation, duplicate check and release).\n- Duplicate payment incidents came down from 11 in 2021 to 0 in 2023.\n- Handled production issues and RCA preparation. Prepared run books for 30+ alerts.';
  const same = (claim) => sameCount(claim, '', own);
  assert.deepEqual([same('9 services'), same('3 services'), same('11 incidents')], [true, true, true]);
  assert.deepEqual([same('8 services'), same('2 services'), same('2021 incidents'), same('3 incidents'), sameCount('3 services', '', 'We had 9 services. Coded 3 of the 12 reports.')], Array(5).fill(false));
  const open = (line) => newWording([line], own.split('\n')).filter((one) => !inOnePart(one, [own]));
  for (const line of ['Handled production issues and prepared root cause analysis (RCA)', 'Prepared runbooks for 30+ alerts']) assert.deepEqual([open(line), inOnePart(line, [own])], [[], true], line);
  assert.equal(inOnePart('Prepared the annual audit review (AAR)', [own]), false, 'a short form that is not theirs');
  assert.equal(inOnePart('Handled 9202 alerts', ['Handled alerts of 9 202 kinds']), false, 'two numbers never become one');
});

test('a number from a history in another language counts, and one that is not there does not', () => {
  const own = '- Abrechnungsdienst für 900.000 Verträge gebaut.\n- Release-Dauer von 45 auf 8 Minuten gesenkt.\n- Moved 60 services with José';
  const same = (claim) => sameCount(claim, '', own);
  assert.deepEqual([same('900000 contracts'), same('45 minutes'), same('8 minutes')], [true, true, true]);
  assert.deepEqual([same('90000 contracts'), same('900 contracts'), same('5 minutes'), same('60 people')], [false, false, false, false], 'an English line still has to name what it counts');
  assert.equal(borrowedNumber('I built it for 900,000 contracts.', own), null);
  // The first line shows no sign of German. The two after it do, so it is read like them.
  const plain = 'Betreute 12.000 Kunden\nAbrechnung für Städte\nModell mit AUC 0,912 gebaut\nCut p99 to 1.250 s';
  assert.equal(borrowedNumber('I supported 12,000 customers with an AUC of 0.912.', plain), null);
  assert.match(borrowedNumber('I supported 12 customers.', plain), /12/);
  assert.match(borrowedNumber('I cut p99 to 1250 s.', plain), /1250/, 'an English line keeps its point');
  assert.match(borrowedNumber('I built it for 90,000 contracts.', own), /90,000/);
  assert.match(borrowedNumber('I built it for 975 people.', 'A recall of 0.975 with the new index'), /975/);
});

test('pay is called too low only when the most it can mean is under their minimum, in the same currency', () => {
  const least = { minimum: '36 LPA fixed', currency: 'INR' };
  for (const stated of ['₹20 lakh to ₹30 lakh plus 0.5% equity', 'INR 1,50,000 to 2,00,000 per month', '₹50,000 to ₹70,000, period not given', '18-25 LPA']) assert.equal(underMinimum(stated, least), true, stated);
  for (const stated of [null, 'Competitive pay for 3+ years of experience', '₹30 lakh to ₹40 lakh', 'No base given, and a joining bonus of ₹2 lakh', '$35k to $40k', '₹3,50,000 a month']) assert.equal(underMinimum(stated, least), false, String(stated));
  assert.equal(underMinimum('$90k to $100k', { minimum: '120K', currency: 'USD' }), true);
  assert.equal(underMinimum('₹20 lakh', {}), false);
  for (const [stated, minimum, currency] of [['From $90,000', '120K', 'USD'], ['$90k+', '120K', 'USD'], ['$90,000 or more, depending on experience', '120K', 'USD'], ['Mindestens 55.000 EUR, Überzahlung möglich', '€70.000', 'EUR'], ['Mindestgehalt 55.000 EUR brutto/Jahr', '€70.000', 'EUR'], ['Gehalt: mind. 3.900 € brutto/Monat', '€70.000', 'EUR'], ['年収400万円以上', '¥8,000,000', 'JPY']]) assert.equal(underMinimum(stated, { minimum, currency }), false, `${stated}: it names only where the pay starts`);
  assert.deepEqual([['$1,200', true], ['$1,200', false], ['$1,500', true]].map(([stated, day]) => underMinimum(stated, { minimum: '120K', currency: 'USD' }, null, day)), [false, false, false], 'a day rate, or one that I cannot tell, hides no job');
  const low = belowMinimum({ minimum: '120K', currency: 'USD' });
  assert.deepEqual(['$90k to $100k', '$130k', '€90k', null, '$90k to $100k'].map(low), [true, false, false, false, true], 'one after another, each by its own words');
  const plan = { target_range: '₹6 lakh', currency: 'INR' };
  assert.deepEqual(['about ₹22 LPA fixed pay for SDE 1', '₹5 to 8 lakh', '$90k', null].map((pay) => aboveGoal(pay, plan)), [true, true, false, false], 'a range that goes well above it counts, wherever it starts, and only in their own money');
  assert.equal(aboveGoal('₹4 to 6.2 lakh', plan), false);
  assert.equal(aboveGoal('₹22 LPA', {}), false);
});

test('Node.js is the node of somebody who builds for the web, and not that of a cluster', () => {
  const lost = (own) => newNames('Built the page with Node.js', own);
  assert.deepEqual([lost('- Online course in React and node'), lost('- Skills: Node.js')], [[], []]);
  for (const own of ['- Added a node to the cluster', '- Built the page in React. I did not use node there', "- We didn't use node, just react", '- Built the page in React']) assert.deepEqual(lost(own), ['Node.js'], own);
});

test('a dash before the facts begins a sentence, so its first word is no name', () => {
  assert.deepEqual(newNames('**PlatePlan** -- Cut food waste with a web app', 'PlatePlan is a web app. Food waste went down.'), []);
  assert.deepEqual(newNames('**PlatePlan** -- Cut food waste with Terraform', 'PlatePlan is a web app. Food waste went down.'), ['Terraform']);
  assert.deepEqual(newNames('I am after C$90,000 at Brindle', ''), ['Brindle'], 'a sign for money is no name');
});

test('what everyone who builds software is called is not a name', () => {
  assert.deepEqual(newNames('Frontend Developer at Kitebird, Staff Engineer', 'Systems Engineer, frontend'), ['Kitebird', 'Staff']);
});

test('a month is theirs in its short and its long form, and another month is not', () => {
  assert.deepEqual(newNames('It began in February and ended in June.', 'Engineer, Feb 2023 - Jun 2024'), []);
  assert.deepEqual(newNames('It began in March, with Marketing.', 'Engineer, Feb 2023 - Present'), ['March', 'Marketing']);
  assert.deepEqual(newNames('I have been there since October, on deletion under the GDPR. It began in May.', 'Engineer, 10/2021 - Present. Deletion rules (DSGVO)'), ['May'], 'a German CV has its months in figures, and its own name for the GDPR');
});

test('what others did is not theirs to open a line with, unless the line says with whom', () => {
  const history = ['- Wrote the matcher. It found 3,100 duplicate records and the support team merged them'];
  assert.match(droppedCredit(['Merged 3,100 duplicate records that the matcher found'], history), /the support team merged/);
  assert.equal(droppedCredit(['Merged 3,100 duplicate records that the matcher found, together with the support team', 'Wrote the matcher that found 3,100 duplicate records'], history), null);
});

test('leading work is not leading people', () => {
  const history = ['- Led weekly calls with 3 banks', '- Mentored 2 juniors', '- Shipped the release with the platform team'];
  assert.match(ledNobody(['Led the ML teams of 3 banks'], history), /says they led teams/);
  assert.equal(ledNobody(['Led weekly calls with 3 teams', 'Managed the release with the platform team'], history), null);
  assert.equal(ledNobody(['Led a team of 4 engineers'], ['- Ran a team of 4 engineers for a year']), null);
  assert.equal(ledNobody(["Managed the team's release notes"], history), null, 'what belongs to a team is no team');
});

test('a tool of the company in what they want to do there is no tool they claim', () => {
  const post = 'You will build the Kafka event flows behind our agents.';
  const doubts = (said) => toCheck(said, 'Built REST services in Java at a bank.', post);
  assert.deepEqual(doubts('I want to grow on that side of the product, building the Kafka event flows behind your agents.'), []);
  for (const said of ['I want to bring my Kafka experience to your agents.', 'I can build Kafka event flows.', 'I hope to keep building Kafka event flows.', 'I built Kafka event flows.']) assert.deepEqual(doubts(said), ['Kafka'], said);
  assert.deepEqual(doubts('I want to build the Terraform modules behind your agents.'), ['Terraform'], 'a tool that nobody named');
});

test('what they want to do with a figure of the company claims nothing they did', () => {
  assert.equal(borrowedNumber('I want to make booking fast for a person over 60.', 'Built 6 agents'), null);
  assert.match(borrowedNumber('I want to bring my 60 services with me.', 'Built 6 agents'), /number 60/);
});

test('a letter that takes alone what their history shares is found, and the same fact in other words is not', () => {
  const own = '- Helped the payments team move the billing system to Go\n- Built the ticket router in three weeks\n- Built the search service with two engineers\n- Planned bus routes for the Open Transit Challenge, reaching 84% on-time trips in winter\n- Wrote the matcher. It found 3,100 duplicates and the support team merged them\n- Said by them: "I assisted the data team with the nightly export of invoices"';
  for (const said of ['I moved the billing system to Go', 'At Kitebird, I have also moved the billing system to Go', 'I moved the billing system to Go, which helped everyone', 'I built the search service', 'I merged 3,100 duplicates', 'I wrote the nightly export of invoices', 'I built the router and led a team of engineers']) assert.deepEqual(overclaims(`Hello.\n\n${said}.`, own).map((doubt) => doubt.claim ?? doubt), [said]);
  for (const said of [
    'I helped the payments team move the billing system to Go.', 'I worked on moving the billing system to Go.', 'I was part of the team that moved the billing system to Go.', 'I moved the billing system to Go with the payments team.', 'With two engineers, I built the search service.',
    'I built the ticket router in three weeks.', 'I built it in three weeks.', 'I wrote the matcher, and the support team merged the 3,100 duplicates it found.', 'At the Open Transit Challenge I planned bus routes. I reached 84% on-time trips in winter.',
    'I have never led a team.', 'I reported to Ana, who managed a team of engineers.', 'We moved the billing system to Go.', 'You moved the billing system to Go.', 'I want to move your billing system to Go.', 'I did not move the billing system to Go.',
  ]) assert.deepEqual(overclaims(said, own), [], said);
});

test('a sentence goes on after a short form, and a real end is still one', () => {
  const whole = ['It arrived 71% on time vs. 64% before.', 'We used queues, e.g. Kafka, i.e. a log.', 'I ran Kafka, Spark, etc. on three clusters.', 'It took approx. 40 ms, incl. Redis.', 'I built it with Dr. Rao, Mr. Iyer, Ms. Das, Mrs. Bose and Prof. Sen.', 'It was No. 1 in the store.', 'I joined Acme Inc. in 2021 and Birch Pvt. Ltd. after it.', 'At Fernway Co. 40 people used it.', 'It was built by J. Smith and John F. Kennedy.', 'We meet at 5 p.m. on Monday.'];
  const ends = ['I ran Kafka, Spark, etc.', 'Did it break?', 'No.', 'I left Acme Inc.', 'The tax was incl.', 'I wrote it in C.', 'It ran in R.', 'That was plan B.', 'Then we sold two TVs.', 'I have an MS.', 'It held!'];
  for (const list of [whole, ends]) assert.deepEqual(sentences(list.join(' ')), list);
  assert.deepEqual(sentences('71% on time vs.\n64% before'), ['71% on time vs.', '64% before']);
});

test('health checks of a server are no work in healthcare', () => {
  assert.deepEqual([isTheirTrade('Healthcare', 'Added health checks to 9 services'), isTheirTrade('Healthcare', 'Built the booking page of a hospital')], [false, true]);
});

test('private pay written out in German or French is found, and a count in lakh is no pay', () => {
  for (const text of ['Ab siebzigtausend Euro komme ich gern.', 'Je demande au moins soixante-dix mille euros.']) assert.ok(leakedPay(text, [70_000]), text);
  for (const text of ['Served 42 lakh users', 'Moved 42 lakh daily active customers with no downtime', 'Grew it to 3.5 lakh users a month']) assert.deepEqual([leakedPay(text, [4_200_000]), hidePay(text, [4_200_000])], [null, text]);
  for (const text of ['I want 42 lakh plus stock', 'I get 42 lakh from clients', 'I earn 42 lakh and employees like me', '₹42 lakh customers']) assert.ok(leakedPay(text, [4_200_000]), text);
});

test('a line I write never opens with a duty, a line they typed may, and the way out is never a bigger claim', () => {
  for (const duty of ['Responsible for the billing API', '- In charge of the rota', '**Worked on** the search page', 'Helped with the launch', 'was involved in hiring', '- **Tide map** -- Tasked with the import']) assert.match(opensAsDuty(['Built the cache', duty]), /opens with a duty .*Contributed to is right.*add none that they did not give/s, duty);
  for (const fine of ['Built the page that the team responsible for refunds works on', 'Helped build the launch page', 'Contributed to the rota', 'Worked with 3 teams on the import']) assert.equal(opensAsDuty([fine]), null, fine);
  assert.equal(opensAsDuty(['Responsible for the **billing API**'], ['- Responsible for the billing API']), null, 'typed by them');
  // The two rules never send a line back and forth: what the credit asks for is something the duty lets through.
  const shared = droppedCredit(['Migrated the billing monolith to services'], ['- Involved in migration of the billing monolith to services']);
  assert.match(shared, /Do not open the line with that: Contributed to/);
  assert.equal(droppedCredit(['Contributed to the migration of the billing monolith to services'], ['- Involved in migration of the billing monolith to services']), null);
});

test('a slip in the spelling of their CV makes the right word no new claim, and another word still is one', () => {
  const own = ['- Responsable for sending the stock report to the managment', '- Handling requests from diffrent teams in NodeJS'];
  const fresh = (line) => newWording([line], own).filter((one) => !inOnePart(one, historyParts(own.join('\n'))));
  for (const line of ['Sent the stock report to management', 'Handled requests from different teams in Node.js']) assert.deepEqual(fresh(line), [], line);
  assert.deepEqual(fresh('Negotiated contracts with different suppliers'), ['Negotiated contracts with different suppliers']);
  assert.equal(inOnePart('Sent the report to departments', ['- Sent the report to the management']), false);
});
