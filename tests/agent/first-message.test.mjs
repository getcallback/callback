// A first message worth answering: who is new there, what they brought out, what the engineer did first, and a paid week. Everyone here is made up.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { beforeEach, test } from 'node:test';
import { localToday } from '../../engine/lib/local-today.mjs';

const root = process.env.CALLBACK_ROOT = mkdtempSync(path.join(tmpdir(), 'first-message-'));
mkdirSync(path.join(root, 'data'));
const { loadKit, saveKit, writeWhole } = await import('../../agent/kits.mjs');
const { writeAnswers, writeApplication } = await import('../../agent/application.mjs');
const { writeAsk } = await import('../../agent/ask.mjs');
const { claimsWithoutProof } = await import('../../agent/letter.mjs');
const { writeMessage } = await import('../../agent/message.mjs');
const { findPeople, writeTo } = await import('../../agent/people.mjs');
const { saveConnections } = await import('../../agent/network.mjs');
const { didBefore, loadPitch, writePitch } = await import('../../agent/pitch.mjs');
const { smallCompany } = await import('../../agent/research.mjs');
const { newThere, whenWords } = await import('../../web/src/lib/new-there.mjs');
const { emptyCompany } = await import('../../agent/companies.mjs');
const { didThere, readDid } = await import('../../agent/told.mjs');

const before = (days) => localToday(new Date(Date.now() - days * 86_400_000));
const launch = (fact, days, more) => ({ fact, quote: fact, source: 'https://quillstack.example.com/blog', when: before(days), kind: 'launch', ...more });
const leader = { fact: 'Imran Vale took over the search team.', quote: 'Imran Vale now leads our search team.', source: 'https://quillstack.example.com/blog/imran', when: before(40).slice(0, 7), kind: 'leader' };
const research = (more) => writeWhole(path.join(root, 'data', 'research', 'quillstack.json'), JSON.stringify({ company: 'Quillstack', at: new Date().toISOString(), stage: [{ fact: 'About 60 people.', source: 'https://quillstack.example.com' }], ...more }));
const did = { at: '2026-11-03T18:00:00.000Z', words: 'I ran 20 searches over the sample notes, and in 6 the best note was not on top.', link: 'https://github.com/tara-example/note-search', what: 'Run twenty searches over their sample notes.' };

beforeEach(() => {
  writeWhole(path.join(root, 'cv.md'), '# CV -- Tara Example\n\n## Work\n\n- Built the search that 40 support agents use every day.\n');
  writeWhole(path.join(root, 'config', 'profile.yml'), 'compensation:\n  currency: INR\n  minimum: "₹42 lakh"\n');
  saveKit('7', { company: 'Quillstack', title: 'AI Engineer, Search', url: 'https://quillstack.example.com/jobs/1', did_first: null, people: { at: null, found: [
    { name: 'Imran Vale', title: 'Head of Search', role: 'lead', why: 'Leads the team.', source: 'x', profile: null }, { name: 'Noor Ashby', title: 'Engineer', role: 'peer', why: 'Builds it.', source: 'x', profile: null }, { name: 'Omar Finch', title: 'Recruiter', role: 'recruiter', why: 'Hires.', source: 'x', profile: null }] } }, root);
  research();
});

/** What Claude was asked, and what my checks say of `body` as its answer. */
const asked = async (name, body = 'Hello.', more = {}) => {
  let seen;
  await writeTo('7', loadKit('7', root), { name, ...more }, { root, ask: async ({ prompt, system, check }) => { seen = { prompt, system, wrong: check({ subject: null, note: 'Hello, I build search.', body }) }; return { subject: null, note: 'Hello, I build search.', body }; } });
  return { ...seen, message: loadKit('7', root).people.found.find((one) => one.name === name).message };
};

test('what is new at a company is from the last half year, the newest first, and old research has none', () => {
  const all = { new_there: [launch('An old one.', 200), launch('A first one.', 90), leader, launch('The newest.', 5)] };
  assert.deepEqual([newThere(all).filter(({ kind }) => kind === 'launch').map(({ fact }) => fact), newThere(all).length, newThere({}), newThere(null)], [['The newest.', 'A first one.'], 3, [], []]);
  const today = new Date(2026, 11, 30);
  assert.deepEqual([whenWords('2026-11', today), whenWords('2026-11-03', today), whenWords('2025-11-03', today)], ['November 2026', '3 November', '3 November 2025']);
});

test('a company is small only when the research shows it', () => {
  const small = (...facts) => smallCompany({ stage: facts.map((fact) => ({ fact })) });
  for (const fact of ['About 60 people.', '51 to 200 employees', 'Raised a seed round of $4M in March 2026.', 'Series A of $250M in 2025.', 'Series B, about 140 people', 'It has sixty people.', 'About 60 people, with an office in Pune.']) assert.equal(small(fact), true, fact);
  for (const fact of ['201-500 employees', '200+ employees', 'More than 200 people', '1.2k employees', '60 people in Pune, 3,000 worldwide', 'Series B in 2024.', 'Series A in 2023. Series C in 2025.', 'Profitable.', 'Listed in New York.', 'Laid off 50 employees in 2026', 'It hired 40 people this year', 'Series A. Hired 300 people this year.', 'The Pune office has 80 employees', 'A subsidiary of Oakline with 90 employees']) assert.equal(small(fact), false, fact);
  assert.deepEqual([smallCompany(null), smallCompany({})], [false, false]);
});

test('who took over the team is looked for first, and the reason says since when', async () => {
  const seen = 'Imran Vale now leads our search team at Quillstack. Noor Ashby leads infrastructure at Quillstack. https://quillstack.example.com/blog/imran';
  const person = (name, quote, why) => ({ name, title: 'Head of Search', role: 'lead', quote, source: 'https://quillstack.example.com/blog/imran', profile: null, why });
  const find = async (known, why = 'Leads the search team.') => { let prompt; const people = [person('Imran Vale', 'Imran Vale now leads our search team at Quillstack', why), person('Noor Ashby', 'Noor Ashby leads infrastructure at Quillstack', 'Leads infrastructure.')]; const found = await findPeople({ company: 'Quillstack', title: 'AI Engineer, Search', research: known }, { root, ask: async (request) => { prompt = request.prompt; assert.equal(await request.check({ people }, 0, seen), null); return { people }; } }); return [prompt, ...found.map((one) => one.why), found.map((one) => one.new_there ?? false)]; };
  const month = whenWords(leader.when);
  const [prompt, imran, noor, fresh] = await find({ new_there: [leader] });
  assert.match(prompt, new RegExp(`<new_leaders>\\n- Imran Vale took over the search team\\. \\(${month}, https://quillstack`));
  assert.deepEqual([imran, noor], [`Leads the search team. They took over in ${month}.`, 'Leads infrastructure.']);
  assert.deepEqual(fresh, [true, false]);
  assert.equal((await find({ new_there: [leader] }, `Leads search since ${month}.`))[1], `Leads search since ${month}.`, 'it is said once');
  for (const fact of ['Asha Rao took over the search team from Imran Vale.', 'Asha Rao replaced Imran Vale as head of search.', 'Asha Rao leads search, and Imranna Valentin sales.']) assert.equal((await find({ new_there: [{ ...leader, fact, quote: fact }] }))[1], 'Leads the search team.', fact);
  const [plain, why] = await find({ new_there: [{ ...leader, when: before(300) }] });
  assert.deepEqual([/new_leaders/.test(plain), why], [false, 'Leads the search team.']);
});

test('a lead or a colleague gets one question about what the company brought out, and a recruiter does not', async () => {
  research({ new_there: [launch('They opened their search with an API.', 12), launch('They brought out shared notes.', 30), launch('They brought out dark mode.', 60), launch('It answers 900 people.', 2, { quote: 'It answers people.' })] });
  const { prompt } = await asked('Imran Vale');
  assert.match(prompt, new RegExp(`<shipped_lately>\\n- They opened their search with an API\\. \\(${whenWords(before(12))}, https://quillstack\\.example\\.com/blog\\)\\n- They brought out shared notes\\. .*\\n</shipped_lately>`));
  assert.doesNotMatch(prompt, /dark mode|900/, 'the newest two, and no number that its page does not have');
  assert.match((await asked('Noor Ashby')).prompt, /<shipped_lately>/);
  assert.doesNotMatch((await asked('Omar Finch')).prompt, /shipped_lately/);

  const wrong = async (body, name = 'Imran Vale') => (await asked(name, body)).wrong;
  const one = 'You opened your search with an API this month. I built the search that 40 support agents use every day. How do you rank a note that nobody has opened yet?';
  assert.equal(await wrong(one), null);
  assert.match(await wrong(`${one} Would a short call make sense?`), /more than one question/);
  assert.match(await wrong(one.replace('You opened your search with an API this month.', 'I have tried your new API.')), /"i have tried your" says that they know/);
  research();
  assert.equal(await wrong('I built the search that 40 support agents use every day. How do you rank a new note? Would a short call make sense?'), null, 'without such a fact all is as before');
});

test('what they did first is told to that company alone, in their words, with its link', async () => {
  const says = `I ran 20 searches over the sample notes, and in 6 the best note was not on top: ${did.link}`;
  assert.match((await asked('Imran Vale', says)).wrong ?? '', /./, 'nobody told me of it yet');
  saveKit('7', { did_first: did }, root);
  const { system, wrong, message } = await asked('Imran Vale', says);
  assert.match(system, /What they did for this company before they write to it[\s\S]*"I ran 20 searches[^"]*https:\/\/github\.com\/tara-example\/note-search"/);
  assert.deepEqual([wrong, message.did, message.doubts], [null, did.at, []]);
  let other;
  await writeMessage({ job: { company: 'Saltmarsh', title: 'AI Engineer' }, purpose: 'intro', channel: 'Email', ask: async (request) => { other = request.system; return { subject: 'x', note: null, body: 'Hello.' }; } });
  assert.doesNotMatch(other, /20 searches/);
  const hears = async (write) => { let request; await write(async (one) => { request = one; throw new Error('enough'); }).catch((err) => { if (err.message !== 'enough') throw err; }); return /20 searches/.test(request.system); };
  saveConnections('First Name,Last Name,URL,Email Address,Company,Position,Connected On\nMina,Vale,https://www.linkedin.com/in/mina-example,,Quillstack,Engineer,12 Mar 2022\n', root);
  const about = { job: { company: 'Quillstack', title: 'AI Engineer', url: 'https://jobs.example.com/quillstack' }, post: '', evaluation: { needs: [], gaps: [], strengths: [] }, research: {} };
  assert.deepEqual([await hears((ask) => writeApplication({ ...about, ask })), await hears((ask) => writeApplication({ ...about, did_first: did, ask })), await hears((ask) => writeAnswers({ kit: loadKit('7', root), post: '', questions: [{ question: 'Why us?', options: [] }], ask })), await hears((ask) => writeMessage({ job: loadKit('7', root), purpose: 'follow_up', channel: 'Email', ask })), await hears((ask) => writeAsk({ company: 'Quillstack', name: 'Mina Vale', how: 'We studied together', last: 'recent', n: '7' }, root, ask))], [false, true, true, true, true], 'the letter, the answers, a follow-up and a note to somebody they know there can say it too');
  const letter = (kit) => claimsWithoutProof('I ran 20 searches over the sample notes.', { kit: { company: 'Quillstack', title: 'AI Engineer', ...kit }, post: '', said: '' }, root);
  assert.notDeepEqual(await letter({}), []);
  assert.deepEqual(await letter({ did_first: did }), []);
  assert.doesNotMatch(didThere({ did_first: { ...did, words: 'I said I would take ₹42 lakh.' } }, root), /42/, 'the least they would take stays with them');
});

test('what they typed of it is kept as they said it, and a link has to be one', () => {
  const { did: kept } = readDid({ words: '  I ran it.\n Six were wrong. ', link: 'github.com/tara-example/x' }, 'Run it.');
  assert.deepEqual([kept.words, kept.link, kept.what], ['I ran it. Six were wrong.', 'https://github.com/tara-example/x', 'Run it.']);
  assert.equal(readDid({ words: 'I ran it.', link: '' }).did.link, null);
  for (const typed of [undefined, 'text', {}, { words: ' ' }, { words: 'a'.repeat(601) }, { words: 'I ran it.', link: 'not a page' }, { words: 'I ran it.', link: 'javascript:alert(1)' }]) assert.match(readDid(typed).error ?? '', /./, JSON.stringify(typed));
});

test('a paid week is offered only when they ask, only to a small company, and never for nothing', async () => {
  const offer = 'If that makes it easier to decide, I could first do a paid week with your team.';
  const small = await asked('Imran Vale', offer, { paid_week: true });
  assert.match(small.prompt, /offers a paid week/);
  assert.deepEqual([small.wrong, small.message.paid_week], [null, true]);
  assert.match((await asked('Imran Vale', 'Hello.', { paid_week: true })).wrong, /does not offer the paid week/);
  assert.match((await asked('Imran Vale', 'I could first do an unpaid week.', { paid_week: true })).wrong, /does not offer the paid week/);
  const none = await asked('Imran Vale', offer);
  assert.doesNotMatch(none.prompt, /offers a paid week/);
  assert.match(none.wrong, /offers a "paid week", and they did not ask/);
  assert.equal(none.message.paid_week, undefined);
  assert.doesNotMatch((await asked('Noor Ashby', 'Hello.', { paid_week: true })).prompt, /offers a paid week/, 'a colleague cannot say yes to it');
  research({ stage: [{ fact: 'About 900 people.', source: 'x' }] });
  const large = await asked('Imran Vale', 'Hello.', { paid_week: true });
  assert.doesNotMatch(large.prompt, /offers a paid week/);
  assert.equal(large.message.paid_week, undefined);
});

test('the note that proposes a job hears what they did first, and writing it again keeps that', async () => {
  let system;
  const write = () => writePitch({ company: emptyCompany('Quillstack'), research: {}, root, ask: async (request) => { system = request.system; return { need: 'x', evidence: [], role: 'x', first_90_days: [], proof: 'x', who: 'x', risk: 'x', conviction: 5, message: 'Hello.', try_first: { what: 'Another thing.', where: 'https://docs.quillstack.example.com' } }; } });
  await write();
  assert.doesNotMatch(system, /20 searches/);
  didBefore('Quillstack', did, root);
  await write();
  assert.match(system, /20 searches/);
  assert.deepEqual(loadPitch('Quillstack', root).did_first, did);
  didBefore('Quillstack', null, root);
  assert.equal(loadPitch('Quillstack', root).did_first, null);
});
