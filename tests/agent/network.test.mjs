import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

// Some engine modules look the folder up as they load.
const root = process.env.CALLBACK_ROOT = mkdtempSync(path.join(tmpdir(), 'callback-network-'));
test.after(() => rmSync(root, { recursive: true, force: true }));
const put = (name, text) => { mkdirSync(path.dirname(path.join(root, name)), { recursive: true }); writeFileSync(path.join(root, name), text); };
const get = (name) => readFileSync(path.join(root, name), 'utf8');
const { companyNamed, emptyCompany, loadCompanies } = await import('../../agent/companies.mjs');
const { currentEmployers, firstName, firstNamed, forgetConnections, backToSent, idOf, keepAsk, knownAt, knownByJob, loadAsks, othersAt, saveConnections, waitingAsks, whereTheyKnowSomeone, workedAt } = await import('../../agent/network.mjs');
const { markSent, writeAsk } = await import('../../agent/ask.mjs');
const { savePerson } = await import('../../agent/circle.mjs');
const { companyTokens, matchCompany } = await import('../../engine/linkedin-join.mjs');
const company = (name) => companyNamed(loadCompanies([], root), name) ?? emptyCompany(name);
const at = (name) => knownAt(company(name), root);

put('cv.md', '# CV -- Tara Quill\n\n## Work Experience\n\n### Kitebird Labs -- Bengaluru\n\n**Senior Engineer**\nMar 2024 - Now\n\n- Cut wrong answers from 14% to 3%\n\n### Fernway Systems -- Pune\n\n**Engineer**\nJul 2021 - Feb 2024\n\n- Read invoices\n');
const EXPORT = `Notes:
"When exporting your connection data, some emails are missing."

First Name,Last Name,URL,Email Address,Company,Position,Connected On
Omar,Finch,https://www.linkedin.com/in/omar-example,omar@example.com,Quillstack,"Talent Partner, India",03 Aug 2025
Noor,Ashby,https://www.linkedin.com/in/noor-example,noor@example.com,"Quillstack Technologies Pvt. Ltd.",Staff Engineer,12 Mar 2022
Ravi,Boss,https://www.linkedin.com/in/ravi-example,ravi@example.com,Kitebird,Engineering Manager,01 Feb 2024
"Noor","Ashby, PhD",https://www.linkedin.com/in/noor-old,,QUILLSTACK,Engineer,12 Mar 2020
Mina,Else,https://www.linkedin.com/in/mina-example,,Quill Partners,Lawyer,01 Feb 2020
No,Company,https://www.linkedin.com/in/none-example,,,,01 Feb 2020
`;

test('the export is kept without email addresses, and anything else is refused', () => {
  assert.throws(() => saveConnections('a,b\n1,2', root), /called Connections\.csv/);
  assert.equal(saveConnections(EXPORT, root), 5);
  assert.doesNotMatch(get('data/Connections.csv'), /@example\.com|Email/);
  assert.match(get('data/Connections.csv'), /"Talent Partner, India"/);
  const german = EXPORT.replace(/^First.*$/m, 'Vorname,Nachname,URL,E-Mail-Adresse,Unternehmen,Position,Verbunden am');
  assert.equal(saveConnections(german, root), 5);
  assert.doesNotMatch(get('data/Connections.csv'), /@example\.com|mail/i);
});

test('says who they know at a company, whoever does the work first, and never anyone where they work now', () => {
  assert.deepEqual(currentEmployers(root), ['Kitebird Labs']);
  assert.deepEqual(at('Quillstack').map((p) => [p.name.slice(0, 10), p.can]), [['Noor Ashby', 'refer'], ['Omar Finch', 'hire']]);
  assert.deepEqual(at('Kitebird Labs'), []);
  assert.deepEqual(knownAt({ ...company('Quillstack'), client: 'maybe' }, root), []);
  const where = whereTheyKnowSomeone([{ name: 'Kitebird Labs' }, { name: 'Lumen Labs' }, { name: 'Quillstack' }], root);
  assert.deepEqual([where.total, where.companies.flatMap((c) => [c.name, c.people.length])], [5, ['Quillstack', 2]]);
});

test('former colleagues can be asked once they have said that they left, and not while a notice still runs', () => {
  const profile = (days) => put('config/profile.yml', `cover_letter:\n  notice_period_days: ${days}\n  left_company: Kitebird Labs\n`);
  profile(0);
  assert.deepEqual([currentEmployers(root), at('Kitebird Labs').map((p) => p.name)], [[], ['Ravi Boss']], 'whatever their CV still says');
  profile(60);
  assert.deepEqual([currentEmployers(root), at('Kitebird Labs')], [['Kitebird Labs'], []]);
  rmSync(path.join(root, 'config'), { recursive: true });
});

test('a company from their CV gives the years they worked there, and a name that is only close to it gives none', (t) => {
  const before = get('cv.md');
  t.after(() => { put('cv.md', before); for (const file of ['modes/_profile.md', 'config/profile.yml']) rmSync(path.join(root, file), { force: true }); });
  const job = (name, dates, role = 'Engineer') => `### ${name} -- Pune\n\n**${role}**\n${dates}\n\n- Read invoices\n\n`;
  put('cv.md', `# CV -- Tara Quill\n\n## Work Experience\n\n${[
    job('Kitebird Labs', 'Mar 2024 - Now'), job('Fernway Systems Pvt. Ltd.', 'Jul 2021 - Feb 2024', 'Senior Engineer'), job('Fernway Systems', 'Jan 2019 - Jul 2021'), job('Fernway Systems', '2010 - 2012', 'Intern'),
    job('Marrina', 'Jun - Aug 2018'), job('Kitebird Labs', '2016 - 2017'), job('Oldmere', 'a while ago'), job('Stealth Startup', '2014 - 2015'), job('Freelance', '2013 - 2014'), job('Grindstone', '2012 - 2013')].join('')}`);
  put('modes/_profile.md', '# Profile\n\n## Dealbreakers (hard no)\n\n- Never again at Grindstone\n');
  const years = Object.fromEntries(['Fernway Systems', 'FERNWAY SYSTEMS', 'Marrina', 'Oldmere', 'Fernway Capital', 'Fernway', 'Fern', 'Kitebird Labs', 'Kitebird', 'Stealth Startup', 'Freelance', 'Grindstone', '?', ''].map((name) => [name, workedAt(root)(name)]));
  assert.deepEqual({ ...years }, {
    'Fernway Systems': { from: 2019, to: 2024 }, 'FERNWAY SYSTEMS': { from: 2019, to: 2024 }, Marrina: { from: 2018, to: 2018 }, Oldmere: { from: null, to: null },
    'Fernway Capital': null, Fernway: null, Fern: null, 'Kitebird Labs': null, Kitebird: null, 'Stealth Startup': null, Freelance: null, Grindstone: null, '?': null, '': null,
  }, 'two titles are one time there, an older time is not, and where they work now, where they will not go back and no company at all are none');
  put('config/profile.yml', 'cover_letter:\n  notice_period_days: 0\n  left_company: Kitebird Labs\n');
  assert.deepEqual(workedAt(root)('Kitebird Labs'), { from: null, to: null }, 'they told me that they left, and the CV has no end for it yet');
});

test('every job says who they know there, by the same rule as the page of its company', () => {
  const jobs = ['Quillstack', 'QUILLSTACK Technologies', 'Kitebird Labs', 'Quill', 'Quill & Partners', 'Lumen Labs'].map((name, i) => ({ id: `j${i}`, company: name, read: null }));
  const known = knownByJob(jobs, root);
  assert.deepEqual([known.get('j0'), known.get('j1')?.length, known.has('j2'), known.has('j5')], [['Noor Ashby', 'Omar Finch'], 2, false, false]);
  // The quick way finds whoever comparing one by one would.
  for (const { id, company: name } of jobs.filter(({ company: name }) => !/Kitebird/.test(name))) {
    const slow = [['Omar Finch', 'Quillstack'], ['Noor Ashby', 'Quillstack Technologies Pvt. Ltd.'], ['Mina Else', 'Quill Partners']].filter(([, at]) => /^(exact|strong)$/.test(matchCompany(companyTokens(name), companyTokens(at)))).map(([who]) => who);
    assert.deepEqual([...known.get(id) ?? []].sort(), slow.sort(), name);
  }
});

test('a friend who works somewhere else now is not known at the company an old export still has, unless a message to them there is under way', () => {
  put('data/circle.json', JSON.stringify([{ name: 'Omar Finch', company: 'Lumen Labs', how: 'We shared an office.' }]));
  const names = () => ['Quillstack', 'Lumen Labs'].map((name) => at(name).map((person) => person.name.slice(0, 10)));
  assert.deepEqual(names(), [['Noor Ashby'], ['Omar Finch']]);
  assert.deepEqual(knownByJob([{ id: 'j', company: 'Quillstack', read: null }], root).get('j').length, 1);
  keepAsk(idOf('Omar Finch', 'Quillstack', root), { company: 'Quillstack', name: 'Omar Finch', message: 'Hi Omar.', sent: '2026-01-02' }, root);
  assert.deepEqual(names(), [['Noor Ashby', 'Omar Finch'], ['Omar Finch']]);
  for (const file of ['circle.json', 'referrals.json']) rmSync(path.join(root, 'data', file));
});

test('asks for a referral only when they really know each other, and marks it sent when told', async () => {
  let wrong;
  let told;
  const answer = (message, forward) => async ({ check, system }) => { told = system; wrong = check({ message, forward }); return { message, forward, over: false }; };
  put('config/cv-facts.json', JSON.stringify({ forbidden_phrases: ['world class'] }));
  await writeAsk({ company: 'Quillstack', name: 'Noor Ashby' }, root, answer('Could you refer me?', null));
  assert.match(wrong, /never really talked/);
  assert.match(told, /Forbidden phrases: world class; I hope this; reach out; pick your brain$/, 'the writer is shown every phrase a draft is refused for');
  await writeAsk({ company: 'Quillstack', name: 'Noor Ashby', how: 'We worked together at Fernway', last: 'recent' }, root, answer('Hi Noor — would you refer me? I cut wrong answers from 14% to 3%.', 'Tara builds search.'));
  assert.equal(wrong, null);
  await writeAsk({ company: 'Quillstack', name: 'Noor Ashby', how: 'We worked together at Fernway', last: 'recent' }, root, answer('Hi Noor — I led 40 people. See https://example.com', 'x'));
  assert.match(wrong, /40[\s\S]*link/);
  await assert.rejects(writeAsk({ company: 'Kitebird Labs', name: 'Ravi Boss' }, root, answer('', null)), /any more/);
  assert.equal(at('Quillstack')[0].draft.message.startsWith('Hi Noor, '), true);
  await markSent({ company: 'Quillstack', name: 'Noor Ashby' }, root);
  assert.match(get('data/contacts.tsv'), /Noor Ashby\tQuillstack\tinternal-referral\tStaff Engineer\t\t\thttps:\/\/www\.linkedin\.com\/in\/noor-example\t'?-\tWrote to them on \d{4}/);
  assert.match(at('Quillstack')[0].draft.sent, /^\d{4}-\d\d-\d\d$/);
});

test('after an answer comes the next step, after silence one reminder, and after years a greeting first', async () => {
  const noor = { company: 'Quillstack', name: 'Noor Ashby' };
  let seen;
  const says = (message, more = {}) => async ({ check, prompt }) => { seen = { prompt, wrong: check({ message, forward: null, over: false, ...more }) }; return { message, forward: null, over: false, ...more }; };
  const draftOf = (name) => at('Quillstack').find((person) => person.name === name).draft;
  const draft = () => draftOf('Noor Ashby');
  const sentOn = (day) => keepAsk(idOf(noor.name, noor.company, root), { ...loadAsks(root)[idOf(noor.name, noor.company, root)], sent: day }, root);
  assert.deepEqual(draft().follows, { then: 'thanks', remind: false }, 'someone they asked today still has time');
  sentOn('2026-01-02');
  assert.equal(draft().follows.remind, true);

  await writeAsk({ ...noor, remind: true }, root, says('Hi Noor, did you see my message? No answer is fine too.'));
  assert.deepEqual([draft().step, draft().reminder, draft().sent, draft().last.sent, seen.wrong], ['ask', true, null, '2026-01-02', null]);
  sentOn('2026-01-06');
  assert.deepEqual(draft().follows, { then: 'thanks', remind: false });
  await assert.rejects(writeAsk({ ...noor, remind: true }, root, says('Again')), /nothing more/);

  await writeAsk({ ...noor, said: 'Yes, send me your CV' }, root, says('Thank you, Noor. My CV is with this. Who is hiring for it?'));
  assert.match(seen.prompt, /Thanking them[\s\S]*They wrote on 2026-01-02[\s\S]*no answer[\s\S]*They wrote on 2026-01-06[\s\S]*What came back: Yes, send me your CV/);
  assert.deepEqual([draft().step, draft().forward, draft().follows.then], ['thanks', 'x', 'thanks'], 'what goes on their form is still there');
  backToSent(idOf(noor.name, noor.company, root), root);
  assert.equal(draft().sent, '2026-01-06', 'an answer taken back leaves what they sent');
  await writeAsk({ ...noor, said: 'Please do not write to me about jobs' }, root, says('Understood, Noor. Thank you.', { over: true }));
  sentOn('2026-01-07');
  assert.deepEqual([draft().follows, draft().forward], [null, null], 'a no ends it');

  const omar = { company: 'Quillstack', name: 'Omar Finch' };
  await writeAsk({ ...omar, how: 'We shared an office in 2019', last: 'years' }, root, says('Hi Omar, it has been years. I am looking at a job on your team. What is it like there?'));
  assert.equal(seen.wrong, null, 'a greeting after years says why it comes');
  await writeAsk({ ...omar, how: 'We shared an office in 2019', last: 'years' }, root, says('Hi Omar, it has been years. Would you refer me?'));
  assert.match(seen.wrong, /until they have answered/);
  await writeAsk({ ...omar, how: 'We shared an office for two years. Ask if he can refer me', last: 'years' }, root, says('Hi Omar, would you refer me? A no is fine.'));
  assert.deepEqual([seen.wrong, draftOf('Omar Finch').step], [null, 'ask'], 'their own wish comes first');
  await writeAsk({ ...omar }, root, says('Hi Omar, how do you test search?'));
  await assert.rejects(writeAsk({ ...omar, said: 'Hello' }, root, says('x')), /first message/);
  await markSent(omar, root);
  assert.doesNotMatch(get('data/contacts.tsv'), /Omar/, 'one question to a stranger is no history');
  await writeAsk({ ...omar, said: 'By hand, mostly' }, root, says('Thanks Omar. Would you refer me?'));
  assert.match(seen.wrong, /until they have answered/);
  assert.equal(at('Quillstack')[1].draft.step, 'talk');
});

test('a friend is told the day the application went out, and no day when only the day of the study is known', async () => {
  const asked = async (company, name, n) => { let said; await writeAsk({ company, name, n, how: 'We studied together', last: 'recent' }, root, async ({ prompt }) => { said = prompt.match(/They (?:have )?(?:not )?applied[^\n]*/)?.[0]; return { message: 'Hello', forward: null, over: false }; }); return said; };
  const row = (n, company, status) => `| ${n} | 2026-11-02 | ${company} | Engineer | 4.5/5 | ${status} | x | [00${n}](../reports/00${n}-x.md) | | https://${n}.example/job |\n`;
  put('data/applications.md', `| # | Date | Company | Role | Score | Status | PDF | Report | Notes | URL |\n|---|---|---|---|---|---|---|---|---|---|\n${row(1, 'Quillstack', 'Applied')}${row(2, 'Quill Partners', 'Applied')}`);
  put('data/status-log.tsv', '1\t2026-11-20\tEvaluated\tApplied\tset-status\n');
  assert.equal(await asked('Quill Partners', 'Mina Else', '2'), 'They have applied.');
  assert.equal(await asked('Quillstack', 'Omar Finch', '1'), 'They applied on Friday 20 November.');
});

test('everyone is listed once, whatever spelling they came with', () => {
  put('data/contacts.tsv', `${get('data/contacts.tsv')}NOOR ASHBY\tQuillstack Pvt Ltd\tpeer\tEngineer\t\t\t\t\t\nImran Vale\tQuillstack\thiring-manager\tHead of Search\t\t\t\t\t\nImrán Vale\tQuillstack\tpeer\t\t\t\t\t\t\nरवि\tQuillstack\tpeer\t\t\t\t\t\t\nरवा\tQuillstack\tpeer\t\t\t\t\t\t\n`);
  assert.deepEqual(othersAt(company('Quillstack'), root).map((p) => p.name), ['Imran Vale', 'रवि', 'रवा']);
});

test('without the connections file, only people they have a history with are left', () => {
  forgetConnections(root);
  assert.deepEqual(at('Quillstack').map((p) => p.name), ['Noor Ashby']);
  assert.equal(whereTheyKnowSomeone([{ name: 'Quillstack' }], root), null);
});

test('a name finds the first company that goes by it, under any of its names', () => {
  const list = [{ name: 'Tin Whistle', also: ['Penny Whistle'] }, { name: 'Alder Maps', also: ['Tin Whistle Group'] }, { name: 'Quillstack' }];
  const find = firstNamed(list, ({ name, also = [] }) => [name, ...also]);
  assert.deepEqual(['TIN WHISTLE Pvt. Ltd.', 'Penny Whistle', 'Alder Maps Inc.', 'Quillstack', 'Quill', ''].map((name) => find(name)?.name), ['Tin Whistle', 'Tin Whistle', 'Alder Maps', 'Quillstack', undefined, undefined]);
});

test('a title in front of a name is no first name', () => {
  assert.deepEqual(['Mira Okafor', 'Noor', 'Mira Okafor, PhD', 'Noor, Talent Team', 'Ms Mira Okafor', 'Mr Okafor', 'Prof Mira Okafor', 'Dr. Okafor', 'M. Okafor', 'mira okafor'].map(firstName), ['Mira', 'Noor', 'Mira', 'Noor', null, null, null, null, null, null]);
});

test('a friend with a new name stays one person, with the message that went out under the old one', async () => {
  const sent = { step: 'ask', at: '2026-11-02T10:00:00Z', sent: '2026-11-02', last: null, name: 'Mina Vale', company: 'Brightloom' };
  put('data/contacts.tsv', 'Mina Vale\tBrightloom\tinternal-referral\tEngineer\t\t\t\t-\tWrote to them\nOmar Finch\tBrightloom\tpeer\tEngineer\t\t\t\t-\t\n');
  savePerson({ name: 'Mina Vale', how: 'We studied together', company: 'Brightloom' }, root);
  keepAsk(idOf('Mina Vale', 'Brightloom', root), sent, root);
  savePerson({ was: 'Mina Vale', name: 'Mina Ortega', how: 'We studied together', company: 'Brightloom' }, root);
  assert.deepEqual(at('Brightloom').map(({ name, title, draft }) => [name, title, draft?.sent]), [['Mina Ortega', 'Engineer', '2026-11-02']]);
  assert.deepEqual(othersAt({ ...company('Brightloom'), people: [{ name: 'Mina Vale' }, { name: 'Omar Finch' }] }, root).map(({ name }) => name), ['Omar Finch']);
  assert.deepEqual(waitingAsks(root, '2026-11-08').map(({ name }) => name), ['Mina Ortega']);
});

test('a message kept under the key an older version made is still the message to that person', () => {
  const sent = { step: 'ask', at: '2026-11-02T10:00:00Z', sent: '2026-11-02', last: null, name: 'Mina Vale', company: 'Fern and Tern' };
  put('data/contacts.tsv', 'Mina Vale\tFern and Tern\tinternal-referral\tEngineer\t\t\t\t-\tWrote to them\n');
  keepAsk('mina vale, fernandtern', sent, root);
  assert.equal(at('Fern and Tern').find(({ name }) => name === 'Mina Vale')?.draft?.sent, '2026-11-02');
});
