import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { postNews, rowOf } from '../../web/src/lib/applications.mjs';

process.env.TZ = 'Asia/Kolkata'; // where the made-up person lives, wherever this test runs
const root = mkdtempSync(path.join(os.tmpdir(), 'callback-recheck-'));
process.env.CALLBACK_ROOT = root;
const { makeDemo } = await import('../../agent/demo.mjs');
const { loadApplications } = await import('../../agent/applications.mjs');
const { loadPost, savePost } = await import('../../agent/job-reads.mjs');
const { allKits, fromLastTime, loadKit, saveKit } = await import('../../agent/kits.mjs');
const { postChanges, recheckApplied } = await import('../../agent/recheck.mjs');
const { plus } = await import('../../agent/timeline.mjs');
const { localToday } = await import('../../engine/lib/local-today.mjs');
await makeDemo(root, { pdfs: false });
test.after(() => rmSync(root, { recursive: true, force: true }));

/** One post as each of the three readers writes it down: `system`, the answer of a hiring system, `data`, what the page says of itself for Google, and `page`, the words on the screen. */
const post = ({ form = 'system', above = '', title = 'Senior AI Engineer', place = 'Pune, India', model = 'Hybrid', pay = 'The pay is ₹50 to 65 lakh a year.', more = '' } = {}) => {
  const head = { system: '', data: `# ${title}\n**Company:** Lumen Labs\n`, page: `${above}${title}\n\n` }[form];
  const facts = [['Location', place], ['Job type', 'Full time'], ['Work model', model]].filter(([, value]) => value).map(([name, value]) => (form === 'data' ? `**${name}:** ${value}` : `${name}: ${value}`));
  return `${head}${facts.join('\n')}\n\nYou build the assistant.\n\n${pay}\n\n${more}`;
};
const them = { title: 'Sr. AI Engineer', theirs: ['Pune', 'India'] };

test('of a post that changed, only the title, the level, the pay and the place are said, with what they were', () => {
  const from = (now, was, form = 'system') => postChanges(post({ form, ...was }), post({ form, ...now }), them);
  assert.deepEqual(from({ title: 'AI Engineer', place: 'Hyderabad, India', pay: 'The pay is ₹40 to 50 lakh a year.' }, {}, 'data'), [
    { what: 'title', was: 'Senior AI Engineer', is: 'AI Engineer' },
    { what: 'pay', was: '₹50 to 65 lakh', is: '₹40 to 50 lakh' },
    { what: 'place', was: 'Pune, India, hybrid', is: 'Hyderabad, India, hybrid' },
  ]);
  assert.deepEqual(from({ model: 'On-site' }).map(({ was, is }) => [was, is]), [['Pune, India, hybrid', 'Pune, India, on-site']]);
  assert.deepEqual(from({ place: 'India', model: '' }, { place: 'Remote, India', model: '' }), [{ what: 'place', was: 'Remote, India', is: 'India' }]);
  // Nothing of this matters to somebody who applied.
  for (const same of [{}, { more: 'We now have 300 people and raised $40 million.' }, { place: 'Pune, Maharashtra, India' }, { place: 'Pune, India | Chennai, India' }, { model: 'hybrid' }, { model: 'Hybrid, 2 days a week in the office' }, { pay: 'We pay ₹50,00,000 to ₹65,00,000 a year.' }, { pay: '' }]) assert.deepEqual(from(same), [], JSON.stringify(same));
  for (const title of ['Senior AI Engineer (m/f/d)', 'Sr. AI Engineer']) assert.deepEqual(from({ title }, {}, 'data'), [], title);
  // Read in another way, a post has another form.
  assert.deepEqual(postChanges(post(), post({ form: 'data', place: 'Goa' }), them), []);
  assert.deepEqual(postChanges('AI Engineer\nWe pay ₹50 lakh a year.', 'AI Engineer\nWe pay ₹30 lakh a year.', them), []);
});

test('pay is said only when an old figure is gone, and only from a hiring system or the data of the page', () => {
  const pay = (was, is, form = 'system') => postChanges(post({ form, pay: was }), post({ form, pay: is }), them);
  assert.deepEqual(pay('', 'The pay is ₹50 to 65 lakh a year.', 'data'), [], 'an older version of me did not read it');
  assert.deepEqual(pay('The pay is €5,000 a month.', 'The pay is €60,000 a year.'), [], 'one pay');
  assert.deepEqual(pay('401(k) match up to $6,000 a year', '401(k) match up to $7,000 a year'), []);
  const beside = (range) => `The pay is ₹50 to 65 lakh a year.\nSimilar jobs\nML Lead, ${range} a year`;
  assert.deepEqual(pay(beside('₹12 to 15 lakh'), beside('₹80 to 95 lakh'), 'page'), [], 'on a page it can be the pay of another job');
});

test('on a page read by the browser, the first line is a title only when it is the one they applied to', () => {
  const page = (was, is) => postChanges(post({ form: 'page', ...was }), post({ form: 'page', ...is }), them).map(({ what, is: now }) => [what, now]);
  for (const above of [['Back to all 24 jobs\n', 'Back to all 19 jobs\n'], ['Lumen Labs Careers\n', ''], ['', '19 open jobs\n'], ['', 'AI Engineer jobs near you\n']]) assert.deepEqual(page({ above: above[0] }, { above: above[1] }), [], above.join(' then '));
  assert.deepEqual(page({}, { title: 'AI Engineer' }), [['title', 'AI Engineer']]);
  assert.deepEqual(postChanges(post({ form: 'data', title: 'Lead AI Engineer' }), post({ form: 'data', title: 'AI Engineer' }), them), [], 'they applied to a post with another name');
});

test('a place is said when none of the old ones is left, or when theirs is gone', () => {
  const place = (was, is, theirs = ['Pune']) => postChanges(post({ place: was }), post({ place: is }), { ...them, theirs }).map(({ is: now }) => now.replace(', hybrid', ''));
  assert.deepEqual(place('Pune, Chennai, Mumbai', 'Chennai, Mumbai'), ['Chennai, Mumbai']);
  assert.deepEqual(place('Pune, India | Berlin, Germany', 'Berlin, Germany', ['Bengaluru', 'India']), ['Berlin, Germany'], 'the only one in their country');
  for (const [was, is] of [['Pune, Chennai, Mumbai', 'Pune, Chennai'], ['Pune | Chennai', 'Pune'], ['Pune, India', 'Pune'], ['Pune, India', 'India'], ['India', 'Pune, India'], ['Pune, Maharashtra, India', 'Maharashtra, India'], ['Bangalore, India', 'Bengaluru, India'], ['San Francisco, CA', 'San Francisco, California, United States'], ['London, UK', 'London, United Kingdom'], ['Pune, 411001, India', 'Pune, 411014, India'], ['Delhi NCR', 'New Delhi, India'], ['12 MG Road, Pune, MH, IN', 'Pune, IN']]) assert.deepEqual(place(was, is), [], `${was} to ${is}`);
});

test('the post of an application that waits is opened every three days, and the one I saved stays as it was', async () => {
  const today = localToday();
  const waiting = loadApplications(root).filter(({ stage }) => /^(applied|interview)$/.test(stage));
  const { n, url } = waiting.find(({ company }) => company === 'Saltmarsh');
  const id = loadKit(n, root).job_id;
  savePost(id, post(), root);
  const saved = loadPost(id, root);
  const look = async (day, given, reach = async () => true) => { const opened = []; await recheckApplied({ root, today: day, reach, open: async (link) => { opened.push(link); return link === url ? given : { text: 'The same as ever.' }; } }); return opened; };
  const now = () => loadApplications(root).find((entry) => entry.n === n);

  const long = plus(today, 40); // the made-up posts were opened a few days ago
  assert.deepEqual((await look(long, { text: post({ pay: 'The pay is ₹40 to 50 lakh a year.' }) })).sort(), waiting.map((entry) => entry.url).sort(), 'no job that they have not sent, and no offer');
  assert.deepEqual(postNews(now().post_now), { title: 'Their post has changed.', lines: ['The pay is now ₹40 to 50 lakh. It was ₹50 to 65 lakh.'] });
  assert.match(rowOf(now(), today).fact, /\. Their post has changed$/);
  assert.equal(loadPost(id, root), saved);

  const tried = (day) => saveKit(n, ({ post_now }) => ({ post_now: { ...post_now, tried: new Date(`${day}T08:00`).toISOString() } }), root);
  tried(plus(long, -2));
  assert.ok(!(await look(long, { closed: 'The page says it is closed' })).includes(url), 'two days are too few');
  tried(plus(long, -3));
  await look(long, {});
  assert.equal(now().post_now.changes.length, 1, 'a page that would not load says nothing');
  tried(plus(long, -3));
  await look(long, { empty: true });
  assert.equal(now().post_now.closed, null, 'a page with a wholly new title is not closed');
  tried(plus(long, -3));
  assert.equal((await look(long, {}, async () => false)).at(-1), url, 'without internet I stop');
  await look(long, { closed: 'The page says it is closed' });
  assert.deepEqual(postNews(now().post_now), { title: 'Their post is closed.', lines: ['The page says it is closed.'] });
  tried(plus(long, -3));
  await look(long, { text: saved });
  assert.equal(now().post_now, null, 'open again, and as it was');
  tried(plus(long, -3));
  saveKit(n, { out_since: today }, root);
  assert.ok(!(await look(long, {})).includes(url), 'they are out');
});

test('a morning of looking at posts does not make an old answer the newest one', async () => {
  const { n } = loadApplications(root).find(({ company }) => company === 'Saltmarsh');
  const newer = loadApplications(root).find(({ stage, n: other }) => /^(ready|looked)$/.test(stage) && loadKit(other, root)).n;
  const answer = (words) => ({ out_since: undefined, answers: [{ question: 'What is your notice period?', answer: words, needs_you: true, from_you: true }] });
  for (const { n: other } of allKits(root)) saveKit(other, { answers: [] }, root);
  const { at } = saveKit(n, answer('90 days'), root);
  await wait(5);
  saveKit(newer, answer('30 days'), root);
  await recheckApplied({ root, today: plus(localToday(), 90), reach: async () => true, open: async () => ({ text: 'As ever.' }) });
  assert.equal(loadKit(n, root).at, at);
  assert.equal(fromLastTime([{ question: 'Notice period', answer: null, needs_you: true }], root)[0].answer, '30 days');
});
