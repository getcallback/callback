/** Ninety days between the steps, on the real code with a made-up clock and no Claude: after each thing that happens, what Today says first, what else it says, and what I ask. Read it with `SHOW=1 node tests/agent/between-steps.test.mjs`. */
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, mock, test } from 'node:test';

process.env.TZ = 'Asia/Kolkata'; // where the made-up person lives, wherever this test runs

/** Day 0 is a Monday. The clock only runs forward from the real one. */
const start = new Date();
start.setDate(start.getDate() + ((8 - start.getDay()) % 7 || 7));
const at = (day, hour = 9) => { const then = new Date(start); then.setDate(then.getDate() + day); then.setHours(hour, 0, 0, 0); return then; };
mock.timers.enable({ apis: ['Date'], now: at(0) });
const clock = (day, hour) => { mock.timers.setTime(at(day, hour).getTime()); process.env.FAKE_NOW = String(Date.now()); };
// The engine's own scripts run beside this one, and have to live on the same day.
process.env.NODE_OPTIONS = `--import=data:text/javascript,${encodeURIComponent('const Real=Date;const by=Number(process.env.FAKE_NOW)-Real.now();globalThis.Date=class extends Real{constructor(...a){a.length?super(...a):super(Real.now()+by)}static now(){return Real.now()+by}};')}`;
clock(0);

const root = mkdtempSync(path.join(tmpdir(), 'between-'));
process.env.CALLBACK_ROOT = root;
after(() => rmSync(root, { recursive: true, force: true }));
const { applicationsNow } = await import('../../agent/applications.mjs');
const { makeDemo } = await import('../../agent/demo.mjs');
const { planAhead } = await import('../../agent/interview.mjs');
const { loadKit, saveKit } = await import('../../agent/kits.mjs');
const { alertText } = await import('../../agent/alerts.mjs');
const { answerQuestion, openQuestions, questionsNow, takeBack } = await import('../../agent/questions.mjs');
const { answerReply, interviewCalendar, keepReply, keepReview, keptPromise, moveTest, setInterview, undoReply } = await import('../../agent/reply.mjs');
const { stageReached } = await import('../../agent/outcome.mjs');
const { setStatus } = await import('../../agent/status.mjs');
const { addTest, declineTest, sentTest, takeTest } = await import('../../agent/test-task.mjs');
const { today } = await import('../../agent/today.mjs');

const on = (day) => at(day).toLocaleDateString('en-CA');
const talk = (day, over = {}) => ({ date: day === null ? null : on(day), time: day === null ? null : '10:00', zone: null, off: false, was: null, times: [], minutes: 45, round: null, with: [], ...over });
const task = (day) => ({ what: 'Build a small search box.', date: day === null ? null : on(day), time: day === null ? null : '18:00', zone: null, hand_in: 'link' });
const NOTHING = { meaning: 'They want the next step.', quote: 'the next step', interview: null, test: null, hear_by: null, answer_by: null, answer_at: null, permit_by: null, against: [], asks: [], answer: false, scam: false };

await makeDemo(root, { pdfs: false });
const file = (name) => path.join(root, 'data', name);
rmSync(file('assessments.tsv'), { force: true });
const names = ['Kestrel Maps', 'Saltmarsh', 'Oakline Health', 'Paperlantern'];
writeFileSync(file('applications.md'), readFileSync(file('applications.md'), 'utf8').split('\n').filter((line) => !/^\| \d/.test(line) || names.some((name) => line.includes(`| ${name} |`))).map((line) => { const cells = line.split('|'); if (/^\| \d/.test(line)) { cells[2] = ` ${on(0)} `; cells[6] = ' Applied '; } return cells.join('|'); }).join('\n'));
rmSync(file('follow-ups.md'), { force: true });

/** One application, from the day it went out. */
async function company(name) {
  const find = async () => (await applicationsNow(root)).find((entry) => entry.company === name);
  const { n, row, title } = await find();
  saveKit(n, { replies: [], messages: [], test: undefined, no_test: undefined, interview_on: undefined, interview: undefined, hear_by: undefined, offer: undefined, outcome: undefined, people: undefined }, root);
  rmSync(file('assessments.tsv'), { force: true });
  let count = 0;
  const it = {
    n,
    /** They wrote, I read it, and the person saved it. */
    async wrote(kind, made = {}) {
      count += 1;
      mock.timers.setTime(Date.now() + 60_000); // no two at the same moment
      await answerReply(n, loadKit(n, root), () => {}, { text: `Hello, here is ${kind === 'offer' ? 'your offer, attached' : 'the next step'}. ${count}` }, async ({ schema }) => (schema.properties.body ? { subject: null, body: 'Hello,\n\nThank you for writing.\n\nTara' } : { ...NOTHING, kind, ...made }));
      const [reply] = loadKit(n, root).replies;
      const { status } = await find();
      if (reply.kept) return;
      if (reply.status && reply.status !== status) await setStatus(root, '--report', n, reply.status);
      await keepReply(n, reply.at, {}, root);
    },
    sent(notes) {
      if (!existsSync(file('follow-ups.md'))) writeFileSync(file('follow-ups.md'), '# Follow-ups\n\n| num | appNum | date | company | role | channel | contact | notes |\n|---|---|---|---|---|---|---|---|\n');
      const text = readFileSync(file('follow-ups.md'), 'utf8');
      writeFileSync(file('follow-ups.md'), `${text}| ${text.split('\n').filter((line) => /^\| \d/.test(line)).length + 1} | ${row} | ${new Date().toLocaleDateString('en-CA')} | ${name} | ${title} | Email |  | ${notes} |\n`);
    },
    find,
    /** What Today says about it, first things first. */
    async says(...expected) {
      const entry = await find();
      const screen = today({ applications: [entry], jobs: [], now: Date.now() });
      const asks = openQuestions({ applications: [entry], jobs: [] }, root).filter((q) => q.company === name).map((q) => q.what);
      const says = [...[screen.next, ...screen.waiting].filter((step) => step.company === name).map((step) => step.title), ...asks].map((line) => line.replaceAll(name, 'X').replace(/ \d+ [A-Z][a-z]+(?= at)/g, ''));
      if (process.env.SHOW) console.log(`${new Date().toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })}  ${name.padEnd(14)} ${says.join(' | ') || 'Nothing.'}\n${' '.repeat(29)}${entry.next}. ${entry.waits?.line ?? ''}`);
      assert.deepEqual(says, expected, new Date().toDateString());
      if (says[0] && !/^(?:Ask|You are waiting for)/.test(says[0])) assert.equal(alertText(screen), screen.next.title, 'the alert says what Today says first');
      return entry;
    },
  };
  return it;
}

test('in the order of the diary: times sent and silence, a talk, a test before it, a second round without a day, and both in one mail', async () => {
  const x = await company('Kestrel Maps');
  clock(25);
  await x.wrote('interview', { interview: talk(null, { round: 'recruiter' }), answer: true });
  x.sent('Your answer');
  await x.says(); // the day is for them to name
  clock(29);
  assert.match((await x.says('Ask X for news.')).message.why, /^They have not named a day yet\. Ask for one\.$/);
  await x.wrote('interview', { interview: talk(35, { round: 'recruiter', with: ['Ana Ruiz'] }) });
  clock(30);
  await x.wrote('test', { test: task(34) });
  await x.says("X's test is due on Sunday at 6 pm.", 'X interviews you on Monday at 10 am.');
  clock(34);
  await x.says("X's test is due in 9 hours, today at 6 pm.", 'X interviews you tomorrow at 10 am.');
  await sentTest(x.n, root);
  clock(35);
  await x.says('X interviews you today at 10 am.');
  assert.match(interviewCalendar(loadKit(x.n, root)), /DTSTART/);
  clock(35, 12);
  await x.says('Thank X for the interview.');
  x.sent('Your thank-you');
  clock(41);
  await x.says(); // a week from the thank-you, not three days
  await x.wrote('interview', { interview: talk(null, { round: 'design' }) });
  await x.says('You are interviewing with X.', 'What day do you meet X?');
  await keepReview(x.n, { on: on(35), hear_by: on(38), thank_you: ['The cache'] }, root);
  assert.deepEqual([loadKit(x.n, root).review.on, loadKit(x.n, root).hear_by], [on(35), null], 'what they learned from the first round is kept, and its promise is over');
  setInterview(x.n, { date: on(45), time: '10:00' }, root);
  assert.deepEqual([loadKit(x.n, root).met.on, loadKit(x.n, root).met.with], [on(35), ['Ana Ruiz']], 'the first round is not forgotten');
  clock(45, 12);
  await x.says('Thank X for the interview.');
  x.sent('Your thank-you');
  await x.wrote('interview', { interview: talk(48), test: task(50) });
  clock(48);
  await x.says('X interviews you today at 10 am.', "X's test is due on Tuesday at 6 pm.");
  clock(48, 12);
  await x.says('Thank X for the interview.', "X's test is due on Tuesday at 6 pm.");
});

test('more time for a test is asked for once their message sounds like it, and kept with the plan', async () => {
  const x = await company('Saltmarsh');
  clock(56);
  await x.wrote('test', { test: task(58) });
  saveKit(x.n, { test: { ...loadKit(x.n, root).test, plan: { steps: [] } } }, root);
  await x.wrote('other', { meaning: 'They have your message.', quote: 'Got it, thanks' });
  await x.says("X's test is due on Wednesday at 6 pm.");
  await x.wrote('other', { meaning: 'They give you until Friday.', quote: 'Sure, take until Friday.' });
  const { applications } = { applications: [await x.find()] };
  const [q] = questionsNow({ applications, jobs: [] }, root).waiting.filter(({ what }) => /more time/.test(what));
  assert.match(q.why, /^They wrote “Sure, take until Friday”\. I have it as due on Wednesday/);
  await answerQuestion(q.id, { value: '', words: on(60) }, root);
  assert.deepEqual([loadKit(x.n, root).test.on, loadKit(x.n, root).test.plan, (await x.find()).test.on], [on(60), { steps: [] }, on(60)]);
  await takeBack(q.id, root);
  assert.deepEqual([loadKit(x.n, root).test.on, (await x.find()).test.on], [on(58), on(58)]);
  // They can also set it on the page of the job, and then there is nothing to ask.
  await moveTest(x.n, { date: on(61), time: '12:00' }, root);
  const moved = await x.find();
  assert.deepEqual([moved.test.on, openQuestions({ applications: [moved], jobs: [] }, root).some(({ what }) => /more time/.test(what))], [on(61), false]);
});

test('a message that was never saved does not speak of its day as if it was still ahead', async () => {
  const x = await company('Paperlantern');
  const why = async () => today({ applications: [await x.find()], jobs: [], now: Date.now() }).next.why;
  clock(60);
  saveKit(x.n, { replies: [{ at: new Date().toISOString(), kind: 'interview', meaning: 'They want to meet you.', asks: [], interview: { on: on(62), at: '10:00', with: [], notes: [] } }] }, root);
  clock(62);
  assert.match(await why(), /^I have read it\. See what it means, then save it\.$/);
  clock(63);
  assert.match(await why(), /^They wanted to talk to you yesterday\. If you talked, save it\. If not, ask them for a new day\.$/);
  const [{ at: when }] = loadKit(x.n, root).replies;
  await keepReply(x.n, when, { none: true }, root);
  assert.equal(loadKit(x.n, root).interview_on ?? null, null, 'a talk that did not happen is no talk they had');
  await undoReply(x.n, when, root);
  assert.equal(loadKit(x.n, root).replies[0].interview.on, on(62));
  saveKit(x.n, { replies: [{ at: new Date().toISOString(), kind: 'interview', meaning: 'They offer times.', asks: [], interview: { on: null, times: [{ on: on(61), at: '10:00' }, { on: on(62), at: '10:00' }] } }] }, root);
  assert.match(await why(), /^The last time they offered was yesterday\./);
  saveKit(x.n, { replies: [{ at: new Date().toISOString(), kind: 'test', meaning: 'A test.', asks: [], interview: null, test: { what: 'A small search box', on: on(62) } }] }, root);
  assert.match(await why(), /^Their test was due yesterday\. If you did it, save this\./);
});

test('a talk late in the evening goes on after midnight, and what to practise for it goes when it is over', async () => {
  const x = await company('Oakline Health');
  clock(51);
  await x.wrote('interview', { interview: talk(52, { time: '23:30', minutes: 60 }) });
  assert.equal(planAhead(x.n, root).date, on(52));
  clock(52, 23);
  await x.says('X interviews you today at 11:30 pm.');
  clock(53, 0);
  await x.says('You are interviewing with X.');
  clock(53, 1);
  await x.says('Thank X for the interview.');
  x.sent('Your thank-you');
  await x.wrote('interview', { interview: talk(55) });
  clock(55, 10);
  assert.equal(planAhead(x.n, root).date, on(55), 'they can still be waiting for the call');
  clock(55, 20);
  assert.equal(planAhead(x.n, root), null);
});

test('a test before the interview, which then moves past it', async () => {
  const x = await company('Saltmarsh');
  clock(66);
  await x.wrote('test', { test: task(70) });
  await x.wrote('interview', { interview: talk(69) });
  await x.says('X interviews you on Sunday at 10 am.', "X's test is due on Monday at 6 pm.");
  await x.wrote('interview', { interview: talk(71) });
  await x.says("X's test is due on Monday at 6 pm.", 'X interviews you on Tuesday at 10 am.');
  clock(71);
  assert.equal((await x.says('X interviews you today at 10 am.', "X's test is past its deadline.")).next, 'Practise for the interview');
  await sentTest(x.n, root);
  clock(71, 12);
  await x.says('Thank X for the interview.');
});

test('an offer before the answer to a test, and who else hears of it', async () => {
  const x = await company('Oakline Health');
  clock(80);
  await x.wrote('test', { test: task(null) });
  await x.says('X sent you a test.');
  await sentTest(x.n, root);
  clock(84);
  await x.wrote('offer', { answer: true });
  await x.says('X made you an offer.');
  const all = (await applicationsNow(root)).filter((entry) => names.includes(entry.company));
  assert.equal(openQuestions({ applications: all, jobs: [] }, root).find((q) => q.kind === 'sooner').what, 'Shall I ask Kestrel Maps and Saltmarsh to answer faster?', 'Paperlantern has not said a word');
});

test('a no after an invitation and a test', async () => {
  const x = await company('Paperlantern');
  clock(85);
  await x.wrote('interview', { interview: talk(90) });
  await x.wrote('test', { test: task(null) });
  await x.says('X interviews you on Sunday at 10 am.', 'X sent you a test.');
  await setStatus(root, '--report', x.n, 'Assessment'); // as versions up to 1.6 left it
  await x.says('X interviews you on Sunday at 10 am.', 'X sent you a test.');
  await x.wrote('rejection');
  clock(100);
  await x.says(); // they never met, so I do not ask how it went
});

test('another test without a last day is not past the last day of the one before it', async () => {
  const x = await company('Paperlantern');
  await setStatus(root, '--report', x.n, 'Applied');
  clock(100, 12);
  await x.wrote('test', { test: task(101) });
  clock(101, 10);
  await x.wrote('test', { test: task(null) });
  clock(101, 20);
  await x.says("X's test is past its deadline."); // a word about the same test, while its day still stood
  await x.wrote('test', { test: { ...task(null), what: 'Review a small pull request.' } });
  await x.says('X sent you a test.');
});

test('a test without a last day is still there after the talk, for two weeks', async () => {
  const x = await company('Paperlantern');
  await setStatus(root, '--report', x.n, 'Applied');
  clock(101);
  await x.wrote('interview', { interview: talk(102) });
  await x.wrote('test', { test: task(null) });
  clock(102, 12);
  await x.says('Thank X for the interview.', 'X sent you a test.');
  x.sent('Your thank-you');
  clock(103);
  assert.equal((await x.says('X sent you a test.')).next, 'Do their test');
  clock(117);
  await x.says('Ask X for news.');
});

test('a test in the words of one that went in before is a new one', async () => {
  const x = await company('Saltmarsh');
  clock(120);
  for (const what of ['Do an online test.', 'Build a small search box.']) {
    await x.wrote('test', { test: { ...task(125), what } });
    await sentTest(x.n, root);
  }
  await x.wrote('test', { test: { ...task(125), what: 'Do an online test.' } });
  await x.says("X's test is due on Sunday at 6 pm.");
});

test('a talk about an offer is on Today', async () => {
  const x = await company('Oakline Health');
  clock(130);
  await setStatus(root, '--report', x.n, 'Offer');
  await x.wrote('interview', { interview: talk(131) });
  await x.says('You talk to X tomorrow at 10 am.');
  clock(131);
  await x.says('You talk to X today at 10 am.');
  clock(131, 12);
  await x.says('X made you an offer.');
});

test('Undo puts the day to write again and my messages back as they were', async () => {
  const x = await company('Kestrel Maps');
  clock(140);
  const { row } = await x.find();
  const pin = `- next #${row} ${on(150)} (set ${on(139)}) — my own day`;
  writeFileSync(file('follow-ups.md'), `${readFileSync(file('follow-ups.md'), 'utf8')}${pin}\n`);
  await x.wrote('interview', { interview: talk(null, { times: [{ date: on(145), time: '10:00' }] }), answer: true, hear_by: on(143) });
  const [{ at: when }] = loadKit(x.n, root).replies;
  await undoReply(x.n, when, root);
  assert.ok(readFileSync(file('follow-ups.md'), 'utf8').endsWith(`${pin}\n`));
  const { messages } = saveKit(x.n, (kit) => ({ messages: [{ ...kit.messages[0], purpose: 'chase', at: new Date(Date.now() + 1000).toISOString() }, ...kit.messages] }), root);
  await keepReply(x.n, when, { none: true }, root);
  await undoReply(x.n, when, root);
  assert.deepEqual(loadKit(x.n, root).messages, messages);
});

test('a no before the talk, and invited after all: the talk that never was is no talk they had, and the one they had counts', async () => {
  const x = await company('Kestrel Maps');
  saveKit(x.n, { met: undefined }, root);
  clock(150);
  await x.wrote('interview', { interview: talk(153, { with: ['Ana Ruiz'] }) });
  await x.wrote('rejection');
  assert.equal((await x.find()).status, 'Rejected');
  clock(155);
  await x.wrote('interview', { interview: talk(157) });
  assert.equal(loadKit(x.n, root).met ?? null, null, 'nobody met Ana Ruiz');
  clock(158, 11);
  await setStatus(root, '--report', x.n, 'Rejected');
  assert.equal(stageReached(loadKit(x.n, root)), 'The first call', 'the no from before the talk took nothing away from it');
  assert.ok(openQuestions({ applications: [await x.find()], jobs: [] }, root).some(({ id }) => id === `ended:${x.n}`), 'and I ask why it ended');
  saveKit(x.n, { offer: { at: new Date().toISOString(), text: 'x', promised: [], pay: { currency: 'INR', fixed: null, variable: null, joining: null, benefits: null, equity: null } } }, root);
  assert.ok(!openQuestions({ applications: [await x.find()], jobs: [] }, root).some(({ kind }) => kind === 'ended'), 'they had made an offer, so no round was the reason');
  saveKit(x.n, { offer: undefined }, root);

  // The same when they tell me the new days by hand.
  saveKit(x.n, ({ replies }) => ({ replies: replies.filter(({ kind }) => kind === 'rejection'), interview_on: null, interview: null }), root);
  await setStatus(root, '--report', x.n, 'Interview');
  clock(159);
  setInterview(x.n, { date: on(159), time: '10:00' }, root);
  clock(160);
  setInterview(x.n, { date: on(164), time: '10:00' }, root);
  assert.equal(loadKit(x.n, root).met.on, on(159));
});

test('an answer from before a talk does not come back with the second round, or with a test', async () => {
  const x = await company('Kestrel Maps');
  clock(160);
  await x.wrote('interview', { interview: talk(162), answer: true });
  clock(163);
  await x.wrote('interview', { interview: talk(168) });
  await x.says('X interviews you on Monday at 10 am.');
  clock(169);
  await x.wrote('test', { test: task(174) });
  await x.says("X's test is due on Sunday at 6 pm.");
});

test('a test after an offer stands beside it, what is due first comes first, and an old test does not come back', async () => {
  const x = await company('Oakline Health');
  clock(180);
  await setStatus(root, '--report', x.n, 'Applied');
  await x.wrote('test', { test: task(190) });
  await setStatus(root, '--report', x.n, 'Offer'); // they said it on the phone
  assert.equal((await x.says('X made you an offer.')).test, null, 'a test from before the offer is behind them');
  await setStatus(root, '--report', x.n, 'Assessment');
  await x.wrote('offer', { answer_by: on(186) });
  assert.equal((await x.says('X made you an offer.')).test, null);
  await x.wrote('test', { test: { ...task(183), what: 'Do an online security test.' } });
  const first = await x.says("X's test is due on Tuesday at 6 pm.", 'X made you an offer.');
  assert.deepEqual([first.status, first.next, first.test.later, first.yours], ['Offer', 'Do their test', false, true]);
  await x.wrote('other', { answer_by: on(182) });
  const second = await x.says('X made you an offer.', "X's test is due on Tuesday at 6 pm.");
  assert.deepEqual([second.next, second.test.later], ['Paste the offer', true]);
  await sentTest(x.n, root);
  await x.says('X made you an offer.');
  assert.equal(loadKit(x.n, root).test.what, 'Do an online security test.');
});

test('a test on a test site is kept as well, although nothing is handed in', async () => {
  const x = await company('Kestrel Maps');
  await addTest(x.n, { ...task(2), what: 'Take a 90 minute test on HackerRank.', hand_in: 'online', on: on(2), starts: null }, root);
  assert.equal((await applicationsNow(root)).find(({ n }) => n === x.n).test.what, 'Take a 90 minute test on HackerRank.');
});

test('once they have answered the offer and sent the test in, the company has to write', async () => {
  const x = await company('Oakline Health');
  clock(190);
  await setStatus(root, '--report', x.n, 'Offer');
  saveKit(x.n, { offer: { at: new Date().toISOString(), promised: [], clauses: [], pay: { currency: 'EUR', fixed: 60_000, variable: null, joining: null, benefits: null, equity: null } } }, root);
  x.sent('Your reply to the offer');
  clock(191);
  await x.wrote('test', { test: task(194) });
  await x.says("X's test is due on Saturday at 6 pm.", 'X made you an offer.');
  await x.wrote('other', { answer_by: on(193) });
  await x.says("X's test is due on Saturday at 6 pm.", 'X made you an offer.'); // the day of the offer is nearer, and that is answered
  await sentTest(x.n, root);
  assert.equal((await x.says('You are waiting for X.')).waits.line, 'You are waiting for them. You sent the test in today.');
});

test('beside an offer my reply about a test and my reply to the offer never take the place of each other, whichever came first', async () => {
  const offer = () => ({ offer: { at: new Date().toISOString(), promised: [], clauses: [], pay: { currency: 'EUR', fixed: 60_000, variable: null, joining: null, benefits: null, equity: null } } });
  const stands = async (x) => { const { draft, test_reply, offer: { answered, asked } } = await x.find(); return [draft, test_reply, answered, asked]; };
  const start = async (day) => {
    const x = await company('Oakline Health');
    clock(day);
    await setStatus(root, '--report', x.n, 'Offer');
    saveKit(x.n, offer(), root);
    clock(day + 1);
    await x.wrote('test', { answer: true, test: task(day + 5) });
    return { x, about: loadKit(x.n, root).messages[0].at };
  };
  const { x, about } = await start(210);
  assert.deepEqual(await stands(x), [null, about, false, false], 'the reply to the offer is still theirs to send');
  const { at } = loadKit(x.n, root).replies[0];
  await undoReply(x.n, at, root);
  assert.deepEqual([(await x.find()).test, ...(await stands(x))], [null, null, null, false, false]);
  await keepReply(x.n, at, {}, root);
  x.sent('Your reply to the offer');
  assert.deepEqual(await stands(x), [null, about, true, false], 'the reply about the test has not gone out with it');
  await x.wrote('question', { answer: true });
  assert.deepEqual(await stands(x), [loadKit(x.n, root).messages[0].at, about, true, true], 'what they ask about the offer has a reply of its own');

  const { x: y } = await start(220);
  y.sent('Your reply about the test');
  assert.deepEqual([...(await stands(y)), (await y.find()).sent.at(-1).test], [null, null, false, false, true]);
  await sentTest(y.n, root);
  assert.equal((await y.find()).waits.on, 'you', 'the offer still waits for them');

  const z = await company('Oakline Health');
  clock(230);
  await setStatus(root, '--report', z.n, 'Applied');
  await z.wrote('test', { answer: true, test: task(235) });
  await z.wrote('offer');
  saveKit(z.n, offer(), root);
  assert.deepEqual([(await z.find()).status, ...(await stands(z))], ['Offer', null, null, false, false], 'a reply about the test from before is none to the offer');
});

test('a question after a no opens the application again with my reply, and Undo closes it as it was', async () => {
  const x = await company('Paperlantern');
  clock(200);
  for (const status of ['Rejected', 'Discarded', 'SKIP']) {
    await setStatus(root, '--report', x.n, status);
    await x.wrote('question', { answer: true });
    const { status: now, next, owes, draft } = await x.says('Your reply to X is ready.');
    const { messages, replies: [{ at: when }] } = loadKit(x.n, root);
    assert.deepEqual([now, next, owes, draft], ['Responded', 'Reply to them', true, messages[0].at], status);
    await setStatus(root, '--report', x.n, '--undo', '--expect-status', 'Responded'); // as the page does it: first the status, then the message
    await undoReply(x.n, when, root);
    const back = await x.find();
    assert.deepEqual([back.status, back.next, loadKit(x.n, root).replies[0].kept], [status, 'See what they wrote', null]);
  }
  await setStatus(root, '--report', x.n, 'Discarded');
  saveKit(x.n, { out_since: on(200) }, root);
  await x.wrote('question', { answer: true });
  assert.equal((await x.find()).status, 'Discarded', 'after their own goodbye it stays closed');
});

test('what they promised in an interview stays on Today until they say that it is done', async () => {
  const x = await company('Kestrel Maps');
  clock(250);
  await setStatus(root, '--report', x.n, 'Applied');
  await x.wrote('interview', { interview: talk(251) });
  clock(251, 12);
  const what = 'Send Ana the link to the map';
  await keepReview(x.n, { on: on(251), hear_by: on(258), thank_you: ['You promised the link.'], promised: [{ what, by: on(255) }] }, root);
  await x.says('Thank X for the interview.'); // the note says that it is coming, so it goes first
  clock(254);
  await x.says('Thank X for the interview.', 'You promised X something by tomorrow.'); // the day does not wait for that note
  clock(251, 12);
  x.sent('Your thank-you');
  clock(252);
  const entry = await x.find();
  assert.deepEqual([entry.next, entry.yours], ['Do what you promised', true]);
  const promised = () => entry && today({ applications: [entry], jobs: [], now: Date.now() }).next;
  assert.match(promised().title, /^You promised Kestrel Maps something by \S+ \d+ \w+\.$/);
  assert.equal(promised().why, `${what}.`);
  clock(256);
  assert.match(promised().title, /, and that day has gone\.$/);
  clock(262);
  await x.says(`You promised X something by ${new Date(`${on(255)}T12:00`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}, and that day has gone.`); // they said they would write by now, and what they wait for goes before a note that asks for news
  keptPromise(x.n, what, true, root);
  await x.says('Ask X for news.');
  const news = today({ applications: [await x.find()], jobs: [], now: Date.now() }).next;
  assert.deepEqual([news.why.match(/They said they would write/g).length, news.button], [1, 'Ask for news']);
  clock(256);
  await x.says();
  keptPromise(x.n, what, false, root);
  assert.equal((await x.find()).promised.length, 1, 'a slip can be taken back');
  keptPromise(x.n, what, true, root);
  await keepReview(x.n, { on: on(251), hear_by: null, thank_you: [], promised: [{ what: 'Send your code sample to Ana', by: null }, { what: 'Send the link of the map to Ana', by: on(255) }] }, root);
  assert.deepEqual((await x.find()).promised.map((one) => one.what), ['Send your code sample to Ana'], 'going over it again does not bring back what they have done');
});

test('a test they will not do is asked for no more, the application stays open, and Undo or another test asks again', async () => {
  const x = await company('Saltmarsh');
  clock(260);
  await setStatus(root, '--report', x.n, 'Applied');
  await x.wrote('test', { test: task(265), answer: true });
  await x.says('Your reply to X is ready.', "X's test is due on Sunday at 6 pm.");
  await declineTest(x.n, root);
  await x.says(); // the reply I had written says yes to it
  await takeTest(x.n, root);
  await x.says('Your reply to X is ready.', "X's test is due on Sunday at 6 pm.");
  await declineTest(x.n, root);
  for (const day of [264, 272, 300]) {
    clock(day);
    const { status, yours, waits } = await x.says();
    assert.deepEqual([status, yours, waits.on], ['Assessment', false, 'them']);
  }
  await x.wrote('test', { test: { ...task(305), what: 'A shorter one.' } });
  assert.equal((await x.find()).test.what, 'A shorter one.');
  await undoReply(x.n, loadKit(x.n, root).replies[0].at, root);
  saveKit(x.n, ({ replies }) => ({ replies: replies.slice(1) }), root);
  await x.says();
});

test('two weeks after its last day a test, a promise or an offer is brought up no more, and stays on its page', async () => {
  const x = await company('Saltmarsh');
  clock(320);
  await setStatus(root, '--report', x.n, 'Applied');
  await x.wrote('test', { test: task(323) });
  const late = async (day, ...says) => { clock(day); return (await x.says(...says)).yours; };
  assert.deepEqual([await late(337, "X's test is past its deadline."), await late(338)], [true, false]);
  assert.ok((await x.find()).test, 'they can still say that they sent it');

  saveKit(x.n, { test: undefined, replies: [], promised: [{ what: 'Your salary slips', by: on(340), done: null }] }, root);
  assert.equal(await late(355), false);
  await setStatus(root, '--report', x.n, 'Offer');
  await x.wrote('offer', { answer_by: on(360) });
  assert.deepEqual([await late(374, 'X made you an offer.'), await late(375)], [true, false]);
});
