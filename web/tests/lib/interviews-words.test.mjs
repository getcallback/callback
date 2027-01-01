import assert from 'node:assert/strict';
import { test } from 'node:test';
import { answeredWords, byQuestion, clock, dayAndPlace, dayWords, dueRound, gradeWords, isMissing, isNear, isUntold, lastDay, lengthWords, longDay, noStop, notOnCv, onDay, openTitle, pastWords, restWords, scoreWords, starterOf, startsIn, stillOpen, talkNow, testsWords, thanksOf, timeWords, trend } from '../../src/lib/interviews/words.mjs';

test('a score reads as one plain word', () => {
  assert.deepEqual([4, 3.9, 3, 2.9, 2.2, 2.1].map(scoreWords), ['Strong', 'Good', 'Good', 'Fair', 'Fair', 'Weak']);
});

test('time and days read the way people say them', () => {
  assert.equal(clock(75), '1:15');
  const day = (offset) => { const d = new Date(); d.setDate(d.getDate() + offset); return d.toLocaleDateString('en-CA'); };
  assert.deepEqual([day(0), day(1), day(-1)].map((d) => dayWords(d)), ['Today', 'Tomorrow', 'Yesterday']);
  assert.deepEqual(['Lumen Labs', '?', null].map((company) => dayAndPlace({ at: day(0), company })), ['Today, Lumen Labs', 'Today', 'Today']);
  const christmas = new Date(2026, 11, 25);
  assert.deepEqual([dayWords('2027-01-03', christmas), dayWords('2027-12-03', christmas)].map((words) => /202\d/.test(words)), [false, true], 'nobody asks which January comes after Christmas');
});

test('a day reads the same on every page, and a moment is on the day this computer has then', () => {
  const now = new Date(2026, 11, 28, 20, 0);
  assert.deepEqual(['2026-12-28', '2027-01-04', '2025-11-03', new Date(2026, 11, 27, 0, 30).toISOString()].map((day) => onDay(day, now)), ['today', 'on Mon 4 Jan', 'on Mon 3 Nov 2025', 'yesterday']);
  assert.deepEqual(['2026-12-30', '2025-11-03', new Date(2026, 11, 27, 0, 30).toISOString()].map((day) => longDay(day, now)), ['30 December', '3 November 2025', '27 December']);
});

test('a last day says how near it is, beside the date', () => {
  const christmas = new Date(2026, 11, 25, 22, 30);
  const said = ['2026-12-25', '2026-12-26', '2026-12-28', '2027-01-07', '2027-01-08', '2026-12-20'].map((day) => lastDay(day, christmas));
  assert.deepEqual(said, ['today, 25 December', 'tomorrow, 26 December', 'Monday 28 December, in 3 days', 'Thursday 7 January, in 13 days', 'Friday 8 January', 'Sunday 20 December']);
  assert.deepEqual(['2026-12-24', '2026-12-25', '2026-12-27', '2026-12-28'].map((day) => isNear(day, christmas)), [false, true, true, false]);
});

test('a story part the agent left for them counts as missing', () => {
  assert.equal(isMissing('Yours to add'), true);
  assert.equal(isMissing('I would show scientists sooner.'), false);
});

test('one claim that is not on the CV is "it", and two are "them"', () => {
  assert.deepEqual(notOnCv(['Rust']), { title: '“Rust” is not on your CV.', says: 'So I leave it out of the answers I suggest. If it is true,', add: 'add it to Your work' });
  assert.deepEqual(notOnCv(['Rust', '40 people']), { title: '“Rust” and “40 people” are not on your CV.', says: 'So I leave them out of the answers I suggest. If they are true,', add: 'add them to Your work' });
});

test('progress and time read as words, not as marks', () => {
  const round = (score, verdict = null) => ({ score, verdict });
  assert.equal(trend([round(1), round(2.5), round(3.4, 'no'), round(4.2)]), 'Fair, then not yet, then strong'); // what the debrief said comes first
  assert.equal(trend([round(2)]), 'Weak');
  assert.equal(trend([round(1, 'close'), round(4, 'yes')]), 'Almost ready, then ready');
  assert.deepEqual([gradeWords({ score: 4.5, works: 'no' }), gradeWords({ score: 4.5, works: 'yes' }), gradeWords({ score: 4.5, works: 'no_code' }), gradeWords({ score: 3 })], ['Breaks', 'Right', 'Strong', 'Good']);
  assert.deepEqual([timeWords(20, 45), timeWords(12 * 60 + 5, 45), timeWords(52 * 60, 45)], ['Usually 45 min', '12 of 45 min', '52 min, usually 45']);
});

test('a practice in a list has a grade only once somebody has read it', () => {
  const round = (ended, done) => ({ score: done ? 3.2 : null, verdict: null, ended, done });
  assert.deepEqual([round(null, false), round('2026-03-02', false), round('2026-03-02', true)].map(pastWords), ['Not finished', 'Not read yet', 'Good']);
});

test('words nobody has sent keep their question on the screen once another window has gone on', () => {
  const turn = (answer) => ({ answer });
  const shown = { ended: null, turns: [turn('a'), turn(null)] };
  assert.equal(stillOpen(shown, shown), true);
  for (const saved of [{ ended: null, turns: [turn('a'), turn('b')] }, { ended: null, turns: [turn('a'), turn('b'), turn(null)] }, { ended: '2026-03-02', turns: [turn('a')] }]) assert.equal(stillOpen(shown, saved), false, JSON.stringify(saved));
});

test('the evening before an interview says how little is left to do', () => {
  const now = new Date(2026, 2, 2, 21);
  const said = (day, practised) => restWords(day, practised, now);
  assert.deepEqual([said(null, false), said('2026-03-01', true), said('2026-03-04', false)], [null, null, null]);
  assert.match(said('2026-03-03', false), /tomorrow\. Do this once today\.$/);
  assert.match(said('2026-03-03', true), /Do only the one short exercise from your practice today/);
  assert.match(said('2026-03-02', false), /is today\. Read the likely questions once more/);
  assert.match(said('2026-03-02', true), /is today\. Do the one short exercise from your practice, and read the likely questions once more\./);
  assert.deepEqual([answeredWords(3, 6), answeredWords(6, 6)], ['You have answered 3 of about 6 questions.', 'You have answered 6 questions, so you can finish it.']);
  assert.deepEqual(['Yes.', 'I would ask first', null].map(lengthWords), ['1 word', '4 words', '0 words']);
});

test('a second try is the same question, and keeps its number', () => {
  const turns = ['a', 'a', 'b', 'a'].map((question, id) => ({ question, id }));
  assert.deepEqual(byQuestion(turns).map((tries) => tries.map((turn) => turn.id)), [[0, 1, 3], [2]]);
});

test('words that bring their own full stop do not get two', () => {
  assert.deepEqual(['Expression expected.', 'Two pointers ', 'and so on...'].map(noStop), ['Expression expected', 'Two pointers', 'and so on']);
});

test('how code did on its tests', () => {
  const [yes, no, waited] = [{ ok: true }, { ok: false }, { ok: false, skipped: true }];
  assert.deepEqual([[yes], [yes, yes], [yes, yes, yes], [no, no, no], [yes, no, yes], [no, no, waited]].map(testsWords), ['It passes the one test.', 'It passes both tests.', 'It passes all 3 tests.', 'It fails all 3 tests.', 'It fails 1 of 3 tests.', 'It fails 2 of 3 tests.']);
});

test('the editor starts with the function they are asked to write, and never with an example', () => {
  const python = 'def pack(\n    passages: list[str],\n    budget: int,\n) -> list[str]:\n    """Pick what fits."""';
  assert.equal(starterOf(`${python}\n\n\n# Example 1\npack(["a"], 3)\n# Limits: 10`), python);
  assert.equal(starterOf('def down(outages: list) -> int: ...\n\ndown([(1, 5)])  ->  9'), 'def down(outages: list) -> int: ...');
  assert.equal(starterOf('function slowest(times, k) {}\n\nslowest([3, 4], 1)  ->  [4]'), 'function slowest(times, k) {}');
  assert.equal(starterOf('orders\nid | total\n1 | 20'), '');
  assert.equal(starterOf(''), '');
});

test('the round to start with is the one the plan has for today, until it is done', () => {
  const plan = { days: [{ date: '2026-03-02', tasks: [{ round: null }, { round: 'pay' }, { round: 'manager' }] }, { date: '2026-03-03', tasks: [{ round: 'depth' }] }] };
  const tried = (round, done, day = '2026-03-02') => ({ kind: 'practice', round, ended: done ? day : null });
  assert.equal(dueRound(plan, [tried('pay', false), tried('pay', true, '2026-03-01')], '2026-03-02'), 'pay');
  assert.equal(dueRound(plan, [tried('pay', true)], '2026-03-02'), 'manager');
  assert.equal(dueRound(plan, [tried('pay', true), tried('manager', true)], '2026-03-02'), null);
  assert.equal(dueRound(plan, [], '2026-03-04'), null);
  assert.equal(dueRound(null, [], '2026-03-02'), null);
  // The evening before, the round their message named goes before what the plan has.
  const inDays = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return d.toLocaleDateString('en-CA'); };
  assert.deepEqual([[1, 'manager'], [2, 'manager'], [1, null]].map(([away, booked]) => dueRound(plan, [], '2026-03-02', { booked, day: inDays(away) })), [null, 'pay', 'pay']);
});

test('the title of the page names what is open, so two tabs and the way back can be told apart', () => {
  const lists = {
    jobs: [{ n: '7', title: 'ML Engineer', company: 'Lumen Labs' }],
    past: [{ id: 'p1', title: 'Hiring manager', company: null }],
    rounds: { likely: [{ id: 'coding', name: 'Practical coding' }], others: [] },
  };
  const title = (address) => openTitle(new URLSearchParams(address), lists);
  assert.deepEqual(['application=007', 'past=p1', 'round=coding', 'story=The%20late%20release', 'open=real', 'open=wrote', 'application=9', ''].map(title), ['ML Engineer, Lumen Labs, Interviews', 'Hiring manager, Interviews', 'Practical coding, Interviews', 'The late release, Interviews', 'Tell me how it went, Interviews', 'Paste what a company wrote, Interviews', 'Interviews', 'Interviews']);
  assert.equal(title('view=applications'), 'Your applications, Interviews');
});

test('the page of an interview follows the clock: ahead, today, during it, and over', () => {
  const now = new Date(2026, 11, 29, 15, 20);
  const starts = new Date(2026, 11, 29, 15, 30).toISOString();
  const at = (minutes) => new Date(now.getTime() + minutes * 60_000);
  const talk = { day: '2026-12-29', starts, minutes: 45, met: '2026-12-29' };
  assert.deepEqual([0, 9, 10, 54, 55].map((minutes) => talkNow(talk, at(minutes))), ['today', 'today', 'during', 'during', 'over']);
  assert.equal(talkNow({ ...talk, minutes: null }, at(69)), 'during', 'an hour when nobody said how long');
  assert.deepEqual(['2026-12-29', '2026-12-30'].map((day) => talkNow({ day, starts: null }, now)), ['today', 'ahead'], 'no time is known');
  assert.deepEqual([talkNow({ day: null, met: '2026-12-28' }, now), talkNow({ day: null, met: null }, now)], ['over', null]);
  assert.deepEqual([0, 9.5, 10, -50, -51].map((minutes) => startsIn(starts, at(minutes))), ['It starts in 10 minutes.', 'It starts in 1 minute.', null, 'It starts in 60 minutes.', null]);
  assert.equal(startsIn(null, now), null);
});

test('I ask how an interview went until they told me, and not for longer than two weeks', () => {
  const today = new Date(2026, 11, 29);
  const job = { n: '2', met: '2026-12-28' };
  const told = (at, n = '2', kind = 'real') => ({ kind, n, at });
  assert.deepEqual([[], [told('2026-12-20')], [told('2026-12-28', '3')], [told('2026-12-28', '2', 'practice')], [told('2026-12-28')]].map((past) => isUntold(job, past, today)), [true, true, true, true, false]);
  assert.deepEqual(['2026-12-15', '2026-12-14', null].map((met) => isUntold({ n: '2', met }, [], today)), [true, false, false]);
});

test("after a talk the page knows whether the thank-you is still due or has gone", () => {
  assert.deepEqual(thanksOf({ message: { purpose: "thank_you", on: "2027-01-07" }, sent: [{ date: "2027-01-07" }] }), { due: "2027-01-07", sent: null }, "an answer about the time is no thank-you");
  assert.deepEqual(thanksOf({ message: { purpose: "chase", on: "2027-01-14" }, sent: [{ date: "2027-01-07", thanks: true }, { date: "2027-01-09" }] }), { due: null, sent: "2027-01-07" });
  assert.deepEqual(thanksOf({ message: null, sent: [] }), { due: null, sent: null });
});
