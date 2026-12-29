import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { avoidCompany, boardHint, companyFile, companyKey, companyNamed, hiresHere, loadCompanies, markAvoided, nameBook, stopAvoiding } from '../../agent/companies.mjs';
import { avoider } from '../../agent/jobs.mjs';
import { researchCompany } from '../../agent/research.mjs';
import { parseBlacklist } from '../../engine/scan.mjs';

function scratch(t, files = {}) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'callback-companies-'));
  mkdirSync(path.join(root, 'data'));
  for (const [name, text] of Object.entries(files)) writeFileSync(path.join(root, 'data', name), text);
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}
const avoidList = (root) => readFileSync(path.join(root, 'data', 'blacklist.md'), 'utf8');

test('jobs, people and signals for one employer land on one company', (t) => {
  const root = scratch(t, {
    'companies.json': JSON.stringify([{ name: 'Acme', url: 'javascript:alert(1)', fit: 4, india: 'Bengaluru' }, { name: 'Hooli', segment: 'Not researched yet', what: 'Found through a job', india: 'See the job', fit: 3 }]),
    'contacts.tsv': '# name\n' + ['Ada', 'Acme (AI team)', 'peer', 'Engineer', '', '', 'https://example.com/ada', '-', ''].join('\t'),
    'might-be-hiring.jsonl': '{"company":"ACME","website":"acme.test","signal":"New funding","signal_date":"2026-01-02","signal_url":"https://news.test/a"}\n{"company":"Initech","signal":"Fou',
  });
  const [acme, hooli, ...rest] = loadCompanies([{ id: 'j1', company: 'Acme (listed as Beta)' }, { id: 'j2', company: 'Hooli', read: { open_to_them: 'yes' } }], root);
  assert.equal(rest.length, 0);
  assert.deepEqual([acme.jobs, acme.people[0].name, acme.signals[0].signal, acme.website, acme.url], [['j1'], 'Ada', 'New funding', 'https://acme.test', '']);
  assert.deepEqual([hooli.what, hooli.india, hooli.hiresHere], ['', '', true]);
  assert.equal(companyKey('(Acme)'), 'acme');
  assert.equal(acme.studied, null);
  mkdirSync(path.join(root, 'data', 'research'));
  writeFileSync(path.join(root, 'data', 'research', 'acme.json'), '{"company":"Acme","at":"2026-01-03","what_they_do":[{"fact":"Makes maps","source":"https://acme.test"}]}');
  assert.deepEqual(loadCompanies([{ id: 'j1', company: 'Acme' }], root).map((c) => [c.name, c.studied]), [['Acme', { at: '2026-01-03', what: 'Makes maps' }], ['Hooli', null]]);
});

test('only a clear yes counts as hiring where they live', () => {
  for (const yes of ['Bengaluru (hybrid)', 'remote from India: yes', 'remote from India: likely yes', 'India offices', 'Bengaluru; remote from India: unclear']) assert.ok(hiresHere(yes, { country: 'India', cities: ['Mumbai'] }), yes);
  for (const no of ['', 'unknown', 'unclear; in an India-focused group', 'no India role on the public board today', 'Remote from India: no sign of it', 'India office not confirmed', 'remote APAC: yes; India not named', 'not today: US only']) assert.ok(!hiresHere(no, { country: 'India', cities: ['Mumbai'] }), no);
  assert.ok(hiresHere('Office in München', { country: 'Germany', cities: ['Munich'] }) && hiresHere('Remote in the US', { country: 'United States', cities: [] }));
  assert.ok(!hiresHere('Bengaluru (hybrid)', { country: 'Germany', cities: ['Munich'] }));
});

test('avoiding a company keeps the rest of the list, happens once, and can be undone', async (t) => {
  const before = '# Company Blacklist\n\nMy own note.\n\n| Company | Since | Scope | Reason |\n|---|---|---|---|\n| Globex | 2026-01-01 | company | slow |\n| ibm.com | 2026-01-01 | domain | no |\n\nA note after the table.\n';
  const root = scratch(t, { 'blacklist.md': before });
  assert.equal(await avoidCompany('Acme | Corp', root, new Date(2026, 0, 5)), true);
  assert.equal(await avoidCompany('acme corp', root), false);
  assert.match(avoidList(root), /\| no \|\n\| Acme Corp \| 2026-01-05 \| company \|  \|\n\nA note after/);
  const marked = await markAvoided([{ key: 'acmecorp', name: 'Acme Corp.', url: '' }, { key: 'ibm', name: 'IBM', url: 'https://jobs.ibm.com/x' }, { key: 'hooli', name: 'Hooli', url: '' }], root);
  assert.deepEqual(marked.map((c) => [c.name, c.avoid?.company ?? null]), [['Acme Corp.', 'Acme Corp'], ['IBM', 'ibm.com'], ['Hooli', null], ['Globex', 'Globex']]);
  const [alias] = await markAvoided([{ key: companyKey('Globex (globexinc)'), name: 'Globex (globexinc)', url: '' }], root);
  assert.equal(alias.avoid?.company, 'Globex', 'another way of writing an avoided name is still avoided');
  assert.equal(await stopAvoiding('IBM', root), false);
  assert.equal(await stopAvoiding('Acme Corp.', root), true);
  assert.equal(avoidList(root), before);
});

test('a company with a name of two letters is avoided with its legal form too', async (t) => {
  const root = scratch(t);
  await avoidCompany('QZ', root);
  const marked = await markAvoided(loadCompanies(['QZ Inc.', 'QZ LLP', 'QZ Labs'].map((company, id) => ({ id: String(id), company })), root), root);
  assert.deepEqual(marked.map(({ name, avoid }) => [name, Boolean(avoid)]), [['QZ Inc.', true], ['QZ Labs', false]]);
});

test('the first company to avoid creates the list', async (t) => {
  const root = scratch(t);
  await avoidCompany('Acme', root, new Date(2026, 0, 5));
  assert.equal(avoidList(root), '# Company Blacklist\n\n| Company | Since | Scope | Reason |\n|---------|-------|-------|--------|\n| Acme | 2026-01-05 | company |  |\n');
});

test('a job board address names its own board', () => {
  assert.deepEqual(boardHint('https://jobs.ashbyhq.com/Acme/123'), { slug: 'Acme' });
  assert.deepEqual(boardHint('https://acme.recruitee.com/'), { slug: 'acme' });
  assert.deepEqual(boardHint('https://acme.wd5.myworkdayjobs.com/Careers'), { workday: 'https://acme.wd5.myworkdayjobs.com/Careers' });
  assert.deepEqual([boardHint('https://acme.test/jobs'), boardHint('')], [{}, {}]);
});

test("a company is found by any name its notes give, and so is what they say about clients", (t) => {
  const root = scratch(t, { 'companies.json': JSON.stringify([{ name: 'ACM (Acme & Co)', also: ['Acme & Co.'], client: 'maybe' }, { name: 'Hooli', also: ['Initech'], client: true }, { name: 'Initech' }]) });
  const all = loadCompanies([{ id: 'j1', company: 'Acme & Co. (ACM)' }, { id: 'j2', company: 'ACM' }, { id: 'j3', company: 'Initech' }], root);
  const [acme, hooli, initech] = ['Acme & Co.', 'Hooli', 'Initech'].map((name) => companyNamed(all, name));
  assert.equal(all.length, 3);
  assert.deepEqual([acme.name, acme.client, acme.jobs], ['ACM (Acme & Co)', 'maybe', ['j1', 'j2']]);
  assert.deepEqual([hooli.client, hooli.jobs, initech.client, initech.jobs], [true, [], false, ['j3']], "a company's own notes come before another's");
  assert.equal(companyNamed(all, 'Globex'), undefined);
});

test('avoiding a company avoids every name it hires as, and undoing it brings them all back', async (t) => {
  const notes = JSON.stringify([{ name: 'MSD (Merck & Co)', also: ['Merck & Co.'], client: 'maybe' }]);
  const root = scratch(t, { 'companies.json': notes, 'blacklist.md': '| Company | Since | Scope | Reason |\n|---|---|---|---|\n| Globex | 2026-01-01 | company |  |\n' });
  const before = avoidList(root);
  await avoidCompany('Merck & Co. (MSD)', root, new Date(2026, 0, 5));
  assert.match(avoidList(root), /\| MSD \| 2026-01-05 \| company \|  \|\n\| Merck & Co\. \| 2026-01-05/);
  const marked = await markAvoided(loadCompanies([], root), root);
  assert.deepEqual(marked.map((c) => [c.name, Boolean(c.avoid), c.client]), [['MSD (Merck & Co)', true, 'maybe'], ['Globex', true, false]], 'one company, with its own notes');
  await stopAvoiding('MSD (Merck & Co)', root);
  assert.equal(avoidList(root), before);
});

test('an employer is looked up once, however many studies ask for it at the same time', async (t) => {
  const root = scratch(t);
  let asked = 0;
  const ask = async () => { asked += 1; await new Promise((done) => { setTimeout(done, 5); }); return { stage: [] }; };
  const [one, two] = await Promise.all([researchCompany({ company: 'Acme' }, { root, ask }), researchCompany({ company: 'Acme' }, { root, ask })]);
  assert.deepEqual([asked, one], [1, two]);
  await assert.rejects(researchCompany({ company: 'Hooli' }, { root, ask: async () => { throw new Error('no line'); } }));
  assert.equal((await researchCompany({ company: 'Hooli' }, { root, ask })).company, 'Hooli', 'one that failed is asked again');
  assert.deepEqual([await researchCompany({ company: '' }, { root, ask }), asked], [{}, 2], 'a post that names no employer never gets what was found about another one');
});

test('they stop avoiding a company under the shorter name its next post gives', async (t) => {
  const root = scratch(t);
  await avoidCompany('Ferngate India', root);
  await avoidCompany('Globex', root);
  const [here] = await markAvoided(loadCompanies([{ id: 'j1', company: 'Ferngate' }], root), root);
  assert.equal(here.avoid?.company, 'Ferngate India');
  assert.equal(await stopAvoiding('Ferngate', root), true);
  assert.doesNotMatch(avoidList(root), /Ferngate/);
  assert.match(avoidList(root), /Globex/);
  await avoidCompany('Globex Labs', root);
  await stopAvoiding('Globex Labs', root);
  assert.match(avoidList(root), /\| Globex \|/, 'the company next to it, which may be another one, stays on the list');
});

test('a large employer is one company under both of its names', async (t) => {
  const root = scratch(t);
  for (const name of ['TCS', 'Ernst & Young', 'CTS']) await avoidCompany(name, root);
  const marked = await markAvoided(loadCompanies(['Tata Consultancy Services Ltd', 'Tata Consultancy Services', 'EY', 'Cognizant Technology Solutions India Pvt Ltd', 'Tata Motors', 'HCL Technologies'].map((company, id) => ({ id: String(id), company })), root), root);
  assert.deepEqual(marked.filter(({ avoid }) => avoid).map(({ name }) => name).sort(), ['Cognizant Technology Solutions India Pvt Ltd', 'EY', 'Tata Consultancy Services Ltd']);
  const keyOf = nameBook([{ name: 'Tata Consultancy Services' }], []);
  assert.equal(keyOf('TCS'), keyOf('Tata Consultancy Services'), 'also when their notes have the long name');
});

test('a company is avoided however its name is written, and another one is not', async (t) => {
  const root = scratch(t);
  for (const name of ['Smith & Sons', 'globexlabs.com', 'CTS']) await avoidCompany(name, root);
  const seen = (names) => markAvoided(loadCompanies(names.map((company, id) => ({ id: String(id), company })), root), root).then((all) => Object.fromEntries(all.map(({ name, avoid }) => [name, avoid?.company ?? null])));
  assert.deepEqual(await seen(['Smith and Sons', 'Globexlabs Limited', 'Cognizant', 'CTS Corporation']), { 'Smith and Sons': 'Smith & Sons', 'Globexlabs Limited': 'globexlabs.com', Cognizant: 'CTS', 'CTS Corporation': null });
  const avoids = avoider(avoidList(root), nameBook([], ['Globexlabs Limited']));
  assert.deepEqual(['Smith and Sons', 'Globexlabs Limited', 'CTS Corporation', 'Lever'].map((name) => avoids(name, '')), [true, true, false, false]);
  assert.equal(companyFile('Smith and Sons'), 'smithandsons.json', 'what I kept about it before is still found');
});

test('a reason they wrote for avoiding a company is there again when they avoid it again', async (t) => {
  const root = scratch(t);
  const row = (since) => `| Acme | ${since} | company | They never paid my friend |`;
  writeFileSync(path.join(root, 'data', 'blacklist.md'), `| Company | Since | Scope | Reason |\n|---|---|---|---|\n${row('2026-01-02')}\n| Hooli | 2026-01-02 | company | |\n`);
  for (const name of ['Acme', 'Hooli']) assert.equal(await stopAvoiding(name, root), true);
  assert.deepEqual(parseBlacklist(avoidList(root)).size, 0, 'none of them is avoided now');
  assert.doesNotMatch(avoidList(root), /Hooli/);
  await avoidCompany('ACME', root, new Date(2026, 5, 7));
  assert.match(avoidList(root), /\| ACME \| 2026-06-07 \| company \| They never paid my friend \|\n/);
  assert.doesNotMatch(avoidList(root), /not any more/);
});
