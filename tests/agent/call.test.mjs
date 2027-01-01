import assert from 'node:assert/strict';
import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

process.env.TZ = 'Asia/Kolkata'; // where the made-up person lives, wherever this test runs
const root = mkdtempSync(path.join(os.tmpdir(), 'callback-call-'));
process.env.CALLBACK_ROOT = root;
const { makeDemo } = await import('../../agent/demo.mjs');
const { applicationsNow, loadApplications } = await import('../../agent/applications.mjs');
const { onTheCall, sayBreak, sayNotice, sayWhy, toAsk } = await import('../../agent/call.mjs');
const { recordTalk, run } = await import('../../agent/evaluate.mjs');
const { loadKit, saveKit } = await import('../../agent/kits.mjs');
const { payToAsk } = await import('../../agent/offer.mjs');
const { readProfile } = await import('../../agent/person.mjs');
const { answerReply, checkReply, keepReply, undoReply } = await import('../../agent/reply.mjs');
const { setStatus } = await import('../../agent/status.mjs');
const { today } = await import('../../agent/today.mjs');
const { listWork } = await import('../../agent/work.mjs');
const { localToday } = await import('../../engine/lib/local-today.mjs');
const { leftOpen } = await import('../../web/src/lib/calls.mjs');
await makeDemo(root, { pdfs: false });
test.after(() => rmSync(root, { recursive: true, force: true }));

const ahead = (days) => localToday(new Date(Date.now() + days * 86_400_000));
const quiet = () => {};
const nothing = { kind: 'other', meaning: 'You talked with them.', quote: '', signed: null, interview: null, test: null, hear_by: null, answer_by: null, answer_at: null, start_on: null, permit_by: null, against: [], asks: [], ended: null, answer: false, scam: false, when: null, facts: [], told_pay: null, declined: false, elsewhere: null };
/** Read notes of a call as Claude would, with its answer checked like any other. */
const notesOf = (n, text, made, more = {}) => answerReply(n, { n, ...loadKit(n, root) }, quiet, { text, call: true, ...more }, async ({ check, prompt }) => {
  assert.match(prompt, /<notes_of_the_call>/);
  const data = { ...nothing, ...made };
  assert.equal(check(data), null);
  return data;
});
const now = async (n) => (await applicationsNow(root)).find((entry) => entry.n === n);

test('on the phone they see where they stand and what to say, and never what they keep private', async () => {
  const shown = onTheCall(await applicationsNow(root), root);
  const one = shown.applications.find(({ company }) => company === 'Saltmarsh');
  assert.match(one.stands[0], /^You applied /);
  assert.ok(one.job.length && one.asks.length === 5 && shown.asks.length === 5);
  assert.match(shown.asks[0], /Which company/, 'somebody who gave no name is asked for it first');
  assert.match(shown.pay.say, /55 lakh/);
  assert.ok(shown.pay.figure && shown.pay.say.includes(shown.pay.figure), 'the part that the eye has to find first');
  const { compensation } = readProfile(root);
  assert.match(`${compensation.minimum}`, /42/);
  assert.doesNotMatch(JSON.stringify([shown.pay, shown.why, shown.notice, shown.applications.map(({ pay, asks }) => [pay, asks])]), /\b(?:42|48) ?(?:lakh|LPA)/i);
});

test('once they have signed, a call is about their first day there, and a kind no everywhere else', async () => {
  const signed = mkdtempSync(path.join(os.tmpdir(), 'callback-call-signed-'));
  await makeDemo(signed, { pdfs: false });
  process.env.CALLBACK_ROOT = root; // the demo has set its own folder
  const file = path.join(signed, 'data', 'applications.md');
  writeFileSync(file, readFileSync(file, 'utf8').replace(/\| Offer \|/, '| Hired |'));
  const shown = onTheCall(loadApplications(signed), signed);
  const [there, other] = ['Brindle', 'Saltmarsh'].map((name) => shown.applications.find(({ company }) => company === name));
  assert.match(there.offer.say[0], /^I have signed, and I look forward to /);
  assert.match(there.stands.join(' '), /You signed with them\.$/, 'and not what they wrote before that');
  for (const { say, done } of [other.offer, shown.signed]) assert.ok(done && /accepted another job, so I am not looking/.test(say[0]), 'also for a company I do not know');
  assert.equal(onTheCall(loadApplications(root), root).signed, null);
  rmSync(signed, { recursive: true, force: true });
});

test('a break on the CV has a sentence ready, and what it was for is left to them', () => {
  const [job, away, old] = [{ role: 'Engineer', company: 'Kite', dates: '10/2021 - Present' }, { role: 'Career break', company: 'Family care leave', dates: '08/2020 - 09/2021' }, { role: 'Engineer', company: 'Moss', dates: '06/2015 - 07/2020' }];
  assert.deepEqual(sayBreak([job, away, old], '2026-05-01'), { dates: '08/2020 - 09/2021', say: 'I took a career break, and in October 2021 I started at Kite.', own: 'Family care leave' });
  assert.equal(sayBreak([{ ...away, company: '', dates: 'Since March 2026' }, old], '2026-05-01').say, 'I took a career break, and I am looking for my next job now.');
  assert.match(sayBreak([{ ...job, company: 'Tern', dates: '2024 - Present' }, { ...job, dates: '10/2021 - 2023' }, away, old], '2026-05-01').say, /in October 2021 I started at Kite/, 'the job right after it, so the gap is as short as it was');
  assert.match(sayBreak([{ ...job, dates: 'Mar 2021 - Present' }, { ...away, dates: '2020 - 2021' }, old], '2026-05-01').say, /in March 2021 I started at Kite/, 'an end without a month can be January');
  assert.equal(sayBreak([{ ...job, dates: '2018 - Present' }, { ...away, dates: 'Jan 2023 - Aug 2023' }], '2026-05-01').say, 'I took a career break, and then I went back to Kite.', 'they have a job');
  assert.deepEqual([sayBreak([job, old]), sayBreak([job, away], '2031-01-01')], [null, null], 'none, or too long ago to be asked about');
});

test('they applied, and the company has the CV, only where they told me that it went out', async () => {
  const applications = await applicationsNow(root);
  const [mine, theirs] = ['Quillstack', 'Kestrel Maps'].map((name) => applications.find(({ company }) => company === name));
  for (const { n } of [mine, theirs]) saveKit(n, { cv: { json: `output/${n}/cv.json` } }, root); // a demo without PDFs has no CV of a job
  const shown = (entry, change = {}) => onTheCall([{ ...entry, ...change }], root).applications[0];
  const ready = shown(mine, { stage: 'ready' });
  assert.deepEqual([/have not told me that you sent it/.test(ready.stands[0]), ready.cv.sent], [true, false]);
  const sent = shown(theirs);
  assert.deepEqual([/^You applied /.test(sent.stands[0]), sent.cv.sent], [true, true]);
  const called = shown(theirs, { unsent: true });
  assert.deepEqual([called.stands.some((line) => /You applied/.test(line)), called.cv.sent], [false, false], 'they talked about a job that was only studied');
  const closed = shown(mine, { stage: 'closed', status: 'SKIP', next: 'Not for you' });
  assert.deepEqual([closed.stands, closed.cv.sent], [['Not for you.'], false], 'one they closed before it went out');
});

test('their notice is said as they told it, and not made up', () => {
  assert.equal(sayNotice({ cover_letter: { notice_period_days: 30 } }), 'My notice period is 30 days.');
  assert.equal(sayNotice({ cover_letter: { notice_period_days: 60, start_from: 'from 1 March' } }), 'From 1 March.');
  assert.match(sayNotice({ cover_letter: { notice_period_days: 0 }, location: { needs_visa_in: ['Germany'] } }), /need a permit first/);
  assert.equal(sayNotice({}), null);
});

test('long notes come down to a sentence they can say, and nothing marked private is there', () => {
  const why = (...lines) => { writeFileSync(path.join(root, 'modes', '_profile.md'), `## Your Exit Narrative\n\n${lines.join('\n')}\n\n## Dealbreakers (hard no)\n\nNone.\n`); return sayWhy(root); };
  const [given, rule, secret] = ['Given by Noor on 2026-12-01: wants to **teach** and to travel less. Sold the car as well.', '- **On forms:** one short sentence', '- **Private:** the night shifts were too much'];
  const line = 'I have spent six years on payment systems. Now I want to build them for more people.';
  assert.deepEqual(why(given, `> "${line}"`, rule, secret), { say: line, own: null });
  assert.equal(why(given, rule, secret).own, 'wants to teach and to travel less.');
  assert.match(why(given, rule, secret).say, /^I am looking at /);
  assert.equal(why(secret, `> "${line}"`).own, null, 'and nothing under it either');
  assert.equal(why('Said by them on 2026-12-28: "I want to own a product. We are twelve. And more."', '', 'This was said to their agent. To an employer, say it kindly and in a sentence.').own, 'I want to own a product. We are twelve.');
  assert.equal(why('Asked "Why did you go?" Said by them on 2026-12-28: "Leave it out" Never bring it up. When a form asks, the answer is theirs to give.').own, null);
  assert.equal(why('Said by them on 2026-12-28: "my team is getting closed, dont mention this to employers"', '', 'This was said to their agent.').own, null, 'what no employer may hear does not stand in front of them during the call');
  assert.equal(why('Said by them on 2026-12-28: "My manager never tells us anything."').own, 'My manager never tells us anything.');
  assert.equal(sayNotice({ cover_letter: { notice_period_days: 60, start_from: '- **60 days**, or from 1 March. They may let me go sooner.\n- Private: I would leave today' } }), '60 days, or from 1 March.');
  assert.equal(toAsk({ evaluation: { ask_first: ['Which team is it? The post names two, so this matters.'] } })[0], 'Which team is it?');
  assert.match(onTheCall([{ n: '1', company: 'Umber', title: 'Engineer', stage: 'looked' }], root).pay.say, /55 lakh/);
  saveKit('91', { answers: [{ question: 'What is your expected salary?', answer: '€6,000 a month before tax, but I am open to talk. It depends on the bonus.' }] }, root);
  assert.equal(onTheCall([{ n: '91', company: 'Umber', title: 'Engineer', stage: 'looked' }], root).applications[0].pay.say, 'I am looking for €6,000 a month. Does that fit your budget for this role?');
});

test('what I know already is not on the list of what to ask', () => {
  assert.match(toAsk({}).join(' '), /budget/);
  assert.doesNotMatch(toAsk({ evaluation: { pay: { stated: '₹40 lakh' } } }).join(' '), /budget/);
  assert.equal(toAsk({ told_rounds: 'Three', evaluation: { pay: { stated: '₹40 lakh' }, ask_first: ['How is the team set up?', 'Are the office days fixed?'] } }).length, 5, 'and there are still five');
});

test('a day in the notes needs their words for it, and "evening" is no time', () => {
  const meet = (over) => ({ ...nothing, kind: 'interview', quote: 'next round', interview: { date: '2027-01-08', time: null, zone: null, off: false, was: null, times: [], minutes: null, round: null, with: [], says: [] }, ...over });
  assert.match(checkReply(meet({}), 'next round soon', true), /in `when`/);
  assert.equal(checkReply(meet({ when: 'fri evening' }), 'next round fri evening', true), null);
  const timed = meet({ when: 'fri evening' });
  timed.interview.time = '18:00';
  assert.match(checkReply(timed, 'next round fri evening', true), /give no time/);
  assert.match(checkReply({ ...nothing, facts: [{ about: 'pay', says: 'They pay 40 lakh.', quote: '40 lakh' }] }, 'talked to them', true), /40 lakh.*not in the notes/);
});

test('one thing at most is asked about the notes, and nothing after a no', () => {
  const read = { call: true, kind: 'interview', interview: { on: null, at: null }, test: { on: null }, hear_by: null };
  assert.equal(leftOpen(read), 'day');
  assert.equal(leftOpen({ ...read, interview: { on: '2027-01-08', at: null } }), 'time');
  assert.equal(leftOpen({ ...read, interview: { on: '2027-01-08', at: '16:00' } }), null);
  assert.equal(leftOpen({ ...read, interview: null }), 'due');
  assert.equal(leftOpen({ call: true, kind: 'question' }), 'hear');
  for (const over of [{ scam: true }, { declined: true }, { elsewhere: 'Harrow Bikes' }, { kind: 'rejection' }, { call: false }]) assert.equal(leftOpen({ ...read, ...over }), null);
});

test('notes of a call with a new company become its application, the day, the facts and a note that keeps private pay private', async () => {
  const n = await recordTalk({ company: 'Fennel Works', title: 'Backend Engineer' }, root);
  assert.equal(await recordTalk({ company: 'Fennel Works Private Limited', title: 'Backend Engineer' }, root), n, 'the name in their letter makes no second application');
  const day = ahead(5);
  const text = `meera called. next rnd ${Number(day.slice(8))} at 4pm w tech lead. 3 rounds total. budget 60 fixed lakh. i wd take 42 lakh but didnt say`;
  await notesOf(n, text, {
    kind: 'interview', meaning: 'They want to talk again.', quote: 'next rnd', signed: 'Meera', when: `${Number(day.slice(8))} at 4pm`,
    interview: { date: day, time: '16:00', zone: null, off: false, was: null, times: [], minutes: null, round: null, with: [], says: [] },
    facts: [{ about: 'rounds', says: 'There are three rounds.', quote: '3 rounds total' }, { about: 'pay', says: 'The budget is ₹60 lakh fixed.', quote: '60 fixed lakh' }],
  });
  const [read] = loadKit(n, root).replies;
  assert.deepEqual([read.call, read.status, read.answer, loadKit(n, root).messages ?? []], [true, 'Interview', true, []], 'nothing is written before they say that I read it right');
  assert.equal((await now(n)).next, 'See what I made of your notes');

  await run(process.execPath, [path.resolve('engine/set-status.mjs'), (await now(n)).row, 'Interview', '--force'], { cwd: root });
  await keepReply(n, read.at, {}, root);
  const kept = loadKit(n, root);
  assert.deepEqual([kept.interview_on, kept.interview.at, kept.told_rounds], [day, '16:00', 'There are three rounds.']);
  assert.equal((await now(n)).next, 'Confirm what you agreed');
  const { next, waiting } = today({ applications: await applicationsNow(root), jobs: [] });
  assert.ok([next, ...waiting].some(({ title }) => title === 'Confirm what you agreed with Fennel Works.'));

  const asked = [];
  const write = (body) => async ({ prompt, check }) => { asked.push([prompt, check({ subject: 'Our call', note: null, body })]); return { subject: 'Our call', note: null, body }; };
  const { writeMessage } = await import('../../agent/message.mjs');
  const job = { ...loadKit(n, root), applied: null, choice: kept.replies[0].interview };
  const good = `Hi Meera,\n\nThank you for the call. I will talk to your tech lead at 4 pm on ${Number(day.slice(8))} ${new Date(`${day}T12:00`).toLocaleDateString('en-GB', { month: 'long' })}.\n\nTara`;
  await writeMessage({ job, purpose: 'reply', channel: 'Email', received: text, ask: write(good) });
  assert.equal(asked[0][1], null);
  assert.doesNotMatch(asked[0][0], /42 lakh/, 'what they would take is not even shown to the one who writes');
  assert.match(asked[0][0], /They agreed to talk on .* at 16:00\./);
  const abroad = [];
  await writeMessage({ job: { ...job, interview: { ...job.interview, there: '10:30 in London' } }, purpose: 'reply', channel: 'Email', received: text, ask: async ({ prompt }) => { abroad.push(prompt); return { subject: null, body: good }; } });
  assert.match(abroad[0], /They agreed to talk on .* at 16:00 \(10:30 in London\)\./, 'with the hour on the clock of the company');
  await writeMessage({ job, purpose: 'reply', channel: 'Email', received: text, ask: write(`${good}\n\nI would accept ₹42 lakh.`) });
  assert.match(asked[1][1], /private pay figure/);
  await writeMessage({ job, purpose: 'reply', channel: 'Email', received: text, ask: write(`${good}\n\nI would accept ₹50 lakh.`) });
  assert.match(asked[2][1], /The only pay it may name/);

  await undoReply(n, read.at, root);
  assert.deepEqual([loadKit(n, root).interview_on, loadKit(n, root).told_rounds, loadKit(n, root).replies[0].kept], [null, '', null]);
});

test('a day that does not fit its weekday is asked about, and what they asked for has its date', async () => {
  const n = await recordTalk({ company: 'Marram', title: 'Data Engineer' }, root);
  const day = ahead(6);
  const [right, wrong] = [6, 7].map((days) => new Date(`${ahead(days)}T12:00`).toLocaleDateString('en-GB', { weekday: 'long' }));
  const date = `${Number(day.slice(8))} ${new Date(`${day}T12:00`).toLocaleDateString('en-GB', { month: 'long' })}`;
  await notesOf(n, `next talk ${wrong} ${date} 3pm. send cv tomorrow`, {
    kind: 'interview', quote: 'next talk', when: `${wrong} ${date} 3pm`, asks: [`Send your CV by ${right} ${date}`],
    interview: { date: day, time: '15:00', zone: null, off: false, was: null, times: [], minutes: null, round: null, with: [], says: [] },
  });
  const { at, clash } = loadKit(n, root).replies[0];
  assert.match(clash, /^Your notes say/);
  await keepReply(n, at, {}, root);
  const { writeMessage } = await import('../../agent/message.mjs');
  const write = async (body) => {
    let seen;
    const kit = loadKit(n, root);
    await writeMessage({ job: { ...kit, applied: null, choice: kit.replies[0].interview }, purpose: 'reply', channel: 'Email', received: kit.replies[0].text, ask: async ({ prompt, check }) => { const data = { subject: 'Our call', note: null, body }; seen = [prompt, check(data)]; return data; } });
    return seen;
  };
  const [prompt, sure] = await write(`Hi,\n\nThank you for the call. We talk on ${right} ${date} at 3 pm.\n\nTara`);
  assert.doesNotMatch(prompt, /They agreed to talk on/);
  assert.match(prompt, new RegExp(`What the company asked for: Send your CV by ${right} ${date}`));
  assert.match(sure, /which of the two/);
  assert.equal((await write(`Hi,\n\nThank you for the call. Did you mean ${wrong} or ${date}?\n\nTara`))[1], null);
  await undoReply(n, at, root);
  await keepReply(n, at, { date: ahead(7), time: '15:00' }, root);
  assert.equal(loadKit(n, root).replies[0].clash, null, 'they set the day themselves');
});

test('a call about a job at another company changes nothing here', async () => {
  const n = await recordTalk({ company: 'Sorrel Staffing', title: 'Data Engineer' }, root);
  const talk = (elsewhere) => notesOf(n, 'other co Harrow Bikes, Dana Reed. cto tue 3pm, budget 45', {
    kind: 'interview', quote: 'cto tue 3pm', when: 'tue 3pm', elsewhere, signed: 'Dana Reed', told_pay: '45', facts: [{ about: 'pay', says: 'The budget is 45.', quote: 'budget 45' }],
    interview: { date: ahead(4), time: '15:00', zone: null, off: false, was: null, times: [], minutes: null, round: null, with: [], says: [] },
  });
  await talk('Harrow Bikes');
  const [read] = loadKit(n, root).replies;
  assert.deepEqual([read.elsewhere, read.status, read.interview, read.facts, read.told_pay, read.answer, read.signed ?? null], ['Harrow Bikes', null, null, [], undefined, false, null]);
  assert.match(read.meaning, /Harrow Bikes.*nothing here/);
  assert.match(checkReply({ ...nothing, elsewhere: 'Pellwood' }, 'other co Harrow Bikes', true), /Pellwood/);
});

test('the day by which they hear, which only they knew, moves the day to ask for news', async () => {
  const n = await recordTalk({ company: 'Tidewrack', title: 'Data Engineer' }, root);
  await notesOf(n, 'spoke w hr, will get back', { kind: 'other', quote: 'will get back' });
  const { at, status } = loadKit(n, root).replies[0];
  assert.equal(status, 'Responded', 'whoever calls has answered them');
  const { stands } = onTheCall([await now(n)], root).applications[0];
  assert.deepEqual([stands[0], stands.some((line) => /You applied/.test(line))], ['I know them from their call.', false], 'nobody told me that they applied');
  await keepReply(n, at, { hear_by: ahead(9) }, root);
  assert.equal(loadKit(n, root).hear_by, ahead(9));
  await undoReply(n, at, root);
  assert.deepEqual([loadKit(n, root).hear_by, loadKit(n, root).replies[0].hear_by], [null, null]);
});

test('a call that was a no, one they turned down and a fraud each end, with nothing to write', async () => {
  const end = async (company, text, made) => {
    const n = await recordTalk({ company, title: 'Engineer' }, root);
    await notesOf(n, text, made);
    return { ...(await now(n)), read: loadKit(n, root).replies[0] };
  };
  const no = await end('Umber', 'they went with someone else', { kind: 'rejection', meaning: 'They chose somebody else.', quote: 'went with someone else' });
  assert.deepEqual([no.status, no.read.by_itself, no.owes, no.read.ended.talked], ['Rejected', true, false, true]);
  const mine = await end('Verity', 'told them no, 6 days office', { meaning: 'You told them no.', quote: 'told them no', declined: true });
  assert.deepEqual([mine.read.status, mine.read.answer], ['Discarded', false]);
  const fake = await end('Wexford', 'selected without interview. pay 4999 rs registration fee today', { kind: 'offer', meaning: 'This is how job scams work.', quote: 'registration fee', scam: true });
  assert.deepEqual([fake.read.scam, fake.read.status, fake.read.answer, fake.read.facts], [true, null, false, []]);
  assert.deepEqual(listWork(root).filter(({ kind }) => kind === 'offer'), []);
});

test('an offer made on the phone is no paper to read', async () => {
  const n = await recordTalk({ company: 'Xylem', title: 'Engineer' }, root);
  await notesOf(n, 'offer!! 58 lakh fixed, joining feb', { kind: 'offer', meaning: 'They want to hire you.', quote: 'offer' });
  assert.equal(loadKit(n, root).replies[0].status, 'Offer');
  assert.deepEqual(listWork(root).filter(({ kind }) => kind === 'offer'), []);
});

test('the pay they named on a call is the figure for that company from then on, and one they keep private never is', () => {
  const after = (told_pay) => payToAsk({ replies: [{ at: '2027-01-02T09:00:00Z', kept: '2027-01-02T09:01:00Z', call: true, kind: 'other', text: 'x', facts: [], told_pay }] }, null, root)?.words;
  assert.equal(after('₹58 lakh fixed'), '₹58 lakh fixed');
  assert.equal(after('₹42 lakh'), undefined);
});

test('a figure they named on a call stands before the one in a form they had sent already, and not before a form they sent later', () => {
  appendFileSync(path.join(root, 'data', 'status-log.tsv'), '901\t2027-01-02\tEvaluated\tApplied\tweb\t\n902\t2027-01-08\tEvaluated\tApplied\tweb\t\n');
  const kit = (told_pay) => ({ answers: [{ question: 'What pay do you expect a year?', answer: '₹60 lakh fixed' }], replies: [{ at: '2027-01-05T09:00:00Z', kept: '2027-01-05T09:01:00Z', call: true, kind: 'other', text: 'x', facts: [], told_pay }] });
  const asks = (row, told_pay) => payToAsk(kit(told_pay), row, root)?.words;
  assert.deepEqual([asks('901', '64 lakh fixed'), asks('902', '64 lakh fixed')], ['₹64 lakh fixed', '₹60 lakh fixed']);
  assert.equal(asks('901', '₹42 lakh'), '₹60 lakh fixed', 'a figure they keep private is never one I ask for, so the form holds');
});

test('a day that is taken stands in the middle of a sentence', () => {
  const { taken } = onTheCall([{ n: '1', company: 'Umber', title: 'Engineer', stage: 'interview', date: '2026-12-01', applied: '2026-12-01', ahead: true, interview_on: new Date().toLocaleDateString('en-CA'), interview_at: '15:30' }], root);
  assert.deepEqual(taken.map(({ when }) => when), ['today at 3:30 pm']);
});

test('a task they spoke of on the phone is no test to do before they send it', async () => {
  const { n } = await now(loadApplications(root).find(({ stage, company }) => stage === 'applied' && company !== '?').n);
  await answerReply(n, { n, ...loadKit(n, root) }, quiet, { text: 'small kotlin task at home, she sends it next week', call: true }, async ({ check }) => {
    const data = { ...nothing, kind: 'test', quote: 'small kotlin task at home', test: { what: 'Do a small Kotlin task at home.', date: null, time: null, zone: null, hand_in: null }, test_comes: ahead(7) };
    assert.equal(check(data), null);
    assert.match(check({ ...data, test_comes: 'next week' }), /every date must be a real day/);
    return data;
  });
  const [reply] = loadKit(n, root).replies;
  assert.deepEqual([reply.test.comes, reply.hear_by], [ahead(7), ahead(7)]);
  await setStatus(root, '--report', n, reply.status);
  await keepReply(n, reply.at, {}, root);
  saveKit(n, ({ replies: [first, ...rest] }) => ({ replies: [{ ...first, answer: false }, ...rest] }), root); // the note after the call has gone out
  const waits = await now(n);
  assert.deepEqual([waits.test, waits.waits.on], [null, 'them']);
  assert.match(waits.waits.line, /^You are waiting for them\. Their test comes on /);
  const { next, waiting } = today({ applications: [waits], jobs: [] });
  assert.doesNotMatch([next, ...waiting].map(({ title }) => title).join(' '), /sent you a test/);
});
