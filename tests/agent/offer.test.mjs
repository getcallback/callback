import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

const root = process.env.CALLBACK_ROOT = mkdtempSync(path.join(tmpdir(), 'callback-offer-'));
test.after(() => rmSync(root, { recursive: true, force: true }));
mkdirSync(path.join(root, 'config'));
writeFileSync(path.join(root, 'config', 'profile.yml'), "location: { country: India, city: 'Pune, Mumbai' }\ncompensation: { minimum: 36 LPA }\ncover_letter: { notice_period_days: 60 }\n");
const { hasHeard, heardOf, howItStands, moreTime, namedPay, payToAsk, readOffer, reasonToGive, replyWithReason, shortfall, withReason } = await import('../../agent/offer.mjs');
const { asChanged } = await import('../../web/src/lib/money.mjs');

test('an offer is read with the rules of their country, and the reply never gives their limit away', async () => {
  let asked;
  const read = (reply, quote = 'You repay the bonus', questions_for_them = [], summary = 'x') => readOffer({
    company: 'Lumen Labs', title: 'Engineer', stated: '₹50 to 65 lakh', offer: 'Fixed pay is 45 LPA. You repay the bonus if you leave.',
    ask: async (given) => { asked = given; const data = { summary, clauses: [{ says: 'You pay it back.', quote }], promised: [], reply, settle: [], questions_for_them, lawyer_questions: [] }; return { ...data, wrong: given.check(data) }; },
  });
  assert.equal((await read('Thank you.')).wrong, null);
  assert.equal((await read('Subject: The offer\n\nDear Noor,\nThank you.')).reply, 'Dear Noor,\nThank you.', 'it answers their email, so it has no subject');
  assert.match(asked.system, /<market_rules>[\s\S]*CTC is not take-home pay/);
  assert.match(asked.prompt, /their last day where they work now is \d{4}-/);
  assert.match((await read('I would take 36 lakh.')).wrong, /private pay/);
  assert.match((await read('Thank you.', undefined, ['Can you go above 36 lakh?'])).wrong, /private pay/, 'they ask the company these too');
  assert.match((await read('Thank you.', 'You repay it all twice')).wrong, /not in the/);
  assert.match((await read('Could you move the 26 December deadline to a week later?')).wrong, /another day to answer by/);
  assert.match((await read('Could you do ₹4.5 crore?')).wrong, /`reply` says ₹4\.5 crore, which is not in what you were given/);
  assert.equal((await read('Is the ₹45,00,000 fixed?')).wrong, null, 'the same amount, written another way');
  assert.equal((await read('Your post said ₹50 to 65 lakh. Could we meet inside that range?')).wrong, null, 'the range in their own post can be quoted');
  assert.match((await read('Thank you.', undefined, [], 'The fixed pay is ₹45 lakh, which is ₹5 lakh under their post.')).wrong, /`summary` says ₹5 lakh, which is not in what you were given/, 'a sum of mine is refused wherever they read it');
  assert.match(asked.system, /<their_voice>[\s\S]*<\/their_voice>\n\n<negotiation_script>/, 'the reply is written as they write');
  assert.doesNotMatch(asked.schema.required.join(), /pay/, 'the pay is taken apart once, by the step whose sums code does');
});

test('what they noted after a talk there is in the offer reading, without what is for them alone', async () => {
  let asked;
  const read = (reply) => readOffer({ company: 'Lumen Labs', title: 'Engineer', offer: 'You work from our Pune office 5 days a week.', talks: 'After the talk on Monday 4 January: 3 days in the office, i said ok. They give 1 lakh for moving. I would take 36 lakh.',
    ask: async (given) => { asked = given.prompt; const data = { summary: 'x', clauses: [], promised: [], reply, settle: [], questions_for_them: [], lawyer_questions: [] }; return { ...data, wrong: given.check(data) }; } });
  const { wrong, doubts } = await read('We spoke about 3 days a week in the office, and about ₹1 lakh for moving. Can you put both in the letter?');
  assert.deepEqual([wrong, doubts], [null, []]);
  assert.match(asked, /<their_notes>[\s\S]*3 days in the office, i said ok[\s\S]*<\/their_notes>/);
  assert.doesNotMatch(asked, /36 lakh/);
  assert.match((await read('I would take 36 lakh.')).wrong, /private pay/);
  const less = async (reply) => { let wrong; await readOffer({ company: 'Lumen Labs', title: 'Engineer', offer: 'Fixed pay is 45 LPA.', asks: { words: '₹55 lakh fixed a year', low: 5_500_000, currency: 'INR' }, talks: 'The budget is 48 to 56 lakh. I would also take 50 lakh, i did not say that.', ask: async ({ check }) => { const data = { summary: 'x', clauses: [], promised: [], reply, settle: [], questions_for_them: [], lawyer_questions: [] }; wrong = check(data); return data; } }); return wrong; };
  assert.equal(await less('You named a budget of ₹48 to 56 lakh. Can you do ₹55 lakh fixed?'), null);
  assert.match(await less('Can you do ₹50 lakh fixed?'), /₹50 lakh/, 'what they would take stays with them');
});

test('an offer from where they work now speaks of no notice and no first day', async () => {
  let asked;
  await readOffer({ company: 'Kitebird Labs', title: 'Engineer', offer: 'Fixed pay is 60 LPA from 1 February.', keeps: true, ask: async (given) => { asked = given.prompt; return { reply: 'Thank you.' }; } });
  assert.match(asked, /They work at this company now, and it offers this so that they stay\./);
  assert.doesNotMatch(asked, /If they resign today|Their notice there/);
});

test('what they refuse is held against the offer, without the least they would take', async () => {
  const file = path.join(root, 'modes', '_profile.md');
  const was = existsSync(file) ? readFileSync(file, 'utf8') : null;
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, '## Dealbreakers (hard no)\n\n- No regular night shifts\n');
  let asked;
  const read = (keeps) => readOffer({ company: 'Lumen Labs', title: 'Engineer', offer: 'You may be required to work in shifts.', keeps, ask: async (given) => { asked = given.prompt; return { reply: 'Thank you.' }; } });
  await read();
  assert.match(asked, /<their_limits>\n[\s\S]*No regular night shifts[\s\S]*<\/their_limits>/);
  await read(true);
  assert.doesNotMatch(asked, /their_limits/, 'they know the job they have');
  was === null ? rmSync(file) : writeFileSync(file, was);
});

test('what the company wrote before is held against the offer, and its figures may be named', async () => {
  let asked;
  const read = (reply, wrote) => readOffer({ company: 'Lumen Labs', title: 'Engineer', offer: 'Fixed pay is 45 LPA.', wrote, ask: async (given) => { asked = given; const data = { summary: 'x', clauses: [], promised: [], reply, settle: [], questions_for_them: [], lawyer_questions: [] }; return { ...data, wrong: given.check(data) }; } });
  assert.equal((await read('You wrote that the fixed pay is ₹52 lakh. Could the offer say that?', 'We can do 52 LPA fixed.')).wrong, null);
  assert.match(asked.prompt, /<they_wrote_before>\nWe can do 52 LPA fixed\.\n<\/they_wrote_before>/);
  assert.match((await read('You wrote that the fixed pay is ₹52 lakh.', '')).wrong, /52 lakh/);
  assert.doesNotMatch(asked.prompt, /they_wrote_before/);
});

test('an offer is held against the place in the post and the cities they look in', async () => {
  let asked;
  const data = { summary: 'x', clauses: [], promised: [], reply: 'Your post said Pune, 2 days a week. Can the offer say that?', settle: [], questions_for_them: [], lawyer_questions: [] };
  await readOffer({ company: 'Lumen Labs', title: 'Engineer', offer: 'You will work in Gurugram.', place: 'Pune, 2 days a week in the office', ask: async (given) => { asked = given; return data; } });
  assert.match(asked.prompt, /Their post said the job is here: Pune, 2 days a week in the office\. The engineer looks for work in: Pune, Mumbai\./);
  assert.equal(asked.check(data), null);
});

test('every letter to a company asks for one figure: what they named to it, or what I told them, and never less', async () => {
  const named = (answer, more) => payToAsk({ answers: [{ question: 'Expected salary', answer }], evaluation: { pay: {} }, ...more }, '1', root);
  assert.deepEqual(named('55 lakh'), { words: '₹55 lakh', low: 5_500_000, currency: 'INR' });
  assert.equal(named(''), null, 'nobody has named one, so the script holds');
  const asked = (question, answer) => payToAsk({ answers: [{ question, answer }], evaluation: { pay: {} } }, '1', root);
  assert.deepEqual(asked('Expected salary (USD)', '180000'), { words: '$180,000', low: 180_000, currency: 'USD' }, 'the question names the currency');
  assert.deepEqual([asked('Expected monthly salary', '4.5 lakh'), asked('Expected variable pay', '9 lakh')], [null, null], 'neither is a year of pay');
  const told = (answer) => namedPay({ answers: [{ question: 'What is your expected pay?', answer }] }, '1', root);
  assert.deepEqual([told('Meine Gehaltsvorstellung liegt bei 82.000 €.'), told('Je souhaite 48 000 € brut par an.'), told('I would rather hear your budget of 2027 first.')], ['82.000 €', '48 000 €', 'I would rather hear your budget of 2027 first.'], 'the figure alone, in any language, and words with none stay');
  const found = { pay_range: { on: '2027-01-04', currency: 'INR', post_says: { words: '₹45,00,000 to ₹60,00,000 fixed a year' }, figures: [] } };
  assert.match(named('', found).words, /^₹\d+ lakh fixed a year$/, 'what I told them to say');
  assert.equal(named('36,00,000', found).words, named('', found).words, 'not their lowest, typed as a bare figure');
  assert.equal(named('55 lakh', found).words, '₹55 lakh', 'their own word goes first');
  assert.notEqual(named('36 lakh', found).low, 3_600_000, 'the least they would take is never what I ask for');
  const wrong = async (reply) => { let said; await readOffer({ company: 'Lumen Labs', title: 'Engineer', offer: 'Fixed pay is 48 LPA. Joining bonus 4 lakh.', asks: named('55 lakh'), ask: async ({ prompt, check }) => { said = prompt; const data = { summary: 'x', clauses: [], promised: [], reply, settle: [], questions_for_them: [], lawyer_questions: [] }; return { ...data, wrong: check(data) }; } }).then((made) => { reply = made.wrong; }); assert.match(said, /They ask this company for ₹55 lakh\./); return reply; };
  assert.match(await wrong('Could the fixed pay be ₹50 lakh?'), /it names ₹50 lakh, and the figure they ask this company for is ₹55 lakh/);
  assert.equal(await wrong('The offer has ₹48 lakh fixed and a ₹4 lakh bonus. Could the fixed pay be ₹55 lakh?'), null);
});

test('what they last told this company is the figure for it: in a message that went out, or in an interview', () => {
  const log = path.join(root, 'data', 'follow-ups.md');
  mkdirSync(path.dirname(log), { recursive: true });
  writeFileSync(log, '| num | appNum | date | company | role | channel | contact | notes |\n|---|---|---|---|---|---|---|---|\n| 1 | 71 | 2027-01-05 | Kite | Engineer | Email |  | Your reply |\n');
  const note = (body, logged = 0) => ({ messages: [{ at: '2027-01-05T09:00:00Z', logged, purpose: 'reply', body }] });
  const asks = (kit, row = '71') => payToAsk({ evaluation: { pay: {} }, answers: [{ question: 'Expected salary', answer: '50 lakh' }], ...kit }, row, root)?.words;
  const said = note('Hi Asha,\n\nTotal experience: 5 years\nCurrent CTC: 41 LPA\nExpected CTC: 58 to 60 LPA fixed, open to discuss\nNotice period: 90 days');
  assert.equal(asks(said), '₹58 to 60 lakh fixed');
  assert.equal(asks({ ...said, messages: [{ ...said.messages[0], logged: 1 }] }), '₹50 lakh', 'a draft has told them nothing');
  assert.equal(asks(note('Your offer has ₹48 lakh, and I was looking for ₹55 lakh.')), '₹50 lakh', 'two amounts: one of them is theirs');
  assert.equal(asks({ ...said, review: { on: '2027-01-06', pay: '62 lakh fixed' } }), '₹62 lakh fixed', 'the interview came after it');
  assert.equal(asks({ ...said, review: { on: '2027-01-02', pay: '62 lakh fixed' } }), '₹58 to 60 lakh fixed');
  assert.equal(asks({ ...said, review: { on: '2027-01-06', pay: '36 lakh fixed' } }), '₹58 to 60 lakh fixed', 'a figure they keep private never comes back');
  assert.equal(namedPay(note('Meine Gehaltsvorstellung liegt bei 82.000 € im Jahr.'), '71', root), '82.000 €');
  rmSync(log);
});

test('an offer under their lowest or under the post says by how much, to them alone', () => {
  const offer = { paid: 3_800_000, whole: 4_100_000, currency: 'INR' };
  const floor = { minimum: '₹42 lakh fixed', currency: 'INR' };
  assert.equal(shortfall(offer, '₹40 to 55 lakh fixed', floor), 'The fixed pay is ₹4 lakh under the lowest you said you would take, and under the ₹40 to 55 lakh fixed in their post.');
  assert.equal(shortfall(offer, '₹45 to 60 lakh a year', {}), 'Everything they pay in a year is ₹4 lakh under the least their post named, which was ₹45 to 60 lakh.');
  assert.equal(shortfall(offer, '₹35 to 45 lakh', { minimum: '40 LPA' }), 'What comes as salary is ₹2 lakh under the lowest you said you would take.', 'the 3 lakh of PF and insurance are no salary');
  assert.equal(shortfall({ ...offer, variable: 300_000, variable_terms: { promised: true } }, null, { minimum: '40 LPA' }), null, 'a variable part that they guarantee is');
  for (const more of [{ minimum: '40 LPA CTC' }, { minimum: '40 LPA', target_range: '45 LPA total' }]) assert.equal(shortfall(offer, null, more), null, 'who names a total means all of it');
  assert.equal(shortfall(offer, '₹40 to 45 lakh', {}), null, 'a post that does not say may mean everything');
  assert.equal(shortfall({ ...offer, currency: 'EUR' }, null, floor), null, 'two currencies are never compared');
});

test('one sentence says how the offer stands against their goal, the post and what they earn now', () => {
  const figures = { currency: 'INR', fixed: 4_400_000 };
  assert.equal(howItStands(figures, { stated: '₹50 to 62 lakh fixed', now: '₹36 lakh', compensation: { target_range: '₹55 lakh fixed' } }), '₹44 lakh fixed is ₹11 lakh under your goal, ₹6 lakh under where their post starts, and ₹8 lakh more than you earn now.');
  assert.match(howItStands(figures, { now: '₹36 lakh', left: true, compensation: {} }), /₹8 lakh more than you earned before\.$/, 'without a job now');
  assert.equal(howItStands(figures, { stated: null, now: null, compensation: {} }), null, 'with nothing to hold it against I say nothing');
});

test('more time is worth asking for while another company is still deciding, another offer stands, or a day or two is all there is', () => {
  const offer = { n: '1', answer_by: '2026-12-30' };
  const other = (over) => ({ n: '2', company: 'Kite', status: 'Interview', interview_on: null, ...over });
  const until = (...others) => moreTime(offer, others, '2026-12-24')?.until;
  assert.equal(until(other()), '2027-01-06', 'a week more');
  assert.equal(until(other({ interview_on: '2027-01-07' })), '2027-01-11', 'after their interview, on a working day');
  assert.equal(until(other({ interview_on: '2027-02-20' })), '2027-01-06', 'an interview far away is no reason to wait for it');
  assert.equal(until(other({ status: 'Rejected' }), other({ status: 'Applied' })), undefined);
  assert.equal(moreTime({ n: '1', answer_by: '2026-12-20' }, [other()], '2026-12-24'), null);
  const held = (over) => moreTime(offer, [other({ status: 'Offer', company: 'Fern', ...over })], '2026-12-24');
  assert.deepEqual([held({ answer_by: '2027-01-15' }).others, held({ answer_by: '2027-01-15' }).offers], [[], ['Fern']]);
  assert.equal(held({ answer_by: '2026-12-20' }), null, 'that one has run out');
  assert.equal(moreTime({ n: '1', answer_by: '2026-12-25' }, [], '2026-12-24').until, '2027-01-04', 'one day is not enough to settle anything in writing, and nobody works on the first of January');
  assert.equal(moreTime({ n: '1', answer_by: '2026-12-25', countries: ['Egypt'] }, [], '2026-12-24').until, '2027-01-03', 'nobody works there on a Friday');
});

test('another offer is a reason for more, with only what is better in it, and never who made it', async () => {
  const held = (n, company, figures, over) => ({ n, company, status: 'Offer', answer_by: null, offer: figures && { figures: { currency: 'INR', fixed: null, sure: null, ...figures } }, ...over });
  const mine = held('1', 'Kite', { fixed: 5_200_000, sure: 5_900_000 });
  const reason = (...others) => reasonToGive(mine, [mine, ...others]);
  assert.deepEqual(reason(held('2', 'Fern', { fixed: 4_800_000 }), held('3', 'Lumen Labs', { fixed: 6_800_000, sure: 6_800_000 })), { n: '3', company: 'Lumen Labs', better: '₹68 lakh fixed a year' });
  assert.equal(reason(held('2', 'Fern', { fixed: 4_800_000, sure: 5_000_000, whole: 6_500_000 })).better, null, 'less pay is no figure to say, whatever a bonus could make of it');
  assert.equal(reason(held('2', 'Fern', { fixed: 90_000, currency: 'EUR' })).better, null, 'two currencies are never compared');
  assert.deepEqual([held('2', 'Fern', { fixed: 90_000, currency: 'EUR' }), held('2', 'Fern', null), held('2', 'Fern', { fixed: 4_800_000 })].map((one) => reason(one).cannot_compare), [true, true, undefined], 'the page says so, and not that it pays less');
  assert.equal(reason(held('2', 'Fern', { fixed: 6_800_000 }, { answer_by: '2020-01-01' })), null, 'its day has gone');
  assert.equal(reason(held('2', 'Kite', { fixed: 6_800_000 })), null, 'their own second offer is no other offer');

  const best = { n: '3', company: 'Lumen Labs', better: '₹68 lakh fixed a year' };
  const write = async (reply, given = best) => (await replyWithReason({ company: 'Kite', offer: { text: 'Fixed pay is ₹52 lakh.', reply: 'Thank you. Could the fixed pay be ₹60 lakh?' }, reason: given, ask: async (asked) => ({ reply: [asked.check({ reply }) ?? 'fine', /Lumen/.test(asked.system + asked.prompt)].join() }) })).reply;
  assert.equal(await write('Thank you. I hold another offer with ₹68 lakh fixed a year. Could the fixed pay be ₹60 lakh?'), 'fine,false');
  assert.match(await write('Thank you. Could the fixed pay be ₹60 lakh?'), /does not say that they hold another offer/);
  assert.equal(await write('I hold another offer. Could I start later than the day in your offer?'), 'fine,false', 'the day they start is not the day they answer');
  assert.match(await write('I hold another offer. Could I accept your offer a week later?'), /another day to answer by/);
  assert.match(await write('I hold another offer, but I accept yours.'), /answers the offer for them/);
  assert.match(await write('I hold another offer, from Lumen Labs. Could the fixed pay be ₹60 lakh?'), /names the company/);
  assert.match(await write('I hold another offer with ₹75 lakh. Could the fixed pay be ₹60 lakh?'), /says ₹75 lakh/);
  assert.match(await write('I hold another offer with ₹68 lakh. Could you do ₹60 lakh?', { ...best, better: null }), /says ₹68 lakh/);

  const offer = { reply: 'Thank you.', lever: { ...best, reply: 'I hold another offer.' } };
  assert.equal(withReason(offer, best).reply, 'I hold another offer.');
  const next = { heard: heardOf(offer, true) };
  assert.deepEqual([hasHeard(next, best), hasHeard({ heard: heardOf(next, false) }, best), hasHeard({ heard: heardOf(offer, false) }, best), hasHeard(next, { ...best, better: '₹70 lakh fixed a year' })], [true, true, false, false], 'one that went out is not given again, until there is more in it');
  assert.deepEqual([withReason(offer, null), withReason(offer, { ...best, better: '₹70 lakh fixed a year' }), withReason({ reply: 'x' }, best)], [null, null, null], 'a reason that is gone or has changed is not given');
});

test('where an offer disagrees with the post or with itself, both quotes stand in the texts, or it is left out', async () => {
  const post = 'Engineer at Lumen Labs. This is a permanent job. You serve 30 days of notice.';
  const letter = 'You join as Engineer on a contract for one year. The notice is 60 days.\n\nAnnex A: either side gives 90 days of notice.';
  const with60 = { about: 'Notice', says: 'The letter has 60 days and the annex has 90.', quote: 'The notice is 60 days', against: 'offer', other: 'either side gives 90 days of notice' };
  const contract = { about: 'Kind of contract', says: 'The post says permanent, and the offer is for one year.', quote: 'a contract for one year', against: 'post', other: 'This is a permanent job' };
  let asked;
  const read = async (disagree, offer = letter, attempt = 0) => { let wrong; const { disagree: kept } = await readOffer({ company: 'Lumen Labs', title: 'Engineer', offer, post, ask: async (given) => { asked = given; const data = { summary: 'x', clauses: [], disagree, promised: [], reply: 'Thank you.', settle: [], questions_for_them: [], lawyer_questions: [] }; wrong = given.check(data, attempt); return data; } }); return { wrong, kept }; };
  assert.deepEqual(await read([with60, contract]), { wrong: null, kept: [with60, contract] });
  assert.match(asked.prompt, /<post>\n[\s\S]*permanent job[\s\S]*<\/post>/, 'the whole post is there to compare with');
  for (const made of [{ ...with60, other: 'either side gives 120 days' }, { ...contract, against: 'offer' }, { ...with60, other: with60.quote }, { ...with60, quote: '' },
    { ...with60, quote: 'notice is 60 days', other: 'The notice is 60 days' }, { ...with60, says: 'The letter has 15 days and the annex has 180.' }]) {
    const { wrong, kept } = await read([made, contract]);
    assert.match(wrong, /`disagree` says/, made.other);
    assert.deepEqual(kept, [contract]);
  }
  assert.equal((await read([{ ...with60, other: 'either side gives 120 days' }], letter, 2)).wrong, null, 'the rest of the offer is worth reading without it');
  // Their newer message changes the letter that stands under it, so the two do not disagree.
  const changed = asChanged('We have changed the notice to 45 days.', letter);
  assert.deepEqual((await read([{ ...with60, quote: 'changed the notice to 45 days' }, with60], changed)).kept, [with60]);
  // And once it says what the post says, the letter under it no longer counts against the post.
  const notice = { about: 'Notice', says: 'The offer has 60 days and the post has 30.', quote: 'The notice is 60 days', against: 'post', other: 'You serve 30 days of notice' };
  const kept = async (one, news) => (await read([one], news ? asChanged(news, letter) : letter)).kept.length;
  assert.deepEqual([await kept(notice), await kept(notice, 'We have changed the notice to 30 days.'), await kept(notice, 'We have changed the notice to 45 days.')], [1, 0, 1]);
  assert.deepEqual([await kept(contract, 'You are right, it is a permanent position.'), await kept(contract, 'Your first day is a Monday.')], [0, 1]);
  const spelled = { ...with60, quote: 'Either side gives sixty days', says: 'The letter has 60 days and the annex has 90.' };
  assert.equal((await read([spelled], letter.replace('The notice is 60 days', 'Either side gives sixty days'))).kept.length, 1, 'a letter can write its numbers out');
  assert.deepEqual((await readOffer({ company: 'Lumen Labs', title: 'Engineer', offer: letter, ask: async () => ({ reply: 'Thank you.' }) })).disagree, [], 'a post I no longer have is no trouble');
});
