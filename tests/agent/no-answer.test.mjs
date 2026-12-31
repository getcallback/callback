import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

const root = mkdtempSync(path.join(tmpdir(), 'callback-no-answer-'));
process.env.CALLBACK_ROOT = root;
const { applicationsNow, loadApplications } = await import('../../agent/applications.mjs');
const { passPatterns } = await import('../../agent/habits.mjs');
const { jobId } = await import('../../agent/job-reads.mjs');
const { loadJobs } = await import('../../agent/jobs.mjs');
const { loadKit, saveKit } = await import('../../agent/kits.mjs');
const { keepAsk, idOf } = await import('../../agent/network.mjs');
const { listAndPutAside, putAside, waitOn } = await import('../../agent/no-answer.mjs');
const { answerReply, keepReply } = await import('../../agent/reply.mjs');
const { today, todayNow } = await import('../../agent/today.mjs');
const { localToday } = await import('../../engine/lib/local-today.mjs');
const { grouped } = await import('../../web/src/lib/applications.mjs');
test.after(() => rmSync(root, { recursive: true, force: true }));

const DAY = 86_400_000;
const ago = (days) => localToday(new Date(Date.now() - days * DAY));
mkdirSync(path.join(root, 'data'), { recursive: true });
mkdirSync(path.join(root, 'config'), { recursive: true });
writeFileSync(path.join(root, 'config', 'profile.yml'), 'candidate:\n  full_name: Tara Demo\nlocation:\n  country: India\n  city: Pune\n');
const track = (rows) => writeFileSync(path.join(root, 'data', 'applications.md'), `# Applications Tracker\n\n| # | Date | Company | Role | Score | Status | PDF | Report | Notes |\n|---|------|---------|------|-------|--------|-----|--------|-------|\n${rows.map(([company, status, days], i) => `| ${i + 1} | ${ago(days)} | ${company} | Engineer | 4.5/5 | ${status} | ❌ | [00${i + 1}](../reports/00${i + 1}-demo.md) | |`).join('\n')}\n`);
const now = () => applicationsNow(root, []);
const one = async (n) => (await now()).find((a) => a.n === n);
const group = async (id) => (await now().then(grouped)).find((entry) => entry.id === id)?.items.map(({ n }) => n) ?? [];

test('after a month without a word an application moves to "No answer", is said on one visit, and Undo gives it another month', async () => {
  track([['Silent Co', 'Applied', 31], ['Thirty Co', 'Applied', 30], ['Replied Co', 'Responded', 60], ['Met Co', 'Interview', 60], ['Noted Co', 'Applied', 60], ['Promised Co', 'Applied', 60], ['Receipt Co', 'Applied', 60], ['Reopened Co', 'Applied', 60], ['Unsent Co', 'Evaluated', 60]]);
  saveKit(5, { people: { at: null, found: [{ name: 'Noor Demo', message: { body: 'x', sent: ago(3) } }] } }, root);
  saveKit(6, { hear_by: ago(-2) }, root);
  saveKit(7, { replies: [{ at: new Date(Date.now() - 10 * DAY).toISOString(), kind: 'receipt', kept: 'x', text: 'We have it.' }] }, root);
  saveKit(8, { outcome: { reason: 'They never answered', stage: null, said: null, at: '2026-01-01T10:00:00Z' } }, root);
  writeFileSync(path.join(root, 'data', 'today.json'), JSON.stringify({ last: ago(1), before: ago(2) }));

  assert.deepEqual(await putAside(await now(), root), ['1'], 'only where nobody wrote, nothing went out lately and no day is promised');
  assert.deepEqual([(await one('1')).status, await group('silent'), await group('closed')], ['Discarded', ['1'], []]);
  assert.match(readFileSync(path.join(root, 'data', 'status-log.tsv'), 'utf8'), /^1\t.*\tApplied\tDiscarded\t/m, 'the engine wrote it, with its log');
  const visit = async (days = 0) => todayNow({ applications: await now(), jobs: [] }, root, { visit: true, now: Date.now() + days * DAY });
  assert.deepEqual((await visit()).aside, { numbers: ['1'], title: 'I moved Silent Co to “No answer”.', why: 'A month went by without a word. Many companies never answer, so it says little about you. If they write, paste it here and it comes back.' });
  assert.equal((await visit()).aside.numbers.length, 1, 'it stays for the day');
  assert.equal((await visit(1)).aside, null, 'and is not said again');

  await waitOn(['1', '3'], root);
  assert.deepEqual([(await one('1')).status, (await one('3')).status, loadKit(1, root).outcome], ['Applied', 'Responded', undefined]);
  assert.deepEqual(await putAside(await now(), root), [], 'not again the next morning');
  assert.deepEqual(await putAside((await now()).slice(0, 0).concat(await one('1')), root, ago(-31)), ['1']);
});

test('when they do write, it comes back by itself, whatever the message is', async () => {
  const wrote = async (n, made, text) => { await answerReply(n, loadKit(n, root), () => {}, { text }, async () => ({ interview: null, test: null, hear_by: null, asks: [], answer: false, scam: false, quote: text, meaning: 'x', ...made })); return one(n); };
  assert.equal((await one('1')).status, 'Discarded');
  const back = await wrote('1', { kind: 'question' }, 'Which city do you live in?');
  assert.deepEqual([back.status, back.no_answer, back.next, await group('yours').then((list) => list.includes('1'))], ['Applied', false, 'See what they wrote', true]);
  assert.equal(loadKit(1, root).replies[0].status, 'Responded', 'and it goes on as if it had never moved');
  await waitOn(['1'], root);
  await putAside([{ ...(await one('1')), wrote: false }], root, ago(-32));
  assert.equal((await one('1')).status, 'Discarded');
  await wrote('1', { kind: 'receipt' }, 'We are still going through all applications.');
  await keepReply('1', loadKit(1, root).replies[0].at, {}, root);
  assert.deepEqual([(await one('1')).status, await group('theirs').then((list) => list.includes('1'))], ['Applied', true]);
});

test('Today and Applications count the same ones as waiting for a company', async () => {
  track([['A Co', 'Applied', 29], ['B Co', 'Applied', 27], ['C Co', 'Applied', 2], ['Gone Co', 'Applied', 50], ['Old Co', 'Applied', 70]]);
  for (const n of [1, 3, 5, 6, 7, 8]) saveKit(n, { outcome: undefined, people: null, replies: [], hear_by: null, waits_from: null }, root);
  await putAside(await now(), root);
  const applications = await now();
  const waiting = await group('theirs');
  assert.deepEqual(waiting.toSorted(), ['1', '2', '3'], 'a follow-up nobody sent in time leaves it with them, and not on both lists');
  assert.match(today({ applications, jobs: [], looks: '07:00' }).next.why, /^A Co, B Co, and C Co have your application, and it is their turn\./);
});

test('a job they applied to still counts as one they wanted, after nobody answered', () => {
  const job = (id, tracked, view = 'applied') => ({ id, ids: [id], company: `Co ${id}`, title: 'Engineer', view, tracked, read: { workplace: 'office', office_days: 5, employer_type: 'agency' }, score: 4.2, trust: { verdict: 'verified' } });
  const passed = ['a', 'b', 'c'].map((id) => job(id, null, 'passed'));
  const kept = Array.from({ length: 9 }, (_, i) => ({ ...job(`k${i}`, null, 'best'), read: { workplace: 'remote' } }));
  assert.ok(passPatterns([...passed, ...kept]).length > 0);
  // Gone Co, from the test above.
  writeFileSync(path.join(root, 'data', 'job-reads.jsonl'), JSON.stringify({ id: jobId('https://a.example/1'), url: 'https://a.example/1', company: 'Gone Co', title: 'Engineer', posted: ago(60), at: `${ago(60)}T00:00Z`, state: 'read', score: 4.2, trust: { verdict: 'verified', reasons: [] }, read: { workplace: 'office' } }));
  const [{ tracked }] = loadJobs(root);
  assert.deepEqual([tracked.status, tracked.no_answer], ['Discarded', true]);
  assert.deepEqual(passPatterns([...passed, ...kept, job('sent', tracked)]), []);
});

/** New applications, sent `days` ago by the log, with nothing kept from the tests above. */
function sent(rows) {
  track(rows);
  for (let n = 1; n <= 9; n += 1) saveKit(n, { outcome: undefined, people: null, replies: [], hear_by: null, waits_from: null }, root);
  writeFileSync(log, rows.map(([, , , days], i) => `${i + 1}\t${ago(days)}\tEvaluated\tApplied\tset-status\t\n`).join(''));
}
const log = path.join(root, 'data', 'status-log.tsv');

test('Undo in two windows at once leaves it where it stood, and what the log knows of the day it went out', async () => {
  sent([['Twice Co', 'Applied', 60, 59]]);
  await putAside(await now(), root);
  await Promise.all([waitOn(['1'], root), waitOn(['1'], root)]);
  const { status, applied } = await one('1');
  assert.deepEqual([status, applied], ['Applied', ago(59)]);
});

test('a move that Callback did not finish is finished at the next look, and one that never happened leaves nothing behind', async () => {
  sent([['Half Co', 'Discarded', 60, 59], ['Still Co', 'Applied', 5, 4], ['Theirs Co', 'Discarded', 60, 59]]);
  for (const n of [1, 2, 3]) saveKit(n, { moving: true }, root); // it stopped after the status of the first, and before that of the others
  saveKit(3, { outcome: { reason: 'Something else', stage: null, said: null, at: ago(1) } }, root); // closed by them since
  await putAside(await now(), root);
  assert.deepEqual([await group('silent'), loadKit(1, root).moving, loadKit(2, root).moving, (await one('2')).status, loadKit(3, root).outcome.reason], [['1'], undefined, undefined, 'Applied', 'Something else']);
  await waitOn(['1'], root);
  assert.equal((await one('1')).status, 'Applied', 'and it can come back');
});

test('nothing moves when I do not know the days, or while a note to someone they know there is new', async () => {
  sent([['Fresh Co', 'Applied', 45, 1], ['Friend Co', 'Applied', 60, 59], ['Quiet Co', 'Applied', 60, 59]]);
  keepAsk(idOf('Noor Demo', 'Friend Co', root), { name: 'Noor Demo', company: 'Friend Co', sent: ago(1), at: new Date().toISOString() }, root);
  assert.deepEqual(await putAside(loadApplications(root, { jobs: [] }), root), [], 'what applicationsNow gives when the days could not be worked out');
  assert.deepEqual(await putAside(await now(), root), ['3']);
});

test('a page does not wait for the move, and Today tells it once, on the next visit, also when that is another day', async () => {
  sent([['Behind Co', 'Applied', 60, 59]]);
  const visit = async (days = 0) => todayNow({ applications: await now(), jobs: [] }, root, { visit: true, now: Date.now() + days * DAY }).aside?.numbers ?? null;
  assert.equal(await visit(), null);
  const [{ status }] = await listAndPutAside(root, []);
  assert.deepEqual([status, /\| Applied \|/.test(readFileSync(path.join(root, 'data', 'applications.md'), 'utf8'))], ['Applied', true], 'the page is there before the move');
  await putAside([], root); // its turn comes after the one that was started
  assert.equal((await one('1')).status, 'Discarded');
  assert.deepEqual([await visit(1), await visit(1), await visit(2)], [['1'], ['1'], null]);
});
