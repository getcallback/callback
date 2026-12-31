import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { beforeRewrite, keepTyped, swapRewrite } from '../../agent/application.mjs';
import { loadApplications, nextStep, openOffers, stageOf } from '../../agent/applications.mjs';
import { jobId, loadReads, saveNote, savePost, saveRead, tidyReads } from '../../agent/job-reads.mjs';
import { loadJobs, plainName, viewOf } from '../../agent/jobs.mjs';
import { allKits, loadKit, saveKit, writeWhole } from '../../agent/kits.mjs';
import { prepareBest } from '../../agent/prepare-best.mjs';
import { today } from '../../agent/today.mjs';
import { localToday } from '../../engine/lib/local-today.mjs';

test('a tracker status and the prepared files decide where an application stands', () => {
  assert.equal(stageOf('Evaluated', false), 'looked');
  assert.equal(stageOf('Evaluated', true), 'ready');
  assert.equal(stageOf('Applied', true), 'applied');
  assert.equal(stageOf('Assessment', true), 'interview');
  assert.equal(stageOf('SKIP', false), 'closed');
});

test('the next step names what is missing and never pushes a weak match', () => {
  assert.equal(nextStep({ stage: 'ready', status: 'Evaluated', score: 4.5 }), 'Check it and apply');
  assert.equal(nextStep({ stage: 'ready', status: 'Evaluated', score: 4.5, write_first: { name: 'Noor Demo', say: 'Ask Noor first', written: false } }), 'Ask Noor first', 'the list names the step the page asks for');
  assert.equal(nextStep({ stage: 'ready', status: 'Evaluated', score: 4.5, weak: true }), 'See what is missing');
  assert.equal(nextStep({ stage: 'ready', status: 'Evaluated', score: 4.1, doubt: true }), 'Read what I would check first');
  assert.equal(nextStep({ stage: 'looked', status: 'Evaluated', score: 4.1, doubt: true }), 'Decide if you want it');
  assert.equal(nextStep({ stage: 'ready', status: 'Evaluated', score: 4.2, doubt: true, skip: true }), 'Decide if you want it', 'the study can say skip above 4.0 too');
  assert.equal(nextStep({ stage: 'looked', status: 'Evaluated', score: 4.5, untrue: 'stopped' }), 'Write a new CV');
  assert.equal(nextStep({ stage: 'applied', status: 'Applied' }), 'Wait, then follow up');
  assert.equal(nextStep({ stage: 'applied', status: 'Applied', due: 'follow_up' }), 'Follow up');
  assert.equal(nextStep({ stage: 'applied', status: 'Responded', due: 'reply' }), 'Reply to them');
  assert.equal(nextStep({ stage: 'ready', status: 'Evaluated', score: 4.5, after: { sent: false } }), 'Send the better one first');
  assert.equal(nextStep({ stage: 'looked', status: 'Evaluated', score: 3.4 }), 'Decide if you want it');
});

test('an answer the engineer typed survives a rewrite, unless they asked for the change', () => {
  const before = [{ question: 'Why us?', answer: 'Mine', from_you: true }, { question: 'Notice period?', answer: '30 days', from_you: true }, { question: 'Remote?', answer: 'Yes' }];
  const fresh = [{ question: 'Why us?', answer: 'New' }, { question: 'Remote?', answer: 'No' }];
  assert.deepEqual(keepTyped(fresh, before).map((a) => a.answer), ['Mine', 'No', '30 days']);
  assert.deepEqual(keepTyped(fresh, before, before).map((a) => a.answer), ['New', 'No', '30 days']);
  const found = [...before, { question: 'Website', answer: '', needs_you: true }];
  assert.deepEqual([keepTyped(fresh, found, found).at(-1).question, keepTyped(fresh, found).at(-1).question], ['Website', 'Notice period?'], 'what only the open form asks is not lost with a new letter');
  // Typed while the agent was writing, or a question only they can answer: theirs stays.
  assert.equal(keepTyped(fresh, before, [{ question: 'Why us?', answer: 'Older', from_you: true }])[0].answer, 'Mine');
  assert.equal(keepTyped([{ question: 'Why us?', answer: '', needs_you: true }], before, before)[0].answer, 'Mine');
});

test('a rewrite can be taken back and forth, and what they typed in between stays', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'cb-rewrite-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const old = { letter: 'Old', letter_doubts: ['x'], answers: [{ question: 'Why us?', answer: 'Mine', from_you: true }, { question: 'Notice?', answer: '' }] };
  saveKit('1', { letter: 'New', answers: [{ question: 'Why us?', answer: 'Theirs' }, { question: 'Notice?', answer: '30 days', from_you: true }], letter_before: beforeRewrite(old) }, root);
  const now = () => { const { letter, letter_doubts: doubts, answers } = loadKit('1', root); return [letter, doubts?.length ?? 0, ...answers.map((a) => a.answer)]; };
  swapRewrite('1', root);
  assert.deepEqual(now(), ['Old', 1, 'Mine', '30 days']);
  swapRewrite('1', root);
  assert.deepEqual([now()[0], now()[1], now()[3]], ['New', 0, '30 days']);
});

test('a job asks for more years than they have, and years I do not know say nothing', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'jobs-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, 'data'));
  writeFileSync(path.join(root, 'data', 'job-reads.jsonl'), [null, 1, 2, 5].map((min_years, n) => JSON.stringify({ id: jobId(`https://a.example/${n}`), url: `https://a.example/${n}`, company: `Acme ${n}`, title: 'AI Engineer', posted: '2026-03-01', at: '2026-03-02T00:00Z', state: 'read', score: 4.2, trust: { verdict: 'verified', reasons: [] }, read: { workplace: 'remote', min_years } })).join('\n'));
  const harder = (years) => loadJobs(root, { years }).filter((job) => job.stretch).map((job) => job.read.min_years).sort();
  assert.deepEqual([harder(0), harder(1), harder(4), harder(null), harder()], [[2, 5], [5], [], [], []]);
});

test('two listings of one opening are one job that either link opens, and a newer post is a new opening', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'jobs-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, 'data'));
  const read = (url, over = {}) => JSON.stringify({ id: jobId(url), url, company: 'Acme', title: 'AI Engineer', posted: '2026-03-01', at: '2026-03-02T00:00Z', state: 'read', score: 4.2, trust: { verdict: 'verified', reasons: [] }, read: { workplace: 'remote' }, ...over });
  const [a, b, old] = ['https://a.example/1', 'https://b.example/2', 'https://a.example/0'];
  writeFileSync(path.join(root, 'data', 'job-reads.jsonl'), `${read(a)}\n${read(b)}\n`);
  const row = (status, date) => writeFileSync(path.join(root, 'data', 'applications.md'), `| # | Date | Company | Role | Score | Status | PDF | Report | Notes | URL |\n|---|---|---|---|---|---|---|---|---|---|\n| 1 | ${date} | Acme | AI Engineer | 4.0/5 | ${status} | x | [001](reports/001-acme.md) | | ${old} |\n`);
  row('Rejected', '2026-01-10');
  const jobs = loadJobs(root);
  assert.equal(jobs.length, 1);
  assert.deepEqual([...jobs[0].ids].sort(), [jobId(a), jobId(b)].sort());
  assert.deepEqual([jobs[0].tracked, viewOf(jobs[0])], [null, 'best']);
  // Put up after they applied, and before the no: it is the one that said no.
  writeFileSync(path.join(root, 'data', 'status-log.tsv'), '1\t2026-03-05\tInterview\tRejected\tset-status\n');
  assert.equal(loadJobs(root)[0].tracked?.status, 'Rejected');
  row('Applied', '2026-01-10');
  assert.equal(viewOf(loadJobs(root)[0]), 'applied');
});

test('one job number under two names for the employer is one job, and the same number with another title is not', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'cb-numbers-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, 'data'));
  const post = (url, company, title) => JSON.stringify({ id: jobId(url), url, company, title, state: 'read', score: 4.4, trust: { verdict: 'verified' }, at: '2026-01-02T00:00:00Z', read: { company, title } });
  writeFileSync(path.join(root, 'data', 'job-reads.jsonl'), [
    post('https://acme.wd5.myworkdayjobs.com/jobs/AI-Engineer_R407903-1', 'Acme Holdings', 'AI Engineer'),
    post('https://jobs.acme-labs.com/en/job/R407903?src=feed', 'ACL', 'AI Engineer'),
    post('https://jobs.other.com/job/R407903', 'Other', 'Data Scientist'),
  ].join('\n'));
  assert.deepEqual(loadJobs(root).map((job) => job.copies).sort(), [1, 2]);
});

test('the same city under its old and new name is said once', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'cb-cities-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, 'data'));
  const post = (n, city) => JSON.stringify({ id: jobId(`https://a.com/${n}`), url: `https://a.com/${n}`, company: 'Acme', title: 'AI Engineer', state: 'read', score: 4.4, trust: { verdict: 'verified' }, at: '2026-01-02T00:00:00Z', read: { company: 'Acme', title: 'AI Engineer', city, workplace: 'unknown' } });
  writeFileSync(path.join(root, 'data', 'job-reads.jsonl'), [post(1, 'Mumbai or Bangalore'), post(2, 'Bengaluru'), post(3, 'Pune/Mumbai')].join('\n'));
  assert.equal(loadJobs(root)[0].place, 'Mumbai, Bengaluru or Pune');
});

test('one job is one row when only one listing adds a name in brackets', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'cb-names-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, 'data'));
  const post = (n, company) => JSON.stringify({ id: jobId(`https://a.com/${n}`), url: `https://a.com/${n}`, company, title: 'AI Engineer', state: 'read', score: 4.4, trust: { verdict: 'verified' }, at: '2026-01-02T00:00:00Z', read: { company, title: 'AI Engineer', city: 'Pune', workplace: 'unknown' } });
  writeFileSync(path.join(root, 'data', 'job-reads.jsonl'), [post(1, 'Acme (AC)'), post(2, 'Acme'), post(3, 'Other')].join('\n'));
  assert.deepEqual(loadJobs(root).map((job) => job.copies).sort(), [1, 2]);
});

test('one saved job with a rating missing waits to be read again, and the rest of the list still opens', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'cb-ratings-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, 'data'));
  const fit = { work: 5, skills: 5, place: 5, level: 5, company: 5 };
  const post = (n, over) => JSON.stringify({ id: jobId(`https://a.com/${n}`), url: `https://a.com/${n}`, company: 'Acme Inc.', title: `AI Engineer ${n}`, state: 'read', score: 5, trust: { verdict: 'verified' }, at: '2026-01-02T00:00:00Z', read: { company: 'Acme Inc.', title: `AI Engineer ${n}`, dealbreakers: [], pay_below_floor: true, fit: { ...fit, ...over } } });
  writeFileSync(path.join(root, 'data', 'job-reads.jsonl'), [post(1), post(2, { level: undefined }), post(3, { company: 9 })].join('\n'));
  const jobs = [...loadJobs(root)].sort((a, b) => a.title.localeCompare(b.title));
  assert.deepEqual(jobs.map((job) => [job.state, job.read === null, viewOf(job)]), [['read', false, 'best'], ['unread', true, 'unread'], ['unread', true, 'unread']]);
});

test('a company without a mark is a 3 with a flag in the file, so a version from before can open the job, and nobody here sees that 3', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'cb-unknown-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, 'data'));
  const fit = { work: 4, skills: 4, place: 4, level: 4, company: null };
  saveRead({ id: 'a', state: 'read', score: 4, read: { fit } }, root);
  saveRead({ id: 'b', state: 'read', score: 4, read: { fit: { ...fit, company: 4 } } }, root);
  saveNote('a', { seen: '2026-01-02' }, root);
  saveKit('1', { evaluation: { score: 4, fit, before: { score: 4, fit } } }, root);
  saveKit('1', { message: 'Hello.' }, root); // each save writes the study again
  tidyReads(root);
  const [read, other] = readFileSync(path.join(root, 'data', 'job-reads.jsonl'), 'utf8').trim().split('\n').map((line) => JSON.parse(line).read);
  const { evaluation: study } = JSON.parse(readFileSync(path.join(root, 'data', 'applications', '001.json'), 'utf8'));
  assert.deepEqual([read, other, study, study.before].map((one) => [one.fit.company, one.company_unknown]), [[3, true], [4, undefined], [3, true], [3, true]]);
  const kit = loadKit('1', root).evaluation;
  assert.deepEqual([loadReads(root).get('a').read, kit, kit.before, allKits(root)[0].evaluation].map((one) => [one.fit.company, 'company_unknown' in one]), Array(4).fill([null, false]));
});

test('a pass on one job makes only that job anew in the list, under any of its links, and never one they applied to', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'cb-ticks-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, 'data'));
  const put = (file, text) => writeWhole(path.join(root, 'data', file), text); // as Callback does: a file written over within one tick of the clock can look unchanged
  const [one, twin, two, sent] = ['https://a.example/jobs/1', 'https://b.example/jobs/1', 'https://a.example/jobs/2', 'https://a.example/jobs/3'];
  const post = (url, company) => JSON.stringify({ id: jobId(url), url, company, title: 'AI Engineer', at: '2026-01-02T00:00Z', state: 'read', trust: { verdict: 'verified', reasons: [] }, read: { company } });
  put('job-reads.jsonl', [post(one, 'Quillstack'), post(twin, 'Quillstack'), post(two, 'Umbra'), post(sent, 'Glasshouse')].join('\n'));
  const track = (status, company = 'Glasshouse') => put('applications.md', `| # | Date | Company | Role | Score | Status | PDF | Report | Notes | URL |\n|---|---|---|---|---|---|---|---|---|---|\n| 1 | 2026-01-03 | ${company} | AI Engineer | 4.5/5 | ${status} |  | [001](reports/001.md) |  | ${sent} |\n`);
  track('Applied');
  const tick = (...urls) => { put('pipeline.md', [one, twin, two, sent].map((url) => `- [${urls.includes(url) ? 'x' : ' '}] ${url} | Acme | AI Engineer\n`).join('')); return loadJobs(root); };
  const saysOf = (jobs) => Object.fromEntries(jobs.map((job) => [job.company, [job.passed, job.let_go]]));
  const before = tick();
  assert.deepEqual(saysOf(before), { Quillstack: [false, false], Umbra: [false, false], Glasshouse: [false, false] });
  assert.equal(loadJobs(root), before, 'the same list for as long as nothing changes');
  const after = tick(twin, sent);
  assert.deepEqual(saysOf(after), { Quillstack: [true, true], Umbra: [false, false], Glasshouse: [false, true] });
  assert.equal(after.find(({ company }) => company === 'Umbra'), before.find(({ company }) => company === 'Umbra'), 'the very same');
  assert.deepEqual(saysOf(tick(two)), { Quillstack: [false, false], Umbra: [true, true], Glasshouse: [false, false] });
  // What I made of a post is kept too, and its row in the tracker, their list of companies to avoid and the post itself still count at once.
  const sentOne = () => { const { tracked, passed, avoided } = loadJobs(root).find((job) => job.url === sent); return [tracked.status, passed, avoided]; };
  assert.deepEqual(sentOne(), ['Applied', false, false]);
  track('SKIP');
  assert.deepEqual(sentOne(), ['SKIP', true, false]);
  put('blacklist.md', '| Company | Since | Scope | Reason |\n|---|---|---|---|\n| Umbra | 2026-01-03 | company | Theirs |\n| Glasshouse | 2026-01-03 | company | Theirs |\n');
  assert.deepEqual(sentOne(), ['SKIP', true, true]);
  assert.equal(loadJobs(root).find(({ company }) => company === 'Umbra').avoided, true);
});

test('a job put up again after they passed on it can be passed on again', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'cb-again-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, 'data'));
  const url = 'https://a.example/jobs/1';
  const put = (file, text) => writeFileSync(path.join(root, 'data', file), text);
  put('job-reads.jsonl', JSON.stringify({ id: jobId(url), url, company: 'Umbra', title: 'AI Engineer', posted: '2026-01-10', at: '2026-01-11T00:00Z', state: 'read', trust: { verdict: 'verified', reasons: [] }, read: { company: 'Umbra' } }));
  put('applications.md', `| # | Date | Company | Role | Score | Status | PDF | Report | Notes | URL |\n|---|---|---|---|---|---|---|---|---|---|\n| 1 | 2026-01-03 | Umbra | AI Engineer | 4.5/5 | SKIP |  | [001](reports/001.md) |  | ${url} |\n`);
  assert.deepEqual(loadJobs(root).map(({ tracked, passed }) => [tracked, passed]), [[null, false]]);
  put('pipeline.md', `- [x] ${url} | Umbra | AI Engineer\n`);
  assert.deepEqual(loadJobs(root).map(({ tracked, passed }) => [tracked, passed]), [[null, true]]);
});

test('a company name never ends in a full stop, so a sentence about it has one', () => {
  assert.deepEqual(['Acme Inc.', 'Merck & Co.', 'Acme Pvt. Ltd.', 'J.P. Morgan', 'Inc.'].map(plainName), ['Acme', 'Merck & Co', 'Acme', 'J.P. Morgan', 'Inc']);
});

test('an application I doubt never says apply, and comes after the ones I would send', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'cb-doubt-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, 'data', 'applications'), { recursive: true });
  const row = (n, score) => `| ${n} | 2026-01-02 | Acme ${n} | AI Engineer | ${score}/5 | Evaluated |  | [00${n}](reports/00${n}.md) |  | https://a.example/${n} |`;
  writeFileSync(path.join(root, 'data', 'applications.md'), `| # | Date | Company | Role | Score | Status | PDF | Report | Notes | URL |\n|---|---|---|---|---|---|---|---|---|---|\n${row(1, '4.5')}\n${row(2, '4.1')}\n${row(3, '4.0')}\n`);
  const kit = (n, decision) => saveKit(`00${n}`, { url: `https://a.example/${n}`, company: `Acme ${n}`, title: 'AI Engineer', evaluation: { decision }, cv: {}, letter: 'Hello' }, root);
  kit(1, 'Research first'); kit(2, 'Apply'); kit(3, 'Research first');
  const post = (url, company, over = {}) => ({ id: jobId(url), url, company, title: 'AI Engineer', at: '2026-01-01T00:00Z', state: 'read', trust: { verdict: 'verified', reasons: [] }, read: {}, ...over });
  const closed = { state: 'closed', trust: { verdict: 'closed', reasons: [] } };
  const save = (...posts) => writeFileSync(path.join(root, 'data', 'job-reads.jsonl'), posts.map((entry) => JSON.stringify(entry)).join('\n'));
  const list = () => loadApplications(root, { today: '2026-01-05' }).map((a) => [a.n, a.next, a.closing]);
  save(post('https://a.example/3', 'Acme 3', { read: { closes_on: '2026-01-06' } }));
  assert.deepEqual(list(), [['3', 'Read what I would check first', 'Closes tomorrow'], ['2', 'Check it and apply', null], ['1', 'Read what I would check first', null]]);
  // The post for 2 is gone. 3 is gone too, but another board still has it. The last day for 1 has passed.
  save(post('https://a.example/2', 'Acme 2', closed), post('https://a.example/3', 'Acme 3', closed), post('https://b.example/3', 'Acme 3'), post('https://a.example/1', 'Acme 1', { read: { closes_on: '2026-01-04' } }));
  assert.deepEqual(list(), [['3', 'Read what I would check first', null], ['1', "Check that it is still open", 'Its closing date has passed'], ['2', 'The job has closed', null]]);
  // A page hands over the list it already holds, so it is not built again.
  const held = loadJobs(root, { now: new Date('2026-01-05T12:00') });
  assert.deepEqual(loadApplications(root, { today: '2026-01-05', jobs: held }), loadApplications(root, { today: '2026-01-05' }));
  assert.equal(loadApplications(root, { today: '2026-01-05', jobs: [] }).some(({ stage }) => stage === 'closed'), false);
});

test('a job I call worth a try says so, holds nothing up once it is written, and comes after a new one that fits', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'cb-try-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, 'data', 'applications'), { recursive: true });
  const url = 'https://a.example/1';
  writeFileSync(path.join(root, 'data', 'applications.md'), `| # | Date | Company | Role | Score | Status | PDF | Report | Notes | URL |\n|---|---|---|---|---|---|---|---|---|---|\n| 1 | 2026-01-02 | Acme | AI Engineer | 4.0/5 | Evaluated |  | [001](reports/001.md) |  | ${url} |`);
  const save = (over) => saveKit('001', { url, company: 'Acme', title: 'AI Engineer', evaluation: { score: 4, decision: 'Consider', verdict: 'They may say no.', ask_first: ['What does it pay?'] }, ...over }, root);
  const one = () => loadApplications(root, { today: '2026-01-05' })[0];
  save();
  assert.deepEqual([one().maybe, one().check, one().doubt], ['They may say no.', false, false]);
  const job = { id: 'x', url: 'https://b.example/2', company: 'Brindle', title: 'ML Engineer', view: 'best', score: 4.6, ids: ['x'], foundAt: '2026-01-05T08:00:00Z', read: {} };
  const top = (jobs) => today({ applications: [one()], jobs, now: Date.parse('2026-01-05T10:00:00Z') }).next.title;
  assert.deepEqual([top([]), top([job])], ['Acme is worth a try.', 'Brindle looks right for you.']);
  save({ cv: {}, letter: 'Hello' });
  assert.deepEqual([one().stage, one().doubt, one().next, one().maybe], ['ready', false, 'Check it and apply', null]);
});

test('someone they asked gets three days to put in a word, unless the job closes first', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'cb-asked-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, 'data', 'applications'), { recursive: true });
  const url = 'https://a.example/1';
  writeFileSync(path.join(root, 'data', 'applications.md'), `| # | Date | Company | Role | Score | Status | PDF | Report | Notes | URL |\n|---|---|---|---|---|---|---|---|---|---|\n| 1 | 2026-01-02 | Quillstack Pvt Ltd | AI Engineer | 4.5/5 | Evaluated |  | [001](reports/001.md) |  | ${url} |\n`);
  saveKit('001', { url, company: 'Quillstack', title: 'AI Engineer', evaluation: { decision: 'Apply' }, cv: {}, letter: 'Hello' }, root);
  const post = (closes_on) => writeFileSync(path.join(root, 'data', 'job-reads.jsonl'), JSON.stringify({ id: jobId(url), url, company: 'Quillstack', title: 'AI Engineer', at: '2026-01-01T00:00Z', state: 'read', trust: { verdict: 'verified', reasons: [] }, read: { closes_on } }));
  const ask = (name, more = {}) => writeFileSync(path.join(root, 'data', 'referrals.json'), JSON.stringify({ 'noor ashby, quillstack': { sent: '2026-01-02', name, ...more } }));
  const on = (day) => { const [{ next, yours, asked }] = loadApplications(root, { today: day }); return [next, yours, asked?.when ?? null]; };
  post(null); ask('Noor Ashby');
  assert.deepEqual(on('2026-01-02'), ['Give Noor until Monday, then apply', false, 'today']);
  assert.deepEqual(on('2026-01-04'), ['Give Noor until Monday, then apply', false, 'on Friday']);
  assert.deepEqual(on('2026-01-05'), ['Check it and apply', true, null]);
  const { next } = today({ jobs: [], applications: loadApplications(root, { today: '2026-01-03' }) });
  assert.deepEqual([next.title, next.why.split('.')[0]], ['You wrote to Noor on Friday.', 'Give them until Monday, then apply for AI Engineer']);
  ask('J. Ashby');
  assert.equal(on('2026-01-03')[0], 'Give them until Monday, then apply');
  ask('Noor Ashby', { reminder: true });
  assert.equal(on('2026-01-03')[0], 'Check it and apply', 'a reminder does not hold it up again');
  ask('Noor Ashby', { said: 'Yes', sent: null, at: '2026-01-02T12:00' });
  assert.deepEqual(on('2026-01-03').slice(0, 2), ['Reply to Noor first', true]);
  assert.match(today({ jobs: [], applications: loadApplications(root, { today: '2026-01-03' }) }).next.why, /^Noor answered\./);
  assert.equal(on('2026-01-05')[0], 'Check it and apply');
  post('2026-01-04'); ask('Noor Ashby');
  assert.deepEqual(on('2026-01-03'), ['Check it and apply', true, 'on Friday']);
});

test('after they applied there is one person to write to, and the next one once three days are over', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'cb-person-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, 'data', 'applications'), { recursive: true });
  const row = (status) => writeFileSync(path.join(root, 'data', 'applications.md'), `| # | Date | Company | Role | Score | Status | PDF | Report | Notes | URL |\n|---|---|---|---|---|---|---|---|---|---|\n| 1 | 2026-01-02 | Quillstack | AI Engineer | 4.5/5 | ${status} |  | [001](reports/001.md) |  | https://a.example/1 |\n`);
  const found = (sent) => saveKit('001', { url: 'https://a.example/1', company: 'Quillstack', title: 'AI Engineer', people: { at: '2026-01-02T09:00Z', found: [{ name: 'Imran Vale', title: 'Head of Search', message: { body: 'Hello', sent } }, { name: 'Omar Finch', title: 'Recruiter' }] } }, root);
  const on = (day) => loadApplications(root, { today: day })[0].person;
  row('Applied'); found(null);
  assert.deepEqual(on('2026-01-03'), { name: 'Imran Vale', title: 'Head of Search', written: true, after: false });
  const { next } = today({ jobs: [], applications: loadApplications(root, { today: '2026-01-03' }) });
  assert.deepEqual([next.title, next.button, next.href], ['Write to Imran Vale at Quillstack.', 'Read your message and send it', '/applications/1#follow-up']);
  assert.deepEqual([Boolean(on('2026-01-05')), on('2026-01-06')], [true, null], 'said for a few days, then left alone');
  found('2026-01-03');
  assert.equal(on('2026-01-05'), null, 'one at a time');
  assert.deepEqual(on('2026-01-06'), { name: 'Omar Finch', title: 'Recruiter', written: false, after: true });
  assert.equal(on('2026-01-20'), null, 'the follow-up does this by then');
  row('Interview'); found(null);
  assert.equal(on('2026-01-03'), null, 'they are talking already');
});

test('a study that doubts the employer holds a good job back and says why', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'cb-employer-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, 'data', 'applications'), { recursive: true });
  writeFileSync(path.join(root, 'data', 'applications.md'), '| # | Date | Company | Role | Score | Status | PDF | Report | Notes | URL |\n|---|---|---|---|---|---|---|---|---|---|\n| 1 | 2026-01-02 | Acme | AI Engineer | 4.6/5 | Evaluated |  | [001](reports/001.md) |  | https://a.example/1 |\n');
  const found = (legitimacy) => {
    saveKit('001', { url: 'https://a.example/1', evaluation: { decision: 'Apply', legitimacy }, cv: {}, letter: 'Hello' }, root);
    const [{ doubt, next, found: why }] = loadApplications(root, { today: '2026-01-05' });
    return [doubt, next, why];
  };
  const what = 'No company of this name is registered at the address they give.';
  assert.deepEqual(found({ tier: 'Proceed with Caution', signals: [], doubt: { about: 'employer', what } }), [true, 'Read what I would check first', what]);
  assert.deepEqual(found({ tier: 'Proceed with Caution', signals: ['No pay in the post'], doubt: null }), [false, 'Check it and apply', null]);
  assert.equal(found({ tier: 'Suspicious', signals: ['An older study'] })[0], true);
  assert.equal(found({ tier: 'High Confidence', signals: [] })[0], false);
});

test('once a job is studied, its reasons, its catch, its place and its questions are those of the study', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'cb-study-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, 'data'));
  const fit = { work: 5, skills: 4.5, level: 4.5, place: 5, company: 3.5 };
  const url = 'https://a.example/1';
  writeFileSync(path.join(root, 'data', 'job-reads.jsonl'), JSON.stringify({ id: jobId(url), url, company: 'Acme', title: 'AI Engineer', posted: '2026-01-04', at: '2026-01-04T00:00Z', state: 'read', score: 4.7, trust: { verdict: 'verified', reasons: [] }, read: { pay: null, fit, dealbreakers: [], top_reason: 'From the post', top_worry: 'The post gives no location.', must_have: ['Python'], missing: [], ask_first: ['Where is it?'] } }));
  writeFileSync(path.join(root, 'data', 'applications.md'), `| # | Date | Company | Role | Score | Status | PDF | Report | Notes | URL |\n|---|---|---|---|---|---|---|---|---|---|\n| 1 | 2026-01-05 | Acme | AI Engineer | 4.4/5 | Evaluated |  | [001](reports/001.md) |  | ${url} |\n`);
  saveKit('001', { url, evaluation: { score: 4.4, fit: { ...fit, level: 3, skills: 4.3 }, dealbreakers: [], fit_why: { level: 'It is a lead role, one step above yours.' }, where: { countries: ['Canada', 'United States'] },
    strengths: ['They need Python, and you ran a service in it.'], needs: [{ need: 'Python', match: 'strong' }, { need: 'Go', match: 'none' }], gaps: [{ gap: 'You have no Go.' }], ask_first: ['Who does it report to?'], decision: 'Apply', legitimacy: { tier: 'High Confidence', signals: [], doubt: null }, pay: { stated: null, market: 'Others pay more.', found: 'INR 35,00,000 to 48,50,000 for this level', more: null } } }, root);
  const [job] = loadJobs(root, { now: new Date('2026-01-05T12:00') });
  assert.deepEqual([job.score, job.estimate], [4.4, '₹35 to 48.5 lakh for this level']);
  const { top_reason, top_worry, must_have, missing, ask_first } = job.read;
  assert.deepEqual([job.place, top_reason, top_worry, must_have, missing, ask_first], ['Canada or United States', 'They need Python, and you ran a service in it.', 'It is a lead role, one step above yours.', ['Python'], ['You have no Go.'], ['Who does it report to?']]);
  assert.deepEqual(job.rescored, { why: top_worry, words: 'I gave this 4.7 when I had read only the post, and I give it 4.4 after I studied it.' });
  assert.equal(loadApplications(root, { today: '2026-01-05', jobs: [job] })[0].rescored, job.rescored);
  saveKit('001', (kit) => ({ evaluation: { ...kit.evaluation, before: { score: 3.9, fit: { ...fit, level: 1 }, dealbreakers: [] } } }), root);
  assert.match(loadJobs(root, { now: new Date('2026-01-05T12:00') })[0].rescored.words, /^I gave this 3\.9 the last time I studied it, and I give it 4\.4 now\.$/);
  saveKit('001', (kit) => ({ evaluation: { ...kit.evaluation, fit: { ...kit.evaluation.fit, company: 2.5 }, fit_why: { ...kit.evaluation.fit_why, company: 'People who work there give it 2.5 of 5.' } } }), root);
  assert.equal(loadJobs(root, { now: new Date('2026-01-05T12:00') })[0].read.top_worry, 'People who work there give it 2.5 of 5. It is a lead role, one step above yours.', 'a poor employer is said however little it weighs');
});

/** The job list of a folder that holds these posts, and what the tracker, the notes and the avoid list say. */
const jobsIn = (t, posts, { applied = [], notes = [], avoid = [] } = {}) => {
  const root = mkdtempSync(path.join(tmpdir(), 'cb-names-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, 'data'));
  const put = (file, text) => writeFileSync(path.join(root, 'data', file), text);
  put('job-reads.jsonl', posts.map(([url, company, verdict = 'verified', city = null]) => JSON.stringify({ id: jobId(url), url, company, title: 'AI Engineer', posted: localToday(), at: '2026-01-02T00:00Z', state: verdict === 'closed' ? 'closed' : 'read', score: 4.4, trust: { verdict, reasons: [] }, read: { city, workplace: 'unknown' } })).join('\n'));
  put('companies.json', JSON.stringify(notes));
  put('blacklist.md', `| Company | Since | Scope | Reason |\n|---|---|---|---|\n${avoid.map((name) => `| ${name} | 2026-01-01 | company |  |`).join('\n')}\n`);
  put('applications.md', `| # | Date | Company | Role | Score | Status | PDF | Report | Notes | URL |\n|---|---|---|---|---|---|---|---|---|---|\n${applied.map(([url, company, status], i) => `| ${i + 1} | 2026-01-02 | ${company} | AI Engineer | 4.4/5 | ${status} |  | [00${i + 1}](reports/00${i + 1}.md) |  | ${url} |`).join('\n')}\n`);
  return loadJobs(root);
};
const [one, two, three] = ['https://jobs.acme.com/job/R407904', 'https://jobs.hooli.com/job/R407904', 'https://jobs.hooli.com/ai-engineer'];

test('a job I prepared stays open while any listing of it is open, under any name', (t) => {
  const [job, ...rest] = jobsIn(t, [[one, 'Acme', 'closed'], [two, 'Hooli']], { applied: [[one, 'Acme', 'Evaluated']] });
  assert.deepEqual([rest.length, job.trust.verdict, job.tracked.report, job.url, viewOf(job)], [0, 'verified', '1', two, 'best']);
});

test('a listing that matches two groups makes them one, in any order', (t) => {
  for (const order of [[one, three, two], [three, one, two], [two, one, three]]) assert.equal(jobsIn(t, order.map((url) => [url, url === one ? 'Acme' : 'Hooli'])).length, 1);
});

test('two units of one group keep their own jobs, and one company under two names does not', (t) => {
  const units = jobsIn(t, [['https://a.example/1', 'Acme (Pall)']], { applied: [['https://a.example/2', 'Acme (Cytiva)', 'Applied']] });
  assert.equal(viewOf(units[0]), 'best');
  const notes = [{ name: 'ACL (Acme & Co)', also: ['Acme & Co.'] }];
  assert.equal(jobsIn(t, [['https://a.example/1', 'Acme & Co. (ACL)'], ['https://a.example/2', 'ACL'], ['https://a.example/3', 'Acme & Co.']], { notes }).length, 1);
  assert.equal(jobsIn(t, [['https://a.example/1', 'Acme (GoAcme)'], ['https://a.example/2', 'Acme']]).length, 1);
  assert.equal(viewOf(jobsIn(t, [['https://a.example/1', 'Acme & Co.']], { notes, avoid: ['ACL'] })[0]), 'passed', 'avoided under its other name');
  assert.equal(viewOf(jobsIn(t, [['https://a.example/1', 'Acme Consulting Private Limited']], { avoid: ['Acme Consulting'] })[0]), 'passed', 'avoided by the name on the screen');
});

test('a place names each city once, and leaves out notes in brackets', (t) => {
  const [job] = jobsIn(t, [['https://a.example/1', 'Acme', 'verified', 'Bangalore, Gurgaon or Mumbai (the post says all)'], ['https://a.example/2', 'Acme', 'verified', 'Mumbai, Bengaluru']]);
  assert.equal(job.place, 'Bengaluru, Gurugram or Mumbai');
  assert.equal(jobsIn(t, [['https://a.example/1', 'Acme', 'verified', 'Shaikpet, Telangana'], ['https://a.example/2', 'Acme', 'verified', 'Pune']])[0].place, 'Shaikpet, Telangana or Pune');
});

test('what they told me about a job, and the least they take, count on every screen', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'cb-word-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const folder of ['config', 'data/applications']) mkdirSync(path.join(root, folder), { recursive: true });
  const url = 'https://a.example/1';
  writeFileSync(path.join(root, 'data', 'applications.md'), `| # | Date | Company | Role | Score | Status | PDF | Report | Notes | URL |\n|---|---|---|---|---|---|---|---|---|---|\n| 1 | 2026-01-02 | Acme | AI Engineer | 4.6/5 | Evaluated |  | [001](reports/001.md) |  | ${url} |\n`);
  const doubt = (about) => ({ decision: 'Apply', legitimacy: { tier: 'Proceed with Caution', signals: [], doubt: about && { about, what: 'Something to check.' } } });
  const says = (job, evaluation = doubt(null)) => {
    saveKit('001', { url, evaluation, cv: {}, letter: 'Hello', decided: job.decided }, root);
    const [{ next, found }] = loadApplications(root, { today: '2026-01-05', jobs: [{ ids: [jobId(url)], trust: { verdict: 'verified', reasons: [] }, ...job }] });
    return [next, found];
  };
  const check = 'Read what I would check first';
  assert.deepEqual(says({}), ['Check it and apply', null]);
  assert.deepEqual(says({ trust: { verdict: 'fake', reasons: ['You told me it is not real'] } }), [check, 'You told me it is not real.']);
  assert.deepEqual(says({ avoided: true }), [check, 'You asked me to avoid this company.']);
  assert.deepEqual(says({ said: 'not_them', trust: { verdict: 'check', reasons: ['You told me it is not from Acme'] } }), [check, 'You told me it is not from Acme.'], 'what I wrote names the wrong company');
  writeFileSync(path.join(root, 'config', 'profile.yml'), 'compensation:\n  minimum: ₹42 lakh fixed\n');
  assert.deepEqual(says({ read: { pay_below_floor: true, pay: '₹30 to 38 lakh a year' } }), [check, 'It pays ₹30 to 38 lakh a year. That is less than ₹42 lakh fixed, the lowest you told me you would take.']);
  writeFileSync(path.join(root, 'config', 'profile.yml'), 'compensation:\n  minimum: 4200000\n'); // written by hand, without quotes
  assert.match(says({ read: { pay_below_floor: true, pay: '₹30 to 38 lakh a year' } })[1], /less than 4200000, the lowest/);
  assert.deepEqual(says({ avoided: true, decided: 'send' }), ['Check it and apply', null], 'they read it and want it anyway');
  // "It is still open" and "it is real" each settle the doubt they answer, and not the other one.
  assert.deepEqual([says({ said: 'open' }, doubt('closed'))[0], says({ said: 'real' }, doubt('employer'))[0], says({ said: 'open' }, doubt('employer'))[0]], ['Check it and apply', 'Check it and apply', check]);
  const passed = { read: { closes_on: '2026-01-04' } };
  assert.deepEqual([says(passed)[0], says({ ...passed, said: 'open' })[0]], ['Check that it is still open', 'Check it and apply']);
});

test('after "only remote", an office job leaves the best matches, is not prepared, and a ready application says why', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'cb-remote-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const folder of ['config', 'data/job-posts', 'data/applications']) mkdirSync(path.join(root, folder), { recursive: true });
  const urlOf = (company) => `https://jobs.${company.toLowerCase()}.com/ai-engineer`;
  const job = (company, workplace, city = null) => ({ id: jobId(urlOf(company)), url: urlOf(company), company, title: 'AI Engineer', posted: localToday(), at: '2026-01-02T00:00Z', state: 'read', score: 4.4, trust: { verdict: 'verified', reasons: [] }, read: { city, workplace, office_days: workplace === 'hybrid' ? 2 : null, must_have: ['Python'] } });
  const reads = [job('Fernway', 'hybrid', 'Bengaluru'), job('Tidemill', 'remote'), job('Larkfield', 'hybrid', 'Bengaluru'), job('Moorfield', 'office', 'Pune')];
  writeFileSync(path.join(root, 'data', 'job-reads.jsonl'), reads.map((read) => JSON.stringify(read)).join('\n'));
  for (const { id } of reads) savePost(id, 'We look for an AI engineer.', root);
  writeFileSync(path.join(root, 'data', 'applications.md'), `| # | Date | Company | Role | Score | Status | PDF | Report | Notes | URL |\n|---|---|---|---|---|---|---|---|---|---|\n| 1 | 2026-01-02 | Larkfield | AI Engineer | 4.4/5 | Evaluated |  | [001](reports/001.md) |  | ${reads[2].url} |\n`);
  saveKit('001', { url: reads[2].url, evaluation: { decision: 'Apply', score: 4.4, legitimacy: { tier: 'High Confidence', signals: [] } }, cv: {}, letter: 'Hello' }, root);
  const want = (words) => writeFileSync(path.join(root, 'config', 'profile.yml'), JSON.stringify({ compensation: { location_flexibility: words }, location: { country: 'India', city: 'Bengaluru' } }));
  const now = () => [loadJobs(root).filter((each) => viewOf(each) === 'best').map(({ company }) => company).sort(), loadApplications(root, { today: '2026-01-05' }).map(({ next, found }) => [next, found])[0]];

  want('Remote from India, or an office in Bengaluru');
  assert.deepEqual(now(), [['Fernway', 'Larkfield', 'Tidemill'], ['Check it and apply', null]]);
  const pune = loadJobs(root).find(({ company }) => company === 'Moorfield');
  assert.deepEqual([viewOf(pune), pune.elsewhere], ['weak', 'It is in Pune, and you asked for Bengaluru.'], 'a city they did not ask for is not among the best, and stays in the list');
  want('Only remote. No office any more.');
  assert.deepEqual(now(), [['Tidemill'], ['Read what I would check first', 'It is in Bengaluru, and you want only remote now.']]);
  assert.equal(loadJobs(root).find(({ company }) => company === 'Fernway').quality.note, 'Not where you want to work');
  assert.deepEqual(prepareBest({ root, start: () => {} }).map(({ company }) => company), ['Tidemill']);
});

test('a letter they emptied, to write their own, is still their letter, and the application stays ready', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'cb-empty-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, 'data'));
  writeFileSync(path.join(root, 'data', 'applications.md'), '| # | Date | Company | Role | Score | Status | PDF | Report | Notes | URL |\n|---|---|---|---|---|---|---|---|---|---|\n| 1 | 2026-01-02 | Acme | Engineer | 4.5/5 | Evaluated |  | [001](reports/001.md) |  | https://a.example/1 |\n');
  const stage = (kit) => { saveKit('1', { cv: {}, ...kit }, root); return loadApplications(root, { today: '2026-01-05' })[0].stage; };
  assert.equal(stage({}), 'looked');
  assert.equal(stage({ letter: 'Hello' }), 'ready');
  assert.equal(stage({ letter: '' }), 'ready');
});

test('one company sees one application at a time: the one sent, or else the best one written', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'cb-same-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, 'data'));
  writeFileSync(path.join(root, 'data', 'companies.json'), JSON.stringify([{ name: 'Acme', also: ['Acme Works'] }])); // one company under both its names
  const put = (first) => writeFileSync(path.join(root, 'data', 'applications.md'), `| # | Date | Company | Role | Score | Status | PDF | Report | Notes | URL |\n|---|---|---|---|---|---|---|---|---|---|\n${[['Acme', 4.2, first], ['Acme Works', 4.6, 'Evaluated'], ['Sol', 4.1, 'Evaluated']].map(([company, score, status], i) => `| ${i + 1} | 2026-01-02 | ${company} | Role ${i + 1} | ${score}/5 | ${status} |  | [00${i + 1}](reports/00${i + 1}.md) |  | https://a.example/${i + 1} |`).join('\n')}\n`);
  for (const n of [1, 2, 3]) saveKit(n, { cv: {}, letter: 'Hello', evaluation: { decision: 'Apply', ask_first: ['Which team?'] } }, root);
  const after = (today = '2026-01-05') => Object.fromEntries(loadApplications(root, { today }).map((entry) => [entry.n, entry.after && [entry.after.n, entry.after.sent]]));
  put('Evaluated');
  assert.deepEqual(after(), { 1: ['2', false], 2: null, 3: null });
  saveKit(1, { first: true }, root);
  assert.deepEqual(after(), { 1: null, 2: ['1', false], 3: null }, 'the one they chose goes first');
  saveKit(1, { first: undefined }, root);
  saveKit(2, { first: true }, root);
  put('Applied');
  assert.deepEqual(after(), { 1: null, 2: ['1', true], 3: null }, 'one that has gone out still leads');
  assert.equal(loadApplications(root, { today: '2026-01-05' }).find(({ n }) => n === '2').next, 'Wait for the one you sent', 'and the list says so');
  assert.deepEqual([after('2026-01-15')[2], after('2026-01-16')], [['1', true], { 1: null, 2: null, 3: null }], 'two weeks without an answer, and the next one can go');
  saveKit(1, { replies: [{ at: '2026-01-10T09:00:00Z', kept: true, kind: 'question', answer: false }] }, root);
  assert.deepEqual(after('2026-01-16')[2], ['1', true], 'they answered, so it waits');
  saveKit(1, { replies: [] }, root);
  // The weaker one closes tomorrow. It stands first in the list, and the best one still leads.
  put('Evaluated');
  saveKit(2, { first: undefined }, root);
  const jobs = [{ ids: [jobId(loadApplications(root).find(({ n }) => n === '1').url)], trust: { verdict: 'verified', reasons: [] }, closing: 'Closes tomorrow' }];
  assert.deepEqual(loadApplications(root, { today: '2026-01-05', jobs }).map((entry) => [entry.n, entry.after?.n ?? null]).slice(0, 2), [['1', '2'], ['2', null]]);
});

test('the offer that runs out first is first, and one that ran out or names no day comes after', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'cb-offers-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, 'data'));
  const offers = [['Gone', '2026-12-15', 5], ['No day', null, 4.9], ['Later', '2027-01-20', 4.8], ['Soon', '2026-12-28', 3.1]];
  writeFileSync(path.join(root, 'data', 'applications.md'), `| # | Date | Company | Role | Score | Status | PDF | Report | Notes | URL |\n|---|---|---|---|---|---|---|---|---|---|\n${offers.map(([company, , score], i) => `| ${i + 1} | 2026-12-10 | ${company} | AI Engineer | ${score}/5 | Offer | x | [00${i + 1}](reports/00${i + 1}-x.md) | | https://a.example/${i} |\n`).join('')}`);
  const pay = { currency: 'EUR', fixed: 60_000, variable: null, joining: null, benefits: null, equity: null, notes: '' };
  offers.forEach(([company, answer_by], i) => saveKit(String(i + 1), { company, title: 'AI Engineer', url: `https://a.example/${i}`, offer: { pay, promised: [], package: { currency: 'EUR', total: null, lines: [], variable: null, once: [], stock: null, start_on: null, answer_by, notice: null, probation: null, bond: null } } }, root));
  const day = '2026-12-24';
  const list = loadApplications(root, { today: day });
  assert.deepEqual(list.map(({ company }) => company), ['Soon', 'Later', 'Gone', 'No day']);
  const { next, waiting } = today({ applications: list, jobs: [], now: Date.parse(`${day}T12:00`) });
  assert.deepEqual([next, ...waiting].map(({ day }) => day).slice(0, 2), ['2026-12-28', '2027-01-20']);
  assert.deepEqual([next, ...waiting].map(({ company, about }) => [company, about]), [['Soon', 'Your answer to their offer'], ['Later', 'Your answer to their offer'], ['Gone', 'They wanted your answer by Tuesday 15 December'], ['No day', 'AI Engineer']]);
  assert.deepEqual(openOffers(list, '4', day).map(({ company }) => company), ['Later', 'No day'], 'the others that still stand');
  assert.match(waiting.find(({ company }) => company === 'Gone').why, /They wanted to hear by Tuesday 15 December, so ask if it still stands/);
  // A later message can give more time, and one from before I read the offer cannot.
  const answerOf = (at) => { saveKit('4', { offer: { ...loadKit('4', root).offer, at: '2026-12-24T10:00:00Z' }, replies: [{ at, kind: 'other', kept: at, answer_by: '2027-01-08' }] }, root); return loadApplications(root, { today: day }).find(({ company }) => company === 'Soon').answer_by; };
  assert.deepEqual([answerOf('2026-12-23T10:00:00Z'), answerOf('2026-12-25T10:00:00Z')], ['2026-12-28', '2027-01-08']);
});

test('a post that wants no notes gets none: no follow-up, and nobody there to write to', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'cb-hush-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, 'data'));
  writeFileSync(path.join(root, 'data', 'applications.md'), '| # | Date | Company | Role | Score | Status | PDF | Report | Notes | URL |\n|---|---|---|---|---|---|---|---|---|---|\n| 1 | 2026-01-02 | Quillstack | AI Engineer | 4.5/5 | Applied |  | [001](reports/001.md) |  | https://a.example/1 |\n');
  saveKit('001', { url: 'https://a.example/1', company: 'Quillstack', people: { at: '2026-01-02T09:00Z', found: [{ name: 'Imran Vale', title: 'Head of Search' }] } }, root);
  const followUps = new Map([['1', { appliedDate: '2026-01-02', nextFollowupDate: '2026-01-09', followups: [] }]]);
  const now = (post) => { savePost(jobId('https://a.example/1'), post, root); const [{ message, person, next }] = loadApplications(root, { today: '2026-01-03', followUps }); return [message.purpose ?? message.stop, person?.name ?? null, next]; };
  assert.deepEqual(now('You will build search. Contact us with any question.'), ['follow_up', 'Imran Vale', 'Wait, then follow up']);
  assert.deepEqual(now('You will build search. Please do not contact us about your application.'), ['Their post asks people not to write to them, so wait for their answer.', null, 'Wait for their answer']);

  // Before they apply it is the same, except for somebody they know there.
  writeFileSync(path.join(root, 'data', 'questions.json'), JSON.stringify({ 'silence:1': { q: { kind: 'silence', to: { change: 'person' } }, answer: { value: 'yes' } } }));
  saveKit('001', { cv: { pdf: 'x.pdf' }, letter: { body: 'x' } }, root);
  writeFileSync(path.join(root, 'data', 'applications.md'), readFileSync(path.join(root, 'data', 'applications.md'), 'utf8').replace('Applied', 'Evaluated'));
  const first = (post, known) => { savePost(jobId('https://a.example/1'), post, root); return loadApplications(root, { today: '2026-01-03', jobs: [{ id: jobId('https://a.example/1'), ids: [jobId('https://a.example/1')], read: {}, trust: {}, known }] })[0].write_first?.name ?? null; };
  assert.equal(first('You will build search.'), 'Imran Vale');
  assert.equal(first('Please do not contact us about your application.'), null);
  assert.equal(first('Please do not contact us about your application.', ['Noor Demo']), 'Noor Demo');
});

test('somebody they know there is asked before the application goes, unless the job closes before an answer can come', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'cb-inside-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, 'data'));
  writeFileSync(path.join(root, 'data', 'applications.md'), '| # | Date | Company | Role | Score | Status | PDF | Report | Notes | URL |\n|---|---|---|---|---|---|---|---|---|---|\n| 1 | 2026-01-02 | Quillstack | AI Engineer | 4.5/5 | Evaluated |  | [001](reports/001.md) |  | https://a.example/1 |\n');
  saveKit('001', { url: 'https://a.example/1', company: 'Quillstack', cv: { pdf: 'x.pdf' }, letter: { body: 'x' }, people: { at: '2026-01-02T09:00Z', found: [{ name: 'Imran Vale', title: 'Head of Search' }] } }, root);
  const first = (known, closes_on = null) => loadApplications(root, { today: '2026-01-03', jobs: [{ id: jobId('https://a.example/1'), ids: [jobId('https://a.example/1')], read: { closes_on }, trust: {}, known }] })[0].write_first;
  assert.deepEqual(first(['Noor Demo', 'Ila Demo']), { name: 'Noor Demo', say: 'Ask Noor first', written: false, known: true });
  assert.equal(first([]), null, 'a stranger only once they said yes to that');
  assert.equal(first(['Noor Demo'], '2026-01-05'), null);
  assert.equal(first(['Noor Demo'], '2026-01-09').name, 'Noor Demo');
});

test('after they applied, an open question only counts when their form asked it', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'cb-open-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, 'data'));
  const left = (status, over) => {
    writeFileSync(path.join(root, 'data', 'applications.md'), `| # | Date | Company | Role | Score | Status | PDF | Report | Notes | URL |\n|---|---|---|---|---|---|---|---|---|---|\n| 1 | 2026-01-10 | Acme | AI Engineer | 4.4/5 | ${status} | x | [001](reports/001-x.md) | | https://a.example/1 |\n`);
    saveKit('001', { url: 'https://a.example/1', company: 'Acme', title: 'AI Engineer', cv: {}, letter: 'Hello', answers: [{ question: 'Notice?', answer: '', needs_you: true }], real_questions: false, form_read: undefined, ...over }, root);
    return loadApplications(root)[0].unanswered;
  };
  assert.deepEqual([left('Evaluated'), left('Applied'), left('Applied', { real_questions: true }), left('Applied', { form_read: true })], [1, 0, 1, 1]);
  // Someone who told me that they have no LinkedIn left nothing blank.
  const linkedin = { answers: [{ question: 'LinkedIn Profile', answer: '', needs_you: true }], real_questions: true };
  assert.equal(left('Applied', linkedin), 1);
  writeFileSync(path.join(root, 'data', 'questions.json'), JSON.stringify({ linkedin: { answer: { value: 'no' } } }));
  assert.deepEqual([left('Applied', linkedin), left('Applied', { real_questions: true })], [0, 1]);
});
