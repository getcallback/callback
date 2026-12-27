import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { claudeEnv } from '../../agent/account.mjs';
import { fromLastTime, holdsUp, loadKit, saveKit, shareAnswer, studyDoubt, whereFound, writeWhole } from '../../agent/kits.mjs';
import { scanSources } from '../../agent/sources.mjs';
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
