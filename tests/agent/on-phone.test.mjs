/** A call that changes an offer: what they said there counts until it is in a letter. Made-up people only. */
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { mock } from 'node:test';

process.env.TZ = 'Asia/Kolkata';
const root = process.env.CALLBACK_ROOT = mkdtempSync(path.join(tmpdir(), 'callback-on-phone-'));
mock.timers.enable({ apis: ['Date'], now: new Date('2027-01-07T10:00') });
const { loadApplications } = await import('../../agent/applications.mjs');
const { offerCall, onTheCall } = await import('../../agent/call.mjs');
const { offerFigures } = await import('../../agent/ctc.mjs');
const { loadKit, saveKit, writeWhole } = await import('../../agent/kits.mjs');
const { writeMessage } = await import('../../agent/message.mjs');
const { readOffer } = await import('../../agent/offer.mjs');
const { loadTarget } = await import('../../agent/interview.mjs');
const { daysNamed, heldAgainst, onPhone, weekClash, weekIn } = await import('../../agent/on-phone.mjs');
const { answerDay, keepReply, undoReply } = await import('../../agent/reply.mjs');
const { screenNow } = await import('../../agent/today.mjs');
const { settledOnPhone } = await import('../../web/src/lib/offers.mjs');
test.after(() => { mock.timers.reset(); rmSync(root, { recursive: true, force: true }); });

const put = (file, content) => writeWhole(path.join(root, file), content);
put('config/profile.yml', 'location: { country: India, city: Bengaluru }\ncover_letter: { notice_period_days: 30 }\n');
put('data/cv-approved.json', JSON.stringify({ candidate: { name: 'Tara Quill' }, experience: [{ company: 'Kitebird Labs', role: 'Engineer', dates: 'Mar 2024 - Now', bullets: [] }] }));
const tracker = (...rows) => put('data/applications.md', `| # | Date | Company | Role | Score | Status | PDF | Report | Notes | URL |\n|---|---|---|---|---|---|---|---|---|---|\n${rows.map(([n, company, status]) => `| ${n} | 2026-12-10 | ${company} | AI Engineer | 4.5/5 | ${status} | x | [00${n}](../reports/00${n}.md) | x | [post](https://jobs.example.com/${n}) |`).join('\n')}\n`);

const LETTER = 'Dear Tara,\nWe offer you a fixed pay of ₹40,00,000 a year, two days a week in our office. You start on 1 March 2027. Please sign and return this letter by 12 January 2027.';
const PACKAGE = { currency: 'INR', total: { amount: 4_000_000, quote: 'x' }, lines: [{ kind: 'basic', name: 'Basic', amount: 2_000_000, per: 'year', counted: 'in fixed', quote: 'x' }, { kind: 'allowance', name: 'Allowance', amount: 2_000_000, per: 'year', counted: 'in fixed', quote: 'x' }], variable: null, once: [], stock: null, notice: null, bond: null, place: null, probation: null, start_on: '2027-03-01', answer_by: '2027-01-12' };
const OFFER = { at: '2027-01-04T09:00:00Z', text: LETTER, promised: [], clauses: [], settle: [{ what: 'Fixed pay of ₹50 lakh', why: 'It has ₹40 lakh.' }, { what: 'The office in Pune', why: 'It can change.' }], questions_for_them: ['How is the bonus paid?'], lawyer_questions: [], summary: 'x', reply: 'Hi Rohan,\n\nThank you. I am looking for a fixed pay of ₹50 lakh. If that cannot move, which part can?\n\nTara', package: PACKAGE };
const CALL = { at: '2027-01-06T09:00:00Z', logged: 0, kept: '2027-01-06T09:05:00Z', call: true, kind: 'offer', scam: false, signed: 'Rohan', text: 'Rohan: 44 lakh fixed, start 8 March, 3 days in office. The rest stays the same.', asks: ['Give your answer by 12 January'], meaning: 'They raised the pay.', answer: true, facts: [
  { about: 'pay', says: 'The fixed pay is ₹44 lakh', quote: '44 lakh fixed' }, { about: 'job', says: 'You start on 8 March', quote: 'start 8 March' }, { about: 'job', says: '3 days a week in the office', quote: '3 days in office' }, { about: 'job', says: 'The rest of the offer stays the same', quote: 'The rest stays the same' },
] };
const kit = (more = {}) => ({ company: 'Brindle', title: 'AI Engineer', evaluation: { needs: [], gaps: [], where: { countries: ['India'] } }, offer: OFFER, replies: [CALL], ...more });
const figures = (offer) => offerFigures(offer, { today: '2027-01-07', mine: 30, country: 'india', projects: [] });

test('what they said on the phone about pay, the start and the office stands beside the letter, with the month worked out by code', () => {
  const said = onPhone(OFFER, [CALL], figures);
  assert.deepEqual([said.fixed, said.terms.map(({ id, says }) => [id, says]), said.also], [4_400_000, [['pay', '₹44 lakh a year'], ['start', 'Monday 8 March'], ['office', '3 a week']], []]);
  const real = figures({ ...OFFER, package: { ...PACKAGE, total: { amount: 4_400_000, quote: 'x' }, start_on: '2027-03-08', lines: PACKAGE.lines.map((line) => ({ ...line, amount: 2_200_000 })) } });
  assert.deepEqual([said.figures.month, said.figures.fixed], [real.month, 4_400_000], 'the same as a letter with that pay would give');
  assert.ok(said.figures.month.low > figures(OFFER).month.low);
  for (const [replies, why] of [[[{ ...CALL, kept: null }], 'they have not saved it'], [[{ ...CALL, scam: true }], 'a fraud'], [[{ ...CALL, at: '2027-01-03T09:00:00Z' }], 'the letter came after it'], [[{ ...CALL, facts: CALL.facts.slice(3) }], 'nothing in it is new']]) assert.equal(onPhone(OFFER, replies, figures), null, why);
});

test('a rise said on the phone is added to the pay in the letter, and only when nothing about it is open', () => {
  const after = (...told) => onPhone(OFFER, [{ ...CALL, facts: told.map(([says, quote]) => ({ about: 'pay', says, quote })) }], figures);
  const sure = after(['They can add 3 lakh', '3 lakh more fixed']);
  assert.deepEqual([sure.fixed, sure.terms.map(({ says, letter }) => [says, letter]), sure.also], [4_300_000, [['₹43 lakh a year', '₹40 lakh a year']], []]);
  for (const words of ['fixed goes up by 3 lakh', '3L extra in the fixed pay']) assert.equal(after(['They raise the fixed pay', words]).fixed, 4_300_000, words);
  for (const words of ['maybe 3 lakh more fixed', '2-3 lakh more fixed', 'up to 3 lakh more fixed', '3 lakh more bonus, fixed stays', '20,000 more fixed a month', 'she will ask for 3 lakh more fixed']) {
    const { fixed, also } = after(['They spoke of more pay', words]);
    assert.deepEqual([fixed, also], [null, ['They spoke of more pay']], `“${words}” stays in words`);
  }
  assert.equal(after(['They add 3 lakh', '3 lakh more fixed'], ['They add 1 lakh', '1 lakh more fixed']).fixed, null, 'one on top of the other, or in its place: only they know');
  assert.equal(after(['The fixed pay is ₹45 lakh', '45 lakh fixed'], ['They add 3 lakh', '3 lakh more fixed']).fixed, 4_500_000, 'the whole figure counts');
});

test('a shorter payback and a notice they pay for are worth money too, so both go into the note that asks for a new letter', () => {
  const offer = { ...OFFER, text: `${LETTER} A joining bonus of ₹2,00,000 must be repaid if you leave within 18 months.` };
  const facts = [...CALL.facts, { about: 'pay', says: 'The joining bonus stays at 2 lakh, and you pay it back only if you leave within 12 months', quote: 'bonus stays 2 lakh, repay only within 12 months, they cant remove it' }, { about: 'pay', says: 'They pay the rest of your notice if your company asks for it', quote: 'they pay rest of my notice' }];
  const said = onPhone(offer, [{ ...CALL, facts }], figures);
  assert.deepEqual(said.also, facts.slice(-2).map(({ says }) => says));
  assert.deepEqual(['No repayment of the joining bonus', 'What happens to my shares when I leave?'].map((what) => settledOnPhone(said)({ what })), [true, false]);
  assert.deepEqual(onPhone(offer, [{ ...CALL, facts: [...CALL.facts, { about: 'pay', says: 'You pay the bonus back within 18 months', quote: '2 lakh back within 18 months' }] }], figures).also, [], 'as in the letter');
});

test('days of a week and named days are read from the words, and two that make no week of five are no fact', () => {
  assert.deepEqual([weekIn('Two days a week in the office'), weekIn('you can work from home 2 days'), weekIn('You start on 2 March')].map(({ office, home }) => [office ?? null, home ?? null]), [[2, null], [null, 2], [null, null]]);
  assert.deepEqual([daysNamed('by Friday 8 January', '2026-12-31'), daysNamed('by Friday', '2026-12-31')], [['2027-01-08'], []]);
  assert.deepEqual(weekClash({ offer: LETTER, said: 'Kavya said I can work from home two days a week' }), { office: 2, home: 2, from: 'The letter says', home_from: 'you were told' });
  assert.equal(weekClash({ offer: LETTER, said: 'three days a week at home' }), null);
});

test('a practice of the call about the offer knows what they said since the letter, and what that settled is not open any more', () => {
  tracker([1, 'Brindle', 'Offer']);
  saveKit('1', kit({ evaluation: { ...kit().evaluation, interview: { rounds: [], questions: [] } } }), root);
  const { offer } = loadTarget('1', root);
  assert.match(offer.text, /two days a week in our office[\s\S]+after this letter, and not in writing yet:\n- Fixed pay: ₹44 lakh a year, and no longer ₹40 lakh a year\.\n- First day: Monday 8 March, and no longer/);
  assert.deepEqual(offer.open, []);
  saveKit('1', { replies: [] }, root);
  assert.deepEqual([loadTarget('1', root).offer.text, loadTarget('1', root).offer.open], [LETTER, OFFER.settle.map(({ what }) => what)]);
});

test('until the new letter comes the next step is to ask for it, here and on Today, and Today keeps the last day after that', () => {
  tracker([1, 'Brindle', 'Offer']);
  saveKit('1', kit(), root);
  const now = (sent = []) => { const applications = loadApplications(root, { followUps: new Map([['1', { followups: sent.map(([date, notes], i) => ({ num: i + 1, date, notes })) }]]) }); return { one: applications[0], step: screenNow({ applications, jobs: [] }, root).next }; };
  const { one, step } = now();
  assert.deepEqual([one.next, one.yours, step.button, one.offer.phone.asked], ['Ask for the new letter', true, 'Ask for the new letter', false]);
  assert.match(step.why, /^What they said on the phone is not in their letter yet, so ask for a new one before you say yes\./);
  const sent = now([['2027-01-07', 'Your note after the call']]);
  assert.equal(sent.one.offer.phone.asked, true);
  assert.deepEqual([sent.step.day, sent.step.about], ['2027-01-12', 'They want your answer. You wrote today'], 'the day stays');
  saveKit('1', { offer: { ...OFFER, at: '2027-01-07T04:00:00Z' } }, root);
  assert.equal(now().one.offer.phone, undefined, 'the new letter ends it');
});

test('the note after such a call has its figures from code, and says of nothing that it was agreed', async () => {
  const phone = { ...onPhone(OFFER, [CALL], figures), asked: false };
  const job = { ...kit(), n: '1', on_phone: phone, answer_by: '2027-01-12' };
  const note = await writeMessage({ job, purpose: 'reply', channel: 'Email', received: CALL.text, ask: () => assert.fail('no Claude is needed for it') });
  assert.equal(note.subject, 'AI Engineer: a new letter after our call');
  assert.match(note.body, /^Hi Rohan,\n\nThank you for the call on Wednesday 6 January\.[\s\S]*Fixed pay[^\n]*: ₹44 lakh a year\n[^\n]*Monday 8 March\n[^\n]*3 a week\n\nCould you send me a new letter with this in it, so that I can give you my answer by Tuesday 12 January\?[\s\S]*Tara Quill$/);
  assert.doesNotMatch(`${note.subject} ${note.body}`, /agree|accept|\byes\b/i);
  let wrong;
  await writeMessage({ job: { ...job, on_phone: { ...phone, also: ['The bonus is 10%'] } }, purpose: 'reply', channel: 'Email', received: CALL.text, ask: async ({ check }) => { const made = { subject: 'What we agreed on the phone', body: 'Hi Rohan,\n\nThank you for the call.', doubts: [] }; wrong = check(made); return made; } });
  assert.match(wrong, /nothing is agreed yet/);
});

test('a new letter is held against what they said on the phone by code', () => {
  const phone = onPhone(OFFER, [CALL], figures);
  const letter = (over, text = 'You work three days a week in the office.') => ({ text, package: { ...PACKAGE, start_on: '2027-03-08', lines: PACKAGE.lines.map((line) => ({ ...line, amount: 2_200_000 })), ...over } });
  assert.deepEqual(heldAgainst([], phone, letter()), [], 'it has all of it');
  const [pay, office] = heldAgainst([], phone, letter({ lines: PACKAGE.lines }, 'You work in our office.'));
  assert.deepEqual([pay.state, pay.note, office.state], ['different', 'They said ₹44 lakh a year on the phone, and the letter has ₹40 lakh.', 'missing']);
  assert.equal(heldAgainst([{ promise: '₹44 lakh fixed', state: 'missing', note: 'x' }], phone, letter())[0].state, 'in the offer', 'a wrong reading is put right');
});

const reading = (more, given = {}) => readOffer({ company: 'Brindle', title: 'AI Engineer', offer: LETTER, ...given, ask: async ({ prompt, check }) => { const data = { summary: 'x', clauses: [], promised: [], reply: 'Thank you.', settle: [], questions_for_them: [], lawyer_questions: [], ...more }; reading.asked = prompt; reading.wrong = check(data, 0); return data; } });

test('the letter before this one is known, and nothing says that they have not seen it', async () => {
  await reading({ summary: 'It replaces our letter of 30 December 2026, which I have not seen.' }, { before: 'Our first letter of 30 December 2026.' });
  assert.match(reading.wrong, /you have not seen the letter before this one/);
  assert.match(reading.asked, /<their_letter_before>\nOur first letter/);
  await reading({ summary: 'It replaces a letter which I have not seen.' });
  assert.equal(reading.wrong, null, 'with none before it, that is true');
});

test('the reply gives the range of their own post as the reason, when what they ask lies inside it', async () => {
  const asks = { words: '₹50 lakh fixed', low: 5_000_000, currency: 'INR' };
  await reading({ reply: 'I am looking for ₹50 lakh fixed.' }, { asks, stated: '₹45 to 60 lakh' });
  assert.match(reading.wrong, /without the strongest reason: their own post says ₹45 to 60 lakh/);
  await reading({ reply: 'I am looking for ₹50 lakh fixed, because your post says ₹45 to 60 lakh.' }, { asks, stated: '₹45 to 60 lakh' });
  assert.equal(reading.wrong, null);
  await reading({ reply: 'I am looking for ₹50 lakh fixed.' }, { asks, stated: '₹35 to 45 lakh' });
  assert.equal(reading.wrong, null, 'above their range it is no reason');
});

test('two days in the office and two at home are asked about, and never both told as facts', async () => {
  const promised = 'I can work from home two days a week';
  const made = await reading({ reply: 'You said I can work from home two days a week.', promised: [{ promise: '2 days at home', state: 'missing', note: 'x' }, { promise: 'A laptop', state: 'missing', note: 'x' }, { promise: 'The rest of the offer stays the same', state: 'missing', note: 'x' }] }, { promised });
  assert.match(reading.wrong, /what they were told does not add up/);
  assert.deepEqual([made.week.office, made.week.home, made.promised.map(({ promise }) => promise)], [2, 2, ['A laptop']], '"the rest stays the same" is no promise either');
  await reading({ reply: 'How many days a week are in the office?' }, { promised });
  assert.equal(reading.wrong, null);
});

test('a last day that the notes of a call do not settle is asked for, with the likely ones', async () => {
  const by = (day, said, letter = null) => answerDay(day, said, letter, '2026-12-31');
  assert.deepEqual(by('2027-01-01', 'They want my answer by Friday.', '2027-01-06'), { answer_by: null, answer_days: ['2027-01-01', '2027-01-06', '2027-01-08'] });
  assert.deepEqual(by('2027-01-08', 'by Friday 8 January', '2027-01-06'), { answer_by: '2027-01-08' }, 'they named it');
  assert.deepEqual(by('2027-01-04', 'by 4 January', '2027-01-06').answer_by, null, 'never less time than the letter gives without asking');
  assert.deepEqual([by('2027-01-05', 'answer by Tuesday'), by('2027-01-05', 'They raised the pay.')], [{ answer_by: '2027-01-05' }, { answer_by: null }]);
  tracker([2, 'Lumen Labs', 'Offer']);
  const open = { ...CALL, kept: null, logged: undefined, answer_by: null, answer_days: ['2027-01-08', '2027-01-15'], interview: null, test: null, hear_by: null, status: null };
  saveKit('2', kit({ company: 'Lumen Labs', replies: [open] }), root);
  await keepReply('2', open.at, { answer_by: '2027-01-15' }, root);
  const first = () => { const [{ answer_by, answer_days }] = loadKit('2', root).replies; return [answer_by, answer_days]; };
  assert.deepEqual(first(), ['2027-01-15', undefined], 'the day they pressed is the one');
  await undoReply('2', open.at, root);
  assert.deepEqual(first(), [null, open.answer_days], 'and Undo asks again');
});

test('a call about an offer opens on the offer: pay, words to say, what is open and the last day', () => {
  tracker([1, 'Brindle', 'Offer']);
  saveKit('1', kit({ replies: [] }), root);
  const call = () => { const [entry] = loadApplications(root); return offerCall(entry, loadKit('1', root)); };
  const first = call();
  assert.match(first.stands.join(' '), /^Their letter says ₹40 lakh fixed, about ₹[^.]+ a month\. They want your answer by /);
  assert.deepEqual([first.say.slice(0, 2), first.open], [['I am looking for a fixed pay of ₹50 lakh.', 'If that cannot move, which part can?'], ['Fixed pay of ₹50 lakh', 'The office in Pune']]);
  saveKit('1', { replies: [CALL] }, root);
  assert.match(call().stands[1], /^On the phone they said ₹44 lakh fixed, about /);
  assert.deepEqual(call().open, ['What they said on the phone, in a new letter'], 'what they settled there is open no more');
  saveKit('1', { replies: [CALL, { ...CALL, at: '2027-01-02T09:00:00Z', facts: [{ about: 'pay', says: 'They can pay ₹38 lakh', quote: '38 lakh' }] }] }, root);
  assert.doesNotMatch(JSON.stringify(onTheCall(loadApplications(root), root).applications[0].job), /38 lakh|rest of the offer/, 'a pay from a call before the letter is an old one');
  tracker([1, 'Brindle', 'Hired']);
  assert.equal(call(), null, 'once they signed, a call is about something else');
});
