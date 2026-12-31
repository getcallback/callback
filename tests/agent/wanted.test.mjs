import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { bestEmployers, loadEmployers, loadUnchecked } from '../../agent/employers.mjs';
import { writeWhole } from '../../agent/kits.mjs';
import { openQuestions, told } from '../../agent/questions.mjs';
import { followWanted, strangers } from '../../agent/wanted.mjs';
import { loadYaml } from '../../engine/lib/yaml-document.mjs';

const folder = (t, wish, { companies = [], avoided = '' } = {}) => {
  const root = mkdtempSync(path.join(tmpdir(), 'wanted-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const put = (file, text) => writeWhole(path.join(root, file), text);
  put('config/profile.yml', 'candidate:\n  full_name: Ira Sample\nlocation:\n  country: India\n  city: Bengaluru\n');
  put('modes/_profile.md', `## Companies They Want\n\nAsked "Is there a company you dream of?" Said by them on 2026-12-01: "${wish}"\n`);
  put('portals.yml', `title_filter:\n  positive: ["Backend Engineer"]\nlocation_filter:\n  allow: [India, Remote]\ntracked_companies:\n${companies.map((name) => `  - name: ${name}\n    careers_url: https://jobs.lever.co/${name.toLowerCase()}\n    enabled: true\n`).join('') || '  []\n'}`);
  put('data/blacklist.md', `| Company | Since | Scope | Reason |\n|---|---|---|---|\n${avoided && `| ${avoided} | 2026-01-01 | company | |\n`}`);
  return root;
};
const followed = (root) => [...new Set(loadYaml(readFileSync(path.join(root, 'portals.yml'), 'utf8')).tracked_companies.map(({ name }) => name))];
/** The last employer for somebody in India: far behind the hundred a first list begins with. */
const LAST = bestEmployers({ country: 'India', tracks: ['backend'] }).at(-1).name;

test('an employer they named is checked with the others, however far down my list it stands, and once is enough', async (t) => {
  const root = folder(t, `${LAST}, or something in health`, { companies: ['Fernbank'] });
  assert.ok(loadEmployers().length > 200);
  assert.deepEqual([...new Set((await followWanted(root)).map(({ name }) => name))], [LAST]);
  assert.deepEqual(followed(root).sort(), ['Fernbank', LAST].sort());
  // Hires in the United States alone on the day I looked: a job in India may open tomorrow.
  assert.deepEqual(bestEmployers({ country: 'India', remote: true, employers: loadEmployers().filter(({ name }) => name === 'Figma') }), []);
  assert.deepEqual((await followWanted(folder(t, 'Figma', { companies: ['Fernbank'] }))).map(({ name }) => name), ['Figma']);
  const files = readdirSync(root);
  assert.deepEqual([await followWanted(root), readdirSync(root)], [[], files], 'nothing is written again');
  assert.deepEqual(await followWanted(folder(t, `Anything but ${LAST}`, { companies: ['Fernbank'] })), []);
  assert.deepEqual(await followWanted(folder(t, LAST, { companies: ['Fernbank'], avoided: LAST })), []);
});

test('an employer they named that I cannot check is said once, with its own jobs page, and one that had no job then can be looked for', (t) => {
  const all = loadUnchecked();
  const [shut, empty] = [all.find(({ name }) => name === 'Swiggy'), all.find(({ name }) => name === 'Groww')];
  const asks = (root, applications = []) => openQuestions({ applications, jobs: [] }, root).filter(({ kind }) => kind === 'dream').map(({ what, why, choices: [first] }) => [what, why, first.href]);
  const root = folder(t, 'Swiggy or Groww');
  assert.deepEqual(asks(root), [
    ['I cannot check the jobs at Swiggy. Will you look there yourself?', `You would like to work there. ${shut.reason}`, shut.careers],
    ['Shall I look for jobs at Groww?', `You would like to work there. ${empty.reason}`, '/companies?company=Groww&look'],
  ].sort((a, b) => all.findIndex(({ name }) => a[0].includes(name)) - all.findIndex(({ name }) => b[0].includes(name))));
  assert.deepEqual(asks(root, [{ n: '1', company: 'Swiggy', stage: 'applied' }]).length, 1, 'they are in touch there already');
  assert.deepEqual(asks(root, [{ n: '1', company: 'Sol', stage: 'offer' }]), [], 'an offer comes first');
  assert.deepEqual([asks(folder(t, 'Swiggy', { companies: ['Swiggy'] })), asks(folder(t, 'Swiggy', { avoided: 'Swiggy' })), asks(folder(t, 'something in health'))], [[], [], []]);
  assert.deepEqual(told(root).answers, [], 'and it is no fact about them');
});

test('an employer they name in small letters is known, and one that no list of mine has is asked about, never passed over in silence', async (t) => {
  assert.deepEqual([...new Set((await followWanted(folder(t, LAST.toLowerCase(), { companies: ['Fernbank'] }))).map(({ name }) => name))], [LAST]);
  const names = (wish, more) => strangers(folder(t, wish, more));
  assert.deepEqual(names('Kitebird Labs, Bank of Fernhill or something in health'), ['Kitebird Labs', 'Bank of Fernhill']);
  for (const wish of ['Robotics', 'None', 'N/A', 'Idk', 'Startups', 'fast growing startups', 'AI companies', 'AI Startups', 'kitebird', 'Remote', 'Not Kitebird, Fernhill', LAST]) assert.deepEqual(names(wish), [], wish);
  assert.deepEqual(names('Kitebird', { avoided: 'Kitebird' }), []);
  const root = folder(t, 'Kitebird');
  const [ask] = openQuestions({ applications: [], jobs: [] }, root).filter(({ kind }) => kind === 'dream');
  assert.deepEqual([ask.what, ask.choices[0].href], ['Shall I look for jobs at Kitebird?', '/companies?company=Kitebird&look']);
  assert.deepEqual(openQuestions({ applications: [], jobs: [] }, folder(t, 'Kitebird', { companies: ['Kitebird'] })).filter(({ kind }) => kind === 'dream'), [], 'I check it already');
});
