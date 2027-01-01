import assert from 'node:assert/strict';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import { tmpdir } from 'node:os';
import { makeDemo } from '../../agent/demo.mjs';
import { catchOf, loadJobs, shortPay } from '../../agent/jobs.mjs';
import { loadReads, saveNote } from '../../agent/job-reads.mjs';
import { loadKit, saveKit, writeWhole } from '../../agent/kits.mjs';

test('the list is made once, and again as soon as any file it is made from changes', async (t) => {
  const root = fs.mkdtempSync(path.join(tmpdir(), 'callback-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  await makeDemo(root, { pdfs: false });
  const now = new Date(); // one time for all of it, or a quarter of an hour that ends meanwhile makes the list again
  const jobs = (at = now) => loadJobs(root, { now: at });
  const asked = new Set();
  for (const name of ['readFileSync', 'existsSync']) {
    const real = fs[name];
    t.mock.method(fs, name, (file, ...rest) => { if (String(file).startsWith(root)) asked.add(String(file)); return real(file, ...rest); });
  }
  syncBuiltinESMExports();
  const list = jobs();
  t.mock.restoreAll();
  syncBuiltinESMExports();

  assert.equal(jobs(), list, 'nothing changed');
  assert.ok(asked.size > 20, [...asked].join('\n'));
  for (const file of asked) {
    const before = jobs();
    if (fs.existsSync(file)) writeWhole(file, `${fs.readFileSync(file, 'utf8')}\n`);
    else writeWhole(file, file.endsWith('.json') ? '[]' : '');
    assert.notEqual(jobs(), before, `a change in ${path.relative(root, file)} is not seen`);
  }

  const [{ id }] = jobs().filter(({ said, state }) => !said && state === 'read');
  saveNote(id, { said: 'fake', said_of: loadReads(root).get(id).url }, root);
  assert.equal(jobs().find((job) => job.ids.includes(id)).said, 'fake');
  const later = new Date(now.getTime() + 3 * 86_400_000);
  assert.equal(jobs(later).find((job) => job.ids.includes(id)).ageDays, jobs().find((job) => job.ids.includes(id)).ageDays + 3, 'an age is from now');
  assert.throws(() => { jobs()[0].score = 5; }, TypeError, 'one caller cannot change the list of the others');
});

test('what may be against a good job says the most serious first, and two things at most', () => {
  const study = (score, risks = []) => ({ score, risks, fit: { skills: 3, company: 4 }, fit_why: { skills: 'Kubernetes is new to you.', company: 'Well known.' } });
  const post = { min_years: 6, top_worry: 'Kubernetes is new to you.' };
  assert.match(catchOf(study(4.3, ['The company cut 1,600 jobs in October.']), post, 5), /^The company cut 1,600 jobs in October\. They ask for 6 years or more, and you have 5\.$/);
  assert.match(catchOf(study(4.3), post, 5), /^They ask for 6 years or more, and you have 5\. Kubernetes/);
  assert.doesNotMatch(catchOf(study(4.3), post, 6), /years/, 'who has the years hears nothing of them');
  assert.doesNotMatch(catchOf(study(4.3), post, null), /years/, 'nor does somebody whose years I do not know');
  assert.match(catchOf(study(4.3), post, 5, true), /^The pay I found elsewhere is lower than you want.* They ask for 6 years/, 'pay under their least comes before the years');
  const praised = { score: 4.1, risks: ['It lost money last year, and you want a safe job.'], fit: { work: 4, skills: 5, level: 5, place: 5, company: 5 }, fit_why: { work: 'You would build a platform, hands on, and you said you want that.' } };
  assert.equal(catchOf(praised, {}), praised.risks[0], 'a sentence that only praises the job is no worry');
  assert.equal(catchOf({ ...praised, fit_why: { work: 'You would build a platform, but you want payments.' } }, {}), 'You would build a platform, but you want payments.');
});

test('an estimate under the least they would take is said, and any other is not', async (t) => {
  const [root, now] = [fs.mkdtempSync(path.join(tmpdir(), 'callback-')), new Date()];
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  await makeDemo(root, { pdfs: false });
  const profile = path.join(root, 'config', 'profile.yml');
  writeWhole(profile, fs.readFileSync(profile, 'utf8').replace(/^  minimum: .*$/m, '  minimum: "30 LPA fixed"'));
  const job = () => loadJobs(root, { now }).find((one) => one.tracked?.report && one.read && !one.read.pay && loadKit(one.tracked.report, root)?.evaluation?.needs);
  const { tracked: { report }, id } = job();
  const { evaluation } = loadKit(report, root);
  const says = (pay) => { saveKit(report, { evaluation: { ...evaluation, pay: { stated: null, market: '', more: null, ...pay } } }, root); return /lower than you want/.test(loadJobs(root, { now }).find((one) => one.id === id).read.top_worry); };
  assert.deepEqual([{ found: '₹12 to 15 lakh a year in total, on Glassdoor' }, { found: '₹90 lakh to ₹1.2 crore a year, on Levels.fyi' }, { found: '₹12 lakh a year for a different role' }, { found: null }].map(says), [true, false, false, false]);
  writeWhole(profile, fs.readFileSync(profile, 'utf8').replace(/^  minimum: .*$/m, '  minimum: ""').replace(/^  target_range: .*$/m, '  target_range: "₹28 to 30 lakh"'));
  assert.deepEqual([{ found: '₹12 to 15 lakh a year in total, on Glassdoor' }, { found: '₹25 to 32 lakh a year, on Glassdoor' }].map(says), [true, false], 'who named no least pay has named what they want');
});

test('an estimate of the pay loses only the doubt behind it', () => {
  assert.equal(shortPay('₹30 to 38 lakh a year, which includes a bonus nobody confirms'), '₹30 to 38 lakh a year');
  for (const whole of ['For SDE 1, ₹12 to 18 lakh fixed', '₹30 lakh a year, the fixed part is ₹26 lakh']) assert.equal(shortPay(whole), whole);
});
