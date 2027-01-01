import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { cadence, calledOff, dueWords, isDayOff, mayBeNoShow, nextMessage, standing, wantsNoNotes, whoWaits, workingDayAfter, workingDayBy } from '../../agent/timeline.mjs';
import { cpuMs } from '../helpers/cpu-ms.mjs';

const ask = (status, over = {}) => nextMessage({ status, today: '2027-01-08', ...over });

test('after applying there are two follow-ups, then it is left alone', () => {
  assert.equal(ask('Applied', { entry: { nextFollowupDate: '2027-01-09', followups: [] } }).purpose, 'follow_up');
  assert.match(ask('Applied', { entry: { nextFollowupDate: '2027-01-15', followups: [{ date: '2027-01-08' }] } }).why, /last one/);
  assert.match(ask('Applied', { entry: { nextFollowupDate: null, followups: [{ date: '2027-01-01' }, { date: '2027-01-08' }] } }).stop, /twice.+Stop there\. After a month I put it under “No answer”/, 'the end says what happens to it by itself');
});

test('a post says plainly that it wants no notes, in English or in German, and a line for agencies or about the phone does not count', () => {
  for (const said of ['Please do not contact us about the status of your application.', 'We read every application. Please don’t follow up.', 'Please do not call or email our office.', 'No calls or emails, please.', 'Please do not contact us by phone or email.', 'We ask that you do not contact us about your application.', 'Please do not follow up on your application.', 'Kindly refrain from contacting the hiring manager directly',
    'Bitte sehen Sie von Rückfragen zum Stand der Bewerbung ab.', 'Von Nachfragen bitten wir abzusehen.', 'Bitte verzichten Sie auf Rückfragen.', 'Bitte kontaktieren Sie uns nicht.']) assert.ok(wantsNoNotes(`You will build search.\n${said}\nWe look forward to it.`), said);
  for (const said of [null, 'Please do not hesitate to contact us.', 'Recruitment agencies: please do not contact us.', 'We do not work with agencies. Please do not contact us with candidates.', 'No phone calls, please.', 'Please do not contact us before 1 March.', 'Do not contact customers without a ticket.', 'Our services do not message each other.', 'Due to the volume of applications, we do not follow up with every applicant.', 'We do not email applicants about their application status.', 'Please do not email your resume to our team, apply through the site.', 'Please do not contact us by phone.', 'If you do not follow up on leads, this job is not for you.', 'We do not chase our team for updates; we trust people.',
    'Bitte sehen Sie von telefonischen Rückfragen ab.', 'Zögern Sie nicht, uns zu kontaktieren.', 'Bei Rückfragen melden Sie sich bei Noor Haddad.']) assert.equal(wantsNoNotes(said), false, said);
  const began = cpuMs();
  assert.equal(wantsNoNotes(`${'.'.repeat(100_000)}a`), false);
  assert.ok(cpuMs() - began < 2000, 'a long row of dots');
});

test('a day on which nobody works is no day for a note: the fixed holidays where the job is, and the US ones by their rule', () => {
  const off = (day, ...countries) => isDayOff(day, countries);
  assert.deepEqual([off('2027-01-01'), off('2028-12-25', 'India'), off('2027-01-26', 'India'), off('2027-01-26', 'Germany'), off('2027-01-27', 'India'), off('2027-05-03', 'Germany')], [true, true, true, false, false, false]);
  assert.equal(off('2028-12-26', 'Germany', 'India'), false, 'somebody there works');
  // Martin Luther King, Memorial, Labor and Thanksgiving Day. The fourth of July 2026 was a Saturday, and in 2027 it is a Sunday.
  const us = ['2027-01-18', '2027-05-31', '2027-09-06', '2027-11-25', '2026-07-03', '2027-07-05', '2027-12-31'];
  assert.deepEqual(us.map((day) => off(day, 'United States')), us.map(() => true));
  assert.deepEqual(['2027-01-25', '2027-05-24', '2027-11-18', '2027-07-06'].map((day) => off(day, 'United States')), [false, false, false, false]);
  assert.equal(workingDayAfter('2027-12-31', ['United Kingdom']), '2028-01-03');
});

test('a note to write again waits for a Monday when its day is on a weekend', () => {
  assert.equal(ask('Applied', { entry: { nextFollowupDate: '2027-01-09', followups: [] } }).on, '2027-01-11');
  assert.equal(ask('Applied', { entry: { nextFollowupDate: '2027-01-08', followups: [] } }).on, '2027-01-08');
  assert.equal(ask('Interview', { kit: { interview_on: '2027-01-02' }, today: '2027-01-12' }).on, '2027-01-11');
});

test('a working day is one in the country of the job', () => {
  const there = (...countries) => ({ evaluation: { where: { countries } } });
  const on = (kit) => ask('Applied', { kit, entry: { nextFollowupDate: '2027-01-08', followups: [] } }).on; // a Friday
  assert.deepEqual([there('Saudi Arabia'), there('India'), there('Israel', 'Germany'), null].map(on), ['2027-01-10', '2027-01-08', '2027-01-08', '2027-01-08']);
  assert.deepEqual(['2027-01-10', '2027-01-06'].map((day) => [workingDayBy(day), workingDayBy(day, ['Israel'])]), [['2027-01-08', '2027-01-10'], ['2027-01-06', '2027-01-06']]);

});

test('a day they promised is chased once it has passed, whatever the cadence says', () => {
  const chase = ask('Applied', { kit: { hear_by: '2027-01-08' }, entry: { nextOverride: '2027-01-11', nextFollowupDate: '2027-01-11', followups: [] } });
  assert.deepEqual([chase.purpose, chase.on], ['chase', '2027-01-11']);
  // The engine drops its date when a later message goes out. The thank-you went out before the day, so the promise stands.
  const kit = { interview_on: '2027-01-05', hear_by: '2027-01-08' };
  assert.equal(ask('Interview', { kit, entry: { nextOverride: null, nextFollowupDate: '2027-01-13', followups: [{ date: '2027-01-06' }] } }).on, '2027-01-11');
});

test('an interview is thanked for within days of it, then asked about, then left alone', () => {
  const kit = { interview_on: '2027-01-07' };
  assert.equal(ask('Interview', { kit: { interview_on: '2027-01-09' } }), null, 'getting ready comes first');
  assert.equal(ask('Interview', { kit }).purpose, 'thank_you');
  assert.deepEqual(['2027-01-08', '2027-01-09'].map((today) => ask('Interview', { kit, today }).why.split('.')[0]), ['Send it within a day', 'A few days later is still fine']);
  assert.equal(ask('Interview', { kit: { ...kit, interview: { on: kit.interview_on, round: 'recorded' } } }).purpose, 'chase', 'nobody was in the room to thank');
  assert.deepEqual([ask('Interview', { kit, today: '2027-01-12' })].map((m) => [m.purpose, m.on])[0], ['chase', '2027-01-14']);
  const sent = (...days) => ({ nextFollowupDate: '2027-01-11', followups: days.map((date) => ({ date })) });
  assert.deepEqual([ask('Interview', { kit, entry: sent('2027-01-08') })].map((m) => [m.purpose, m.on])[0], ['chase', '2027-01-15'], 'who says thank you is not told sooner to ask');
  assert.ok(ask('Interview', { kit, entry: sent('2027-01-08', '2027-01-11', '2027-01-14') }).stop);
});

test('a company they want an answer from sooner is asked once, after what it is owed, and never past the day of the offer', () => {
  const kit = { sooner: { offer: '3', on: '2027-01-08' } };
  const offer = { by: '2027-01-12' };
  const purposes = (status, over = {}) => { const next = ask(status, { kit, offer, ...over }); return [next?.purpose, next?.on]; };
  for (const status of ['Applied', 'Assessment']) assert.deepEqual(purposes(status), ['sooner', '2027-01-08']);
  assert.match(ask('Applied', { kit, offer }).why, /You have to answer your offer by Tuesday,? 12 January/);
  assert.deepEqual(purposes('Interview', { kit: { ...kit, interview_on: '2027-01-14' } }), ['sooner', '2027-01-08'], 'the talk can be moved up');
  assert.deepEqual(purposes('Interview', { kit: { ...kit, interview_on: '2027-01-07' } }), ['thank_you', '2027-01-07']);
  const wrote = { ...kit, replies: [{ at: '2027-01-07T06:00:00Z', kept: 'x', answer: true }] };
  assert.equal(purposes('Responded', { kit: wrote })[0], 'reply');
  const sent = (notes) => ({ nextFollowupDate: null, followups: [{ date: '2027-01-08', notes }] });
  assert.deepEqual(purposes('Responded', { kit: wrote, entry: sent('Your reply') }), ['sooner', '2027-01-11'], 'one note a day, and not on a Saturday');
  assert.deepEqual(purposes('Responded', { kit: wrote, entry: sent('Your reply'), offer: { by: '2027-01-11' } }), ['sooner', '2027-01-09'], 'unless Monday is too late');
  for (const said of ['Asking them to answer faster', 'Asking them to decide sooner']) assert.equal(purposes('Responded', { kit: wrote, entry: sent(said) })[0], 'chase');
  assert.equal(purposes('Applied', { today: '2027-01-13' })[0], undefined, 'the day has gone');
  assert.equal(purposes('Applied', { offer: null })[0], undefined, 'and so has the offer');
  assert.doesNotMatch(ask('Applied', { kit, offer: { by: null } }).why, /by/, 'no day is made up');
});

test('an interview they took off is asked about again, on the day they promised or a week later', () => {
  const kit = (more) => ({ interview_on: null, replies: [{ at: '2027-01-05T09:00:00Z', kept: '2027-01-05T09:00:00Z', kind: 'interview', interview: { off: true } }], ...more });
  assert.deepEqual([calledOff(kit()), calledOff(kit({ interview_on: '2027-01-20' })), calledOff({}), calledOff(null)], [true, false, false, false]);
  const next = ask('Interview', { kit: kit() });
  assert.deepEqual([next.purpose, next.on], ['chase', '2027-01-12']);
  assert.equal(ask('Interview', { kit: kit({ hear_by: '2027-01-07' }), entry: { nextOverride: '2027-01-08', followups: [] } }).on, '2027-01-08');
  assert.match(whoWaits({ status: 'Interview', kit: kit({ hear_by: '2027-01-07' }), applied: '2027-01-01', been: true, today: '2027-01-08' }).line, /^You are waiting for them\./);
  assert.equal(ask('Interview', { kit: {} }), null, 'one with no day yet is still to come');
});

test('an interview nobody came to is said once it should have begun, and asks for a new time in place of the thank-you', () => {
  const [day, at] = ['2027-01-08', '2027-01-08T10:30:00Z'];
  const said = (on, today, over = {}) => mayBeNoShow({ interview_on: on, ...over }, today, Date.parse(at));
  assert.deepEqual([said(day, day), said('2027-01-07', day), said('2027-01-06', day), said('2027-01-09', day), said(null, day)], [true, true, true, false, false]);
  const call = (starts, round = null) => ({ interview: { on: day, starts, round } });
  assert.deepEqual([said(day, day, call('2027-01-08T10:15:00Z')), said(day, day, call('2027-01-08T10:45:00Z')), said(day, day, call('2027-01-08T10:15:00Z', 'recorded')), said(day, day, { review: { on: day } })], [true, false, false, false], 'not before it begins, and not once they went over it');
  assert.equal(said('2027-01-06', day, { replies: [{ at: '2027-01-07T09:00:00Z', kept: 'x', kind: 'question', answer: true }] }), false, 'they have written since');
  const wentOut = (notes, date = day) => mayBeNoShow({ interview_on: day }, day, Date.parse(at), { followups: [{ num: 1, date, notes }] });
  assert.deepEqual([wentOut('Your thank-you'), wentOut('Your reply'), wentOut('Your thank-you', '2027-01-02')], [false, true, true], 'nobody is thanked for a talk that was none, and an earlier thank-you was for an earlier talk');

  const kit = (more) => ({ interview_on: null, interview: null, no_show: { on: day, at, logged: 1 }, replies: [{ at: '2027-01-05T09:00:00Z', kept: 'x', kind: 'interview', answer: true, interview: { on: day } }], ...more });
  const log = (...notes) => ({ nextFollowupDate: '2027-01-15', followups: notes.map((note, i) => ({ num: i + 1, date: day, notes: note })) });
  const next = (over, entry = log('Your reply'), today = day) => { const { purpose, on } = ask('Interview', { kit: kit(over), entry, today }) ?? {}; return [purpose, on]; };
  assert.deepEqual(next(), ['new_time', day], 'what went out that morning asked for nothing yet');
  assert.equal(ask('Assessment', { kit: kit(), entry: log('Your reply') }).purpose, 'new_time');
  assert.deepEqual(next({}, log('Your reply', 'Asking for a new time')), ['chase', '2027-01-15'], 'and they are asked once, then for news');
  assert.deepEqual(next({}, log('Your reply'), '2027-01-20'), ['chase', '2027-01-15'], 'a week later the note is about the day they still have to name');
  assert.deepEqual(next({ no_show: { on: '2027-01-01', at, logged: 1 } }), ['new_time', day], 'told a week later, it still asks for a new time first');
  assert.equal(next({ interview_on: '2027-01-14' })[0], undefined, 'a new day has come');
  assert.equal(calledOff({ no_show: { on: null, at } }), false, 'one without a day is none');
  assert.equal(calledOff(kit()), true);
  assert.equal(calledOff(kit({ replies: [{ at: '2027-01-08T12:00:00Z', kept: 'x', kind: 'question', answer: true }] })), false, 'they wrote again');
  assert.equal(whoWaits({ status: 'Interview', kit: kit(), entry: log('Your reply'), applied: '2027-01-01', owes: false, been: true, today: day }).line, 'You are waiting for them. They did not come today.');
});

test('a company is only told goodbye by the note that says it, and not by whatever went out that day', () => {
  const out = (notes) => ask('Interview', { kit: { out_since: '2027-01-05' }, entry: { followups: [{ num: 1, date: '2027-01-05', notes }] } });
  assert.equal(out('Thanking them').purpose, 'withdraw');
  assert.equal(out('Withdrawing your application').out, true);
});

test('a reply waits for an answer until one is sent', () => {
  const kit = { replies: [{ at: '2027-01-07T06:00', kept: 'x', answer: true }] };
  assert.equal(ask('Responded').purpose, 'reply');
  assert.equal(ask('Responded', { kit }).purpose, 'reply');
  assert.equal(ask('Responded', { kit, entry: { nextFollowupDate: '2027-01-11', followups: [{ date: '2027-01-08' }] } }).purpose, 'chase');
  const sameDay = (went) => ask('Responded', { kit: { replies: [{ ...kit.replies[0], logged: 1 }] }, entry: { nextFollowupDate: '2027-01-11', followups: Array(went).fill({ date: '2027-01-07' }) } }).purpose;
  assert.deepEqual([sameDay(1), sameDay(2)], ['reply', 'chase'], 'what went out before they wrote answers nothing');
});

test('a word from them starts the count again, and three notes with no answer are enough', () => {
  const [thu, day] = [{ at: '2027-01-07T06:00', kept: 'x', kind: 'question', answer: false }, (...dates) => ({ nextFollowupDate: '2027-01-11', followups: dates.map((date, i) => ({ num: i + 1, date })) })];
  const next = (status, kit, entry) => { const { purpose, on, stop } = ask(status, { kit, entry }); return stop ? 'stop' : [purpose, on]; };
  assert.deepEqual(next('Responded', { replies: [thu] }), ['chase', '2027-01-14'], 'they need nothing now, so a week later');
  assert.equal(next('Responded', { replies: [thu] }, day('2027-01-07', '2027-01-08', '2027-01-08')), 'stop');
  assert.deepEqual(next('Interview', { interview_on: '2026-12-30', replies: [thu] }, day('2026-12-31', '2027-01-02', '2027-01-05')), ['chase', '2027-01-14']);
  assert.equal(next('Interview', { interview_on: '2026-12-30' }, day('2026-12-31', '2027-01-02', '2027-01-05')), 'stop');
  assert.deepEqual(next('Interview', { interview_on: '2027-01-08' }, { nextFollowupDate: '2027-01-11', followups: [{ num: 1, date: '2027-01-08', notes: 'Your reply' }] }), ['thank_you', '2027-01-08'], 'an answer that morning is no thank-you');
  const wrote = (round) => next('Interview', { interview_on: '2027-01-08', interview: { on: '2027-01-08', round } }, { nextFollowupDate: '2027-01-15', followups: [{ num: 1, date: '2027-01-08', notes: 'Your note after the call' }] });
  assert.deepEqual([wrote('recruiter'), wrote('design')], [['chase', '2027-01-15'], ['thank_you', '2027-01-08']], 'the note after a call with the recruiter thanks them for it, and it is no thank-you to others');
});

test('what they wrote lately makes a draft for before it out of date, and a test that is in answers the message it came with', () => {
  const [word, message] = [(at, over) => ({ at, kept: 'x', kind: 'question', answer: true, ...over }), (at, purpose) => ({ at, purpose, logged: 0 })];
  const stands = (kit) => { const { owes, draft } = standing(kit); return [owes, draft?.purpose ?? null]; };
  assert.deepEqual(stands({ replies: [word('2027-01-07T06:00:00Z')], messages: [message('2027-01-07T06:01:00Z', 'reply')] }), [true, 'reply']);
  assert.deepEqual(stands({ replies: [word('2027-01-08T06:00:00Z')], messages: [message('2027-01-07T06:01:00Z', 'reply')] }), [true, null], 'that one answers an older message');
  assert.deepEqual(stands({ replies: [word('2027-01-08T06:00:00Z', { answer: false })], messages: [message('2027-01-07T06:01:00Z', 'chase')] }), [false, null]);
  assert.equal(stands({ replies: [word('2027-01-07T06:00:00Z', { kind: 'test' })], messages: [message('2027-01-07T06:01:00Z', 'reply')], test: { sent: '2027-01-08' } })[0], false);
});

test('a deadline says how long is left once it is near, and says so when it has passed', () => {
  const now = new Date(2027, 0, 8, 9, 0);
  const due = (hours) => dueWords({ deadline: new Date(now.getTime() + hours * 3_600_000).toISOString(), hoursLeft: hours }, now);
  assert.deepEqual([due(-1), due(0.5), due(1), due(26), due(75), due(240), dueWords({ hoursLeft: null })], ['past its deadline', 'within the hour, today at 9:30 am', 'in 1 hour, today at 10 am', 'in 26 hours, on Saturday at 11 am', 'on Monday at 12 pm', 'on Mon 18 Jan at 9 am', 'with no deadline I know of']);
});

test('the days follow every file they come from, however often one process asks', async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'callback-cadence-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const folder of ['data', 'config']) mkdirSync(path.join(root, folder));
  const put = (name, text) => writeFileSync(path.join(root, name), text);
  const due = async () => (await cadence(root)).get('1')?.nextFollowupDate ?? null;
  const track = (status) => put('data/applications.md', `| # | Date | Company | Role | Score | Status | PDF | Report | Notes |\n|---|---|---|---|---|---|---|---|---|\n| 1 | 2027-01-04 | Tin Whistle | Engineer | 4.0/5 | ${status} | — | — | — |\n`);
  assert.equal(await due(), null, 'nothing was sent yet');
  track('Applied');
  assert.equal(await due(), '2027-01-11');
  put('data/status-log.tsv', '1\t2027-01-06\tEvaluated\tApplied\tset-status\n');
  assert.equal(await due(), '2027-01-13');
  put('config/profile.yml', 'followup_cadence:\n  applied_first_days: 3\n');
  assert.equal(await due(), '2027-01-09');
  put('data/follow-ups.md', '| num | appNum | date | company | role | channel | contact | notes |\n|---|---|---|---|---|---|---|---|\n| 1 | 1 | 2027-01-10 | Tin Whistle | Engineer | Email |  |  |\n');
  assert.equal(await due(), '2027-01-17');
  track('Rejected');
  assert.deepEqual([await due(), (await cadence(root)).get('1').followups.length], [null, 1], 'nothing is due, and what went out is still known');
  track('Applied');
  put('config/profile.yml', 'follow_ups:\n  enabled: false\n');
  assert.equal(await due(), null, 'they switched it off');
});
