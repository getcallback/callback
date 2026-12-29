import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { standIn } from './stand-in.mjs';

const root = mkdtempSync(path.join(tmpdir(), 'callback-left-out-'));
process.env.CALLBACK_ROOT = root;
const { jobId, loadReads, saveRead } = await import('../../agent/job-reads.mjs');
const { leftOut, secondLook } = await import('../../agent/left-out.mjs');
const { doWork } = await import('../../agent/tasks.mjs');
const { changeList } = await import('../../agent/watching.mjs');
const { changeSearch } = await import('../../web/src/lib/you/search.mjs');
const READ_JOBS = fileURLToPath(new URL('../../agent/read-jobs.mjs', import.meta.url));
test.after(() => rmSync(root, { recursive: true, force: true }));

const put = (file, text) => { mkdirSync(path.dirname(path.join(root, file)), { recursive: true }); writeFileSync(path.join(root, file), text); };
put('modes/_brief.md', 'An engineer.\n');
put('modes/_profile.md', '## Your Target Roles\n\nBackend work\n');
const ago = (days) => new Date(Date.now() - days * 86_400_000).toISOString();
/** A job the first look left out so many days ago. */
function drop(title, days, more = {}) {
  const url = `https://jobs.example.com/${title.toLowerCase().replace(/\W+/g, '-')}`;
  saveRead({ id: jobId(url), url, company: 'Umbra', title, place: 'Pune', posted: null, at: ago(days), state: 'dropped', why: 'It is a sales job', ...more }, root);
  return url;
}
const titles = (query) => leftOut(root, query).jobs.map(({ title }) => title);
test.beforeEach(() => rmSync(path.join(root, 'data'), { recursive: true, force: true }));

test('the jobs left out by their title are listed with the reason, the newest first, and never one they said no to', () => {
  assert.deepEqual(leftOut(root), { total: 0, jobs: [] }, 'nothing has been left out yet');
  drop('Solutions Engineer', 3);
  drop('Growth Engineer', 1, { company: 'Glasshouse', place: null });
  const [passed, skipped] = [drop('Passed Engineer', 2), drop('Skipped Engineer', 2)];
  drop('Avoided Engineer', 2, { company: 'Grindstone' });
  drop('Avoided Engineer Too', 2, { company: 'Grindstone Private Limited' }); // as the rest of the app reads the list they gave me
  drop('Moved Engineer', 2, { to: 'abc' });
  put('data/pipeline.md', `- [x] ${passed} | Umbra | Passed Engineer\n`);
  put('data/applications.md', `| # | Date | Company | Role | Score | Status | PDF | Report | Notes | URL |\n|---|---|---|---|---|---|---|---|---|---|\n| 1 | 2026-12-01 | Umbra | Skipped Engineer | 3.2/5 | SKIP | | | | ${skipped} |\n`);
  put('data/blacklist.md', '| Company | Since | Scope | Reason |\n|---|---|---|---|\n| Grindstone | 2026-12-01 | company | |\n');
  assert.deepEqual(titles(), ['Growth Engineer', 'Solutions Engineer']);
  assert.equal(leftOut(root).jobs[1].why, 'It is a sales job');
  assert.deepEqual([titles('umbra  PUNE'), titles('umbra growth')], [['Solutions Engineer'], []]);
  for (let i = 0; i < 60; i += 1) drop(`Engineer ${i}`, 4);
  assert.deepEqual([leftOut(root).total, leftOut(root).jobs.length], [62, 50], 'the page never gets thousands');
});

test('a job left out is read when they ask, and is on the list like any other from then on', async () => {
  const url = 'https://www.linkedin.com/jobs/view/1'; // a site I may not open, so nothing leaves this computer
  const id = jobId(url);
  drop('Growth Engineer', 9, { id, url, company: '' });
  assert.deepEqual(await doWork({ kind: 'reread', subject: id }, () => {}), { job: id });
  const read = loadReads(root).get(id);
  assert.deepEqual([read.state, read.at > ago(1), titles()], ['unread', true, []]);
  assert.match(read.why, /does not let me read it/);
  assert.deepEqual(await doWork({ kind: 'reread', subject: id }, () => assert.fail('it is read once')), { job: id });
  await assert.rejects(doWork({ kind: 'reread', subject: 'gone' }, () => {}), /no longer on the list/);
});

test('when they change what they want, the jobs left out before get one more first look, and no more', { skip: process.platform === 'win32' }, async (t) => {
  const claude = standIn(t);
  put('config/profile.yml', 'location:\n  country: India\n  city: Pune\n');
  put('portals.yml', 'title_filter:\n  positive: [Backend]\nlocation_filter:\n  allow: [India]\n');
  const said = drop('Passed Engineer', 2);
  put('data/pipeline.md', `- [x] ${said} | Umbra | Passed Engineer\n`);
  for (const [title, days, posted] of [['Growth Engineer', 2], ['Solutions Engineer', 3], ['Late Engineer', 40], ['Stale Engineer', 2, ago(45).slice(0, 10)]]) drop(title, days, { posted: posted ?? null });
  /** One look, and what Claude was asked in it. */
  const look = async (...answers) => {
    claude.now(answers.length ? 'answers' : 'limit', answers);
    const failed = await promisify(execFile)(process.execPath, [READ_JOBS, '--best', '1'], { env: { ...process.env, CALLBACK_ROOT: root } }).then(() => false, () => true);
    return { failed, asked: claude.told().map(({ prompt }) => prompt) };
  };
  const dropped = [{ best: [1] }, { drop: [{ n: 1, why: 'It is still a sales job' }] }];
  secondLook(root).done();
  assert.deepEqual(await look(), { failed: false, asked: [] }, 'nothing has changed');
  await changeList(root, (text) => changeSearch(text, { titles: ['Backend', 'Growth'] }));
  assert.equal((await look()).failed, true);
  const { asked } = await look(...dropped);
  assert.equal(asked.length, 2, 'a look that was cut off is done again, with one question for the best and one for their titles');
  assert.match(asked[0], /^<openings>\n1\. (?:Growth|Solutions) Engineer[^\n]*\n2\. (?:Growth|Solutions) Engineer[^\n]*\n<\/openings>/, 'only the newer ones, and none they said no to');
  assert.ok(leftOut(root).jobs[0].why.includes('still'));
  assert.deepEqual(await look(), { failed: false, asked: [] }, 'and only once');
  put('config/profile.yml', 'location:\n  country: India\n  city: Kochi\n');
  assert.equal((await look(...dropped)).asked.length, 2, 'another place is a change too, wherever it was saved');
  assert.equal(readFileSync(path.join(root, 'data', 'pipeline.md'), 'utf8'), `- [x] ${said} | Umbra | Passed Engineer\n`);
});

test('their limits and years count as what they want, and the first look after an update weighs the jobs left out before', () => {
  const again = () => { const { jobs, done } = secondLook(root); done(); return jobs.length; };
  const profile = (years) => put('config/profile.yml', `candidate:\n  years_of_experience: ${years}\n`);
  profile(5);
  put('modes/_profile.md', '## Dealbreakers (hard no)\n\n- No sales jobs\n');
  drop('Solutions Engineer', 3);
  assert.deepEqual([again(), again()], [1, 0], 'nothing was kept about the look before');
  put('modes/_profile.md', '## Dealbreakers (hard no)\n');
  assert.deepEqual([again(), again()], [1, 0], 'a limit they took away');
  profile(6);
  assert.deepEqual([again(), again()], [1, 0], 'other years');
  const fresh = path.join(root, 'fresh');
  const { jobs, done } = secondLook(fresh);
  done();
  assert.deepEqual([jobs, secondLook(fresh).jobs], [[], []], 'a new person has none');
});
