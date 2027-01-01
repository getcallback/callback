import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const root = mkdtempSync(path.join(os.tmpdir(), 'callback-pay-'));
process.env.CALLBACK_ROOT = root;
const { budgetIn, findPay, payAside, payTalk } = await import('../../agent/pay-range.mjs');
const { loadKit, saveKit } = await import('../../agent/kits.mjs');
const { jobId, saveRead } = await import('../../agent/job-reads.mjs');
const { leakedPay } = await import('../../agent/grounding.mjs');
const { hidePrivatePay, privatePay, profileSections } = await import('../../agent/person.mjs');
test.after(() => rmSync(root, { recursive: true, force: true }));

function person(pay = 'target_range: ₹55 lakh fixed\n  minimum: ₹42 lakh fixed\n  currency: INR', country = 'India') {
  mkdirSync(path.join(root, 'config'), { recursive: true });
  mkdirSync(path.join(root, 'modes'), { recursive: true });
  writeFileSync(path.join(root, 'config', 'profile.yml'), `compensation:\n  ${pay}\nlocation:\n  country: ${country}\n  city: Bengaluru\n`);
  writeFileSync(path.join(root, 'modes', '_profile.md'), '## Your Comp Targets\n\n- **They would happily accept ₹48 lakh fixed.** Never tell an employer that.\n');
}
person();
const POST = 'We pay ₹60 to 80 lakh a year.';
const kitWith = (pay = { stated: null }) => saveKit('3', { company: 'Lumen Labs', title: 'AI Engineer', url: 'https://jobs.lever.co/lumenlabs/1', evaluation: { pay, role: { place: 'Bengaluru, India', seniority: 'Senior' } } }, root);
const entry = (changes) => ({ who: 'company', what: 'AI Engineer, Bengaluru', url: 'https://a.example/lumen', low: 5e6, high: 8e6, currency: 'INR', per: 'year', covers: 'fixed', reports: 12, as_of: '2026', ...changes });
const PAGES = {
  'https://a.example/lumen': '<p>Lumen Labs, AI Engineer 2026</p><script>var x = "₹99 lakh"</script><b>₹50 lakh to ₹80 lakh</b>',
  'https://b.example/lumen': '<p>Lumen Labs pays ₹5.4M-₹8.2M</p>',
  'https://c.example/survey': '<p>Pay in Bengaluru: ₹30 lakh to ₹90 lakh</p>',
  'https://e.example/survey': '<p>Pay in Bengaluru: ₹30 lakh to ₹90 lakh</p>',
  'https://f.example/lumen': '<p>Lumen Labs pays ₹45 lakh to ₹46 lakh in all</p>',
  'https://law.example/act': '<p>An employer shall state the range of pay in each post.</p>',
};
const fetchPage = async (url) => { if (!PAGES[url]) throw new Error('HTTP 403'); return { bytes: Buffer.from(PAGES[url]) }; };
const listBoard = async () => [];
const find = async (found, must_tell = null, seen = {}) => findPay(loadKit('3', root), { root, post: POST, fetchPage, listBoard, ask: async (input) => { seen.input = input; assert.equal(input.check({ found, must_tell }), null); return { found, must_tell }; } });

test('the search says nothing about the person', async () => {
  kitWith();
  const seen = {};
  await find([], null, seen);
  const sent = `${seen.input.system}\n${seen.input.prompt}`;
  assert.match(sent, /Lumen Labs/);
  assert.doesNotMatch(sent, /\b(?:55|42|48)\b|Quill/);
});

test('a figure stays only when its page shows it, and a page that refuses is only a link', async () => {
  kitWith();
  const range = await find([
    entry(), entry({ url: 'https://b.example/lumen', low: 5.4e6, high: 8.2e6, as_of: '2025' }), entry({ low: 7e6, high: 9.9e6 }), // the last is in a script, not on the page
    entry({ url: 'https://c.example/survey', low: 3e6, high: 9e6 }), entry({ url: 'https://glassdoor.example/x' }),
  ], { law: 'Pay Act', says: 'They must state it', url: 'https://law.example/act', quote: 'An employer shall state the range of pay' });
  assert.deepEqual(range.figures.map(({ site, who, as_of }) => [site, who, as_of]), [['a.example', 'company', '2026'], ['b.example', 'company', null], ['c.example', 'similar', null]]);
  assert.deepEqual(range.links, [{ site: 'glassdoor.example', url: 'https://glassdoor.example/x' }]);
  const closed = await find([entry({ who: 'similar', url: 'https://glassdoor.example/other' }), entry({ url: 'https://glassdoor.example/x' }), entry({ who: 'similar', url: 'https://glassdoor.example/third' })]);
  assert.deepEqual(closed.links, [{ site: 'glassdoor.example', url: 'https://glassdoor.example/x' }], 'of two pages on one site, the link is to this company and not to another one');
  assert.equal(range.must_tell.law, 'Pay Act');
  assert.equal((await find([], { law: 'Pay Act', says: '', url: 'https://law.example/act', quote: 'Employers must always pay more' })).must_tell, null);
});

test('the pay at an employer whose name only holds the name of this one is not the pay here', async () => {
  const at = async (company, page) => (await findPay({ company, title: 'AI Engineer', url: 'https://jobs.lever.co/x/1' }, { root, listBoard, fetchPage: async () => ({ bytes: Buffer.from(`<p>${page} ₹50 lakh to ₹80 lakh</p>`) }), ask: async () => ({ found: [entry()], must_tell: null }) })).figures[0].who;
  for (const [company, page] of [['Arc', 'Monarch Money pays'], ['Lumen', 'AI Engineer at Lumenfield:']]) assert.equal(await at(company, page), 'similar', page);
  for (const [company, page] of [['Arc', 'Pay at Arc:'], ['Lumen Labs', "Lumen Labs's engineers"], ['Lumen Labs', 'See lumenlabs.com:'], ['ルーメン', '株式会社ルーメンの年収']]) assert.equal(await at(company, page), 'company', page);
});

test('the figure to say goes up with what they pay, and never below what the person asks for', async () => {
  const say = async (found, pay) => { kitWith(pay); return payTalk(saveKit('3', { pay_range: await find(found) }, root), root); };
  const two = await say([entry(), entry({ url: 'https://b.example/lumen', low: 5.4e6, high: 8.2e6 })]);
  assert.deepEqual([two.sure, two.number], ['good', 7.4e6]);
  assert.match(two.sentence, /₹74 lakh fixed a year\. Does that fit your budget/);
  assert.equal((await say([entry()])).sure, 'some');
  const like = { who: 'similar', low: 3e6, high: 9e6 };
  assert.equal((await say([entry({ ...like, url: 'https://c.example/survey' })])).number, 5.5e6, 'another company is no reason to ask for more');
  assert.equal((await say([entry({ ...like, url: 'https://c.example/survey' }), entry({ ...like, url: 'https://e.example/survey' })])).number, 5.5e6, 'nor are two');
  const post = await say([], { stated: '₹60 to 80 lakh a year' });
  assert.deepEqual([post.sure, post.number], ['post', 7.5e6]);
  const none = await say([]);
  assert.deepEqual([none.sure, none.number, none.warn], ['none', 5.5e6, null]);
});

test('what they said about pay on a call is read as one, so a bonus named first is not the pay', () => {
  kitWith();
  const talk = payTalk(saveKit('3', { pay_range: null, replies: [{ call: true, kept: true, facts: [{ about: 'pay', says: 'Variable pay is 10%, ₹4 lakh a year.' }, { about: 'pay', says: 'The fixed pay is ₹36 lakh a year.' }] }] }, root), root);
  assert.match(talk.post.say, /36 lakh/);
  assert.doesNotMatch(talk.post.say, /^₹4 lakh/);
  const notes = 'It went ok. Budget is 32 to 36 lakh fixed plus 10 percent variable. He asked about Kafka.';
  assert.match(payTalk(saveKit('3', { pay_range: null, replies: [], review: { on: '2027-01-05', budget: budgetIn(notes) } }, root), root).known.say, /32 to 36 lakh/, 'also what they told me after an interview');
  assert.equal(budgetIn('He asked what my salary range is, i said 32 to 36 lakh.'), null);
  saveKit('3', { review: undefined }, root);
  saveKit('3', { replies: [] }, root);
});

test('"more than I found" is about the highest figure in the list they see', async () => {
  const warn = async (goal, least) => {
    kitWith();
    person(`target_range: ${goal} fixed\n  minimum: ${least} fixed\n  currency: INR`);
    const talk = payTalk(saveKit('3', { pay_range: await find([entry(), entry({ who: 'similar', url: 'https://c.example/survey', low: 3e6, high: 9e6 })]) }, root), root);
    assert.deepEqual(talk.figures.map(({ high }) => high), [8e6, 9e6]);
    return talk.warn;
  };
  assert.deepEqual([await warn('₹85 lakh', '₹70 lakh'), await warn('₹95 lakh', '₹85 lakh'), await warn('₹1 crore', '₹92 lakh')], [null, 'over', 'under']);
  person();
});

test('a post with one figure names no top, so what similar jobs pay counts beside it', () => {
  const similar = { ...entry({ who: 'similar', url: 'https://c.example/survey', low: 4.5e6, high: 5.8e6, covers: 'unclear' }), site: 'c.example' };
  const warn = (words, figures = [similar]) => { kitWith({ stated: words }); return payTalk(saveKit('3', { pay_range: { on: '2026-12-31', place: 'Bengaluru', currency: 'INR', post_says: { words, currency: 'INR' }, figures, links: [], must_tell: null } }, root), root).warn; };
  assert.deepEqual([warn('₹50 lakh'), warn('₹50 lakh', []), warn('₹40 to 50 lakh')], [null, 'over', 'over']);
});

test('a line over the reply says where the known pay comes from, and only when the figure is outside it', () => {
  const aside = (stated, body, pay_range = null) => { kitWith({ stated }); return payAside(saveKit('3', { pay_range }, root), body, root); };
  const reply = (pay) => `Hello Noor,\n\nThursday 7 January at 11:00 works for me. On pay, I am looking for ${pay} fixed a year. I can start 30 days after I sign.`;
  assert.equal(aside('₹50 lakh', reply('₹55 lakh')), '₹55 lakh fixed is more than the post says: ₹50 lakh a year.');
  assert.equal(aside('₹45 to 58 lakh', reply('₹55 lakh')), null);
  assert.equal(aside('₹45 to 58 lakh', reply('₹40 lakh')), '₹40 lakh fixed is less than the post says: ₹45 to 58 lakh a year.');
  assert.equal(aside(null, reply('₹55 lakh')), null, 'I know no pay here');
  assert.equal(aside('₹50 lakh', 'Hello Noor,\n\nThursday 7 January at 11:00 works for me.'), null, 'a day is no pay');
  const similar = { ...entry({ who: 'similar', url: 'https://c.example/survey', low: 4.5e6, high: 5.8e6, covers: 'unclear' }), site: 'c.example' };
  assert.equal(aside(null, reply('₹70 lakh'), { on: '2026-12-31', place: 'Bengaluru', currency: 'INR', post_says: null, figures: [similar], links: [], must_tell: null }), '₹70 lakh fixed is more than similar jobs pay: ₹45 to 58 lakh a year.');
  assert.match(aside(null, reply('₹40 lakh'), { on: '2026-12-31', place: 'Bengaluru', currency: 'INR', post_says: null, figures: [{ ...similar, covers: 'total' }], links: [], must_tell: null }), /: ₹45 to 58 lakh a year, everything together\.$/, 'what they ask for is fixed pay alone');
});

test('fixed and everything together are never mixed', async () => {
  kitWith();
  const talk = payTalk(saveKit('3', { pay_range: await find([entry({ covers: 'total' })]) }, root), root);
  assert.equal(talk.fixed, null);
  assert.deepEqual([talk.total.low, talk.total.high, talk.sure, talk.number], [5e6, 8e6, 'mixed', 5.5e6]);
  const apart = payTalk(saveKit('3', { pay_range: await find([entry(), entry({ covers: 'total', url: 'https://f.example/lumen', low: 4.5e6, high: 4.6e6 })]) }, root), root);
  assert.deepEqual([apart.fixed.low, apart.total], [5e6, null], 'all of the pay is never less than a part of it');
});

test('the budget they were told on the phone counts before what other companies pay', async () => {
  kitWith();
  const pay_range = await find([entry({ who: 'similar', url: 'https://c.example/survey', low: 3e6, high: 9e6 })]);
  const told = (over) => payTalk(saveKit('3', { pay_range, replies: [{ call: true, kept: '2026-12-28', scam: false, facts: [{ about: 'rounds', says: 'There are 3 rounds.' }, { about: 'pay', says: 'The budget is 36 to 40 fixed, with no variable pay.' }], ...over }] }, root), root);
  const { sure, post, warn } = told();
  assert.deepEqual([sure, post, warn], ['post', { heard: true, words: '₹36 to 40 lakh fixed', say: '₹36 to 40 lakh a year' }, 'under']);
  assert.deepEqual([told({ kept: null }).sure, told({ scam: true }).post], ['similar', null], 'nothing counts that they have not saved, or that a fraud said');
  saveKit('3', { replies: [] }, root);
});

test('the least they would take is never in a sentence for someone else', async () => {
  kitWith({ stated: null });
  const low = payTalk(saveKit('3', { pay_range: await find([entry({ who: 'similar', url: 'https://c.example/survey', low: 3e6, high: 9e6 })]) }, root), root);
  assert.equal(leakedPay(`${low.sentence} ${low.now_line}`, privatePay(root)), null);
  person('target_range: ""\n  minimum: ₹60 lakh fixed\n  currency: INR');
  const same = payTalk(saveKit('3', {}, root), root); // the middle of what I found is their own limit
  assert.equal(same.number, null);
  assert.equal(same.sentence, 'What is the budget for this role?');
  person('target_range: ₹1.2 crore fixed\n  minimum: ₹1 crore fixed\n  currency: INR');
  assert.equal(payTalk(saveKit('3', {}, root), root).warn, 'under');
  person();
});

test('pay abroad is said the way it is there, and another currency is not measured against theirs', async () => {
  kitWith();
  const euro = { ...entry({ low: 7e4, high: 9e4, currency: 'EUR' }), site: 'a.example' };
  const talk = payTalk(saveKit('3', { pay_range: { on: '2026-12-24', place: 'Berlin', currency: 'EUR', post_says: { words: '€80,000 to €100,000', low: 8e4, high: 1e5, currency: 'EUR' }, figures: [euro], links: [], must_tell: null } }, root), root);
  assert.equal(talk.number, 95000);
  assert.match(talk.sentence, /€95,000 a year before tax/);
  assert.equal(talk.warn, null);
});

const talkOf = async (stated, post, found = []) => {
  kitWith({ stated });
  return payTalk(saveKit('3', { pay_range: await findPay(loadKit('3', root), { root, post, fetchPage, listBoard, ask: async () => ({ found, must_tell: null }) }) }, root), root);
};

test('a count beside the pay is never part of it, and the words around a range may differ from the post', async () => {
  for (const [words, number] of [['₹55 to 70 lakh, paid in 12 months', 6.6e6], ['₹55 to 70 lakh CTC with 25 days of leave', 6.6e6]]) assert.equal((await talkOf(words, `The pay: ${words}. We are 12 people.`)).number, number, words);
  const comma = await talkOf('₹55 to 70 lakh, fixed', 'Our office is in Pune. We pay ₹55 to 70 lakh fixed for this job.');
  assert.deepEqual([comma.sure, comma.number, comma.post.say], ['post', 6.6e6, '₹55 to 70 lakh a year']);
  assert.equal((await talkOf('₹55 to 75 lakh fixed', 'We pay ₹55 to 70 lakh fixed.')).post, null, 'a figure that is not in the post is not from the post');
  person('target_range: €27.000\n  minimum: €23.000\n  currency: EUR', 'Portugal');
  saveKit('3', { evaluation: { pay: { stated: null }, role: { place: 'Porto, Portugal' } } }, root);
  const porto = (words) => payTalk(saveKit('3', { evaluation: { pay: { stated: words }, role: { place: 'Porto, Portugal' } }, pay_range: { on: '2026-12-24', place: 'Porto', currency: 'EUR', post_says: { words, low: 1_055_000, high: 1_055_000, currency: 'EUR' }, figures: [], links: [], must_tell: null } }, root), root);
  const year = porto('€24,000 to €29,000 gross a year, in 14 payments');
  assert.deepEqual([year.number, year.say, year.post.say], [28000, '€28,000', '€24,000 to 29,000 a year'], 'a figure an earlier version saved wrong is read again');
  const month = porto('€2,000 to €2,100 a month, 14 payments a year');
  assert.deepEqual([month.say, month.post.say], ['€2,100 a month', '€2,000 to 2,100 a month']);
  person();
});

test('a post that does not say enough gives no figure of its own, and says what it could not read', async () => {
  const talk = await talkOf('₹50,000 to ₹70,000', 'Pay is ₹50,000 to ₹70,000, period not given.');
  assert.deepEqual([talk.post.say, talk.sure, talk.number], [null, 'none', 5.5e6]);
  assert.match(talk.post.words, /₹50,000 to ₹70,000/);
  const open = await talkOf('₹58 lakh+', 'We pay ₹58 lakh+ a year.');
  assert.deepEqual([open.number, open.warn], [5.8e6, null]);
  assert.match(open.post.say, /^from ₹58 lakh/);
});

test('the figure to say is never more than one and a half times what the post pays, or what they want', async () => {
  const low = await talkOf('₹20 to 30 lakh fixed', 'We pay ₹20 to 30 lakh fixed.');
  assert.deepEqual([low.number, low.say, low.now_line, low.too_far, low.sentence], [null, null, null, 'post', 'What is the budget for this role?']);
  PAGES['https://d.example/lumen'] = '<p>Lumen Labs pays ₹1.4 crore to ₹2 crore</p>';
  const far = await talkOf(null, 'No pay here.', [entry({ url: 'https://d.example/lumen', low: 1.4e7, high: 2e7 })]);
  assert.deepEqual([far.number, far.too_far], [null, 'goal']);
  for (const top of [38, 45, 60, 90, 140]) for (const floor of [20, 42]) {
    person(`target_range: ₹55 lakh fixed\n  minimum: ₹${floor} lakh fixed\n  currency: INR`);
    const { number } = await talkOf(`₹30 to ${top} lakh`, `We pay ₹30 to ${top} lakh.`);
    assert.ok(number === null || number <= top * 1.5e5, `${number} for a top of ${top}`);
  }
  person();
});

test('what they earn now and their least stay private in the words they write themselves', () => {
  person();
  const secret = (line) => { writeFileSync(path.join(root, 'modes', '_profile.md'), `## Your Comp Targets\n\n${line}\n\n## Your Location Policy\n\n- At least 80 lakh to move\n`); return privatePay(root); };
  for (const line of ['I earn 28 LPA now', 'I am paid ₹28,00,000 a year', 'My CTC: 28 LPA', 'My salary today is 28 lakh', 'I am at 28 LPA', 'Walk away under 28 LPA', 'Not below 28 LPA', 'Minimum 28 LPA', 'Lowest: 28 LPA', 'At least 28 LPA fixed', 'I would go down to 28 LPA', 'Now at 28 LPA, want 55', '28 LPA now, looking for 55', 'Want 55, now at 28 LPA', 'Earning 28 lakh, hoping for 60 lakh', 'CTC: 28 LPA. Expected: 60 LPA', 'Current: 28 LPA', 'Last drawn 28 LPA', 'Was on 28 LPA before the layoff', 'They now pay me 28 LPA', 'I won’t go below 28 LPA', 'I would not take less than 28 LPA', 'Not going below 28 LPA', '28 LPA minimum', '28 LPA is the least I would take', 'I could live with 28 LPA', '28 LPA would be ok', '28 LPA is fine for a remote job', 'Got 28 LPA in the last hike', 'I cannot go below 28 LPA', 'Aktuell verdiene ich 28 lakh']) assert.deepEqual(secret(`- ${line}`), [4_200_000, 2_800_000], line);
  for (const line of ['At least ₹55 lakh fixed', 'I ask for 70 lakh in Hyderabad', 'At least 5 years in one place', 'In hand should be 3 lakh', 'I need 60 lakh now, not later', 'I now have 5 years of experience', 'Now 3 days in the office', 'Companies now pay 60 LPA for this', 'Expected CTC 60 LPA', 'Want 60 LPA, and at least 5 people in the team', 'I want 60 LPA, the last hike was years ago', '3 days in the office is fine', 'I would like 60', '60 fixed', 'I am 28 and live in Pune', 'I have 28 people now']) assert.deepEqual(secret(`- ${line}`), [4_200_000], `${line}: no secret`);
  for (const line of ['I make 28 now', 'Now 28, looking for 60', 'CCTC 28, ECTC 60', 'I would join at 28', 'My company gives me 28']) assert.ok(secret(`- ${line}`).includes(2_800_000), line);
  for (const line of ['In hand 1.6 lakh a month', '1.6 lakh a month in hand']) assert.ok(secret(`- ${line}`).includes(160_000), line);
  person();
});

test('what they would settle for is private in every part of the profile where they say what they want', () => {
  person();
  const secret = (title, said) => { writeFileSync(path.join(root, 'modes', '_profile.md'), `## ${title}\n\nAsked "Would you take less than 50 lakh?" They want, told on 2026-12-20: "${said}"\n`); return privatePay(root).filter((n) => n !== 4_200_000); };
  for (const [title, said, least] of [
    ['What They Would Trade', 'I would take 38 LPA for a remote job', 3_800_000], ['Level They Want', 'Senior, and I would go down to 40 lakh for a lead role', 4_000_000], ['Company Size They Want', '20 to 200 people, and 39 lakh is enough there', 3_900_000],
    ['Work They Want Less Of', 'reporting, unless it pays 37 lakh', 3_700_000], ['Companies They Want', 'Fernbank, even for 35 lakh', 3_500_000], ['Your Exit Narrative', 'I would take 33 lakh to get out', 3_300_000],
  ]) assert.deepEqual(secret(title, said), [least], said);
  // The first meeting writes the same line with other words in front (`notesFor` in start.mjs).
  writeFileSync(path.join(root, 'modes', '_profile.md'), '## What They Would Trade\n\nAsked "What matters most to you?" Told on 2026-12-20: "They pay me 24"\n');
  assert.ok(privatePay(root).includes(2_400_000));
  for (const [title, said] of [['Company Size They Want', 'A startup that raised $20 million is fine'], ['Your Exit Narrative', 'I saved them ₹2 crore a year'], ['Your Target Roles', 'evaluations in a team of 5']]) assert.deepEqual(secret(title, said), [], `${said}: no secret`);
  person();
});

test('a sum in number words, as TEUR or as 130k, what they were paid, and a sum among their notes on places are private too, and never told to Claude', () => {
  person('target_range: "₹90 LPA"');
  const told = (title, said) => { writeFileSync(path.join(root, 'modes', '_profile.md'), `## ${title}\n\nThey want, told on 2026-12-20: "${said}"\n`); return hidePrivatePay(profileSections([title], root), root); };
  for (const [title, said] of [
    ['Your Exit Narrative', 'I would take thirty-eight lakh to get out'], ['Your Exit Narrative', 'They paid me only 28 LPA'], ['Your Exit Narrative', 'I left because Tarn paid just 28 LPA'], ['Your Target Roles', 'I left because they paid only 28 LPA'], ['Your Exit Narrative', 'I would join for ₹28 lakh'], ['Your Exit Narrative', 'My floor is EUR 85.000'], ['Your Exit Narrative', 'Not a rupee less than 41,00,000'], ['Your Exit Narrative', '85k works for me if the work is good'],
    ['Dealbreakers (hard no)', 'No job that pays under 85 TEUR'], ['What They Would Trade', 'I would settle for 85 TEUR'], ['What They Would Trade', 'Even 130k is OK if it is remote'], ['Your Target Roles', '130k or I stay where I am'], ['Level They Want', 'For a small company I would come down to 85k'], ['Company Size They Want', 'For the right team 41,00,000 is fine'],
    ['Your Location Policy', 'Pune or remote, and never under 38 LPA'], ['Your Location Policy', 'I earn 28 LPA now, and I would move for 60 LPA'], ['Your Location Policy', 'My floor is ₹38 lakh'],
  ]) assert.match(told(title, said), /\[private\]/, `${title}: ${said}`);
  for (const [title, said] of [
    ['Your Location Policy', 'Pune. At least 80 lakh to move'], ['Your Location Policy', 'Office at most 3 days, and 45 minutes away'], ['Your Exit Narrative', 'I saved them ₹2 crore a year'], ['Your Exit Narrative', 'Our search served 130k users'], ['Your Exit Narrative', 'They paid 40 vendors by hand'], ['Company Size They Want', 'A product with 130k users is fine'],
  ]) assert.doesNotMatch(told(title, said), /\[private\]/, `${title}: ${said}`);
  person('minimum: "$130,000"\n  currency: USD');
  for (const line of ['Served 130k users.', 'The index grew to 130k.', 'I can draw 130k polygons in an hour.']) assert.equal(hidePrivatePay(line, root), line, 'the same figure in their CV counts something else');
  person();
});

test('their lowest pay stays private however either side writes it', () => {
  for (const [minimum, currency, written] of [['€24.000', 'EUR', '€24,000'], ['€24.000', 'EUR', '24 000 €'], ['€24,000', 'EUR', '24k euros'], ['€2.000 a month', 'EUR', '€28,000 a year'], ["CHF 120'000", 'CHF', 'CHF 120’000'], ['₹42 lakh', 'INR', '₹3.5 lakh a month'], ['42', 'INR', '42 LPA'], ['₹42 lakh', 'INR', 'forty two lakh']]) {
    person(`target_range: ""\n  minimum: "${minimum}"\n  currency: ${currency}`);
    assert.match(leakedPay(`I could take ${written} for this job.`, privatePay(root)) ?? 'nothing', /private pay/, `${minimum} as ${written}`);
  }
  person();
});

test('posts I read for them that state their pay count too, when the work, the level and the money are alike', async () => {
  kitWith();
  const read = (company, title, pay, min_years = 5) => {
    const url = `https://jobs.lever.co/${company.toLowerCase()}/1`;
    saveRead({ id: jobId(url), url, company, title, place: 'Bengaluru', posted: '2026-12-01', at: '2026-12-20T09:00:00Z', state: 'read', score: 4, signs: [], reposts: 1, read: { pay, min_years, city: 'Bengaluru', workplace: 'office', fit: { work: 4, skills: 4, place: 4, level: 4, company: 4 }, dealbreakers: [] } }, root);
  };
  read('Marrow', 'AI Engineer, Search', '₹40 to 60 lakh fixed');
  read('Tidewell', 'Senior AI Engineer', '₹90 lakh');
  read('Kestrel', 'AI Engineer', '₹4 lakh a month fixed');
  read('Umbra', 'AI Engineer', '€90,000');
  read('Brindle', 'Sales Manager', '₹40 lakh');
  const { figures } = await find([]);
  assert.deepEqual(figures.map(({ what, low, high, covers }) => [what.split(',')[0], low, high, covers]).sort(), [['AI Engineer at Kestrel', 4.8e6, 4.8e6, 'fixed'], ['AI Engineer', 4e6, 6e6, 'fixed']]);
  assert.ok(figures.every(({ job, who }) => job && who === 'similar'));
});

test("the company's own open posts are read from its hiring system", async () => {
  kitWith();
  const jobs = [
    { title: 'AI Engineer, Claims', url: 'https://jobs.lever.co/lumenlabs/2', location: 'London', description: 'We pay £80,000 - £100,000 + Equity. A learning budget of £1,000.' },
    { title: 'AI Engineer', url: 'https://jobs.lever.co/lumenlabs/3', location: 'New York', salary: { min: 180000, max: 220000, currency: 'USD' } },
    { title: 'AI Engineer, Search', url: 'https://jobs.lever.co/lumenlabs/5', location: 'Leeds', salary: { min: 70000, max: 90000, currency: 'GBP' } },
    { title: 'Lead AI Engineer', url: 'https://jobs.lever.co/lumenlabs/4', location: 'London', description: '£140,000 - £160,000 a year' },
  ];
  const { figures } = await findPay(loadKit('3', root), { root, fetchPage: async () => ({ bytes: Buffer.from('<p>Lumen Labs pays £80,000 to £100,000</p>'), url: 'https://jobs.lever.co/lumenlabs/2' }), listBoard: async () => jobs, ask: async () => ({ found: [entry({ url: 'https://jobs.lever.co/lumenlabs/2', currency: 'GBP', low: 80000, high: 100000 })], must_tell: null }) });
  assert.deepEqual(figures.map(({ what, low, high, who, covers }) => [what, low, high, who, covers]), [['AI Engineer, Claims, London', 80000, 100000, 'company', 'fixed'], ['AI Engineer, Search, Leeds', 70000, 90000, 'company', 'fixed']]);
});
