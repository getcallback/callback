/** Three weeks with Tara Quill, on the real code with a made-up clock and no Claude: what she sees each day, what I ask, how often she has to tap, and what I did alone. Read the days with `SHOW=1 node tests/agent/three-weeks.test.mjs`. */
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { mock, test } from 'node:test';
import { promisify } from 'node:util';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** Next Monday at seven. The clock only runs forward from the real one, so no lock looks older than it is. */
const start = new Date();
start.setDate(start.getDate() + ((8 - start.getDay()) % 7 || 7));
start.setHours(7, 0, 0, 0);
mock.timers.enable({ apis: ['Date'], now: start.getTime() });
const clock = (day, hour = 7) => { const at = start.getTime() + day * DAY + (hour - 7) * HOUR; mock.timers.setTime(at); process.env.FAKE_NOW = String(at); };
// The engine's own scripts run beside this one, and have to live on the same day.
process.env.NODE_OPTIONS = `--import=data:text/javascript,${encodeURIComponent('const Real=Date;const by=Number(process.env.FAKE_NOW)-Real.now();globalThis.Date=class extends Real{constructor(...a){a.length?super(...a):super(Real.now()+by)}static now(){return Real.now()+by}};')}`;
clock(0);

const root = mkdtempSync(path.join(tmpdir(), 'three-weeks-'));
process.env.CALLBACK_ROOT = root;
const { answersOf, evaluationOf, jobFrom, letterFor, makeDemo } = await import('../../agent/demo.mjs');
const { applicationsNow } = await import('../../agent/applications.mjs');
const { ownerKey, saveOwners } = await import('../../agent/boards.mjs');
const { keepEdit } = await import('../../agent/habits.mjs');
const { saveNote, savePost, saveRead } = await import('../../agent/job-reads.mjs');
const { loadJobs, viewOf } = await import('../../agent/jobs.mjs');
const { fromLastTime, loadKit, saveKit, whereFound } = await import('../../agent/kits.mjs');
const { writeMessage } = await import('../../agent/message.mjs');
const { morning } = await import('../../agent/morning.mjs');
const { fileOutcome } = await import('../../agent/outcome.mjs');
const { answerQuestion, told } = await import('../../agent/questions.mjs');
const { keepReply, readReply } = await import('../../agent/reply.mjs');
const { history } = await import('../../agent/person.mjs');
const { saveSettle } = await import('../../agent/settle.mjs');
const { sentTest } = await import('../../agent/test-task.mjs');
const { todayNow, visited } = await import('../../agent/today.mjs');
const { runQueue } = await import('../../agent/work.mjs');
const { inTheirWords, NO_REASON_YET } = await import('../../web/src/lib/you/start.mjs');
const INBOX = new URL('../../web/src/lib/core/inbox-skip.mjs', import.meta.url);
const { setInboxSkip } = existsSync(INBOX) ? await import(INBOX) : {};

const file = (...names) => path.join(root, ...names);
const today = () => new Date().toLocaleDateString('en-CA');
const run = promisify(execFile);
const setStatus = (n, state) => run(process.execPath, ['engine/set-status.mjs', '--report', n, state, '--json']);
const jobsNow = () => loadJobs(root, { years: 5 }).map((job) => ({ ...job, view: viewOf(job) }));

/** A post appears on a company's own page, the way the finder leaves it. The columns are the demo's. */
let made = 2000;
function post(company, title, over = {}) {
  const { city = null, days = null, missing = [], closes = null, fit = [4.5, 4.5, 4.5, 4.5, 4], view = 'own' } = over;
  const { post: words, theirs, ...job } = jobFrom([company, title, city, city ? (days === 5 ? 'office' : 'hybrid') : 'remote', days, 4, '₹50 to 60 lakh', 0, fit, `Build search that people at ${company} trust.`, 'Search is what you do best.', 'The team is small.', missing, {}], made += 1);
  job.read.closes_on = closes;
  saveRead({ ...job, at: new Date().toISOString() }, root);
  savePost(job.id, words, root);
  if (view === 'own') saveOwners({ [ownerKey(job.url, company)]: { linked: true, site: `${company.toLowerCase().replace(/\W+/g, '-')}.example.com`, at: job.at } }, root);
  const list = readFileSync(file('data/pipeline.md'), 'utf8');
  writeFileSync(file('data/pipeline.md'), list.replace('## Pending\n', `## Pending\n\n- [ ] ${job.url} | ${company} | ${title} | ${job.place} | posted: ${job.posted}`));
}
const close = (company) => { for (const job of jobsNow().filter((entry) => entry.company === company)) saveNote(job.id, { opened: new Date().toISOString(), state: 'closed', trust: { verdict: 'closed', reasons: ['The page says the job is filled.'] } }, root); };

/** What Claude would have written, in the shapes the real tasks save. */
const OPENING = 'I am writing to apply for this role. ';
let next = 100; // past the demo's own
function prepare(id) {
  const job = jobsNow().find((entry) => entry.ids.includes(id));
  const n = String(next += 1);
  const evaluation = evaluationOf(job);
  if (/Harbour/.test(job.company)) Object.assign(evaluation, { decision: 'Skip', score: 3.6, verdict: 'They let half the search team go last month.' });
  const answers = [...answersOf(job).filter((a) => !/sponsorship/.test(a.question)), ...(job.company === 'Fenwick Rail' ? [{ question: 'Have you worked in a regulated industry? Which one?', answer: '', needs_you: true, options: [] }] : [])];
  saveKit(n, { job_id: job.id, url: job.url, company: job.company, title: job.title, evaluation, letter: `${OPENING}${letterFor(job)}`, answers: fromLastTime(whereFound(answers, job)), cv: { pdf: 'output/x.pdf', asks: [], ...(job.company === 'Lantern Grid' && { new_wording: ['Set the on-call rules that two other teams now follow.'] }) } }, root);
  appendFileSync(file('data/applications.md'), `| ${n} | ${today()} | ${job.company} | ${job.title} | ${evaluation.score.toFixed(1)}/5 | Evaluated | ✅ | [${n.padStart(3, '0')}](../reports/${n.padStart(3, '0')}-x-${today()}.md) | ${job.read.top_reason} | [post](${job.url}) |\n`);
}
const alone = [];
async function worker(item) {
  alone.push({ prepare: `prepared ${item.label.split(':')[0]}`, message: `wrote the ${item.input?.purpose?.replace('_', '-')} to ${item.label.split(':')[0]}`, cv: `wrote ${item.label.split(':')[0]}'s CV again`, outcome: 'filed how it ended' }[item.kind] ?? item.label);
  if (item.kind === 'prepare') prepare(item.subject);
  if (item.kind === 'message') {
    const kit = loadKit(item.subject, root);
    const message = await writeMessage({ job: kit, answers: kit.answers, ...item.input, ask: async () => ({ subject: `${kit.title}`, body: `Hello,\n\nI am still keen on the work at ${kit.company}.\n\nTara` }) });
    saveKit(item.subject, { messages: [message, ...(kit.messages ?? [])] }, root);
  }
  if (item.kind === 'outcome') { const { row, status } = (await applicationsNow(root)).find((a) => a.n === item.subject); await fileOutcome(item.subject, { row, status }, root); }
}
// The morning starts it without waiting, and one that is still on its way out would turn the next one away.
let worked = Promise.resolve();
const work = () => (worked = worked.then(() => runQueue(worker, root, { idleMs: 1 })));

/** What the companies do, by day. Day 0 is a Monday, and Tara is away from day 11 to day 17. */
const WORLD = {
  0: () => { post('Alder Maps', 'Senior Search Engineer', { missing: ['Kubernetes'] }); post('Tin Whistle', 'AI Engineer', { city: 'Bengaluru', days: 5, missing: ['Kubernetes'] }); },
  1: () => { post('Harbour Desk', 'AI Engineer', {}); post('Copper Gate', 'ML Engineer', { city: 'Bengaluru', days: 5 }); },
  2: () => post('Fenwick Rail', 'Search Engineer', { closes: new Date(Date.now() + 4 * DAY).toLocaleDateString('en-CA') }),
  3: () => post('Grey Heron', 'AI Engineer, Claims', { city: 'Hyderabad', days: 5 }),
  4: () => post('Lantern Grid', 'Senior AI Engineer', {}),
  7: () => { post('Mill Lane', 'AI Engineer', { city: 'Bengaluru', days: 5 }); post('Sable Bank', 'Search Engineer', {}); },
  9: () => post('Quarry Bay', 'Machine Learning Engineer', { missing: ['Kubernetes'] }),
  12: () => post('Ivory Tide', 'AI Engineer', {}),
  14: () => close('Ivory Tide'),
  15: () => post('Oxbow Freight', 'Senior Search Engineer', {}),
  18: () => post('Plover Health', 'AI Engineer', {}),
};
const pay = { currency: 'INR', fixed: 5_800_000, variable: null, joining: null, benefits: null, equity: null };
const says = (kind, more = {}) => ({ kind, meaning: 'They want the next step.', quote: 'the next step', interview: null, test: null, hear_by: null, asks: [], answer: false, ...more });
/** What companies write to her: Saltmarsh, or the first one she has heard nothing from. She pastes it when she opens the app. */
const MAIL = {
  3: ['Saltmarsh', () => says('interview', { interview: { date: new Date(Date.now() + 4 * DAY).toLocaleDateString('en-CA'), time: '15:00', zone: null, minutes: 45, round: 'manager', with: [] } }), 'Interview'],
  8: [null, () => says('test', { test: { what: 'Build a small search box.', date: new Date(Date.now() + 3 * DAY).toLocaleDateString('en-CA'), time: '18:00', zone: null, hand_in: 'link' } }), 'Assessment'],
  10: ['Saltmarsh', () => says('rejection'), 'Rejected'],
  18: [null, () => says('offer'), 'Offer'],
};
const AWAY = [11, 17];

function print(d) {
  if (!process.env.SHOW) return;
  console.log(`\n=== ${new Date().toLocaleDateString('en-GB', { weekday: 'long' })}, day ${d.day + 1}${d.title ? '' : ' (away)'}   ${d.taps} taps`);
  if (d.did.length) console.log(`  I did alone: ${d.did.join('; ')}`);
  if (d.alert) console.log(`  Alert: ${d.alert}`);
  if (!d.title) return;
  if (d.away) console.log(`  ${d.away.title}\n${d.away.lines.map((line) => `    ${line}`).join('\n')}`);
  console.log(`  ${d.title}\n    ${d.why}${d.button ? `  [${d.button}]` : ''}`);
  for (const q of d.questions) console.log(`  ? ${q.what}\n    ${q.why}\n    [${q.choices.map((c) => c.say).join('] [')}]${q.words ? ` (${q.words.label})` : ''}  Without an answer: ${q.otherwise}`);
  if (d.waiting.length) console.log(`  Also: ${d.waiting.join(' ')}`);
  if (d.said.length) console.log(`  She: ${d.said.join('; ')}`);
}

test('three weeks: she decides what is hers, I do the rest, and most days need little or nothing', { timeout: 300_000 }, async () => {
  await makeDemo(root, { pdfs: false });
  // She said why she leaves in her first interview, so nobody asks her again.
  writeFileSync(file('modes/_profile.md'), readFileSync(file('modes/_profile.md'), 'utf8').replace(NO_REASON_YET, inTheirWords([{ words: 'I want to grow', on: today() }])));
  // She starts with two applications out and nothing else moving.
  const keep = /Saltmarsh|Kestrel Maps/;
  writeFileSync(file('data/applications.md'), readFileSync(file('data/applications.md'), 'utf8').split('\n').filter((line) => !/^\| \d/.test(line) || keep.test(line)).join('\n'));
  rmSync(file('data/assessments.tsv'), { force: true });
  // A handful of jobs to begin with. After that a few new ones a week, as it goes for one person.
  const stock = /Saltmarsh|Kestrel Maps|Quillstack|Lumen Labs|Mosslight|Stillwater|Nimbus|Hollis|Paperlantern/;
  for (const [name, isJob] of [['data/job-reads.jsonl', /^\{/], ['data/pipeline.md', /^- \[/]]) writeFileSync(file(name), readFileSync(file(name), 'utf8').split('\n').filter((line) => !isJob.test(line) || stock.test(line)).join('\n'));

  const [shown, days, alerts, seen] = [new Map(), [], [], new Set()];
  let edited = 0;
  for (let day = 0; day < 21; day += 1) {
    clock(day);
    alone.length = 0;
    const working = [];
    const result = await morning(root, { look: async () => { WORLD[day]?.(); return { closed: 0 }; }, start: () => working.push(work()), everyMs: 5, alert: async (text, place) => alerts.push([day, text, place]), ask: async ({ prompt }) => ({ habits: [{ seen: 'You cut the first sentence of three letters.', rule: 'Start a letter with the work, not with why they are writing.', examples: [1, 2, 3].map((edit) => ({ edit, before: OPENING.trim(), after: '' })) }].filter(() => prompt.includes(OPENING.trim())) }) });
    await Promise.all(working); // it is long done when she is back in the evening
    assert.deepEqual(result.problems, [], `day ${day}`);
    const did = [...alone];
    const away = day >= AWAY[0] && day <= AWAY[1];
    const alert = alerts.find(([at]) => at === day)?.[1];
    if (away) { days.push({ day, did, alert, taps: 0 }); print(days.at(-1)); continue; }

    clock(day, 19); // after work, when an interview that day is behind her
    const mail = MAIL[day];
    let taps = 0;
    const look = async (visit = false) => todayNow({ applications: await applicationsNow(root), jobs: jobsNow(), schedule: { installed: true, time: '07:00', last: result } }, root, { visit });
    const first = await look(true);
    visited(root, { onToday: true });
    const said = [];

    // Her questions first: one tap each, and one more where I need a few words.
    assert.ok(first.questions.length <= 3);
    const fresh = first.questions.filter((q) => !shown.has(q.id));
    assert.ok(fresh.filter((q) => ['skill', 'visa', 'client', 'rule', 'habit', 'ended'].includes(q.kind)).length <= 1, 'one new a day when nothing is pressing');
    for (const q of first.questions) {
      assert.ok(!seen.has(q.id), `${q.id} was answered already`);
      shown.set(q.id, { ...q, day: shown.get(q.id)?.day ?? day });
      if (q.kind === 'skill' && /kubernetes/i.test(q.what)) continue; // she leaves this one, and nothing waits for it
      const box = !q.choices.length || (q.kind === 'fact' && !/notice/.test(q.what));
      const [value, words] = box ? ['typed', q.words?.type === 'date' ? today() : 'Yes, insurance.'] : [q.kind === 'fact' ? '30 days' : q.choices[0].value, 'Two services at work.'];
      const { answer } = await answerQuestion(q.id, { value, words }, root);
      taps += box || q.choices[0]?.words ? 2 : 1;
      seen.add(q.id);
      said.push(`${q.what} → ${answer.say}`);
    }
    await work();

    // Then what is ready, at most three a day, and every message that is written.
    const office = new Set(jobsNow().filter((job) => job.read?.office_days === 5).map((job) => job.id));
    for (const a of (await applicationsNow(root)).filter((entry) => entry.stage === 'ready' && !entry.after && !entry.doubt && !entry.late).slice(0, 3)) {
      if (office.has(a.job_id)) { // five days in the office is not for her
        await setStatus(a.n, 'SKIP');
        said.push(`skipped ${a.company}`);
        taps += 2;
        continue;
      }
      const kit = loadKit(a.n, root);
      if (edited < 4) { const letter = kit.letter.replace(OPENING, ''); keepEdit({ key: `${a.n}:letter`, what: 'a letter', company: a.company, before: kit.letter, after: letter }, root); saveKit(a.n, { letter }, root); edited += 1; taps += 1; }
      assert.equal(a.next, a.write_first?.say ?? 'Check it and apply', `${a.company} has nothing left to fill in`);
      await setStatus(a.n, 'Applied');
      said.push(`applied to ${a.company}`);
      taps += 3; // open it, open the form, "I sent it in"
    }
    for (const a of (await applicationsNow(root)).filter((entry) => entry.due && entry.message.purpose !== 'reply')) {
      assert.ok(a.drafted, `the ${a.message.purpose} to ${a.company} was written before its day`);
      if (!existsSync(file('data/follow-ups.md'))) writeFileSync(file('data/follow-ups.md'), '| num | appNum | date | company | role | channel | contact | notes |\n|---|---|---|---|---|---|---|---|\n');
      const text = readFileSync(file('data/follow-ups.md'), 'utf8');
      const num = text.split('\n').filter((line) => /^\| \d/.test(line)).length + 1;
      writeFileSync(file('data/follow-ups.md'), text.replace(/(\|---\|\n(?:\| \d.*\n)*)/, `$1| ${num} | ${a.row} | ${today()} | ${a.company} | ${a.title} | Email |  | ${a.message.purpose === 'sooner' ? 'Asking them to answer faster' : ''} |\n`));
      said.push(`sent the ${a.message.purpose.replace('_', '-')} to ${a.company}`);
      taps += 3; // open it, open the mail, "I sent it"
    }
    if (mail) {
      const [company, made_, status] = mail;
      const a = (await applicationsNow(root)).filter((entry) => (company ? entry.company === company : entry.status === 'Applied' && Number(entry.n) > 100)).sort((x, y) => x.n - y.n)[0];
      const reply = await readReply({ company: a.company, title: a.title, status: a.status, received: 'Hello Tara, here is the next step.', ask: async () => made_() });
      saveKit(a.n, { replies: [reply] }, root);
      await keepReply(a.n, reply.at, {}, root);
      await setStatus(a.n, status);
      if (status === 'Offer') saveKit(a.n, { offer: { pay, promised: [] } }, root);
      said.push(`pasted what ${a.company} wrote (${status})`);
      taps += 3; // paste, "read it", "save it"
    }
    if (day === 10) { await sentTest((await applicationsNow(root)).find((a) => a.test)?.n, root); said.push('sent the test in'); taps += 1; }
    for (const job of jobsNow().filter((entry) => entry.view === 'best' && !entry.tracked && entry.read.office_days === 5)) {
      assert.ok((await setInboxSkip(file('data/pipeline.md'), job.listing, true)).ok);
      said.push(`passed on ${job.company}`);
      taps += 1;
    }
    await work();
    days.push({ day, did, alert, taps, title: first.next.title, why: first.next.why, button: first.next.button, questions: first.questions, waiting: first.waiting.map((s) => s.title), away: first.away, said });
    print(days.at(-1));
  }

  const asked = [...shown.values()];
  const visits = days.filter((d) => d.title);
  const { learned, answers, unanswered } = told(root);
  if (process.env.SHOW) {
    console.log(`\n${asked.length} questions in ${visits.length} visits (${Object.entries(Object.groupBy(asked, (q) => q.kind)).map(([kind, all]) => `${all.length} ${kind}`).join(', ')}), ${days.reduce((sum, d) => sum + d.taps, 0)} taps, ${visits.filter((d) => !d.taps).length} days with none, ${alerts.length} alerts. Learned ${learned.length}, told ${answers.length}, left ${unanswered.length}.`);
  }

  assert.equal(new Set(alerts.map(([day]) => day)).size, alerts.length, 'one alert a day at most');
  assert.equal(new Set(alerts.map(([, text]) => text)).size, alerts.length, 'and never the same one');
  const opens = (words) => alerts.find(([, text]) => text.startsWith(words))?.[2];
  assert.deepEqual([opens('Saltmarsh interviews you tomorrow'), opens('Saltmarsh interviews you today'), opens('One application is ready')], ['/interviews?application=4&round=manager', '/applications/4#next', '/'], 'an alert opens what it is about: a practice of the round they are invited to, then the interview, and otherwise Today');
  assert.ok(asked.length <= 13, `${asked.length} questions`);
  const back = days.find((d) => d.day === AWAY[1] + 1);
  assert.match(back.away.title, /^You were away for 8 days/);
  assert.ok(back.questions.length <= 3);
  assert.ok(learned.some((q) => q.kind === 'rule') && learned.some((q) => q.kind === 'habit'));
  assert.ok(visits.some((d) => d.title === 'Nothing needs you today.'), 'there are days off');
  assert.equal((await applicationsNow(root)).filter((a) => a.status === 'Applied' && !days.some((d) => d.said?.includes(`applied to ${a.company}`)) && a.company !== 'Kestrel Maps').length, 0, 'nothing went out that she did not send');

  // She signs. The search rests, whoever still waits for her hears it kindly, and I ask now and then what she finished.
  clock(21);
  const inDays = (days) => new Date(Date.now() + days * DAY).toLocaleDateString('en-CA');
  const list = await applicationsNow(root);
  const [{ n, company }, other] = [list.find((a) => a.status === 'Offer'), list.find((a) => a.status === 'Applied')];
  await setStatus(other.n, 'Interview');
  await setStatus(n, 'Hired');
  saveSettle(n, { start_on: inDays(90) }, root);
  const signedMorning = () => morning(root, { look: () => assert.fail('nobody looks for jobs now'), ask: () => assert.fail('and nothing is studied'), start: () => void work(), everyMs: 5, alert: async (text) => alerts.push([-1, text]) });
  const screen = async () => todayNow({ applications: await applicationsNow(root), jobs: jobsNow(), schedule: { installed: true, time: '07:00', last: null } }, root, { visit: true });
  assert.deepEqual((await signedMorning()).problems, []);
  const day1 = await screen();
  assert.deepEqual([day1.signed.company, day1.list, [day1.next, ...day1.waiting].filter((entry) => /^(ready|looked|late|job|follow-ups?|chase)$/.test(entry.kind))], [company, [], []]);
  assert.match(day1.next.title, /^(Next, r|R)esign from Kitebird Labs/, 'leaving well comes first');
  saveSettle(n, { start_on: inDays(40), resigned_on: today(), last_day: inDays(30) }, root);
  assert.match((await screen()).next.title, /^Your last day at Kitebird Labs is /);
  const others = day1.questions.find((q) => q.kind === 'others');
  assert.match(others.what, new RegExp(`Shall I write to .*${other.company}.* that you took another job`));
  await answerQuestion(others.id, { value: 'yes' }, root);
  await work();
  const told_ = (await applicationsNow(root)).find((a) => a.n === other.n);
  assert.deepEqual([told_.message.purpose, told_.drafted], ['withdraw', true]);
  assert.match((await screen()).waiting[0].title, /^Your note to .* is ready\.$/);
  for (const a of (await applicationsNow(root)).filter((entry) => entry.message?.purpose === 'withdraw')) await setStatus(a.n, 'Discarded');
  clock(21 + 35);
  assert.match((await screen()).next.title, new RegExp(`^You start at ${company} on `));
  clock(21 + 40 + 95);
  const later = await screen();
  assert.deepEqual([later.next.title, later.next.button, later.away], [`You are at ${company} now.`, null, null]);
  const won = later.questions.find((q) => q.kind === 'won');
  await answerQuestion(won.id, { value: 'typed', words: 'Cut search time from 900 to 300 ms.' }, root);
  assert.match(history(root), new RegExp(`At ${company}, noted on .*900 to 300 ms`), 'every letter and CV can use it');
  saveSettle(n, { looking: true }, root);
  assert.equal((await screen()).signed, null, 'and one tap starts it all again');
  rmSync(root, { recursive: true, force: true });
});
