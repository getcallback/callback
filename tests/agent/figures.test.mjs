import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { verifyFacts } from '../../engine/verify-cv-facts.mjs';
import { cvPayload, joined, notProven, unproven } from '../../agent/cv.mjs';
import { changeCheck, stillInvented, wordsNeverGiven, wrongFigures } from '../../agent/figures.mjs';
import { historyLines } from '../../agent/grounding.mjs';
import { theirWords } from '../../agent/told.mjs';
import { TRUE, UNTRUE } from './figures.mjs';

/** What both checks of a CV have against this line, for somebody with this history. */
function refused(history, line) {
  const dir = mkdtempSync(path.join(tmpdir(), 'callback-figures-'));
  try {
    const source = path.join(dir, 'cv.md');
    const known = `# CV\n\n## Work\n\n${history}\n`;
    writeFileSync(source, known);
    const job = { company: 'Kitebird', role: 'Engineer', dates: '2020 - 2024', bullets: history.split('\n').map((own) => own.slice(2)) };
    const approved = { candidate: { name: 'Tara Quill', title: 'Engineer' }, education: [], experience: [job], projects: [], awards: [], certifications: [] };
    const payload = cvPayload(approved, { headline: 'Engineer', experience: [{ job: 'Engineer, Kitebird', bullets: [line] }], projects: [], skills: [], awards: [], certifications: [] });
    const { invented, unsupportedFacts } = notProven(verifyFacts(`<html><body><ul><li>${line}</li></ul></body></html>`, { sourcePaths: [source] }), payload, [...historyLines(known), ...job.bullets]);
    return [unproven(payload, approved, known).wrong, ...invented, ...unsupportedFacts.filter((fact) => !joined(fact, known)).map(({ value }) => value)].filter(Boolean).join(' ') || null;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('a true figure stays on a CV, however it is written', () => {
  assert.deepEqual(TRUE.map(([history, line]) => [line, refused(history, line)]).filter(([, why]) => why), []);
});

test('a figure that is bigger than theirs, or belongs to something else, never reaches a CV', () => {
  assert.deepEqual(UNTRUE.filter(([history, line]) => !refused(history, line)).map(([, line]) => line), []);
  assert.deepEqual(UNTRUE.filter(([history, line]) => !wrongFigures([line], history).wrong).map(([, line]) => line), [], 'the figure is the reason');
});

test('two figures side by side are no before and after, and a change that went the other way or had help is refused', () => {
  const page = '- Worked on the tickets of a ferry line: the search page took 9 seconds to load before and 2 after.';
  const lies = [
    ['- The night rota covers 2 days and not 5 days a week', 'Cut the night rota from 5 days a week to 2 days'],
    ['- Took 9 phone orders at the shop desk before noon and 2 after lunch', 'Cut phone orders at the shop desk from 9 to 2'],
    ['- Moved 60 lists of a vet clinic to a database, so nurses wait 2 minutes and not 2 days', 'Raised the wait of nurses for 60 lists of a vet clinic from 2 days to 2 minutes'],
    [`${page} I wrote the manual`, 'Cut the load time of the search page of a ferry line from 9 seconds to 2'],
    [`${page.replace(':', ' with an agency:')} I wrote the search page`, 'Cut the load time of the search page of a ferry line from 9 seconds to 2'],
  ];
  assert.deepEqual(lies.filter(([history, line]) => !refused(history, line)).map(([, line]) => line), []);
  assert.equal(refused(`${page} I wrote the search page`, 'Cut the load time of the search page of a ferry line from 9 seconds to 2'), null);
});

test('a before and an after stand in either order, and one never takes the figure of its neighbour', () => {
  const own = `- Built the checker the harbour office opens before the first ship: it compares a cargo list with its papers in 6 minutes against 110 on paper; 340 lists compared in under eight weeks
- Parcelwise: my $40 ferry pass was carrying ~$1.1K of parcels a month at counter rates, so I built Parcelwise to see which ones
- Cut the nightly build from 50 minutes to 9, and the test run from 30 minutes to 12, over 6 weeks
- Mess app: they throw away less food, before it was around 40 kg a day and now it is around 25 kg
- Moved the parcels service; we ran both for one month and compared
- Mentored 2 juniors`;
  const wrong = (lines) => lines.filter((line) => wrongFigures([line], own, historyLines(own)).wrong);
  assert.deepEqual(wrong(['Cut the check of a cargo list from 110 minutes on paper to 6: 340 lists compared in under eight weeks', 'Shows where ~$1.1K a month of my ferry pass parcels, at counter rates, went', 'Cut the test run from 30 minutes to 12', 'Drew the plans of these two sheds', 'Less food is thrown away: around 25 kg a day, from around 40 kg before', 'Moved the parcels service and compared the two for one month']), []);
  // Two pieces of work in one line: the figures of the first are not the ones of the second.
  for (const [theirs, line] of [
    ['Cut the nightly build from 50 minutes to 9, and the test run takes 30 minutes', 'Cut the test run from 50 minutes to 9'],
    ['Cut the import from 6 hours to 40 minutes; the export takes 2 hours', 'Cut the export from 6 hours to 40 minutes'],
    ['Kept the server bill of a school at $300 a month and raised $5,000 for its library', 'Raised $300 a month for the library of a school'],
    ['Answered 40 support tickets a week and wrote 12 support articles', 'Wrote 40 support articles a week'],
    ['Filled 91% of the seats against 84% for the other hall', 'Raised the seats filled from 84% to 91%'],
  ]) assert.ok(wrongFigures([line], `- ${theirs}`, historyLines(`- ${theirs}`)).wrong, line);
  const hosting = '- Hosting is $40, billed monthly, and the ads are $900 a month';
  assert.equal(wrongFigures(['Hosting is $40 a month'], hosting, historyLines(hosting)).wrong, null);
  const lies = ['Took the check of a cargo list from 6 minutes on paper to 110', 'Cut the check of a cargo list from 8 weeks to 6 minutes', 'My $1.1K ferry pass was carrying ~$40 of parcels a month', 'Shows where $40 a month of my ferry pass parcels went', 'Cut the test run from 50 minutes to 9', 'Less food is thrown away: around 40 kg a day, from around 25 kg before'];
  assert.deepEqual(wrong(lies), lies);
});

test('years of one work are not years of another in the same line', () => {
  const own = '- Junior web developer who taught chemistry for 9 years\n### Hill School\n**Chemistry Teacher**\n- Raised the marks of the lab class in 4 years';
  assert.deepEqual(['Taught chemistry for 9 years', 'Web developer for 9 years', 'Chemistry teacher for 4 years'].map((line) => wrongFigures([line], own).unsure.length), [0, 1, 1]);
});

test('what is wrong with a figure is said with the line it belongs to', () => {
  const own = '- Failover time in the yearly exercise 47 minutes -> 6 minutes\n- The month-end close runs every night\n- Merged 3,100 duplicate records';
  assert.match(wrongFigures(['Cut the month-end close from 47 minutes to 6 minutes'], own).wrong, /puts 47 minutes on something else than their history does: “Failover time/);
  assert.match(wrongFigures(['Merged around 8,100 duplicate records'], own).wrong, /^"Merged around 8,100 duplicate records" gives 8,100, a figure their history never gives/);
  assert.equal(wrongFigures(['Cut failover time from 47 minutes to 6 minutes'], own).wrong, null);
});

test('a figure in an answer that does not say of what is for them to check', () => {
  assert.deepEqual(wrongFigures(['Cut the wait at the clinic by about 30%'], '## Answers\n- "About 30%"'), { wrong: null, unsure: ['Cut the wait at the clinic by about 30%'] });
  const close = 'Cut the month-end close from 40 minutes to 12';
  assert.deepEqual(wrongFigures([close], '- Cut the invoice run from 9 minutes to 2\n- "From 40 minutes to 12, the finance people were happy"'), { wrong: null, unsure: [close] });
  assert.deepEqual(wrongFigures(['Trained 40 nurses'], '- Built 40 screens for nurses'), { wrong: null, unsure: ['Trained 40 nurses'] });
  const fares = 'Cut p95 latency of the fare search from 800 ms to 120 ms';
  assert.deepEqual(wrongFigures([fares], '- Cut p95 latency of the statement service from 800 ms to 120 ms\n- Built the fare search in Go').unsure, [fares], 'two lines joined, or mixed up');
  // All of it in intensive care, or some of it: only they know.
  assert.deepEqual(wrongFigures(['Nurse with 6 years in intensive care'], '- 6 years of experience\n- Worked in intensive care'), { wrong: null, unsure: ['Nurse with 6 years in intensive care'] });
  assert.ok(wrongFigures(['Nurse with 6 years in intensive care'], '- 6 years of experience\n- Intensive care, 2 years').wrong);
});

test('work that starts with a word such as "Address" is work, and a phone number proves nothing', () => {
  const own = '- Address matching for wrong addresses: "Around 8 percent of the orders had an address the rider could not find, after it about 3 percent."\n- **Phone:** 8 5550 orders';
  assert.deepEqual(wrongFigures(['Cut orders with an address the rider could not find from around 8 percent to about 3 percent'], own), { wrong: null, unsure: [] });
  assert.ok(wrongFigures(['Took 5550 orders'], own).wrong);
});

test('an answer belongs to what I asked about, so its figure is theirs for that and for nothing else', () => {
  const asked = (question, words) => `- Asked "${question}" Said by them on 2026-12-28: "${words}"`;
  const own = theirWords(`# CV\n\n**Phone:** +55 11 5550-0187\n\n- Built the weekly plan in Python that 38 bakeries order flour by, which cut waste by 21%\n- Ran 17 taste tests with the kitchen team, and the 5 that won added 3 shops\n- **Mensa** (University Project) -- A web app where 340 students say if they will eat\n\n${asked('Your plan cut waste by 21%. Over how long was that counted?', '6 months, against the same months of the year before')}\n${asked('On a normal day, about how many students tell Mensa if they will eat?', 'around 280 on a weekday')}\n- Wrote the SQL models behind the report that 90 people open: Said by them on 2026-12-28: "about 40 models"`);
  assert.doesNotMatch(own, /Asked|counted|normal day/);
  const says = (line) => { const { wrong, unsure } = wrongFigures([line], own); return wrong ? 'refused' : unsure.length ? 'shown' : 'passes'; };
  const lines = {
    'Built the weekly plan in Python that 38 bakeries order flour by, which cut waste by 21% over 6 months': 'passes',
    'Mensa: A web app where 340 students say if they will eat, around 280 on a weekday': 'passes',
    'Ran 17 taste tests with the kitchen team: 5 of the 17 won, and those 5 added 3 shops': 'passes',
    'Wrote the SQL models, about 40, behind the report that 90 people open': 'passes',
    'Wrote the SQL models, about 90, behind the report': 'shown',
    'Ran 17 taste tests with the kitchen team, and those 17 added 3 shops': 'refused',
    'Built the weekly plan in Python that 38 bakeries order flour by, which cut waste by 11% over 6 months': 'refused',
    'Built the weekly plan in Python that 280 bakeries order flour by, which cut waste by 21%': 'shown',
    'Built the weekly plan in Python that 55 bakeries order flour by, which cut waste by 21%': 'refused',
  };
  assert.deepEqual(Object.fromEntries(Object.keys(lines).map((line) => [line, says(line)])), lines);
});

test('two true lines in one keep each figure with its own words, and "was 0" is nothing of anything', () => {
  const own = ['Owned the checkout web app for 4 chains, around 250,000 orders a week', 'Checkout page load from 6.8 s to 2.1 s, all 61 issues closed in 4 months', 'Responsible for release of web app every 2 weeks',
    'Built an agent that reads loan applications, 87% go through with no human edit (was 0, all manual)'];
  const on = (line) => { const { wrong, unsure } = wrongFigures([line], own.join('\n'), own); return wrong ? 'wrong' : unsure.length ? 'theirs to check' : 'right'; };
  assert.equal(on('Owned the checkout web app for 4 chains, around 250,000 orders a week, and released it every 2 weeks'), 'theirs to check');
  assert.equal(on('Owned the checkout web app for 4 chains and closed 61 issues every 2 weeks'), 'wrong');
  assert.deepEqual(stillInvented(['0 applications'], ['Took loan applications with no human edit from 0 to 87%'], own), []);
  assert.deepEqual(stillInvented(['3 applications'], ['Took loan applications with no human edit from 3 to 87%'], own), ['3 applications']);
});

test('"600 students installed it, and about 200 used it" counts 200 students', () => {
  const own = ['An Android app that shows 11 buses on a map. 600 students installed it, and about 200 used it in a college week'];
  assert.deepEqual(stillInvented(['200 students'], ['About 200 students used it in a college week'], own), []);
  assert.match(wrongFigures(['About 200 students installed it'], own.join('\n')).wrong, /puts 200 on something else/);
  assert.deepEqual(stillInvented(['200 buses'], ['An app for about 200 buses in a college week'], own), ['200 buses']);
});

test('two lengths of time in one line each stay with their own words', () => {
  const own = '# CV\n\n- **Mensa** (University Project) -- A web app where 340 students say if they will eat. Waste went from 46 to 19 kg a day over 8 weeks, against 1 week before';
  const says = (when) => Boolean(wrongFigures([`Mensa: Built a web app where students say if they will eat. Waste went from 46 to 19 kg a day ${when}`], own).wrong);
  assert.deepEqual([says('over 8 weeks, against 1 week before'), says('over 1 week, against 8 weeks before'), says('over 1 week')], [false, true, true]);
});

test('"Team Size: 9" under a project is a team of 9, and 9 of nothing else', () => {
  const says = (own, line) => { const { wrong, unsure } = wrongFigures([line], `## Experience\n\n- Claims Connect\n- ${own}\n- Built REST services in Java`); return wrong ? 'wrong' : unsure.length ? 'unsure' : 'true'; };
  for (const own of ['Team Size: 9', 'Team size - 9 members', 'Team strength: 9', 'No. of team members: 9', '9 member team', 'Worked in a team of 9']) {
    for (const line of ['Built REST services as one of a team of 9', 'Built REST services in a 9-member team', 'Built REST services in a team of 9 people']) assert.equal(says(own, line), 'true', `${own} / ${line}`);
    assert.equal(says(own, 'Built REST services for 9 clients'), 'wrong', own);
    assert.notEqual(says(own, 'Built REST services in a team of 12'), 'true', own);
  }
  assert.notEqual(says('Trained team members 3 times', 'Built REST services in a team of 3'), 'true');
});

test('the size of a team is not the number of those who use what it made', () => {
  const own = '# CV\n\n- **Mensa** (University Project) -- A web app where 340 students say if they will eat, around 280 on a weekday. We were 3 people in the team, and I made the backend';
  const open = (size) => wrongFigures([`Mensa: Made the backend in a team of ${size}, for a web app where 340 students say if they will eat, around 280 on a weekday`], own).unsure.length;
  assert.deepEqual([open(3), open(280)], [0, 1]);
});

test('a new line cannot say in words what they never gave in figures', () => {
  assert.match(wordsNeverGiven(['- Cut the wait at the clinic by half'], 'It went down by 20%'), /gives 50%, a figure their history never gives/);
  for (const line of ['- Halved the wait at the clinic', '- Cut the wait at the clinic by 40%']) assert.equal(wordsNeverGiven([line], 'It went from 10 days to 5'), null, line);
});

test('a number written the European way is read as what it says, not ten or a thousand times something else', () => {
  const wrong = (line, own) => wrongFigures([line], own).wrong;
  for (const line of ['Cut errors to 1.5%', 'Served 12,000 users']) assert.equal(wrong(line, 'Cut errors to 1,5%. It had 12 000 users.'), null, line);
  for (const line of ['Cut errors to 15%', 'Served 12 users']) assert.ok(wrong(line, 'Cut errors to 1,5%. It had 12 000 users.'), line);
  assert.equal(wrong('Saved ₹12,00,000 in 2024', 'Saved ₹12,00,000 in 2024'), null);
});

test('"12.000 Kunden" in a German history is twelve thousand, also in a line that shows no sign of German', () => {
  const own = ['- Betreute 12.000 Kunden', '- Abrechnung für Städte gebaut', '- Modell mit 3 Kollegen gebaut'];
  assert.deepEqual(stillInvented(['12 kunden'], ['Betreute 12 Kunden im Jahr'], own), ['12 kunden']);
  assert.equal(wrongFigures(['Supported 12,000 customers'], own).wrong, null);
  assert.match(wrongFigures(['Supported 12 customers'], own).wrong, /12/);
});

test('where they give a figure of before and one of now, "now" says which one a line means', () => {
  const own = ['Bakery app: the baker said they throw away less bread, before it was around 60 kg a day and now it is around 35 kg'];
  const wrong = (line) => Boolean(wrongFigures([line], own.join('\n'), own).wrong);
  assert.deepEqual(['The bakery now throws away around 35 kg of bread a day, against around 60 kg before', 'The bakery now throws away around 60 kg of bread a day, against around 35 kg before', 'The bakery now throws away around 35 kg of bread a week'].map(wrong), [false, true, true]);
});

test('a change is the same one whichever end of it stands first, and "then it was 1 second" is where it went', () => {
  const own = '- Cut the time to settle a refund from 3 days to 4 hours\n- In August the ledger was down for 40 minutes\n- Bus page: it took 6 seconds to open. I made it one query, and then it was under 1 second';
  const change = changeCheck(historyLines(own));
  for (const line of ['Brought refunds down to 4 hours from 3 days', 'Settling a refund took 3 days and takes 4 hours now', 'Brought the bus page from 6 seconds to under 1 second']) {
    assert.equal(wrongFigures([line], own, historyLines(own)).wrong, null, line);
    assert.equal(change(line), null, line);
  }
  assert.deepEqual(['Brought refunds down to 3 days from 4 hours', 'Settling a refund takes 40 minutes now', 'Brought the bus page from 1 second to 6 seconds'].map((line) => change(line)), ['turned', 'other', 'other']);
});

test('the versions of an upgrade are a from and a to, also without the word "from"', () => {
  const change = changeCheck(['- Did the cluster version upgrades (1.21 to 1.27) of 9 clusters', '- Upgraded PostgreSQL 11 to 15', '- Upgraded 10 to 15 servers a month']);
  for (const line of ['I upgraded 9 clusters from 1.21 to 1.27', 'I moved PostgreSQL from 11 to 15']) assert.equal(change(line), null, line);
  assert.deepEqual(['I upgraded 9 clusters from 1.27 to 1.21', 'I raised conversion from 1.21 to 1.27'].map((line) => change(line)), ['turned', 'other']);
});

test('"by half in a year" says how long it took, and not how often', () => {
  const own = '- Introduced code reviews, and bugs found by customers fell by half in one year\n- The import handles 300 files a year';
  for (const line of ['After code reviews the bugs that customers found fell by half in a year', 'The import handles 300 files a year']) assert.equal(wrongFigures([line], own, historyLines(own)).wrong, null, line);
  assert.match(wrongFigures(['The import handles 300 files a day'], own, historyLines(own)).wrong ?? '', /300/);
});

test('"was 40% lower" is a change of 40%, and "was 40%" the figure of before', () => {
  const other = (line, own) => changeCheck([own])(line);
  assert.deepEqual([other('Its error was 18% lower than the timetable.', 'Trained a model in Python, 18% lower error than the timetable'), other('The build was 3x faster after that.', 'Made the build 3x faster')], [null, null]);
  assert.deepEqual([other('The error was 18%.', 'Trained a model, 18% lower error than before'), other('The error was 40% lower.', 'Brought the error from 40% to 12%')], ['other', 'other']);
});
