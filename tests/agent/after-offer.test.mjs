/** The days from an offer to a year in the new job, one at a time, as Today and the page of the job say them. Made-up people only. */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { mock } from 'node:test';

const root = mkdtempSync(path.join(os.tmpdir(), 'callback-after-offer-'));
process.env.CALLBACK_ROOT = root;
mock.timers.enable({ apis: ['Date'], now: new Date('2027-01-05T10:00') });
const { saveSettle, settling } = await import('../../agent/settle.mjs');
const { loadKit, saveKit } = await import('../../agent/kits.mjs');
const { loadApplications, openOffers } = await import('../../agent/applications.mjs');
const { screenNow, todayNow, whileAway } = await import('../../agent/today.mjs');
const { answerQuestion, openQuestions, questionsNow, takeBack } = await import('../../agent/questions.mjs');
const { addWork, listWork, restWork, wakeWork } = await import('../../agent/work.mjs');
const { inHand, reasonToGive } = await import('../../agent/offer.mjs');
const { whyEnded } = await import('../../agent/outcome.mjs');
const { howFar } = await import('../../agent/stuck.mjs');
const { alertText } = await import('../../agent/morning.mjs');
const { plus } = await import('../../agent/timeline.mjs');
const { grouped, rowOf } = await import('../../web/src/lib/applications.mjs');
test.after(() => { mock.timers.reset(); rmSync(root, { recursive: true, force: true }); });

const put = (file, content) => { mkdirSync(path.dirname(path.join(root, file)), { recursive: true }); writeFileSync(path.join(root, file), typeof content === 'string' ? content : JSON.stringify(content)); };
const read = (file) => readFileSync(path.join(root, file), 'utf8');
const on = (day) => mock.timers.setTime(new Date(`${day}T10:00`).getTime());
const PACKAGE = { currency: 'INR', total: null, lines: [], variable: null, once: [], stock: null, notice: null, bond: null, place: null, probation: null, start_on: null, answer_by: null };
const OLD_JOB = { company: 'Kitebird Labs', role: 'Senior AI Engineer', dates: 'Mar 2024 - Now', bullets: [] };

/** @param {{ days?: number, abroad?: string, jobs?: object[] }} who `abroad`: a country they told me they need a visa for */
function person({ days = 60, abroad = null, jobs = [OLD_JOB] } = {}) {
  rmSync(path.join(root, 'data'), { recursive: true, force: true });
  put('config/profile.yml', `location:\n  country: India\n  city: Bengaluru\n${abroad ? `  authorized_in: [India]\n  needs_visa_in: [${abroad}]\n` : ''}cover_letter:\n  notice_period_days: ${days}\n`);
  put('data/cv-approved.json', { candidate: { name: 'Tara Quill' }, experience: jobs });
  put('cv.md', `# Tara Quill\n\n## Experience\n\n${jobs.map(({ company, role, dates }) => `### ${company} -- Bengaluru\n**${role}**\n${dates}\n\n- Built an assistant\n`).join('\n')}`);
}
const tracker = (...rows) => put('data/applications.md', `| # | Date | Company | Role | Score | Status | PDF | Report | Notes | URL |\n|---|---|---|---|---|---|---|---|---|---|\n${rows.map(([n, company, status]) => `| ${n} | 2026-12-10 | ${company} | AI Engineer | 4.5/5 | ${status} | x | [00${n}](../reports/00${n}.md) | x | [post](https://jobs.example.com/${n}) |`).join('\n')}\n`);
const offer = (n, company, more = {}, countries = ['India']) => saveKit(n, { company, title: 'AI Engineer', evaluation: { needs: [], gaps: [], where: { countries } }, offer: { at: '2027-01-04T09:00:00Z', logged: 0, text: 'x', promised: [], package: { ...PACKAGE, ...more } } }, root);
/** `sent`: what went out, by row, as the log has it. */
const list = (sent = {}) => loadApplications(root, { followUps: new Map(Object.entries(sent).map(([row, notes]) => [row, { followups: notes.map(([date, note], i) => ({ num: i + 1, date, notes: note })) }])) });
const top = (sent) => screenNow({ applications: list(sent), jobs: [], looks: '07:00' }, root);
const paperIds = (when) => settling('1', 'Brindle', root).papers.filter((paper) => paper.when === when).map(({ id }) => id);
const NOT_YET = /^Do not resign while a signature, a background check or (a|your) visa is still open\./;

test('an offer with a visa: nobody is told a day to resign before the visa is there', () => {
  person({ abroad: 'Germany' });
  tracker([1, 'Brindle', 'Hired']);
  offer('1', 'Brindle', { start_on: '2027-04-01' }, ['Germany']);
  for (const day of ['2027-01-06', '2027-01-29']) {
    on(day);
    const { next } = top();
    assert.equal(next.title, 'Resign from Kitebird Labs once your visa is settled.', day);
    assert.match(next.why, NOT_YET);
    assert.match(next.why, /If that takes longer than 29 January, ask Brindle for a later start\./);
  }
  const { careful } = settling('1', 'Brindle', root);
  assert.match(careful[0].what, /^You told me that you need a visa to work in Germany\./);
  assert.deepEqual([paperIds('new'), paperIds('old').includes('letters')], [['ids', 'check', 'exit'], true], 'what Germany asks for, and what is about the job in India');
  assert.match(settling('1', 'Brindle', root).papers.find(({ id }) => id === 'check').why, /relieving letters/, 'their papers come from the jobs they had');

  offer('1', 'Brindle', { start_on: '2027-04-01', place: { says: 'Our office in Bengaluru', quote: '' } }, []);
  assert.equal(top().next.title, 'Resign from Kitebird Labs today.');
  assert.match(top().next.why, NOT_YET, 'who needs no visa may still have a check or a signature open');
  assert.ok(paperIds('new').includes('ids'), 'the city they live in says the country');
  offer('1', 'Brindle', { start_on: '2027-04-01' }, []);
  assert.deepEqual(paperIds('new'), ['check', 'exit'], 'no paper that one country alone uses when nothing says where the job is');
});

test('what the company they signed with writes comes before resigning, and before a no to the others', () => {
  person();
  on('2027-01-06');
  tracker([1, 'Brindle', 'Hired'], [2, 'Paperlantern', 'Interview']);
  offer('1', 'Brindle', { start_on: '2027-04-01', answer_by: '2027-01-07' });
  const others = () => openQuestions({ applications: list(), jobs: [] }, root).some(({ kind }) => kind === 'others');
  assert.deepEqual([top().next.title.split(' by ')[0], others()], ['Resign from Kitebird Labs', true]);
  saveKit('1', { replies: [{ at: '2027-01-06T04:31:00Z', logged: 1, kept: null, kind: 'rejection', text: 'We have to take the offer back.' }] }, root);
  assert.deepEqual([top().next.title, top().waiting[0].title.split(' by ')[0], others()], ['Brindle wrote to you.', 'Resign from Kitebird Labs', false], 'it can take the job back, and nobody waits for an answer they gave');
});

test('two offers at once: what I sent, who waits, and the no to the second one', () => {
  person({ days: 30 });
  on('2027-01-06');
  tracker([1, 'Brindle', 'Offer'], [2, 'Paperlantern', 'Offer']);
  offer('1', 'Brindle', { start_on: '2027-03-01', answer_by: '2027-01-08' });
  offer('2', 'Paperlantern', { start_on: '2027-03-01', answer_by: '2027-01-12' });
  assert.match(top().next.why, /^I read it\. See what is missing/, 'before they write back it is as it was');

  const sent = { 1: [['2027-01-05', 'Your reply to the offer']] };
  const row = (screen, company) => [screen.next, ...screen.waiting].find((step) => step.company === company);
  assert.equal(top(sent).next.company, 'Paperlantern', 'the one that still waits for them goes first');
  assert.deepEqual([row(top(sent), 'Brindle').title, row(top(sent), 'Brindle').why], ['You are waiting for Brindle.', 'You wrote yesterday. They want to hear by Friday 8 January, in 2 days.']);
  const [brindle] = list(sent).filter(({ company }) => company === 'Brindle');
  assert.deepEqual([brindle.answer_by, brindle.due, brindle.message, brindle.yours, brindle.offer.answered], ['2027-01-08', null, null, false, true], 'and no day moves because of it');
  assert.equal(rowOf(brindle, '2027-01-06').fact, 'They want to hear by Friday 8 January, in 2 days');
  assert.equal(list({ 1: [['2027-01-05', 'Asking for more time']] }).find(({ company }) => company === 'Brindle').offer.answered, false, 'a note for more time answers nothing');

  on('2027-01-07');
  assert.deepEqual([row(top(sent), 'Brindle').title, row(top(sent), 'Brindle').why], ['Brindle wants your answer tomorrow.', 'You wrote on Tue 5 Jan. They want to hear by tomorrow, 8 January, so ask today if you need longer.']);
  const time = row(top({ 1: [...sent[1], ['2027-01-07', 'Asking for more time']] }), 'Brindle');
  assert.deepEqual([time.title, time.why], ['You are waiting for Brindle.', 'You asked for more time today. They want to hear by tomorrow, 8 January.'], 'it is asked already');
  const asked = { 1: [['2027-01-07', 'Asking for more time']] };
  const turn = (sent) => { const { waits, yours } = list(sent).find(({ company }) => company === 'Brindle'); return [waits.on, yours]; };
  assert.deepEqual(turn(asked), ['them', false]);
  const group = (sent) => grouped(list(sent)).find(({ items }) => items.some(({ company }) => company === 'Brindle')).title;
  assert.deepEqual([turn(sent), group(sent), group(asked)], [['them', true], 'Waiting for you', 'Waiting for them'], 'Applications says the same as Today: the last day is theirs');
  const yes = { 1: [...sent[1], ['2027-01-07', 'Your yes to the offer']] };
  const said = list(yes).find(({ company }) => company === 'Brindle');
  assert.deepEqual([turn(yes), said.agreed, said.answer_by, said.waits.since], [['them', false], '2027-01-07', null, 'You said yes today'], 'and after their yes no day runs');
  assert.equal(row(top(yes), 'Brindle').why, 'You said yes today.');
  saveKit('1', { replies: [{ at: '2027-01-07T04:31:00Z', logged: 1, kept: '2027-01-07T04:31:00Z', kind: 'other', answer_by: '2027-01-20' }] }, root);
  assert.deepEqual([turn(asked), turn({ 1: [...asked[1], ['2027-01-07', 'Asking for more time']] }), turn({ 1: [...asked[1], ['2027-01-07', 'Your reply to the offer']] })], [['you', true], ['them', false], ['them', false]], 'they gave more time, so it is my turn again, until I write again');
  assert.deepEqual(list(asked).map(({ company, heard }) => [company, heard]).sort(), [['Brindle', null], ['Paperlantern', null]], 'a word that only names a day, and one not written, are no word');
  const note = { at: '2027-01-07T04:00:00Z', purpose: 'more_time', channel: 'Email', subject: '', body: 'Could I answer by 20 January?', logged: 0 };
  const draftNow = (messages, replies) => { saveKit('1', { messages, replies }, root); return list({}).find(({ company }) => company === 'Brindle').draft; };
  const day = { at: '2027-01-07T04:31:00Z', logged: 0, kept: '2027-01-07T04:31:00Z', kind: 'other', answer_by: '2027-01-20' };
  assert.deepEqual([draftNow([note], []), draftNow([note], [day]), draftNow([{ ...note, at: '2027-01-07T05:00:00Z' }], [day])], [note.at, null, '2027-01-07T05:00:00Z'], 'a note that asks for a day they gave already is not the reply to send now');
  saveKit('1', { messages: [], replies: [] }, root);
  on('2027-01-08');
  assert.deepEqual([top(sent).next.title, /make sure today that they have your yes or no/.test(top(sent).next.why)], ['Brindle wants your answer today.', true]);
  on('2027-01-11');
  assert.match(row(top(sent), 'Brindle').why, /^You wrote on Tue 5 Jan, and I have seen no answer\.$/);
  assert.doesNotMatch(whileAway({ since: '2027-01-02', applications: list(sent), jobs: [] }).lines.join(' '), /Brindle/, 'a date they kept has not passed');

  tracker([1, 'Brindle', 'Hired'], [2, 'Paperlantern', 'Offer']);
  for (const day of ['2027-01-11', '2027-01-20']) {
    on(day);
    const other = row(top(), 'Paperlantern');
    assert.deepEqual([other.title, other.button, other.kind], ['Paperlantern still waits for your answer.', 'Tell them you are no longer applying', 'withdraw'], day);
    assert.match(other.why, /You signed with Brindle\. Once no background check or visa is open there any more, tell them no\.$/);
    assert.deepEqual(list().filter(({ signed_with }) => signed_with).map(({ yours, next }) => [yours, next]), [[true, 'Tell them you are no longer applying']], 'the list says the same');
  }
  saveSettle('1', { resigned_on: '2026-12-10', last_day: '2027-01-10', start_on: '2027-01-11' }, root);
  for (const [day, company] of [['2027-01-11', 'Brindle'], ['2027-01-12', 'Paperlantern']]) { on(day); assert.equal(top().next.company, company, 'on their first day, nothing is before it'); }
  assert.equal(whyEnded({ messages: [{ purpose: 'withdraw', at: '2027-01-20T10:00:00Z' }] }, 'Discarded').reason, 'I took another job', 'and nobody asks why it ended');
});

test('the company they work for makes an offer too, and they stay: the others hear it, and nothing speaks of a first day or a notice', () => {
  person({ days: 60 });
  on('2027-01-06');
  const ends = (kitebird, brindle) => tracker([1, 'Brindle', brindle], [2, 'Kitebird Labs', kitebird], [3, 'Paperlantern', 'Interview']);
  ends('Offer', 'Offer');
  offer('1', 'Brindle', { start_on: '2027-02-01', lines: [{ kind: 'fixed', name: 'Fixed pay', amount: 5e6, per: 'year', counted: 'in total' }] });
  offer('2', 'Kitebird Labs', { start_on: '2027-02-01', lines: [{ kind: 'fixed', name: 'Fixed pay', amount: 6e6, per: 'year', counted: 'in total' }] });
  saveKit('2', { keeps: true }, root);
  saveKit('3', { company: 'Paperlantern', title: 'AI Engineer', answers: [{ question: 'What is your current CTC?', answer: '42 LPA' }] }, root);
  const row = (company) => list().find((a) => a.company === company);
  assert.deepEqual([row('Kitebird Labs').offer.now, row('Brindle').offer.now], [{ role: 'Senior AI Engineer', pay: '₹42 lakh' }, undefined]);
  assert.deepEqual([row('Kitebird Labs').offer.figures.leaving, row('Brindle').offer.figures.leaving.short_by > 0], [null, true], 'nobody leaves the job they stay in');
  assert.deepEqual([inHand(list(), '1'), reasonToGive(row('Brindle'), list()), howFar(root).length], [[], null, 2], 'no other company hears what they would get at home, and it is no application');

  ends('Offer', 'Applied');
  assert.deepEqual(openQuestions({ applications: list(), jobs: [] }, root).filter(({ id }) => id.startsWith('sooner')), [], 'and none is told that another company made them an offer');

  ends('Offer', 'Hired');
  const leaving = screenNow({ applications: list(), jobs: [], looks: '07:00' }, root);
  assert.deepEqual([leaving.next, ...leaving.waiting].map(({ company }) => company).filter((company) => company === 'Kitebird Labs'), [], 'they leave, so its offer waits for no answer');
  assert.deepEqual(openOffers(list()), []);

  ends('Hired', 'Offer');
  const screen = todayNow({ applications: list(), jobs: [], schedule: null }, root);
  const [talk, no] = [screen.next, ...screen.waiting];
  assert.deepEqual([talk.company, no.title, screen.signed], ['Paperlantern', 'Brindle still waits for your answer.', { n: '2', company: 'Kitebird Labs', keeps: true }]);
  assert.match(talk.why, /^You are staying at Kitebird Labs\. If you do not go, tell them soon/);
  assert.match(no.why, /You are staying at Kitebird Labs\. Once what you agreed there is in writing, tell them no\.$/);
  assert.deepEqual(screen.questions.map(({ what }) => what), ['Shall I write to Brindle and Paperlantern that you are staying where you are?']);
  const all = JSON.stringify([screen, list().map(({ message, next }) => [message, next]), settling('2', 'Kitebird Labs', root)]);
  assert.doesNotMatch(all, /You signed|another job|first day|90 days|last day|resign|notice|42/i);
  assert.equal(whyEnded({ messages: [{ purpose: 'withdraw', stays: true, at: '2027-01-06T10:00:00Z' }] }, 'Discarded').reason, 'I stayed in my job');

  ends('Offer', 'Hired');
  assert.deepEqual([row('Kitebird Labs').message, openQuestions({ applications: list(), jobs: [] }, root).find(({ id }) => id === 'others:1').what], [null, 'Shall I write to Paperlantern that you took another job?'], 'where they work now hears it with the letter of resignation');
});

test('they resigned and did not tell me: I ask for a week, and nobody asks for a later start once the first day has come', () => {
  person({ days: 30 });
  tracker([1, 'Brindle', 'Hired']);
  offer('1', 'Brindle', { start_on: '2027-02-08' });
  const asks = () => questionsNow({ applications: list(), jobs: [] }, root).waiting.filter(({ kind }) => kind === 'settle').map(({ what }) => what);
  on('2027-01-07');
  assert.deepEqual(asks(), []);
  for (const day of ['2027-01-08', '2027-01-09', '2027-01-12']) { on(day); assert.deepEqual(asks(), ['Have you resigned from Kitebird Labs?'], day); }
  assert.equal(top().next.title, 'Agree on a later start with Brindle first.');
  on('2027-01-20');
  assert.deepEqual(asks(), [], 'after a week it rests');
  for (const [day, title] of [['2027-02-08', 'Your first day at Brindle is today.'], ['2027-02-20', 'You are at Brindle now.']]) {
    on(day);
    assert.equal(top().next.title, title, day);
    assert.deepEqual(settling('1', 'Brindle', root).letters, []);
  }
  // They told me of a last day that lies after it. I do not know which of the two holds.
  saveSettle('1', { resigned_on: '2027-01-20', last_day: '2027-02-26' }, root);
  const { next } = top();
  assert.deepEqual([next.title, next.why], ['Your last day at Kitebird Labs is Friday 26 February.', 'That is after your first day at Brindle, Monday 8 February. If one of the two has changed, tell me.']);
  assert.deepEqual(settling('1', 'Brindle', root).letters, []);
});

test('the last day in the old job reads as such, and its papers stay one press away', () => {
  person({ days: 30 });
  tracker([1, 'Brindle', 'Hired']);
  offer('1', 'Brindle', { start_on: '2027-02-15' });
  saveSettle('1', { resigned_on: '2027-01-05', last_day: '2027-02-04' }, root);
  const says = (day) => { on(day); const { next } = top(); return [next.title, next.href, alertText({ next })]; };
  assert.deepEqual(says('2027-02-02'), ['Your last day at Kitebird Labs is Thursday 4 February.', '/applications/1#papers-old', null]);
  assert.deepEqual(says('2027-02-03'), ['Your last day at Kitebird Labs is tomorrow.', '/applications/1#papers-old', null]);
  assert.deepEqual(says('2027-02-04'), ['Your last day at Kitebird Labs is today.', '/applications/1#papers-old', 'Your last day at Kitebird Labs is today.']);
  assert.equal(says('2027-02-05')[0], 'You start at Brindle on Monday 15 February.');
  assert.match(top().next.why, /If a paper from Kitebird Labs is still missing, the list is there too\.$/);
  saveSettle('1', { done: { id: paperIds('old')[0], on: true } }, root);
  assert.match(top().next.why, /still missing/);
  for (const id of paperIds('old')) saveSettle('1', { done: { id, on: true } }, root);
  assert.doesNotMatch(top().next.why, /missing/, 'and not when they have them all');
});

test('the signing falls through: nobody is told to say goodbye any more, and a company that asks them back is no company they are done with', () => {
  person({ days: 30 });
  on('2027-01-07');
  saveKit('2', { company: 'Paperlantern', title: 'AI Engineer', interview_on: '2027-01-12', interview: { on: '2027-01-12', at: '15:00', with: [], notes: [] }, out_since: '2027-01-05', messages: [{ purpose: 'withdraw', at: '2027-01-05T10:00:00Z', body: 'x' }, { purpose: 'reply', at: '2027-01-04T10:00:00Z', body: 'x' }] }, root);
  const says = (brindle, sent) => { tracker([1, 'Brindle', brindle], [2, 'Paperlantern', 'Interview']); const { next, draft, yours } = list(sent).find(({ company }) => company === 'Paperlantern'); return [next, draft, yours]; };
  const goodbye = ['Tell them you are no longer applying', '2027-01-05T10:00:00Z', true];
  assert.deepEqual(says('Hired'), goodbye);
  for (const status of ['Offer', 'Discarded']) assert.deepEqual(says(status), ['Reply to them', '2027-01-04T10:00:00Z', true], status);
  assert.deepEqual(says('Offer', { 2: [['2027-01-05', 'Withdrawing your application']] }), ['Practise for the interview', null, true], 'it went out, and they asked them back');
  saveSettle('1', { looking: true }, root);
  assert.equal(says('Hired')[0], 'Reply to them', 'the same when they look again');
  saveSettle('1', { looking: false }, root);
  assert.deepEqual(says('Hired'), goodbye, 'and it is there again once they sign');
});

test('laid off: the new job keeps its place while another offer waits for a no', () => {
  person({ days: 0, jobs: [{ ...OLD_JOB, dates: 'Mar 2024 - Dec 2026' }] });
  on('2027-01-07');
  tracker([1, 'Brindle', 'Hired'], [2, 'Paperlantern', 'Offer']);
  offer('1', 'Brindle', { start_on: '2027-02-01' });
  offer('2', 'Paperlantern', { answer_by: '2027-01-12' });
  const { next, waiting } = top();
  assert.equal(next.title, 'Paperlantern still waits for your answer.');
  assert.deepEqual(waiting.map(({ title }) => title), ['You start at Brindle on Monday 1 February.']);
  assert.doesNotMatch(JSON.stringify([next, waiting]), /[Rr]esign/);
});

test('an offer whose day has passed stands below their own step, and goes after two weeks', () => {
  person({ days: 0, jobs: [{ ...OLD_JOB, dates: 'Mar 2024 - Dec 2026' }] });
  tracker([1, 'Brindle', 'Hired'], [2, 'Paperlantern', 'Offer']);
  offer('1', 'Brindle', { start_on: '2027-03-01' });
  const seen = (day) => { on(day); const { next, waiting } = top(); return [next.company, ...waiting.map(({ company }) => company)]; };
  // One without a day waits for two weeks after it came.
  for (const [more, open, first, last] of [[{ answer_by: '2027-01-12' }, '2027-01-12', '2027-01-13', '2027-01-26'], [{}, '2027-01-18', '2027-01-19', '2027-02-01']]) {
    offer('2', 'Paperlantern', more);
    assert.deepEqual([seen(open), seen(first), seen(last), seen(plus(last, 1))], [['Paperlantern', 'Brindle'], ['Brindle', 'Paperlantern'], ['Brindle', 'Paperlantern'], ['Brindle']]);
    const { yours, message } = list().find(({ company }) => company === 'Paperlantern');
    assert.deepEqual([yours, message.purpose], [false, 'withdraw'], 'the no stays on its own page');
  }
});

test('the day the law sets for registering in Germany is on Today when it comes near', () => {
  person({ days: 90 });
  put('config/profile.yml', 'location:\n  country: Germany\n  city: Berlin\ncover_letter:\n  notice_period_days: 90\n');
  tracker([1, 'Brindle', 'Hired']);
  offer('1', 'Brindle', { start_on: '2027-05-01' });
  const by = () => settling('1', 'Brindle', root).papers.find(({ id }) => id === 'register').by;
  on('2027-01-05');
  assert.equal(by(), null, 'no day while they have not resigned');
  saveSettle('1', { resigned_on: '2027-01-05', last_day: '2027-04-30' }, root);
  const titles = (day) => { on(day); const { next, waiting } = top(); return [next, ...waiting].map(({ title }) => title); };
  const last = 'Your last day at Kitebird Labs is Friday 30 April.';
  assert.equal(by(), '2027-01-30');
  assert.deepEqual(['2027-01-15', '2027-01-16', '2027-01-30', '2027-02-13', '2027-02-14'].map(titles), [[last], ['Register as looking for work by Saturday 30 January.', last], ['Register as looking for work today.', last], ['Register as looking for work now.', last], [last]]);
  on('2027-01-30');
  saveSettle('1', { done: { id: 'register', on: true } }, root);
  assert.deepEqual(titles('2027-01-30'), [last]);
  saveSettle('1', { last_day: '2027-03-31' }, root);
  assert.equal(by(), '2027-01-08', 'less than three months before the end, the law gives three days');
});

test('from the first day on, one quiet line with one way in, and the end of the probation in time', () => {
  person({ days: 0, jobs: [{ ...OLD_JOB, dates: 'Mar 2024 - Dec 2026' }] });
  tracker([1, 'Brindle', 'Hired']);
  offer('1', 'Brindle', { start_on: '2027-02-01', probation: { months: 6, says: 'Six months.', quote: 'six months' } });
  const says = (day) => { on(day); const { next, waiting } = top(); assert.deepEqual(waiting, []); return next; };
  for (const [day, title] of [['2027-02-01', 'Your first day at Brindle is today.'], ['2027-02-02', 'You are at Brindle now.'], ['2027-05-02', 'You are at Brindle now.']]) {
    const next = says(day);
    assert.deepEqual([next.title, next.button, next.href], [title, 'See what comes next', '/applications/1'], day);
    assert.doesNotMatch(next.why, /\d+ (?:papers|of)|open|Nothing needs you/, 'no count of what they did not do');
  }
  assert.equal(says('2027-05-03').button, null, 'after 90 days it is quiet');
  assert.equal(says('2027-07-01').title, 'You are at Brindle now.');
  for (const day of ['2027-07-02', '2027-07-18', '2027-08-01']) assert.deepEqual([says(day).title, says(day).button], ['Your probation at Brindle ends around 1 August.', 'See what comes next'], day);
  assert.equal(says('2027-08-02').title, 'You are at Brindle now.');
  offer('1', 'Brindle', { start_on: '2027-08-31', probation: { months: 6, says: '', quote: '' } });
  assert.equal(settling('1', 'Brindle', root).probation_ends, '2028-02-29', 'the last day of a shorter month');
});

test('a year later: the CV is asked about once, the old job gets its end, and no post of a year ago comes back', async () => {
  person({ days: 90 });
  on('2027-01-07');
  const start = () => {};
  for (const [kind, subject] of [['prepare', 'old-post'], ['lines', 'told']]) addWork({ kind, subject, input: { text: 'What they told me' } }, root);
  tracker([1, 'Brindle', 'Hired'], [4, 'Saltmarsh', 'Evaluated']);
  offer('1', 'Brindle', { start_on: '2027-04-19', notice: { days: 60, quote: '' } });
  saveSettle('1', { resigned_on: '2027-01-07', last_day: '2027-04-16' }, root);
  assert.equal(await restWork(root, { start }), true);
  on('2027-02-01');
  const asks = () => openQuestions({ applications: list(), jobs: [] }, root).filter(({ kind }) => kind === 'settle');
  assert.deepEqual(asks(), []);

  on('2028-02-01');
  assert.deepEqual(asks(), [], 'nothing is asked until they look again');
  saveSettle('1', { looking: true }, root);
  wakeWork(root, { start });
  assert.deepEqual(listWork(root).map(({ kind }) => kind), ['lines'], 'their own words are kept, and the post is not');
  const [ask, ...more] = asks();
  assert.deepEqual([ask.what, ask.choices[0].say, ask.choices[0].href, more], ['You have worked at Brindle since April 2027, and your CV does not say so. Shall we add it before I write the next one?', 'Add it', '/you/work', []]);

  // They add it. Then the job before it still says "Now".
  put('data/cv-approved.json', { candidate: { name: 'Tara Quill' }, experience: [{ company: 'Brindle', role: 'AI Engineer', dates: 'Apr 2027 - Now', bullets: [] }, OLD_JOB] });
  const [ended, ...rest] = asks();
  assert.match(ended.what, /^Your CV says that you still work at Kitebird Labs\./);
  assert.deepEqual([rest, ended.choices.map(({ say }) => say)], [[], ['Friday 16 April', 'I still work there']]);
  const before = [read('cv.md'), read('config/profile.yml')];
  questionsNow({ applications: list(), jobs: [] }, root);
  await answerQuestion(ended.id, { value: 'yes' }, root);
  assert.match(read('cv.md'), /\*\*Senior AI Engineer\*\*\nMar 2024 - Apr 2027\n/);
  assert.equal(JSON.parse(read('data/cv-approved.json')).experience[1].dates, 'Mar 2024 - Apr 2027');
  assert.match(read('config/profile.yml'), /notice_period_days: "?60"?/, 'forms ask for the notice of the job they have');
  assert.deepEqual([settling('1', 'Brindle', root).now, asks()], [null, []], 'and the new job is never the one they leave');
  await takeBack(ended.id, root);
  assert.equal(read('cv.md'), before[0]);
  assert.match(read('config/profile.yml'), /notice_period_days: "?90"?/);
});

test('an application that waited through a year of rest is opened again before anybody sends it', () => {
  person();
  on('2028-02-01');
  tracker([4, 'Saltmarsh', 'Evaluated']);
  saveKit('4', { company: 'Saltmarsh', title: 'AI Engineer', url: 'https://jobs.example.com/4', cv: { untrue: [] }, letter: 'Hello' }, root);
  const jobs = (opened) => [{ id: 'x', ids: ['https://jobs.example.com/4'], opened, foundAt: '2026-12-10T09:00:00Z', trust: { verdict: 'verified', reasons: [] }, read: {} }];
  const seen = (opened) => loadApplications(root, { jobs: jobs(opened).map((job) => ({ ...job, ids: [loadApplications(root)[0].job_id] })) })[0];
  assert.deepEqual([seen('2026-12-20T09:00:00Z').next, seen('2028-01-20T09:00:00Z').next], ['Check that it is still open', 'Check it and apply']);
  assert.equal(seen('2026-12-20T09:00:00Z').late_why, 'I have not opened its page for more than two months.');
  const { next } = todayNow({ applications: [seen('2026-12-20T09:00:00Z')], jobs: [] }, root);
  assert.equal(next.title, 'The job at Saltmarsh may have closed.');
  const found = (opened) => ({ id: opened, company: 'Orbit', title: 'AI Engineer', view: 'best', score: 5, opened, foundAt: '2026-12-10T09:00:00Z', trust: { verdict: 'check' }, read: { top_reason: 'x' } });
  const { next: top, list } = todayNow({ applications: [], jobs: [found('2026-12-20T09:00:00Z'), found('2028-01-31T09:00:00Z')] }, root);
  assert.deepEqual([top.href, list], ['/jobs?job=2028-01-31T09:00:00Z', []], 'and Today shows no job I last saw a year ago');
});

test('their resignation comes with a word about an offer to stay', () => {
  person();
  on('2027-01-07');
  offer('1', 'Brindle', { start_on: '2027-04-19' });
  assert.match(settling('1', 'Brindle', root).letters.find(({ id }) => id === 'resign').note, /They may offer you more to stay\..*give no answer in the room\.$/);
  assert.ok(loadKit('1', root));
});
