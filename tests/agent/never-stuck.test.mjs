/** However Claude fails, nobody is left stuck: what was made stays, one plain sentence says why, and the work goes on by itself when it can. The real queue and the real work, with a program that stands in for Claude. It needs no internet and no account. */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { standIn } from './stand-in.mjs';

const root = mkdtempSync(path.join(os.tmpdir(), 'callback-stuck-'));
process.env.CALLBACK_ROOT = root;
const { makeDemo } = await import('../../agent/demo.mjs');
await makeDemo(root, { pdfs: false });
const { addWork, listWork, runQueue, watchWork, WITHOUT } = await import('../../agent/work.mjs');
const { can, doWork } = await import('../../agent/tasks.mjs');
const { applicationsNow, loadApplications } = await import('../../agent/applications.mjs');
const { loadJobs, viewOf } = await import('../../agent/jobs.mjs');
const { allKits, loadKit, saveKit, writeWhole } = await import('../../agent/kits.mjs');
const { answerQuestion, loadAsked, openQuestions } = await import('../../agent/questions.mjs');
const { todayNow } = await import('../../agent/today.mjs');
const { keepAlert } = await import('../../agent/alert.mjs');
const { askInTalk } = await import('../../agent/talk.mjs');
const { startPlan } = await import('../../agent/interview.mjs');
const { plus } = await import('../../agent/timeline.mjs');
const { localToday } = await import('../../engine/lib/local-today.mjs');
test.after(() => rmSync(root, { recursive: true, force: true }));

const idOf = (company) => loadJobs(root, { years: 5 }).find((job) => job.company === company).id;
const quill = allKits(root).find((kit) => kit.company === 'Quillstack');
const offer = (fixed) => ({ at: '2026-12-20T09:00:00Z', text: `We offer you ${fixed} rupees.`, says: [], checks: [], clauses: [], promised: [{ state: 'open', promise: 'A budget for books' }], pay: { currency: 'INR', fixed } });
startPlan({ n: '4', date: plus(localToday(), 3), round: 'manager', hours: 1 }, root);
const POST = `AI Engineer, Search\nFernbank, Remote, India\n\n${'Build the search that people at Fernbank trust, and keep it running. '.repeat(6)}`;

/** What each kind of work is asked for. */
const ASKS = {
  add: ['a post', { text: POST }], alert: [keepAlert([{ text: 'Search Engineer at Fernbank, Pune', links: [] }], root)], prepare: [idOf('Lumen Labs')], evaluate: [idOf('Quillstack')], cv: [idOf('Quillstack'), { wish: 'Open with the search work' }], review: [idOf('Quillstack')], letter: [idOf('Quillstack'), { wish: 'Shorter' }],
  research: ['Fernbank'], pitch: ['Marrow Works'], message: ['4', { purpose: 'follow_up', channel: 'Email' }], ask: ['a friend', { company: 'Quillstack', name: 'Noor Ashby', how: 'We worked on search together in 2021.' }],
  reply: ['4', { text: 'Hi Tara, thank you for applying. Could we talk on Monday at 11:00? Best, Sana' }], test: ['9'], check: ['9', { brief: 'Build a small service that reads a receipt.', ai: 'allowed', given: 'def main():\n    return read(photo)\n'.repeat(20) }],
  offer: ['7', { offer: 'We offer you 52 lakh rupees fixed as AI Engineer at Brindle. Please answer by Friday.' }], pay: ['4'], plan: ['4'], people: ['4', { name: 'Rhea Castellan' }], settle: ['7'], skills: ['all'], profiles: ['all'], talk: ['your work', { auto: true }], lines: ['your work'],
  work: ['your work', { picks: [`paper:${path.join(root, 'cv.md')}`] }],
};
/** These ask Claude nothing, or only through one of the others, or read the web first, or nobody asked for them and nothing is lost without them (shortlist.test.mjs, read-jobs.test.mjs). */
const OTHERS = ['again', 'backup', 'contact', 'find', 'first', 'gmail', 'links', 'look', 'mail', 'morning', 'outcome', 'read', 'reason', 'reread', 'restore', 'shortlist', 'weigh', 'wider'];

const PLAIN = /^[A-Z][^{}<>]+\.$/;
const TECHNICAL = /\b(?:undefined|null|NaN|JSON|exit code|stderr|E[A-Z]{4,}|TypeError|Error:|\w+\.m?js)\b/;

const itemOf = (kind) => listWork(root).find((item) => item.kind === kind && item.subject === ASKS[kind][0]);
/** This work through the queue, as the worker does it. What waits is there already. */
async function run(...kinds) {
  for (const kind of kinds) if (itemOf(kind)?.status !== 'waiting') addWork({ kind, subject: ASKS[kind][0], input: ASKS[kind][1] ?? null }, root);
  await runQueue(doWork, root, { idleMs: 1 });
  for (const { kind, error } of listWork(root)) if (error) assert.ok(PLAIN.test(error) && !TECHNICAL.test(error), `${kind} says: ${error}`);
  return itemOf(kinds[0]);
}

/** The waits between two tries are a hundred times shorter. */
function quick(t) {
  const real = globalThis.setTimeout;
  t.mock.method(globalThis, 'setTimeout', (fn, ms, ...args) => real(fn, ms >= 1_000 && ms <= 60_000 ? ms / 100 : ms, ...args));
  t.mock.method(console, 'error', () => {});
}

test('every kind of work waits for an account that is used up, goes on by itself, and says once that Claude refused', async (t) => {
  quick(t);
  const claude = standIn(t);
  assert.deepEqual([...Object.keys(ASKS), ...OTHERS].sort(), [...can].sort(), 'a new kind of work belongs in one of the two lists');
  saveKit('7', { offer: offer(5_200_000) }, root);
  saveKit(quill.n, { cv: { json: 'data/cv-approved.json', told: [] } }, root);
  await askInTalk([{ ask: 'How many people used it?' }], root);
  await answerQuestion(Object.entries(loadAsked(root)).find(([, { turn }]) => turn)[0], { value: 'typed', words: 'About 40 people.' }, root);
  const kinds = Object.keys(ASKS);
  const all = (key) => Object.fromEntries(kinds.map((kind) => [kind, itemOf(kind)[key]]));
  const same = (value) => Object.fromEntries(kinds.map((kind) => [kind, value]));
  claude.now('limit');
  await run(...kinds);
  assert.deepEqual([all('status'), all('error')], [same('waiting'), same('Your Claude plan is used up until 3:30 am.')]);
  claude.now('refuses');
  await run(...kinds);
  assert.deepEqual(all('error'), same("Claude's own safety checks stopped this one, and asking again will not change that."));
  assert.deepEqual([all('status'), all('final')], [same('failed'), same(true)]);
  assert.equal(claude.told().length, kinds.length + 3, 'each asked once, an offer and the courses ask for two things at the same time, and a job is studied without the search for its employer');
});

test('Claude signed out, busy or out of reach is waited for, and answers that cannot be used end it after a few tries', async (t) => {
  quick(t);
  const claude = standIn(t);
  const before = loadKit(quill.n, root);
  for (const [does, says] of [['signed out', 'Claude is signed out.'], ['busy', 'Claude is busy right now.'], ['offline', 'I cannot reach Claude. Check your internet connection.']]) {
    claude.now(does);
    assert.deepEqual([(await run('letter')).status, itemOf('letter').error], ['waiting', says]);
  }
  for (const [does, says] of [['made up', /^I tried \d times and each draft failed one of my own checks/], ['broken', /^Claude stopped before it finished/], ['nothing', /^Claude stopped before it finished/]]) {
    claude.now(does);
    const { status, error, final } = await run('letter');
    assert.deepEqual([status, final], ['failed', undefined], does);
    assert.match(error, says);
    assert.ok(claude.told().length <= 4);
  }
  assert.deepEqual(loadKit(quill.n, root), before, 'the letter they have stays');
});

test('what goes on when one model is used up does not begin with that model', async (t) => {
  quick(t);
  for (const kind of Object.keys(ASKS)) {
    const claude = standIn(t); // a new one each time: the second of two calls at once can still come after its work has failed
    addWork({ kind, subject: ASKS[kind][0], input: kind === 'people' ? null : ASKS[kind][1] ?? null }, root); // people: a look for them, and not only a message to one
    await runQueue(doWork, root, { idleMs: 1 });
    // An offer and the courses ask for two things at the same time: the second one belongs to this round, also when it comes late.
    for (let waits = 0; waits < 1_000 && claude.told().length < (/^(offer|skills)$/.test(kind) ? 2 : 1); waits += 1) await new Promise((go) => setTimeout(go, 20));
    const [first] = claude.told();
    for (const [model, goesOn] of Object.entries(WITHOUT)) if (goesOn.test(kind)) assert.ok(!first.model.includes(model.toLowerCase()), `${kind} begins with ${first.model}`);
  }
});

test('a job is studied from its post when the search for its employer is refused', async (t) => {
  quick(t);
  const claude = standIn(t);
  rmSync(path.join(root, 'data/research'), { recursive: true, force: true });
  const { evaluation } = quill;
  const nothingFrom = { quote: null, permission_quote: null, countries: [], permission: null };
  claude.now(['refuses', 'answers'], [null, { ...evaluation, needs: [], dealbreakers: [], where: nothingFrom, fit_why: { work: 'w', skills: 's', level: 'l', place: 'p', company: 'I could not look them up.' }, pay: { stated: null, market: 'None.', found: null, more: null }, closes_on: null, try_first: null }]);
  const { status, error } = await run('evaluate');
  assert.deepEqual([status, error ?? null], ['done', null]);
  const told = claude.told();
  assert.deepEqual(told.map(({ web }) => web), [true, false]);
  assert.match(told[1].prompt, /search for this employer did not work/);
  assert.equal(loadKit(quill.n, root).evaluation.fit_why.company, 'I could not look them up.');
  assert.deepEqual(loadKit(quill.n, root).research, quill.research, 'what I found before stays');
});

test('what was finished before Claude stopped is not asked for again', async (t) => {
  quick(t);
  const claude = standIn(t);
  const found = { what_they_do: [{ fact: 'A made-up company.', source: 'https://example.com', figures: [] }], legal_name: [], stage: [], india: [], ai_work: [], pay: [], interviews: [], good_signs: [], warnings: [], role_seen_elsewhere: [] };
  claude.now(['answers', 'limit'], [found]);
  assert.equal((await run('prepare')).status, 'waiting');
  assert.deepEqual(claude.told().map(({ web }) => web), [true, false], 'the company, then the job');
  claude.now('refuses');
  await run('prepare');
  assert.deepEqual(claude.told().map(({ web }) => web), [false], 'only the job');
  claude.now(['answers', 'limit'], [{ people: [] }]);
  addWork({ kind: 'people', subject: '2' }, root); // nobody new is found, so the message is for the one I know there
  for (const [does, calls] of [[null, [true, false]], ['refuses', [false]]]) {
    if (does) claude.now(does);
    await runQueue(doWork, root, { idleMs: 1 });
    assert.deepEqual(claude.told().map(({ web }) => web), calls, 'the search for people, then only the message');
  }
});

test('a CV that would get them called is not written again by itself, its doubts stay beside it, and the button still improves it', async (t) => {
  quick(t);
  const claude = standIn(t);
  const file = 'data/cv-approved.json';
  const review = { advance: 'yes', because: 'The scale fits.', doubts: [{ quote: null, doubt: 'The best line is buried.', fix: 'Put it first.', needs_fact: false }], first_question: 'How did you measure it?' };
  saveKit(quill.n, { cv: { json: file, html: file, pdf: file, told: [] }, letter: 'Hello' }, root);
  const subject = idOf('Quillstack');
  claude.now(['answers', 'limit'], [review]);
  await doWork({ kind: 'prepare', subject }, () => {});
  assert.equal(claude.told().length, 1, 'it was read, and no more');
  const { at, ...kept } = loadKit(quill.n, root).cv.review;
  assert.deepEqual(kept, review, 'nothing says that a new page is coming, or that there was one');
  claude.now('limit');
  await assert.rejects(doWork({ kind: 'cv', subject, input: { improve: true } }, () => {}));
  assert.match(claude.told()[0].prompt, /The best line is buried\. Put it first\./);
});

test('"Not for me" said while I write ends the work before the next part', async (t) => {
  quick(t);
  const claude = standIn(t);
  const [subject, report] = [idOf('Quillstack'), String(Number(quill.n))];
  const tracker = path.join(root, 'data', 'applications.md');
  const [rows, { cv, letter }] = [readFileSync(tracker, 'utf8'), loadKit(quill.n, root)];
  const say = () => writeWhole(tracker, rows.split('\n').map((row) => (row.includes('Quillstack') ? row.replace(/\| (?:Evaluated|Ready)[^|]*\|/, '| SKIP |') : row)).join('\n'));
  t.after(() => { writeWhole(tracker, rows); saveKit(quill.n, { cv, letter }, root); });
  saveKit(quill.n, { cv: null, letter: null }, root);
  const passed = { report, stopped: 'passed' };
  assert.deepEqual(await doWork({ kind: 'prepare', subject }, (step) => { if (step === 'Writing the CV') say(); }), passed);
  const before = claude.told();
  assert.ok(before.length && before.every(({ schema }) => !/"letter"/.test(schema)), 'the CV was asked for, and no letter after it');
  claude.now('refuses');
  assert.deepEqual(await doWork({ kind: 'prepare', subject }, () => {}), passed);
  assert.equal(claude.told().length, 0, 'and no CV either, once they have said so');
});

test('"Not for me" said while I read the finished CV ends it there: it is not written again, and I look for nobody to write to', async (t) => {
  quick(t);
  const claude = standIn(t);
  const { n, cv, letter } = allKits(root).find((kit) => kit.company === 'Orrery Science');
  const [subject, report, file] = [idOf('Orrery Science'), String(Number(n)), 'data/cv-approved.json'];
  const tracker = path.join(root, 'data', 'applications.md');
  const rows = readFileSync(tracker, 'utf8');
  t.after(() => { writeWhole(tracker, rows); saveKit(n, { cv, letter }, root); });
  const say = () => writeWhole(tracker, rows.split('\n').map((row) => (row.includes('Orrery Science') ? row.replace(/\| (?:Evaluated|Ready)[^|]*\|/, '| SKIP |') : row)).join('\n'));
  const lookedFor = () => listWork(root).some((item) => item.kind === 'people' && item.subject === report);
  for (const advance of ['no', 'yes']) {
    writeWhole(tracker, rows);
    saveKit(n, { cv: { json: file, html: file, pdf: file, told: [] }, letter: 'Hello' }, root);
    claude.now(['answers', 'refuses'], [{ advance, because: 'The best line is buried.', doubts: [{ quote: null, doubt: 'The best line is buried.', fix: 'Put it first.', needs_fact: false }], first_question: 'How did you measure it?' }]);
    assert.deepEqual(await doWork({ kind: 'prepare', subject }, (step) => { if (step === 'Reading your CV as the hiring manager') say(); }), { report, stopped: 'passed' });
    assert.deepEqual([claude.told().length, lookedFor()], [1, false], 'it was being read already, and that is all');
  }
  await doWork({ kind: 'people', subject: report, input: { auto: true } }, () => {});
  assert.equal(claude.told().length, 1, 'nor when that look was waiting for its turn');
});

test('one part that fails takes no finished part with it, and is all that another try asks for', async (t) => {
  quick(t);
  const claude = standIn(t);
  const [, input] = ASKS.offer;
  const read = { summary: 'They offer you a job.', clauses: [], promised: [], reply: 'Thank you.', settle: [], questions_for_them: [], lawyer_questions: [] };
  const parts = { currency: 'INR', total: null, lines: [], variable: null, once: [], stock: null, salaries_a_year: null, start_on: null, answer_by: null, notice: null, probation: null, place: null, bond: null };
  const offered = () => loadKit('7', root).offer;
  const before = offered()?.at;
  claude.now('fits', [read]);
  await assert.rejects(doWork({ kind: 'offer', subject: '7', input }, () => {}));
  assert.equal(offered()?.at, before, 'half an offer is not shown');
  assert.match(claude.told().find(({ prompt }) => /<promised>/.test(prompt)).prompt, /<post>\n[^<]{40}/, 'the offer is held against all of the post they applied to');
  claude.now('fits', [parts]);
  await doWork({ kind: 'offer', subject: '7', input }, () => {}); // the look back at the interviews fails too
  assert.equal(claude.told().filter(({ prompt }) => /<offer>/.test(prompt)).length, 1, 'the half that was read is not asked for again');
  assert.deepEqual([offered().summary, loadKit('7', root).offer_halves], [read.summary, undefined]);

  // The page and the letter are there, and only the reading as the hiring manager fails.
  const file = 'data/cv-approved.json';
  saveKit(quill.n, { cv: { json: file, html: file, pdf: file, told: [] }, letter: 'Hello' }, root);
  claude.now('refuses');
  assert.deepEqual(await doWork({ kind: 'prepare', subject: idOf('Quillstack') }, () => {}), { report: String(Number(quill.n)) });
  claude.now('limit');
  await assert.rejects(doWork({ kind: 'prepare', subject: idOf('Quillstack') }, () => {}), 'Claude out of reach is waited for');
});

test('a worker that is killed in the middle is noticed, and the work goes on without anybody asking', { skip: process.platform === 'win32' }, async (t) => {
  const claude = standIn(t);
  const until = async (is) => { for (let i = 0; i < 400; i += 1) { if (is()) return; await new Promise((done) => { setTimeout(done, 25); }); } assert.fail(`it stays ${JSON.stringify(itemOf('research'))}`); };
  const worker = () => { const child = spawn(process.execPath, [fileURLToPath(new URL('../../agent/work.mjs', import.meta.url)), 'run'], { cwd: root, detached: true, stdio: 'ignore' }); const ended = new Promise((done) => { child.once('exit', done); }); t.after(() => { try { process.kill(-child.pid, 'SIGKILL'); } catch { /* it has ended */ } }); return { child, ended }; };
  claude.now('too slow');
  addWork({ kind: 'research', subject: 'Fernbank' }, root);
  const { child, ended } = worker();
  await until(() => claude.told().length === 1);
  process.kill(-child.pid, 'SIGKILL');
  await ended;
  assert.equal(itemOf('research').status, 'running', 'nobody has written down that it ended');
  claude.now('refuses');
  let next = null;
  await watchWork(root, { start: () => { next = worker(); }, everyMs: 60_000 })();
  await until(() => itemOf('research').status === 'failed');
  assert.deepEqual([itemOf('research').final, claude.told().length], [true, 1]);
  await next.ended;
});

test('for a post that names no employer I look nobody up, and what I ask Claude says so in a true sentence', async (t) => {
  quick(t);
  const claude = standIn(t);
  for (const { n, company } of loadApplications(root).filter((entry) => ['4', '7', '9', String(Number(quill.n))].includes(entry.n))) {
    if (loadKit(n, root)) saveKit(n, { company: '' }, root);
    for (const [file, was, is] of [['applications.md', `| ${company} |`, '| ? |'], ['job-reads.jsonl', `"company":"${company}"`, '"company":""']]) {
      const at = path.join(root, 'data', file);
      writeFileSync(at, readFileSync(at, 'utf8').replaceAll(was, is));
    }
  }
  saveKit(quill.n, { cv: { json: 'data/cv-approved.json', told: [] } }, root);
  const web = [];
  for (const kind of ['evaluate', 'cv', 'review', 'letter', 'message', 'reply', 'test', 'check', 'offer', 'pay', 'people', 'settle']) {
    claude.now('refuses');
    await doWork({ kind, subject: ASKS[kind][0], input: kind === 'people' ? { again: true } : ASKS[kind][1] ?? null }, () => {}).catch(() => {});
    const told = claude.told();
    if (told.some((call) => call.web)) web.push(kind);
    if (kind === 'people') assert.deepEqual(told, []);
    else assert.ok(told.length && told.every(({ prompt }) => prompt.includes('an employer that the post does not name')), `${kind}: ${told.map(({ prompt }) => prompt.slice(0, 300))}`);
  }
  assert.deepEqual(web, ['pay'], 'what such a job pays can be found without a name');
});

test('a job that Today put first and that my study then lowered is said, with the reason, and its question waits for no other', async (t) => {
  quick(t);
  const claude = standIn(t);
  const all = () => loadJobs(root, { years: 5 }).map((job) => ({ ...job, view: viewOf(job) }));
  const study = async (company) => {
    claude.now('answers', [
      { what_they_do: [{ fact: 'A made-up company.', source: 'https://example.com', figures: [] }], legal_name: [], stage: [], india: [], ai_work: [], pay: [], interviews: [], good_signs: [], warnings: [], role_seen_elsewhere: [] },
      { ...quill.evaluation, needs: [], dealbreakers: [], where: { quote: null, permission_quote: null, countries: [], permission: null }, fit: { work: 4, skills: 2, level: 2, place: 4, company: 3 }, fit_why: { work: 'w', skills: 'Your CV shows no Rust.', level: 'l', place: 'p', company: 'c' }, decision: 'Consider', verdict: 'It asks for a lot of Rust.', ask_you: `Have you written Rust for ${company}?`, pay: { stated: null, market: 'None.', found: null, more: null }, closes_on: null, try_first: null },
    ]);
    addWork({ kind: 'prepare', subject: idOf(company), label: `${company}: application`, input: { auto: true } }, root);
    await runQueue(doWork, root, { idleMs: 1 });
    const { result } = listWork(root).find((item) => item.kind === 'prepare' && item.subject === idOf(company));
    return [result, openQuestions({ applications: await applicationsNow(), jobs: all() }, root).find((q) => q.kind === 'study' && q.company === company)?.now];
  };
  const { next } = todayNow({ applications: [], jobs: all().filter(({ company }) => company === 'Mosslight') }, root, { visit: true });
  assert.equal(next.title, 'Mosslight looks right for you.');
  const [shown, asks] = await study('Mosslight');
  assert.match(shown.why ?? 'nothing said', /^Your CV shows no Rust\. I gave this 4\.0 when I had read only the post, and I give it [23]\.\d after I studied it\.$/);
  assert.deepEqual([shown.stopped, asks], [true, true]);
  const [other, later] = await study('Hollis Voice');
  assert.deepEqual([other.stopped, other.why, later], [true, undefined, false], 'one they have not seen on Today is no news');
});
