import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { claudeEnv } from '../../agent/account.mjs';
import { saveOwners } from '../../agent/boards.mjs';
import { keepEdit } from '../../agent/habits.mjs';
import { saveRead } from '../../agent/job-reads.mjs';
import { onThisClock } from '../../agent/clocks.mjs';
import { asOneStep, fromLastTime, holdsUp, loadKit, readJson, readShared, saveKit, shareAnswer, studyDoubt, whereFound, writeWhole } from '../../agent/kits.mjs';
import { findLogos, loadLogos } from '../../agent/logos.mjs';
import { markThese } from '../../agent/more-on-cvs.mjs';
import { keepAsk } from '../../agent/network.mjs';
import { readProfile } from '../../agent/person.mjs';
import { answerQuestion, changeAsked } from '../../agent/questions.mjs';
import { saveSettle } from '../../agent/settle.mjs';
import { scanSources } from '../../agent/sources.mjs';
import { dropTest } from '../../agent/test-task.mjs';
import { listWork } from '../../agent/work.mjs';

const ask = (question, extra = {}) => ({ question, answer: '', needs_you: true, options: [], ...extra });

test('an answer only they can give is asked once, and never where it could be wrong', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'kits-'));
  try {
    saveKit('1', { answers: [ask('What is your notice period?', { answer: '60 days', from_you: true }), ask('How did you hear about this job?', { answer: 'A friend', from_you: true })] }, root);
    saveKit('2', { answers: [ask('Notice period (in days)'), ask('How did you hear about this job?'), ask('Notice period', { options: ['30 days', '90 days'] })] }, root);
    saveKit('3', { answers: [ask('Your notice period', { answer: '30 days', from_you: true })] }, root);
    shareAnswer('1', 'What is your notice period?', '60 days', root);
    const [notice, heard, choice] = loadKit('2', root).answers;
    assert.deepEqual([notice.answer, notice.from_last, heard.answer, choice.answer], ['60 days', true, '', '']);
    assert.equal(loadKit('3', root).answers[0].answer, '30 days', 'their own words stay');
    const [again, agreed, pay] = fromLastTime([ask('Current notice period'), ask('I agree to the privacy notice'), { ...ask('What is your notice period?'), note: 'It depends on this job.' }], root);
    assert.equal(pay.answer, '', 'a note beside it means this job decides');
    assert.deepEqual([again.from_last, agreed.answer], [true, '']);
    // What is true of one employer is not true of the next one.
    const about = ['Have you worked here before?', 'Do you know anyone on our team?', 'Who referred you to us?', 'Would you relocate for this role?'];
    const always = ['Do you have a driving licence?', 'Can you tell us your blood type?', 'Tell us about the work you are proud of.', 'Are you located in the US?'];
    saveKit('4', { answers: [...about, ...always].map((question) => ask(question, { answer: 'Yes', from_you: true })) }, root);
    assert.deepEqual(fromLastTime([...about, ...always].map((question) => ask(question)), root).map(({ answer }) => answer), ['', '', '', '', 'Yes', 'Yes', 'Yes', 'Yes']);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('where the job was found is mine to answer, in the words the form offers', () => {
  const answered = (question, job) => whereFound([question], job)[0].answer;
  const [own, board] = [{ own: true, url: 'https://jobs.example.com/1' }, { own: false, url: 'https://in.linkedin.com/jobs/view/1' }];
  assert.equal(answered(ask('How did you hear about us?'), own), 'On your careers page');
  assert.equal(answered(ask('Where did you find this job?', { options: ['A friend', 'LinkedIn Jobs', 'Company website'] }), board), 'LinkedIn Jobs');
  assert.equal(answered(ask('How did you hear about us?', { options: ['A friend', 'Company website'] }), own), 'Company website');
  assert.equal(answered(ask('How did you hear about us?', { options: ['A friend'] }), own), '', 'none of their choices is true');
  assert.equal(answered(ask('What did you learn about this role last year?'), own), '');
  assert.equal(answered(ask('How did you hear about us?'), { ...own, added: true }), '', 'they brought this one, so only they know');
  assert.equal(answered(ask('How did you hear about us?'), { ...own, listing: board.url }), 'On LinkedIn', 'the employer’s page came after');
  assert.equal(answered(ask('How did you hear about us?'), { ...own, listing: 'https://jobs.example.org/7' }), '');
  assert.equal(whereFound([ask('How did you hear about us?')], { own: false, url: 'https://jobs.example.org/2' })[0].needs_you, true);
});

test('a file cut short stops neither the search nor Claude, and what it held is kept beside it', async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'kits-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  t.mock.method(console, 'error', () => {});
  for (const folder of ['config', 'data/work', 'data/applications']) mkdirSync(path.join(root, folder), { recursive: true });
  const put = (file, text) => writeFileSync(path.join(root, file), text);
  put('config/profile.yml', 'candidate:\n  full_name: Tara Quill\nlocation:\n  country: India\n');
  put('portals.yml', 'tracked_companies: []\n');
  put('data/source-reads.json', '');
  put('data/claude-accounts.json', '');
  put('data/work/find--all.json', '{"id":"find--all","sta');
  put('data/applications/007.json', '{"company":"Quill');
  const { added } = await scanSources({ root, scan: async () => ({ scanned: 1, added: 2, board_counts: [{ company: 'Quillstack', jobs: 3 }] }) });
  assert.equal(added, 2);
  assert.match(claudeEnv({ PATH: '/bin' }, root).PATH, /^\/bin/);
  assert.deepEqual(listWork(root), []);
  assert.equal(loadKit('7', root), null);
  const [kept, ...more] = readdirSync(path.join(root, 'data/applications'));
  assert.deepEqual([kept.startsWith('007.json.damaged-'), more], [true, []]);
  assert.equal(readFileSync(path.join(root, 'data/applications', kept), 'utf8'), '{"company":"Quill');
  assert.ok(!readdirSync(path.join(root, 'data')).some((name) => name.includes('damaged')), 'an empty file held nothing');
});

test('a write that fails leaves the file as it was, and nothing beside it', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'kits-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, 'taken')); // a folder in the file's place, so the last step cannot work
  assert.throws(() => writeWhole(path.join(root, 'taken'), 'x'));
  assert.deepEqual(readdirSync(root), ['taken']);
});

test('a folder that is closed to me is told in words for them, and the log still says what the system said', { skip: process.platform === 'win32' }, (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'kits-'));
  t.after(() => { chmodSync(root, 0o755); rmSync(root, { recursive: true, force: true }); });
  chmodSync(root, 0o555);
  const file = path.join(root, 'circle.json');
  for (const save of [() => writeWhole(file, 'x'), () => writeWhole(path.join(root, 'data', 'circle.json'), 'x'), () => asOneStep(file, () => {})]) {
    assert.throws(save, (err) => /^This computer does not let me write/.test(err.message) && err.code === 'EACCES' && err.path.startsWith(root));
  }
});

test('the app and the worker saving at the same moment lose nothing of each other', async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'kits-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const save = (who) => new Promise((resolve, reject) => {
    const code = `const [, kits, who, root] = process.argv; const { saveKit } = await import(kits); for (let i = 0; i < 60; i += 1) { saveKit('1', ({ messages = [] }) => ({ [who + i]: true, messages: [...messages, who + i] }), root); }`;
    execFile(process.execPath, ['--input-type=module', '-e', code, new URL('../../agent/kits.mjs', import.meta.url).href, who, root], (err) => (err ? reject(err) : resolve()));
  });
  await Promise.all([save('app'), save('worker')]);
  assert.equal(Object.keys(loadKit('1', root)).filter((key) => /^(app|worker)\d+$/.test(key)).length, 120);
  assert.equal(new Set(loadKit('1', root).messages).size, 120, 'a list both of them add to keeps every entry');
  assert.deepEqual(readdirSync(path.join(root, 'data/applications')), ['001.json']);
});

test('a save that waits for its turn reads what the other one wrote, and keeps it', async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'kits-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const ready = path.join(root, 'ready');
  /** Another process has read the file and writes `change` a moment later. In between, `save` starts here. */
  const during = async (name, change, save) => {
    const file = path.join(root, 'data', name);
    const code = `const [, kits, file, ready, change] = process.argv; const { asOneStep, readJson, writeWhole } = await import(kits);
      asOneStep(file, () => { const now = readJson(file); writeWhole(ready, ''); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500); writeWhole(file, JSON.stringify(Object.assign(now, JSON.parse(change)))); });`;
    const other = spawn(process.execPath, ['--input-type=module', '-e', code, new URL('../../agent/kits.mjs', import.meta.url).href, file, ready, JSON.stringify(change)], { stdio: 'inherit' });
    const over = new Promise((done) => other.on('exit', done));
    while (!existsSync(ready)) await new Promise((next) => setTimeout(next, 10));
    await save();
    await over;
    rmSync(ready);
    return JSON.parse(readFileSync(file, 'utf8'));
  };
  saveKit('1', { settle: { done: ['letters'] } }, root);
  const { settle } = await during('applications/001.json', { settle: { done: ['letters'], plan: { proof: 'It works' } } }, () => saveSettle('1', { done: { id: 'pf', on: true } }, root));
  assert.deepEqual(settle, { done: ['letters', 'pf'], plan: { proof: 'It works' } });

  keepAsk('noor, a', { sent: null }, root);
  assert.deepEqual(Object.keys(await during('referrals.json', { 'imran, b': { sent: null } }, () => keepAsk('mira, c', { sent: null }, root))), ['noor, a', 'imran, b', 'mira, c']);

  const words = (key) => ({ key, what: 'the letter', company: 'Quill', before: 'I built the search.', after: 'I built the search alone.' });
  keepEdit(words('letter 1'), root);
  assert.deepEqual(Object.keys(await during('edits.json', { 'letter 2': words('letter 2') }, () => keepEdit(words('letter 3'), root))), ['letter 1', 'letter 2', 'letter 3']);
  saveOwners({ quill: { linked: true } }, root);
  assert.deepEqual(Object.keys(await during('board-owners.json', { fern: { linked: true } }, () => saveOwners({ sol: { linked: false } }, root))), ['quill', 'fern', 'sol']);
  // A look for logos takes minutes, and another one can end in the meantime.
  saveRead({ id: 'a1', url: 'https://careers.orbit.example/1', company: 'Orbit', title: 'Engineer', at: '2027-01-02T08:00:00.000Z', state: 'read', score: 5 }, root);
  writeWhole(path.join(root, 'data', 'logos', 'index.json'), '{}');
  await during('logos/index.json', { lumen: { file: 'lumen.png' } }, () => findLogos(root, { find: async () => ({ picture: Buffer.from('x'), kind: 'png' }) }));
  assert.deepEqual(loadLogos(root), { lumen: 'lumen.png', orbit: 'orbit.png' });

  const [line, other] = ['Taught physics to 150 pupils', 'Ran the school library'];
  writeWhole(path.join(root, 'output', '2.json'), JSON.stringify({ experience: [{ company: 'Fernway', role: 'Teacher', bullets: [line, other] }], skills: [] }));
  writeFileSync(path.join(root, 'data', 'applications.md'), '# Applications Tracker\n\n| # | Date | Company | Role | Score | Status | PDF | Report | Notes | URL |\n|---|------|---------|------|-------|--------|-----|--------|-------|-----|\n| 1 | 2027-01-02 | Northwind | Engineer | 4.5/5 | Evaluated | ❌ | [002](../reports/002.md) | x | [post](https://jobs.example.com/2) |\n');
  saveKit('2', { company: 'Northwind', title: 'Engineer', letter: 'Hello', cv: { json: 'output/2.json' } }, root);
  const { cv } = await during('applications/002.json', { cv: { json: 'output/2.json', review: { doubts: [] }, untrue: [{ line: other, instead: null }] } }, () => markThese([{ n: '2', line, now: null }], root));
  assert.deepEqual([cv.untrue.map((one) => one.line), cv.review], [[other, line], { doubts: [] }]);

  // What they said once goes to every form and every CV, and what the other one wrote there stays.
  const [badge, car] = [ask('Do you have a forklift badge?'), ask('Do you have a car?')];
  const drives = { answers: [badge, { ...car, answer: 'Yes', from_you: true }] };
  saveKit('3', { answers: [badge, car] }, root);
  assert.deepEqual((await during('applications/003.json', drives, () => shareAnswer('1', badge.question, 'No', root))).answers.map((a) => a.answer), ['No', 'Yes']);
  const asked = { json: 'output/2.json', new_wording: [line] };
  saveKit('2', { answers: [badge, car], cv: asked }, root);
  const answers = (kind, to, value) => { changeAsked(root, (state) => { state[kind] = { q: { id: kind, kind, to, choices: [{ value, say: value }], done: '' } }; }); return () => answerQuestion(kind, { value }, root); };
  assert.deepEqual((await during('applications/002.json', drives, answers('fact', { same: 'do you have a forklift badge' }, 'No'))).answers.map((a) => a.answer), ['No', 'Yes']);
  const { cv: read } = await during('applications/002.json', { cv: { ...asked, review: { doubts: ['Which school?'] } } }, answers('line', { line }, 'yes'));
  assert.deepEqual([read.new_wording, read.review.doubts], [[], ['Which school?']]);
});

test('a test taken off the list does not undo what somebody else writes there at that moment', async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'kits-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const [log, ready] = [path.join(root, 'data', 'assessments.tsv'), path.join(root, 'ready')];
  const row = (n, what) => `2027-01-02\tQuill\t${n}\tFrom the company\t${what}\t-\t-\t\ttake-home\n`;
  writeWhole(log, row(1, 'A map'));
  const code = `const [, kits, file, ready, more] = process.argv; const { asOneStep, readText, writeWhole } = await import(kits);
    asOneStep(file, () => { const now = readText(file); writeWhole(ready, ''); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500); writeWhole(file, now + more); });`;
  const other = spawn(process.execPath, ['--input-type=module', '-e', code, new URL('../../agent/kits.mjs', import.meta.url).href, log, ready, row(2, 'A queue')], { stdio: 'inherit' });
  const over = new Promise((done) => other.on('exit', done));
  while (!existsSync(ready)) await new Promise((next) => setTimeout(next, 10));
  dropTest('1', root);
  await over;
  assert.equal(readFileSync(log, 'utf8'), row(2, 'A queue'));
});

test('a study holds up only when it says apply and finds nothing against the job', () => {
  const kit = (changes) => ({ evaluation: { score: 4.2, decision: 'Apply', legitimacy: { tier: 'High Confidence', doubt: null }, ...changes } });
  assert.equal(holdsUp(kit()), true);
  assert.equal(holdsUp(kit({ score: 3.8 })), false);
  assert.equal(holdsUp(kit({ decision: 'Consider' })), false);
  assert.equal(holdsUp(kit({ pay_below_floor: true })), false);
  assert.equal(holdsUp(kit({ legitimacy: { tier: 'High Confidence', doubt: { about: 'closed', what: 'The post is gone.' } } })), false);
});

test('a suspicious employer always has a warning with a reason', () => {
  const what = (legitimacy) => studyDoubt({ evaluation: { legitimacy } })?.what ?? null;
  const signals = ['Es verlangt 150 Euro vor dem ersten Tag.', 'No website.'];
  assert.equal(what({ tier: 'Suspicious', doubt: null, signals }), signals[0]);
  assert.match(what({ tier: 'Suspicious', doubt: null, signals: [] }), /found something to check/);
  assert.equal(what({ tier: 'Suspicious', doubt: { about: 'employer', what: 'It is not their post.' }, signals }), 'It is not their post.');
  assert.deepEqual([what({ tier: 'Proceed with Caution', doubt: null, signals }), what({ tier: 'High Confidence', doubt: null, signals })], [null, null]);
});

test('the times of an application are put on this clock without a new calendar for each', (t) => {
  let made = 0;
  const Real = Intl.DateTimeFormat;
  t.mock.method(Intl, 'DateTimeFormat', function (...how) { made += 1; return new Real(...how); });
  const starts = '2026-12-31T10:05:00.000Z';
  const here = new Date(starts);
  const two = (n) => String(n).padStart(2, '0');
  const call = { starts, on: `${here.getFullYear()}-${two(here.getMonth() + 1)}-${two(here.getDate())}`, at: `${two(here.getHours())}:${two(here.getMinutes())}` };
  assert.deepEqual(onThisClock(call), call);
  assert.equal(made, 0, 'a page reads the times of every application, and a calendar takes long to make');
});

test('a file that many ask for is read again only when it changed, and nobody can change what the others got', (t) => {
  const file = path.join(mkdtempSync(path.join(tmpdir(), 'shared-')), 'one.json');
  t.after(() => rmSync(path.dirname(file), { recursive: true, force: true }));
  const save = (text, secondsAgo) => { writeFileSync(file, text); const at = Date.now() / 1000 - secondsAgo; utimesSync(file, at, at); };
  let looks = 0;
  const look = () => readShared(file, (one) => { looks += 1; return readJson(one); });
  assert.equal(look(), null);
  save('{"list":[1]}', 60);
  assert.deepEqual([look(), look(), looks], [{ list: [1] }, { list: [1] }, 2]);
  assert.throws(() => look().list.push(2), TypeError);
  save('{"list":[2]}', 30);
  assert.deepEqual([look(), looks], [{ list: [2] }, 3]);
  save('{"list":[3]}', 0); // a second save in the same moment could look the same from outside
  look(); look();
  assert.equal(looks, 5);
  rmSync(file);
  assert.equal(look(), null);
});

test('the profile is read once for many, and each has an own copy of it', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'profile-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, 'config'));
  const file = path.join(root, 'config', 'profile.yml');
  const save = (city, secondsAgo) => { writeFileSync(file, `location:\n  city: ${city}\n`); const at = Math.floor(Date.now() / 1000) - secondsAgo; utimesSync(file, at, at); };
  save('Pune', 60);
  readProfile(root).location.city = 'Mine';
  assert.equal(readProfile(root).location.city, 'Pune');
  save('Bonn', 60);
  assert.equal(readProfile(root).location.city, 'Pune', 'same time and same size, so it is not opened');
  save('Bonn', 30);
  assert.equal(readProfile(root).location.city, 'Bonn');
});

test('a file they keep elsewhere, with a link to it here, is written there', { skip: process.platform === 'win32' && 'a link needs a right that few have on Windows' }, (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'linked-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, 'synced'));
  const [real, link] = [path.join(root, 'synced', 'cv.md'), path.join(root, 'cv.md')];
  writeFileSync(real, 'old');
  symlinkSync(real, link);
  writeWhole(link, 'new');
  assert.deepEqual([readFileSync(real, 'utf8'), readlinkSync(link), readdirSync(root).length + readdirSync(path.dirname(real)).length], ['new', real, 3]);
});

test('a folder that was deleted while I work is not made again, and one that is there gets the folders it needs', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'gone-'));
  const before = process.env.CALLBACK_ROOT;
  process.env.CALLBACK_ROOT = root;
  try {
    writeWhole(path.join(root, 'data', 'work', 'a.json'), '{}');
    rmSync(root, { recursive: true });
    assert.throws(() => writeWhole(path.join(root, 'data', 'work', 'a.json'), '{}'), /I cannot find the folder/);
    assert.throws(() => asOneStep(path.join(root, 'data', 'work', 'queue'), () => {}), /I cannot find the folder/);
    assert.equal(existsSync(root), false);
  } finally {
    if (before === undefined) delete process.env.CALLBACK_ROOT; else process.env.CALLBACK_ROOT = before;
    rmSync(root, { recursive: true, force: true });
  }
});
