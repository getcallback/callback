import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { nameBook, sameCompany } from '../../agent/companies.mjs';
import { jobId, seePost } from '../../agent/job-reads.mjs';
import { aboutPermit, bestFirst, loadJobs, viewOf } from '../../agent/jobs.mjs';
import { quality } from '../../agent/quality.mjs';
import { inPost, openings, plainTitle, titleKey } from '../../engine/lib/same-job.mjs';

const keyOf = nameBook([], ['Acme', 'Acme Technologies', 'Globex']);
const words = (from, count = 60) => Array.from({ length: count }, (_, i) => `word${from + i}`).join(' ');
/** Each listing is [url, title, post, company, city]; the answer is how they fall into openings. */
const sort = (...rows) => {
  const listings = rows.map(([url, listed, , company = 'Acme', city = null], i) => ({ id: String(i), url: `https://${url}`, listed, company, city }));
  return openings(listings, { keyOf, post: (id) => inPost(rows[Number(id)][2]) }).map((group) => group.map(({ id }) => Number(id)).sort()).sort();
};

test('one job written two ways is one opening', () => {
  assert.deepEqual(sort(
    ['acme.wd1.myworkdayjobs.com/jobs/Sr-AI-Engineer_R123456', 'Sr. AI Engineer (m/f/d)', words(0)],
    ['careers.acme.com/job/R123456?utm_source=x', 'Senior AI Engineer - Bangalore, India', words(500), 'Acme Technologies', 'Bengaluru'],
    ['himalayas.app/companies/acme/jobs/senior-ai-engineer', 'AI Engineer, Senior (Remote)', words(0, 58)],
  ), [[0, 1, 2]]);
});

test('a post is split into words once, and again as soon as it says something else', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'posts-'));
  mkdirSync(path.join(root, 'data', 'job-posts'), { recursive: true });
  const save = (text, secondsAgo) => {
    const file = path.join(root, 'data', 'job-posts', 'a.txt');
    writeFileSync(file, text);
    utimesSync(file, Date.now() / 1000 - secondsAgo, Date.now() / 1000 - secondsAgo);
  };
  assert.equal(seePost('a', root), null);
  save('Build pumps in Rust. Req R12345.', 60);
  const first = seePost('a', root);
  assert.deepEqual([[...first.words].includes('rust'), first.numbers], [true, ['12345']]);
  assert.equal(seePost('a', root), first);
  save('Build pumps in Go today. Req R67890.', 30);
  assert.deepEqual([[...seePost('a', root).words].includes('rust'), seePost('a', root).numbers], [false, ['67890']]);
});

test('levels, teams and other companies stay apart', () => {
  const text = words(0);
  assert.deepEqual(sort(
    ['jobs.lever.co/acme/1', 'Data Scientist II', text], ['jobs.lever.co/acme/2', 'Data Scientist III', text],
    ['jobs.lever.co/acme/3', 'Senior Data Scientist', text], ['jobs.lever.co/globex/4', 'Data Scientist II', text, 'Globex'],
  ), [[0], [1], [2], [3]], 'the same text never joins two levels or two companies');
  assert.deepEqual(sort(['jobs.lever.co/acme/1', 'AI Engineer', words(0)], ['jobs.lever.co/acme/2', 'AI Engineer', words(30)]), [[0], [1]], 'one title for two teams on one site');
  assert.deepEqual(sort(['a.com/x', 'AI Engineer', words(0), 'Acme', 'Pune'], ['b.com/x', 'AI Engineer', words(50), 'Acme', 'Chennai']), [[0], [1]], 'two cities and two texts');
});

test('two posts that do not name the employer are two jobs, and neither is the one they applied to', () => {
  assert.deepEqual(sort(['a.com/x', 'AI Engineer', words(0), ''], ['b.com/x', 'AI Engineer', words(500), '']), [[0], [1]]);
  const root = mkdtempSync(path.join(tmpdir(), 'no-name-'));
  mkdirSync(path.join(root, 'data'));
  writeFileSync(path.join(root, 'data', 'applications.md'), '| # | Date | Company | Role | Score | Status | PDF | Report | Notes | URL |\n|---|---|---|---|---|---|---|---|---|---|\n| 1 | 2026-12-01 | ? | AI Engineer | N/A | Applied | ❌ | — |  | [post](https://a.example/jobs/1) |\n');
  const url = 'https://b.example/jobs/2';
  writeFileSync(path.join(root, 'data', 'job-reads.jsonl'), JSON.stringify({ id: jobId(url), url, company: '', title: 'AI Engineer', posted: '2026-12-10', at: '2026-12-11T05:00:00.000Z', state: 'read', score: 4.5, read: { title: 'AI Engineer' } }));
  assert.equal(loadJobs(root)[0].tracked, null);
});

test('two requisitions with one text are one row', () => {
  assert.deepEqual(sort(['jobs.lever.co/acme/1', 'AI Engineer (R14403)', words(0)], ['jobs.lever.co/acme/2', 'AI Engineer (R14407)', words(0)]), [[0, 1]]);
});

test('a title says what the job is, and nothing about where or how it was read', () => {
  assert.deepEqual(plainTitle('Data Scientist (the post body says Senior Data Scientist)'), { title: 'Data Scientist', called: 'Senior Data Scientist' });
  assert.deepEqual(plainTitle('Research Engineer (Post-Training)'), { title: 'Research Engineer (Post-Training)', called: null });
  assert.equal(titleKey('Full-Stack Engineer, 5 to 8 years'), titleKey('Fullstack Engineer'));
  assert.notEqual(titleKey('C++ Engineer'), titleKey('C Engineer'));
});

test('a company is one company under its longer names, and only when the short one is known', () => {
  const book = nameBook([{ name: 'Lumen', also: [] }], ['Lumen Technologies India Pvt Ltd', 'Scopic', 'scopicsoftware', 'Adept Labs', 'Mondelēz', 'Mondelez']);
  assert.equal(book('Lumen Technologies India Pvt Ltd'), book('Lumen'));
  assert.equal(book('scopicsoftware'), book('Scopic'));
  assert.equal(book('Mondelēz'), book('Mondelez'));
  assert.notEqual(book('Adept Labs'), book('Adept'));
  const india = nameBook([], ['Adept Labs Private Limited', 'Adept Labs', 'Quill Private']);
  assert.equal(india('Adept Labs Private Limited'), india('Adept Labs'));
  assert.notEqual(india('Quill Private'), india('Quill'), 'the word alone can be part of a name');
  assert.deepEqual([['Adept Labs Private Limited', 'Adept Labs'], ['Acme Inc.', 'Acme'], ['Adept Labs', 'Adept Foods'], ['', ''], ['?', '?']].map(([a, b]) => sameCompany(a, b)), [true, true, false, false, false], 'one company never gets the same letter twice');
});

test('help with moving house is not what a post says about a work permit', () => {
  const [move, visa] = ['We offer relocation assistance to new employees', 'We sponsor visas and pay for relocation'];
  assert.deepEqual([move, visa, null, undefined].map(aboutPermit), [null, visa, null, undefined]);
});

test('of two jobs that fit the same, the better one leads and the reason is said', () => {
  const job = (over = {}, read = {}) => ({ score: 4.2, ageDays: 20, trust: { verdict: 'verified' }, read: { employer_named: true, employer_type: 'startup', must_have: ['Python'], missing: [], pay: null, ...read }, ...over });
  const [fresh, plain, services, old] = [job({ ageDays: 2 }), job(), job({}, { employer_type: 'services_or_consulting' }), job({ ageDays: 300 })].map((entry) => quality(entry, null));
  assert.ok(fresh.order === plain.order && fresh.up > plain.up, 'good signs never lift a job over a better score');
  assert.ok(plain.order > services.order && plain.order > old.order);
  assert.deepEqual([quality(job({ signs: [{ kind: 'recruiter' }] }), null), quality(job({ signs: [{ kind: 'bond' }] }), null)].map(({ aside, note }) => [aside, note]), [[true, 'Recruiter’s ad'], [true, 'Warning in the post']]);
  assert.equal(viewOf({ ...job(), tracked: null, state: 'read', quality: quality(job({ signs: [{ kind: 'pool' }] }), null) }), 'weak');
  const refuses = job({}, { permit_says: 'refuses' });
  assert.deepEqual([quality({ ...refuses, visa: { name: 'Canada' } }, null).aside, quality(refuses, null).aside], [true, false], 'a limit counts only for someone who needs a sponsor there');
  const silent = { ...job(), visa: { name: 'Canada' } };
  const helps = { ...job({ trust: { verdict: 'check' } }, { permit_says: 'helps' }), visa: silent.visa };
  assert.ok(quality(helps, null).order > quality(silent, null).order && quality(silent, null).order < quality(job(), null).order, 'who needs a visa sees the post that offers it before a silent one');
  assert.equal(quality(job(), null).note, null);
  const [knows, nobody] = [['Noor Ashby'], []].map((known) => quality({ ...job(), known }, null));
  assert.deepEqual([knows.up - nobody.up, knows.order], [1, nobody.order], 'someone they know there decides between equals only');
  const named = (id, score, over = {}) => { const entry = job({ score, ...over }); return { id, ...entry, quality: quality(entry, null) }; };
  const list = [named('older', 4.1, { ageDays: 300 }), named('plain', 4), named('doubted', 4, { trust: { verdict: 'check' } }), named('fresh', 4, { ageDays: 1 })];
  assert.deepEqual(list.sort(bestFirst).map(({ id }) => id), ['older', 'fresh', 'plain', 'doubted'], 'the list is in the order of the scores it shows');
  const titled = (title, score, above) => { const entry = job({ title, score }); return { title, ...entry, quality: quality(entry, null, above) }; };
  const order = (above) => [titled('Senior Backend Engineer', 4, above), titled('Member of Technical Staff', 4, above), titled('Staff Backend Engineer', 4, above), titled('Backend Engineer', 4.1, above)].sort(bestFirst).map(({ title }) => title);
  assert.deepEqual(order(true), ['Backend Engineer', 'Staff Backend Engineer', 'Senior Backend Engineer', 'Member of Technical Staff'], 'at their level first, among equal scores');
  assert.equal(order(false)[1], 'Senior Backend Engineer', 'nobody else is steered by the title');
});

test('the scan keeps one title in two cities, and the same job on two boards is one in the end', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'two-cities-'));
  mkdirSync(path.join(root, 'local'));
  const board = (name, host, jobs) => {
    writeFileSync(path.join(root, `local/${name}.mjs`), `console.log(${JSON.stringify(JSON.stringify(jobs.map(([n, location]) => ({ title: 'Backend Engineer', url: `https://${host}/jobs/${n}`, company: 'Acme', location }))))});`);
    return { name, careers_url: `https://${host}`, parser: { command: 'node', script: `local/${name}.mjs` } };
  };
  writeFileSync(path.join(root, 'portals.yml'), JSON.stringify({ title_filter: { positive: ['Backend Engineer'] }, tracked_companies: [
    board('own', 'careers.acme.example', [['R10001', 'Bengaluru, India'], ['R10002', 'Hyderabad, India']]), board('other', 'jobs.example.org', [['7', 'Bengaluru, Karnataka']]),
  ] }));
  const scan = () => { execFileSync(process.execPath, [path.join(import.meta.dirname, '../../engine/scan.mjs')], { cwd: root, env: { ...process.env, CALLBACK_ROOT: root, CALLBACK_PORTALS: path.join(root, 'portals.yml') }, stdio: 'ignore' }); return readFileSync(path.join(root, 'data/pipeline.md'), 'utf8').match(/(?<=https:\/\/)\S+/g); };
  const found = scan();
  assert.deepEqual([found.length, scan().length], [3, 3], 'and a second scan adds none of them again');
  const post = (link) => (link.endsWith('R10002') ? words(500) : words(0, link.endsWith('/7') ? 58 : 60));
  const city = (link) => (link.endsWith('R10002') ? 'Hyderabad' : 'Bengaluru');
  assert.deepEqual(sort(...found.map((link) => [link, 'Backend Engineer', post(link), 'Acme', city(link)])).map((ids) => ids.map((id) => found[id].split('/').at(-1)).sort()).sort(), [['7', 'R10001'], ['R10002']]);
});
