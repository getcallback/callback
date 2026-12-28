import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { verifyFacts } from '../../engine/verify-cv-facts.mjs';
import { cvPayload, joined, notProven, unproven } from '../../agent/cv.mjs';
import { stillInvented, wordsNeverGiven, wrongFigures } from '../../agent/figures.mjs';
import { historyLines } from '../../agent/grounding.mjs';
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
