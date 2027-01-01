/** The days from an offer to a year in the new job, one at a time, as Today and the page of the job say them. Made-up people only. */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { mock } from 'node:test';

const root = mkdtempSync(path.join(os.tmpdir(), 'callback-after-offer-'));
process.env.CALLBACK_ROOT = root;
mock.timers.enable({ apis: ['Date'], now: new Date('2027-01-05T10:00') });
const { followSigning, saveSettle, settling, signedFor } = await import('../../agent/settle.mjs');
const { loadKit, saveKit } = await import('../../agent/kits.mjs');
const { loadApplications, openOffers } = await import('../../agent/applications.mjs');
const { screenNow, todayNow, whileAway } = await import('../../agent/today.mjs');
const { answerQuestion, openQuestions, questionsNow, takeBack } = await import('../../agent/questions.mjs');
const { addWork, listWork, restWork, wakeWork } = await import('../../agent/work.mjs');
const { inHand, reasonToGive } = await import('../../agent/offer.mjs');
const { whyEnded } = await import('../../agent/outcome.mjs');
const { howFar } = await import('../../agent/stuck.mjs');
const { doWork } = await import('../../agent/tasks.mjs');
const { alertText } = await import('../../agent/alerts.mjs');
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

test('after they signed, another company gets its goodbye before a yes to its invitation, and nobody hears a no while a check is open', () => {
  person({ days: 30 });
  on('2027-01-06');
  tracker([1, 'Brindle', 'Hired'], [2, 'Paperlantern', 'Responded'], [3, 'Oakline Health', 'Interview']);
  offer('1', 'Brindle', { start_on: '2027-04-01' });
  const invites = (more = {}) => ({ at: '2027-01-06T04:31:00Z', logged: 0, kept: null, kind: 'interview', text: 'Can you talk on Monday?', interview: { on: '2027-01-11', at: '15:00' }, asks: [], facts: [], ...more });
  saveKit('2', { company: 'Paperlantern', title: 'AI Engineer', replies: [invites()] }, root);
  saveKit('3', { company: 'Oakline Health', title: 'AI Engineer', interview_on: '2027-01-12' }, root);
  const one = (company) => list().find((entry) => entry.company === company);
  const [seen, met] = [one('Paperlantern'), one('Oakline Health')];
  assert.deepEqual([seen.next, seen.aside, seen.wrote, seen.message.purpose, met.next], ['Tell them you are no longer applying', true, false, 'withdraw', 'Decide if you still go']);
  assert.ok(![top().next, ...top().waiting].some(({ title }) => title === 'Paperlantern wrote to you.'), 'Today does not send them to the invitation either');
  for (const [other, why] of [[{ kind: 'offer' }, 'an offer can be the better one'], [{ kind: 'rejection' }, 'they said no first'], [{ scam: true }, 'nobody writes to a fraud']]) { saveKit('2', { replies: [invites(other)] }, root); assert.equal(one('Paperlantern').aside, undefined, why); }

  saveKit('1', { offer: { at: '2027-01-04T09:00:00Z', text: 'This offer is subject to a satisfactory background verification.', promised: [], package: { ...PACKAGE, start_on: '2027-04-01' } } }, root);
  saveKit('2', { replies: [invites()] }, root);
  assert.deepEqual([top().next.title, one('Paperlantern').next, one('Oakline Health').checking], ['Ask Brindle about the check.', 'See what they wrote', true], 'the job can still fall through');
  assert.equal(openQuestions({ applications: list(), jobs: [] }, root).some(({ kind }) => kind === 'others'), false, 'and I do not offer to write goodbyes yet');
  saveSettle('1', { checked_on: '2027-01-06' }, root);
  assert.deepEqual([one('Paperlantern').next, openQuestions({ applications: list(), jobs: [] }, root).some(({ kind }) => kind === 'others')], ['Tell them you are no longer applying', true]);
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

test('an offer puts away every note of mine from before it that has not gone out, and a note that only asks for news answers no offer', async () => {
  person();
  on('2027-01-06');
  const note = (purpose, at, more) => ({ at, purpose, channel: 'Email', subject: '', body: 'Is there a decision on that round yet?', logged: 0, ...more });
  const stands = (messages, sent, replies = []) => { saveKit('1', { messages, replies }, root); const [{ draft, offer: { answered }, waits }] = list(sent); return [draft, answered, waits.on]; };
  tracker([1, 'Brindle', 'Offer']);
  offer('1', 'Brindle', { answer_by: '2027-01-12' }); // read on 4 January at 09:00
  const before = '2027-01-04T08:00:00Z';
  const later = '2027-01-04T10:00:00Z';
  for (const purpose of ['chase', 'follow_up', 'thank_you', 'reply', 'new_time', 'sooner', 'more_time']) assert.deepEqual(stands([note(purpose, before)]), [null, false, 'you'], `${purpose} from before the offer`);
  assert.deepEqual(stands([note('reply', later), note('chase', before)]), [later, false, 'you'], 'what they asked for after the offer still goes first');
  for (const name of ['Asking for news', 'Your follow-up', 'Your thank-you', 'Asking them to answer faster']) assert.deepEqual(stands([note('chase', before)], { 1: [['2027-01-05', name]] }), [null, false, 'you'], `${name} answers no offer`);
  assert.deepEqual(stands([note('chase', before)], { 1: [['2027-01-05', 'Your reply to the offer']] }), [null, true, 'them']);

  // I was still writing my note, or it waited its turn, when the offer came in.
  const begin = (ask, step = () => {}) => doWork({ kind: 'message', subject: '1', input: { purpose: 'chase', channel: 'Email', auto: true, ask } }, step);
  const body = 'Hello,\n\nIs there a decision on that round yet?\n\nTara';
  const read = loadKit('1', root).offer;
  tracker([1, 'Brindle', 'Responded']);
  saveKit('1', { offer: undefined, messages: [], replies: [{ at: '2026-12-20T09:00:00Z', logged: 0, kept: '2026-12-20T09:01:00Z', kind: 'question', answer: false, text: 'We will write to you.' }] }, root);
  await begin(async () => ({ subject: null, body }));
  assert.equal(loadKit('1', root).messages[0].purpose, 'chase', 'with no answer it is written');
  saveKit('1', { messages: [] }, root);
  await begin(async () => { tracker([1, 'Brindle', 'Offer']); saveKit('1', { offer: read }, root); return { subject: null, body }; });
  assert.deepEqual(loadKit('1', root).messages, []);
  await begin(null, () => assert.fail('the offer is there, so there is nothing to ask for'));
});

test('an offer made on the phone: first the note that asks for it in writing, then it is their turn, and after the day they named I ask again', () => {
  person();
  on('2027-01-06');
  tracker([1, 'Brindle', 'Offer']);
  const call = { at: '2027-01-06T04:31:00Z', logged: 0, kept: '2027-01-06T04:32:00Z', kind: 'offer', call: true, answer: true, text: 'They want to hire me. The letter comes by Friday.' };
  const note = { at: '2027-01-06T04:33:00Z', purpose: 'reply', channel: 'Email', subject: '', body: 'Could you send it in writing?', logged: 0 };
  const says = (messages, sent) => {
    saveKit('1', { company: 'Brindle', title: 'AI Engineer', hear_by: '2027-01-08', replies: [call], messages }, root);
    const [[{ next, yours, draft }], { next: first, waiting }] = [list(sent), top(sent)];
    return [next, yours, draft, first.title, first.why, first.button, waiting.length];
  };
  assert.deepEqual(says([]), ['Ask for it in writing', true, null, 'Ask Brindle for the offer in writing.', 'They are waiting for you. You talked today.', 'Write it', 0]);
  assert.deepEqual(says([note]), ['Ask for it in writing', true, note.at, 'Your note to Brindle is ready.', 'They are waiting for you. You talked today.', 'Read your message and send it', 0]);
  const sent = { 1: [['2027-01-06', 'Your note after the call']] };
  const wait = says([note], sent);
  assert.deepEqual(wait, ['Wait for their answer', false, null, 'You are waiting for Brindle.', 'They said they would write by Fri 8 Jan. When it comes in writing, paste it in.', 'Paste the offer', 0]);
  on('2027-01-11');
  assert.deepEqual(says([note], sent).slice(0, 4), ['Ask for news', true, null, 'Ask Brindle for news.']);
  saveKit('1', { replies: [{ ...call, at: '2027-01-11T04:31:00Z', call: undefined, text: 'Your offer is attached.' }, call] }, root);
  assert.deepEqual([list(sent)[0].next, top(sent).next.title], ['Paste the offer', 'Brindle made you an offer.'], 'now it is there in writing');
});

test('once they have resigned, no other offer speaks of the day to resign by', () => {
  person({ days: 30 });
  on('2027-01-06');
  tracker([1, 'Brindle', 'Hired'], [2, 'Paperlantern', 'Offer']);
  offer('1', 'Brindle', { start_on: '2027-03-01' });
  offer('2', 'Paperlantern', { start_on: '2027-03-01', answer_by: '2027-01-12' });
  const leaving = () => list().find(({ company }) => company === 'Paperlantern').offer.figures.leaving;
  assert.deepEqual([Boolean(leaving().resign_by), leaving().resigned], [true, undefined]);
  saveSettle('1', { resigned_on: '2027-01-05' }, root);
  assert.deepEqual(leaving(), { mine: 30, last_day: '2027-02-04', resign_by: null, short_by: 0, resigned: true });
  saveSettle('1', { last_day: '2027-03-10' }, root);
  assert.deepEqual([leaving().last_day, leaving().short_by], ['2027-03-10', 10], 'the day they agreed on counts');
  on('2027-03-11');
  assert.equal(leaving().resigned, undefined, 'they work at Brindle by now, and its notice is another one');
});

test('an email that says yes without a figure is like the call: I ask for the letter, and nobody is told to paste what has not come', () => {
  person();
  on('2027-01-06');
  tracker([1, 'Brindle', 'Offer']);
  const says = (text, sent) => {
    saveKit('1', { company: 'Brindle', title: 'AI Engineer', hear_by: null, replies: [{ at: '2027-01-06T04:31:00Z', logged: 0, kept: '2027-01-06T04:32:00Z', kind: 'offer', answer: true, text }], messages: [] }, root);
    const [[{ next }], { next: first }] = [list(sent), top(sent)];
    return [next, first.title, first.button];
  };
  const [yes, paste] = ['We want to hire you! The letter follows next week.', ['Paste the offer', 'Brindle made you an offer.', 'Paste the offer']];
  assert.deepEqual(says(yes), ['Ask for it in writing', 'Ask Brindle for the offer in writing.', 'Write it']);
  assert.deepEqual(says(yes, { 1: [['2027-01-06', 'Your reply']] }), ['Wait for their answer', 'You are waiting for Brindle.', 'Paste the offer']);
  for (const text of ['We want to hire you. The letter is attached.', 'Wir freuen uns auf Sie. Den Vertrag finden Sie anbei.', 'We offer you the job at ₹48 lakh a year.', undefined]) assert.deepEqual(says(text), paste, text);
});

test('an offer that they take back: no last day is left of it, and no other company hears of it', () => {
  person();
  on('2027-01-07');
  tracker([1, 'Brindle', 'Offer'], [2, 'Paperlantern', 'Interview']);
  offer('1', 'Brindle', { answer_by: '2027-01-08' });
  saveKit('2', { company: 'Paperlantern', title: 'AI Engineer', sooner: { offer: '1', on: '2027-01-06' } }, root);
  const says = () => { const [{ answer_by }, { in_hand }] = [...list()].sort((a, b) => a.n - b.n); return [top().next.title, answer_by, in_hand?.company ?? null, openOffers(list()).length]; };
  assert.deepEqual(says(), ['Brindle wants your answer tomorrow.', '2027-01-08', 'Brindle', 1]);
  const no = { at: '2027-01-07T04:31:00Z', logged: 0, kept: null, kind: 'rejection', text: 'We have to take the offer back.' };
  saveKit('1', { replies: [no] }, root);
  assert.deepEqual(says(), ['Brindle wrote to you.', null, null, 0]);
  assert.doesNotMatch(JSON.stringify(top()), /8 January|want your answer/);
  saveKit('1', { replies: [{ ...no, scam: ['It asks for money.'] }] }, root);
  assert.equal(list().find(({ n }) => n === '1').answer_by, '2027-01-08', 'a scam in their name takes nothing back');
});

test('once they said yes to an offer, nobody else is asked to answer faster', () => {
  person();
  on('2027-01-06');
  tracker([1, 'Brindle', 'Offer'], [2, 'Paperlantern', 'Interview'], [3, 'Fernbank', 'Interview']);
  offer('1', 'Brindle', { answer_by: '2027-01-20' });
  saveKit('2', { company: 'Paperlantern', title: 'AI Engineer', sooner: { offer: '1', on: '2027-01-06' } }, root);
  saveKit('3', { company: 'Fernbank', title: 'AI Engineer' }, root);
  const hurried = (sent) => { const all = list(sent); return [openQuestions({ applications: all, jobs: [] }, root).some(({ kind }) => kind === 'sooner'), all.find(({ n }) => n === '2').message?.purpose === 'sooner']; };
  assert.deepEqual([hurried(), hurried({ 1: [['2027-01-06', 'Your yes to the offer']] })], [[true, true], [false, false]]);
});

test('they sign, and then sign for a better one: the newest counts everywhere, and the first company hears that they will not start', async () => {
  person();
  on('2027-01-06');
  offer('1', 'Brindle', { start_on: '2027-04-01' });
  offer('2', 'Paperlantern', { start_on: '2027-04-12' });
  tracker([1, 'Brindle', 'Hired'], [2, 'Paperlantern', 'Offer']);
  const better = (sent) => { const all = list(sent); return [all.find(({ n }) => n === '2').message?.purpose, openQuestions({ applications: all, jobs: [] }, root).some(({ kind }) => kind === 'others')]; };
  put('data/status-log.tsv', '1\t2027-01-05\tOffer\tHired\tset-status\t\n');
  const yes = (day) => better({ 2: [[day, 'Your yes to the offer']] });
  assert.deepEqual([better(), yes('2027-01-05'), yes('2027-01-06')], [['withdraw', true], ['withdraw', true], [undefined, false]], 'after they signed they said yes to the better one, so nobody tells it no');
  tracker([1, 'Brindle', 'Hired'], [2, 'Paperlantern', 'Hired']);
  saveSettle('1', { resigned_on: '2027-01-05' }, root);
  for (const n of ['1', '2']) saveKit(n, { promised: [{ what: 'Send my references', by: null, on: '2027-01-05', done: null }] }, root);
  for (const id of ['papers', 'handover', 'check', 'promise-1']) saveSettle('1', { done: { id, on: true } }, root);
  // The day is the same, and the first one was closed and opened again since.
  put('data/status-log.tsv', ['1\t2027-01-06\tOffer\tHired', '2\t2027-01-06\tOffer\tHired', '1\t2027-01-06\tHired\tDiscarded', '1\t2027-01-06\t-\t-'].map((line) => `${line}\tset-status\t\n`).join(''));
  await followSigning(root, { row: '2', start: () => {} });
  const [brindle, paperlantern] = [...list()].sort((a, b) => a.n - b.n);
  assert.deepEqual([signedFor(list(), root).company, brindle.signed_with, paperlantern.signed_with], ['Paperlantern', 'Paperlantern', null]);
  assert.deepEqual(grouped(list()).map(({ title, items }) => [title, items.map(({ company, next }) => [company, next])]), [['Signed', [['Paperlantern', 'Signed']]], ['Waiting for you', [['Brindle', 'Tell them you will not start']]]]);
  const { next, waiting } = top();
  assert.match(next.title, /^Your last day at Kitebird Labs is /, 'they said already that they resigned');
  assert.deepEqual(settling('2', 'Paperlantern', root).done, ['papers', 'handover', 'check'], 'what is theirs, or of the job they leave, is ready for the second company too, and what the first one waits for is not');
  assert.deepEqual(waiting.map(({ title, button }) => [title, button]), [['Tell Brindle that you will not start there.', 'Tell them you will not start']]);
  assert.match(waiting[0].why, /read what your contract with Brindle says about leaving before the first day/);
  tracker([1, 'Brindle', 'Discarded'], [2, 'Paperlantern', 'Hired']);
  assert.deepEqual(openQuestions({ applications: list(), jobs: [] }, root).filter(({ what }) => /still leaving/.test(what)), [], 'and nobody asks if they still leave');

  // A year on they are still there, and sign for a third one.
  on('2028-01-10');
  offer('3', 'Oakline', { start_on: '2028-06-01' });
  tracker([1, 'Brindle', 'Discarded'], [2, 'Paperlantern', 'Discarded'], [3, 'Oakline', 'Hired']);
  await followSigning(root, { row: '3', start: () => {} });
  const { stage, resigned_on } = settling('3', 'Oakline', root);
  assert.deepEqual([stage, resigned_on], ['resign', null], 'a resignation whose last day is over is not this one');
});

test('the company they work for makes an offer too, and they stay: the others hear it, and nothing speaks of a first day or a notice', async () => {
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
  const talk = screen.next;
  assert.deepEqual([talk.company, screen.waiting, screen.signed], ['Paperlantern', [], { n: '2', company: 'Kitebird Labs', keeps: true }], 'the question writes the no to Brindle with one press, so it is no step as well');
  assert.match(talk.why, /^You are staying at Kitebird Labs\. If you do not go, tell them soon/);
  assert.deepEqual(screen.questions.map(({ what }) => what), ['Shall I write to Brindle and Paperlantern that you are staying where you are?']);
  await answerQuestion('others:2', { value: 'no' }, root);
  const { waiting: [no] } = todayNow({ applications: list(), jobs: [], schedule: null }, root);
  assert.deepEqual([no.title, no.why], ['Brindle still waits for your answer.', 'You are staying at Kitebird Labs. Once what you agreed there is in writing, tell them no.'], 'who writes it alone is told by when');
  const all = JSON.stringify([screen, no, list().map(({ message, next }) => [message, next]), settling('2', 'Kitebird Labs', root)]);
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

test('a step leaves Today only for the question they see: one that waits behind another hides no answer day', async () => {
  person({ days: 30 });
  on('2027-01-06');
  tracker([1, 'Brindle', 'Hired'], [2, 'Paperlantern', 'Offer']);
  offer('1', 'Brindle', { start_on: '2027-03-01' });
  offer('2', 'Paperlantern', { answer_by: '2027-01-12' });
  saveSettle('1', { resigned_on: '2027-01-05' }, root);
  const now = () => { const { next, waiting, questions } = todayNow({ applications: list(), jobs: [], schedule: null }, root); return [questions.map(({ kind }) => kind), [next, ...waiting].filter(({ company }) => company === 'Paperlantern').length]; };
  assert.deepEqual(now(), [['settle', 'others'], 1]);
  await answerQuestion(todayNow({ applications: list(), jobs: [], schedule: null }, root).questions[0].id, { value: 'yes' }, root);
  assert.deepEqual(now(), [['others'], 0]);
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
