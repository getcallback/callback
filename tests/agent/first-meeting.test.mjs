import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { loadYaml } from '../../engine/lib/yaml-document.mjs';
import { answersFor, WISHES, yearsWords } from '../../web/src/lib/you/start.mjs';
import { checkAnswer, checkIntro, checkQuestions, choose, copy, doctorateIn, mayAskMore, namesTitle, take, withDay, yearsFrom } from '../../agent/first-ai.mjs';
import { bestEmployers } from '../../agent/employers.mjs';
import { ClaudeLimitError } from '../../agent/claude.mjs';
import { standIn } from './stand-in.mjs';
import { makeDemo } from '../../agent/demo.mjs';
import { carry, firstOf, firstReady, firstToTry, hearing, look, keepPasses, quickPortals, reasonsAgainst, saidSince, sayPost, toTry, unlike, viewLook, wantedFirst, widerPlaces } from '../../agent/first-look.mjs';
import { jobId, loadReads, saveRead } from '../../agent/job-reads.mjs';
import { changedBy } from '../../agent/read-jobs.mjs';
import { loadJobs } from '../../agent/jobs.mjs';
import { saveKit, writeWhole } from '../../agent/kits.mjs';
import { begin, change, dateJob, factsOf, liveAsTold, loadMeeting, lookFor, planDue, resumeMeeting, roomFor, saveAnswer, sayLine, settle, stopped, viewMeeting, wantOf, wishOf, writeCv } from '../../agent/first-meeting.mjs';
import { earnsNow, noticeWords, privatePay, PROFILE_SECTIONS, profileSections, whyLooking, yearsWorked } from '../../agent/person.mjs';
import { passedBecause } from '../../agent/corrections.mjs';
import { answerQuestion, openQuestions, takeBack, told } from '../../agent/questions.mjs';
import { permitToAsk } from '../../agent/sponsor.mjs';
import { viewTalk } from '../../agent/talk.mjs';
import { wishes } from '../../agent/told.mjs';
import { addWork, listWork, runQueue, workId } from '../../agent/work.mjs';
import { detectColumns, NEW_TRACKER_CONTENT } from '../../engine/tracker-parse.mjs';

const PAY = new URL('../../web/src/lib/you/start.mjs', import.meta.url);
const { readPay } = existsSync(PAY) ? await import(PAY.href) : {};

// Nothing here may reach the real Claude. A test that asks it puts a stand-in in PATH first (stand-in.mjs), because the real one is also looked for where it is installed.
process.env.PATH = '';

const CV = '# CV -- Ira Sample\n\n**Location:** Pune, India\n**Email:** ira@example.com\n\n## Work Experience\n\n### Mock Metals -- Pune\n\n**ML Engineer**\nJan 2022 - Present\n\n- Cut scrap by 12%\n';
const intro = {
  text: 'Ira builds models for factories. They cut scrap by 12%.', proof: 'They cut scrap by 12%.', unsure: [], tracks: ['ai'], own: null, country: 'India', city: 'Pune', cities: ['Pune', 'Bengaluru'], years: 4, jobs: [], employer: 'Mock Metals', pay: [3_000_000, 4_000_000],
  questions: [{ kind: 'more', name: 'More of', ask: 'What do you want more of?', why: 'I look for it.', options: ['More ownership', 'Research'] }, { kind: 'proof', name: 'The scrap result', ask: 'What was that worth in a year?', about: 'Cut scrap by 12%', why: 'It makes the line stronger.', options: [] }],
};
const bestNames = new Set(bestEmployers({ country: 'India', remote: true }).map(({ name }) => name));
const NOTHING = { work: [], titles: [], own: null, remote: null, remote_from: [], places: [], office_days: null, country: null, goal: null, floor: null, current: null, rules: [], avoid: [], notice: null, start: null, permit_ends: null, note: '', follow_up: null };

async function meeting(t, changes = {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'first-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  await change(() => ({ at: '2026-12-24T10:00:00Z', source: CV, words: 40, cv: { markdown: CV, check: [] }, intro, agreed: '2026-12-24T10:01:00Z', fixes: [], answers: {}, details: {}, done: null, first: null, working: {}, problems: {}, ...changes }), root);
  return root;
}
/** What Claude would have understood, put in the file as first-ai.mjs does. */
const understood = (root, id, read) => change((m) => ({ answers: { ...m.answers, [id]: { ...m.answers[id], read: { ...NOTHING, ...read } } } }), root);
const open = (root) => [...new Set(viewMeeting(root).questions.filter((q) => !q.answered).map((q) => (q.page?.id === 'next' ? 'next' : q.id)))];
/** The page of taps, with what they tapped on it. */
const next = (root, tapped = {}) => saveAnswer({ rows: viewMeeting(root).questions.filter((q) => q.page?.id === 'next' && !q.known).map(({ id }) => [id, tapped[id.replace('next:', '')]]).map(([id, given]) => ({ id, picked: Array.isArray(given) ? given : [], said: typeof given === 'string' ? given : '' })) }, root);

test('the introduction is shown when it is finished, and stays while I put in what they said', async (t) => {
  const root = await meeting(t, { agreed: null, working: { introduce: { pid: process.pid } } });
  assert.equal(viewMeeting(root).moment, 'reading', 'nobody is told I am putting something in before they have said anything');
  await change(() => ({ fixes: [{ words: 'I live in Pune.' }] }), root);
  assert.deepEqual([viewMeeting(root).moment, viewMeeting(root).reading], ['introduction', true]);
  await change(() => ({ fixes: [], working: {} }), root);
  assert.equal(viewMeeting(root).moment, 'introduction');
});

test('one page at a time, and closing the window loses nothing', async (t) => {
  const root = await meeting(t);
  assert.deepEqual(open(root), ['work', 'where', 'pay', 'lowest', 'never', 'start', 'next', 'own1'], 'and a meeting an older version began keeps its question');
  assert.equal(viewMeeting(root).moment, 'talk');
  assert.deepEqual(await saveAnswer({ id: 'work', picked: ['ai', 'backend'] }, root), []);
  assert.equal(lookFor(loadMeeting(root)), null, 'no search before the place is known');
  await saveAnswer({ id: 'where', skipped: true }, root);
  assert.ok(lookFor(loadMeeting(root)), 'a skipped place goes by the CV');
  assert.deepEqual(open(root), ['pay', 'lowest', 'never', 'start', 'next', 'own1']);
  assert.equal(viewMeeting(root).questions[1].words, 'Remote from India, or Pune');
  await saveAnswer({ id: 'never', skipped: true }, root);
  assert.equal(viewMeeting(root).questions.find((q) => q.id === 'never').words, 'Jobs at Mock Metals', 'nobody means to be sent to their own employer');
  await saveAnswer({ id: 'never', picked: [] }, root);
  assert.equal(viewMeeting(root).questions.find((q) => q.id === 'never').words, 'Nothing');
});

test('pay in Kenya is in shillings, two figures are both kept, and money I have no name for is never called dollars', async (t) => {
  const from = (country) => ({ intro: { ...intro, country, city: '', cities: [], pay: [4_200_000, 5_400_000, 7_200_000] } });
  const root = await meeting(t, from('Kenya'));
  const pay = () => viewMeeting(root).questions.find((q) => q.id === 'pay');
  assert.deepEqual(pay().options.map(({ name }) => name), ['KES 4,200,000', 'KES 5,400,000', 'KES 7,200,000']);
  const said = 'KES 5.5 million a year in Kenya, or 45k dollars for remote abroad';
  await saveAnswer({ id: 'pay', said }, root);
  await understood(root, 'pay', { goal: 'KES 5.5 million a year' });
  assert.equal(pay().words, `KES 5,500,000. You said: “${said}”`);
  await saveAnswer({ id: 'lowest', said: '350k KES a month' }, root);
  assert.equal(factsOf(loadMeeting(root)).floor, 'KES 350,000 a month');
  const least = 'KES 5 million, but I would take less for a job near my parents';
  await saveAnswer({ id: 'lowest', said: least }, root);
  await understood(root, 'lowest', { floor: 'KES 5 million' });
  assert.equal(viewMeeting(root).questions.find((q) => q.id === 'lowest').words, `KES 5,000,000. You said: “${least}”`, 'they see that I use the figure alone');
  await saveAnswer({ id: 'pay', said: 'My friend at a bank gets KES 4 million, what is normal?' }, root);
  await understood(root, 'pay', {});
  assert.equal(factsOf(loadMeeting(root)).payWords, '', 'the pay of a friend is not their goal');
  const payIn = async (country) => viewMeeting(await meeting(t, from(country))).questions.find((q) => q.id === 'pay').options.map(({ name }) => name);
  assert.deepEqual(await payIn('Kazakhstan'), ['₸4 200 000', '₸5 400 000', '₸7 200 000'].map((words) => words.replaceAll(' ', '\u00a0')));
  assert.deepEqual(await payIn('Mongolia'), []);
});

test('an answer from another window is not written over until they have seen it', async (t) => {
  const root = await meeting(t);
  const now = () => viewMeeting(root).questions[0];
  const from = now().at;
  await saveAnswer({ id: 'work', picked: ['ai'], from }, root);
  await assert.rejects(saveAnswer({ id: 'work', picked: ['backend'], from }, root), /somewhere else too: “.*AI.*”/);
  assert.deepEqual(now().picked, ['ai']);
  await saveAnswer({ id: 'work', picked: ['ai'], from }, root); // the same answer twice is no change
  await saveAnswer({ id: 'work', picked: ['backend'] }, root);
  assert.deepEqual(now().picked, ['backend']);
});

test('what they put right goes into the CV every other CV is made from', async (t) => {
  const asked = [];
  const ask = async (input) => { asked.push(input); const markdown = input.prompt.match(/<cv>\n([\s\S]*?)\n<\/cv>/)[1].replace('Pune, India', 'Bengaluru, India').replace('ira@example.com', 'ira@example.com\n**Phone:** 98450 12345'); assert.equal(input.check({ markdown }), null, 'a number they typed is theirs'); return { markdown, check: [] }; };
  const root = await meeting(t, { cv: { markdown: CV.replace('Cut scrap', 'Led the work that cut scrap'), check: [] }, fixes: [{ words: 'I am in Bengaluru now, and my phone is 98450 12345' }] });
  await copy(root, ask);
  const { cv } = loadMeeting(root);
  assert.match(cv.markdown, /Bengaluru, India[\s\S]*98450 12345[\s\S]*Led the work that cut scrap/, 'and a change they made by hand stays');
  assert.deepEqual(cv.check, [], 'the line they corrected is not one my copy lost');
  await change((m) => ({ fixes: [...m.fixes, { words: 'Physics', asked: ['What did you study?'] }] }), root);
  await copy(root, ask);
  assert.match(asked[1].prompt, /<their_words>\nYou asked: What did you study\?\nThey said: Physics\n<\/their_words>/, 'a correction is made once, so it cannot undo a later change');
});

test('somebody with no CV is asked once for what every CV has: the school, and the small things they made', async (t) => {
  const asked = async (markdown, over = {}) => { const root = await meeting(t, { cv: null, file: 'what you told me', source: markdown, ...over }); await copy(root, async () => ({ markdown, check: [] })); return loadMeeting(root).cv.check; };
  const [school, made] = await asked(CV);
  assert.match(school, /what is the degree called, and from when to when/);
  assert.match(made, /small things count/);
  assert.deepEqual(await asked(`${CV}\n## Projects\n\n- **Kite** -- Checks the wind\n\n## Education\n\n- BSc in Physics, Example College (2026)\n`), []);
  assert.match((await asked(CV.replace('Jan 2022 - Present', '3 months')))[0], /From when to when were you at “Mock Metals”/, 'three months say nothing about when');
  assert.deepEqual(await asked(CV, { file: 'cv.pdf' }), [], 'a CV of theirs has what they want on it');
  assert.deepEqual(await asked(CV, { fixes: [{ words: 'I did not study.' }] }), [], 'they have been asked');
});

test('nobody goes on with a CV that lacks what they corrected without knowing it, and nobody is stuck there', async (t) => {
  const corrected = async (problem) => {
    const root = await meeting(t, { fixes: [{ words: 'I started in 2019, and it was 21%.' }], problems: { copy: problem } });
    for (const [id, value] of [['work', 'ai'], ['where', 'remote']]) await saveAnswer({ id, picked: [value] }, root);
    return root;
  };
  const cv = (root) => readFileSync(path.join(root, 'cv.md'), 'utf8');
  const go = (root, without) => settle({ start: () => {}, without }, root);
  const refused = { limit: false, final: true, message: 'I stopped.' };

  const waits = await corrected({ limit: true, message: 'Claude is away.', at: new Date().toISOString() });
  assert.deepEqual([viewMeeting(waits).behind, stopped(loadMeeting(waits))], [{ working: false, problem: loadMeeting(waits).problems.copy }, ['copy']]);
  await assert.rejects(go(waits), /have not put what you corrected/);
  await writeCv(CV.replace('Cut scrap', 'Led the work that cut scrap'), waits);
  await copy(waits, async ({ prompt }) => ({ markdown: prompt.match(/<cv>\n([\s\S]*?)\n<\/cv>/)[1].replace('12%', '21%'), check: [] }));
  assert.equal(viewMeeting(waits).behind, null);
  await go(waits);
  assert.match(cv(waits), /Led the work that cut scrap by 21%/, 'Claude came back');

  const byHand = await corrected(refused);
  await writeCv(CV.replace('12%', '21%'), byHand);
  await copy(byHand, () => assert.fail('a new copy would undo what they wrote'));
  assert.deepEqual([viewMeeting(byHand).behind, viewMeeting(byHand).problem], [null, null]);
  await go(byHand);
  assert.match(cv(byHand), /scrap by 21%/);

  const without = await corrected(refused);
  await assert.rejects(go(without), /have not put what you corrected/);
  await go(without, true);
  assert.match(cv(without), /scrap by 12%/, 'their own choice');
});

test('a new CV takes over from the one I was still reading', { skip: process.platform === 'win32' }, async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'first-'));
  const steps = [];
  const running = (pid) => { try { return process.kill(pid, 0); } catch { return false; } };
  const until = async (done) => { for (let i = 0; !done(); i += 1) { assert.ok(i < 1200, 'it took too long'); await new Promise((r) => { setTimeout(r, 50); }); } };
  t.after(() => { for (const pid of steps) if (running(pid)) process.kill(-pid); rmSync(root, { recursive: true, force: true }); process.env.PATH = ''; });
  mkdirSync(path.join(root, 'data'));
  // A stand-in for Claude: it copies the old CV out once the new one is there, has nothing to say about it, and reads the new one for ever.
  const cvOf = (name) => `${name}\nPune, India\n\nMock Metals, ML Engineer, Jan 2022 to now\n- Cut scrap by 12%\n`;
  writeFileSync(path.join(root, 'copy.json'), JSON.stringify({ is_error: false, structured_output: { markdown: `# CV -- ${cvOf('Old Sample')}`, check: [] }, usage: {} }));
  writeFileSync(path.join(root, 'claude'), `#!/bin/sh
cd '${root}'
if ! grep -q 'Old Sample'; then sleep 300; exit 1; fi
touch asked
while [ ! -e new ]; do sleep 0.05; done
case "$*" in *markdown*) cat copy.json;; *) echo 'You have hit your usage limit. Resets 3pm'; exit 1;; esac
`, { mode: 0o755 });
  process.env.PATH = `${root}:/usr/bin:/bin`;
  const give = async (name) => {
    await begin({ text: cvOf(name) }, root);
    steps.push(Object.values(loadMeeting(root).working)[0].pid);
  };
  await give('Old Sample');
  await until(() => existsSync(path.join(root, 'asked')));
  await give('New Sample');
  writeFileSync(path.join(root, 'new'), '');
  await until(() => !running(steps[0]));
  assert.deepEqual([viewMeeting(root).reading, viewMeeting(root).problem, loadMeeting(root).cv], [true, null, null]);
});

test('another CV in place of the first one keeps what they told me themselves', async (t) => {
  const root = await meeting(t, { fixes: [{ words: 'It was 14%.' }], details: { contact: { phone: '98450 12345' }, years: 5 } });
  await saveAnswer({ id: 'work', picked: ['ai'] }, root);
  await saveAnswer({ id: 'where', picked: [], said: 'Pune, two days a week' }, root);
  await saveAnswer({ id: 'own1', picked: ['Research'] }, root);
  await saveAnswer({ id: 'lowest', said: '30 LPA' }, root);
  await saveAnswer({ id: 'start', picked: ['left'] }, root);
  const started = [];
  await begin({ text: CV.replace('12%', '14%'), file: 'new.pdf' }, root, (names) => { started.push(...names); });
  assert.deepEqual(started, ['copy', 'introduce', 'answer:where'], 'words I had not understood yet are read again, beside the new CV');
  const { answers, details, fixes, cv } = loadMeeting(root);
  assert.deepEqual([Object.keys(answers), details.years, fixes, cv], [['work', 'where', 'lowest'], 5, [{ words: 'It was 14%.', earlier: true }], null], 'only the question the old CV raised is gone, and that they left the company it named: a newer CV can name another one');
  let prompt;
  await copy(root, async (input) => { prompt = input.prompt; return { markdown: CV.replace('12%', '14%'), check: [] }; });
  assert.match(prompt, /<their_words>\nAbout the CV they gave before this one: It was 14%\.\n<\/their_words>/, 'what they put right goes into the new copy too');
  assert.deepEqual([loadMeeting(root).cv.fixed, loadMeeting(root).cv.check], [1, []]);
  await change(() => ({ cv: { markdown: CV, check: [] }, intro, agreed: '2026-12-24T10:05:00Z' }), root);
  assert.deepEqual(open(root), ['pay', 'never', 'start', 'next', 'own1']);
});

test('a job without dates is asked about before I look, because no CV can be written without them', async (t) => {
  const root = await meeting(t, { cv: { markdown: CV.replace('Jan 2022 - Present\n', ''), check: [] } });
  for (const [id, value] of [['work', 'ai'], ['where', 'remote']]) await saveAnswer({ id, picked: [value] }, root);
  assert.deepEqual([viewMeeting(root).missing, viewMeeting(root).jobs], [['dates-0'], [{ company: 'Mock Metals', role: 'ML Engineer', dates: '' }]]);
  await assert.rejects(settle({ start: () => {} }, root), /when you were at Mock Metals/);
  const job = { company: 'Mock Metals', role: 'ML Engineer' };
  await assert.rejects(dateJob(job, 'I do not remember', root), /cannot read dates/);
  await assert.rejects(dateJob(job, '31 Feb 2020 - 1 May 2022', root), /There is no 31 Feb 2020/);
  await dateJob(job, '2021 to now', root);
  await dateJob({ ...job, was: '2021 to now' }, '2022 to now', root);
  assert.deepEqual([viewMeeting(root).missing, viewMeeting(root).jobs[0].dates], [[], '2022 to now']);
  await assert.rejects(dateJob({ ...job, was: '2021 to now' }, '2020', root), /changed somewhere else/);
  await settle({ start: () => {} }, root);
  assert.match(readFileSync(path.join(root, 'cv.md'), 'utf8'), /\*\*ML Engineer\*\*\n2022 to now\n/);
});

test('a line that does not say what they did is asked about before the first CV, and only a press changes it', async (t) => {
  const root = await meeting(t);
  for (const [id, value] of [['work', 'ai'], ['where', 'remote']]) await saveAnswer({ id, picked: [value] }, root);
  assert.equal(viewMeeting(root).unsaid, null, 'nobody whose lines have verbs sees anything new');
  await writeCv(CV.replace('- Cut scrap by 12%\n', '- REST APIs that the presses use to report a fault\n- **Kafka consumers** in Kotlin for the scrap counts\n- Small command line tool in Go to replay events\n- Cut scrap by 12%\n'), root);
  const { what, lines } = viewMeeting(root).unsaid;
  assert.deepEqual([what, lines.map(({ quote }) => quote.split(' ').slice(0, 2).join(' '))], ['These 3 lines do not say what you did.', ['REST APIs', 'Kafka consumers', 'Small command']]);
  await sayLine({ id: lines[0].id, value: 'built' }, root);
  await sayLine({ id: lines[1].id, value: '', words: 'Wrote the consumers that count scrap' }, root);
  await sayLine({ id: lines[1].id, value: 'helped' }, root);
  assert.match(viewMeeting(root).cv.markdown, /- Built REST APIs that the presses use to report a fault\n- Helped build \*\*Kafka consumers\*\* in Kotlin for the scrap counts\n- Small command line/);
  assert.deepEqual(viewMeeting(root).unsaid.lines.map(({ answer }) => answer?.value ?? null), ['built', 'helped', null]);
  await sayLine({ id: lines[1].id }, root);
  assert.match(viewMeeting(root).cv.markdown, /\n- \*\*Kafka consumers\*\* in Kotlin/, 'taken back, it is as it was');
  await settle({ start: () => {} }, root);
  assert.match(readFileSync(path.join(root, 'cv.md'), 'utf8'), /- Built REST APIs that the presses/);
  const under = told(root);
  assert.deepEqual([under.answers.filter(({ kind }) => kind === 'unsaid').length, under.unanswered.filter(({ kind }) => kind === 'unsaid').length], [1, 2], 'asked once, and the rest waits under You');
  await takeBack(lines[0].id, root);
  assert.match(readFileSync(path.join(root, 'cv.md'), 'utf8'), /\n- REST APIs that the presses/);
  assert.match(viewMeeting(root).cv.markdown, /\n- REST APIs that the presses/, 'the page of the first job shows their CV as it is now');
});

test('what the first job does not need is left for later', async (t) => {
  const root = await meeting(t, { intro: { ...intro, questions: [{ kind: 'leaving', name: 'Why you would move', ask: 'What would make you move?', why: '', options: ['More ownership'] }, intro.questions[1]] } });
  assert.deepEqual(open(root), ['work', 'where', 'pay', 'lowest', 'never', 'start', 'next']);
});

const { questions: _, ...noQuestions } = intro;
const PLAN = { questions: [{ kind: 'drains', ask: 'Which part of your job do you never want again?', why: 'Then I leave it out.', options: ['Models for scrap', 'Work in a factory at Mock Metals'] }, { kind: 'more', ask: 'You built models and you built their pipelines. Which of them do you want more of?', why: 'Then I look for that.', options: ['The models', 'The pipelines'] }], limits: ['No jobs that are mostly night support', 'no six-day weeks'] };

test('the personal questions are chosen once the work and the place are known, come last, and hold nothing up', async (t) => {
  const root = await meeting(t, { intro: noQuestions });
  assert.deepEqual(await saveAnswer({ id: 'work', picked: ['ai'] }, root), []);
  assert.deepEqual(await saveAnswer({ id: 'where', picked: ['remote'] }, root), ['plan']);
  const started = [];
  const resumed = () => resumeMeeting(root, async (names) => { started.push(names); });
  await resumed();
  assert.deepEqual(started, [], 'two windows that see it at once start it once');
  await change((m) => ({ choosing: { ...m.choosing, at: '2026-12-24T10:00:00Z' } }), root);
  await Promise.all([resumed(), resumed()]);
  assert.deepEqual(started, [['plan']], 'also when the app closed before it began, and with another CV');
  await change(() => ({ working: { plan: { pid: process.pid } } }), root);
  assert.deepEqual([planDue(loadMeeting(root)), viewMeeting(root).planning], [false, true], 'not twice at a time');
  for (const id of ['pay', 'never', 'start']) await saveAnswer({ id, skipped: true }, root);
  await next(root);
  assert.equal(viewMeeting(root).moment, 'plan', 'they are done before I am');
  let given;
  await choose(root, async (input) => { given = input; return PLAN; });
  assert.match(given.prompt, /<cv>\n# CV -- Ira Sample[\s\S]*What work should I look for\? They answered: .*AI[\s\S]*Remote, from India[\s\S]*- No six-day weeks/);
  await change(() => ({ working: {} }), root);
  const now = viewMeeting(root);
  assert.deepEqual([now.moment, open(root), now.planning, now.questions.at(-1).many], ['talk', ['you:drains'], false, true], 'with a start to ask for there is room for one');
  const limits = now.questions.find((q) => q.id === 'never');
  assert.ok(limits.options.some(({ value }) => value === PLAN.limits[0]) && !limits.options.some(({ value }) => value === PLAN.limits[1]), 'a limit for this person stands with the usual ones, and none stands there twice');
  assert.deepEqual(factsOf(loadMeeting(root)).rules, [], 'nothing is a rule before they tick it');

  assert.deepEqual(await saveAnswer({ id: 'where', picked: ['city:Pune'] }, root), ['plan'], 'another place can need other questions');
  assert.deepEqual([open(root), viewMeeting(root).planning], [[], true], 'and those for the old place are not asked meanwhile');
  await change((m) => ({ plan: { ...m.plan, for: wishOf(m) } }), root);
  await saveAnswer({ id: 'never', picked: [PLAN.limits[0]] }, root);
  await saveAnswer({ id: 'you:drains', picked: ['Models for scrap'] }, root);
  assert.deepEqual(await saveAnswer({ id: 'where', picked: ['remote'] }, root), [], 'and once they have answered one, they stay');
  await choose(root, async () => ({ questions: [], limits: [] }));
  assert.equal(loadMeeting(root).plan.questions.length, 1);
  await change((m) => ({ plan: { questions: [], limits: [], for: wishOf(m) } }), root);
  assert.ok(viewMeeting(root).questions.find((q) => q.id === 'never').options.some(({ value }) => value === PLAN.limits[0]), 'a limit they ticked is there to take back, also when I would not offer it any more');
});

test('without Claude the talk ends without personal questions', async (t) => {
  const root = await meeting(t, { intro: noQuestions, working: { plan: { pid: process.pid } } });
  const claude = standIn(t, 'signed out'); // without PATH the real one is still found, in the folders it is installed in
  process.env.CALLBACK_ROOT = root;
  t.after(() => { delete process.env.CALLBACK_ROOT; });
  for (const [id, value] of [['work', 'ai'], ['where', 'remote']]) await saveAnswer({ id, picked: [value] }, root);
  await take('plan', root);
  assert.equal(claude.told().length, 1, 'and it was the stand-in that was asked');
  assert.ok(loadMeeting(root).problems.plan);
  assert.deepEqual([planDue(loadMeeting(root)), viewMeeting(root).planning], [false, false]);
  for (const id of ['pay', 'never', 'start']) await saveAnswer({ id, skipped: true }, root);
  await next(root);
  assert.equal(viewMeeting(root).moment, 'plan');
  await settle({ start: () => {} }, root);
  assert.doesNotMatch(readFileSync(path.join(root, 'modes', '_profile.md'), 'utf8'), /## (?:Level They Want|Company Size They Want|What They Would Trade|Companies They Want)/, 'what nobody said has no place in their notes');
});

test('one weak question does not cost the good one beside it', async (t) => {
  const root = await meeting(t, { intro: { ...noQuestions, notice: 60 } });
  await saveAnswer({ id: 'work', picked: ['ai'] }, root);
  await saveAnswer({ id: 'where', picked: ['remote'] }, root);
  const weak = { ...PLAN.questions[1], ask: 'What made you leave?' };
  await choose(root, async ({ check }) => {
    assert.match(check({ questions: [PLAN.questions[0], weak], limits: [] }, 0), /about leaving a job/, 'it is asked for again once');
    assert.match(check({ questions: [weak], limits: [] }, 1), /about leaving a job/, 'and again when no other holds up');
    assert.equal(check({ questions: [PLAN.questions[0], weak], limits: ['Gambling', PLAN.limits[0]] }, 1), null);
    return { questions: [PLAN.questions[0], weak], limits: ['Gambling', PLAN.limits[0]] };
  });
  const { questions, limits } = loadMeeting(root).plan;
  assert.deepEqual([questions.map(({ kind }) => kind), limits], [['drains'], [PLAN.limits[0]]]);
});

test('a personal question is held to what is known of them, and to what a good agent asks', () => {
  const [drains, more] = PLAN.questions;
  const wrong = (questions, limits = [], rest = {}) => checkQuestions({ questions, limits }, `${CV}\nBuilt pipelines and tools`, rest);
  assert.equal(wrong(PLAN.questions, [PLAN.limits[0]]), null);
  assert.match(wrong(PLAN.questions, [], { room: 1 }), /room for one question/);
  assert.match(wrong([more, { ...drains, kind: 'more' }]), /two questions of the kind "more"/);
  for (const ask of ['More people? Or more code?', 'Which of them do you want more of, and what would you build?', 'Do you want more of that and would you move for it?']) assert.match(wrong([{ ...more, ask }]), /is not one question/, ask);
  assert.equal(wrong([{ ...more, ask: 'Do you want more people around you, or would you rather build?' }]), null);
  assert.match(wrong([{ ...more, options: ['Yes', 'yes'] }]), /the same answer twice/);
  for (const part of [{ ask: 'You led 14 people. Do you want more of that?' }, { options: ['A team of 14', 'No team'] }]) assert.match(wrong([{ ...more, ...part }]), /14/);
  for (const option of ['₹40 lakh and no team', '30 less pay for full remote']) assert.match(wrong([{ ...more, options: [option, 'A team'] }]), /names a figure of pay/, option);
  for (const ask of ['Did you leave Mock Metals because of the hours?', 'Were you laid off?', 'What made you leave?']) assert.match(wrong([{ ...more, ask }]), /about leaving a job/, ask);
  const german = '# CV -- Jo\n\n## Berufserfahrung\n\n### Beispiel GmbH -- Berlin\n\n**Entwickler**\n2019 - heute\n\n- Zahlungsdienst in Java für Händler gebaut\n- Rufbereitschaft für das alte Buchungssystem\n';
  assert.equal(checkQuestions({ questions: [{ ...drains, options: ['On call for the old booking system', 'Payment services'] }], limits: [] }, german), null, 'the work on a CV in another language is named in English');
  assert.equal(wrong([{ ...more, why: 'Then I leave out the other one.' }]), null);
  assert.match(wrong([{ ...more, ask: 'Which of the two was the mistake?' }]), /judges them/);
  for (const option of ['Dashboards for a bank', 'Models at Orbit']) assert.match(wrong([{ ...drains, options: [option, 'Models for scrap'] }]), /is not on their CV/, option);
  assert.match(wrong([more], ['Only small teams']), /has to start with "No"/);
});

test('one page of taps for everybody: what they said already is not on it, and what they leave open is not kept', async (t) => {
  const root = await meeting(t, { intro: { ...noQuestions, jobs: [{ what: 'job', dates: 'Jan 2022 - Present' }] } });
  const row = (id) => viewMeeting(root).questions.find((q) => q.id === `next:${id}`);
  assert.deepEqual(['level', 'size', 'matters', 'companies'].map((id) => [row(id).page.title, row(id).suggested, row(id).answered]), Array(4).fill(['Your next job', [], false]), 'nothing is chosen for them');
  const [few, , many] = row('size').options.map(({ about }) => about);
  assert.match(few, /work is yours.*often lower.*can close/, 'what a size costs stands beside what it brings');
  assert.match(many, /often higher.*decided already.*smaller/);
  for (const [id, value] of [['work', 'ai'], ['where', 'remote']]) await saveAnswer({ id, picked: [value] }, root);
  await next(root, { level: ['A step up'], size: ['Up to 50 people', '50 to 1,000 people'], matters: ['Learning', 'The people', 'Pay'], companies: 'Zerodha. I would go there for 30.' });
  assert.equal(row('matters').words, 'Learning and the people', 'two at most');
  await settle({ start: () => {} }, root);
  const part = (heading) => readFileSync(path.join(root, 'modes', '_profile.md'), 'utf8').split(/^## /m).find((text) => text.startsWith(`${heading}\n`)) ?? '';
  assert.match(part('Level They Want'), /Asked "A step up, or the same level\?" Told on [\d-]+: "A step up"/);
  assert.match(part('Company Size They Want'), /"Up to 50 people, or 50 to 1,000 people"/);
  assert.match(part('What They Would Trade'), /"Learning and the people matter most\. For these I would take a little less of the others: pay, hours and family, the product or a safe job"/);
  assert.match(part('Companies They Want'), /Told on [\d-]+: "Zerodha\."/, 'and no pay, as everywhere');
  assert.match(wishes(root), /^- Zerodha$/m, 'whoever writes a letter reads what they want, and not my question or the day');

  const said = await meeting(t, { intro: noQuestions });
  await saveAnswer({ id: 'work', picked: ['ai'], said: 'staff engineer, at a startup' }, said);
  await understood(said, 'work', { titles: ['Staff Engineer'] });
  const known = viewMeeting(said).questions.filter((q) => q.page?.id === 'next' && q.known).map(({ id, words }) => [id, words]);
  assert.deepEqual(known, [['next:level', 'From the job titles you gave me'], ['next:size', 'From what you told me']]);
  const student = await meeting(t, { intro: { ...noQuestions, years: 0, employer: null } });
  assert.deepEqual(viewMeeting(student).questions.find((q) => q.id === 'next:level').options.map(({ name }) => name), ['A job', 'An internship that can become a job', 'Either']);
});

test('what they went past has one name on the last page, and what they answered with nothing is an answer', async (t) => {
  const root = await meeting(t, { intro: { ...noQuestions, questions: [{ kind: 'drains', ask: 'Which one do you want less of?', name: '', why: '', options: ['Night shifts', 'Old reports'] }] } });
  for (const [id, value] of [['work', 'ai'], ['where', 'remote']]) await saveAnswer({ id, picked: [value] }, root);
  await saveAnswer({ id: 'never', picked: [], said: '' }, root);
  for (const id of ['pay', 'start', 'next:level', 'own1']) await saveAnswer({ id, skipped: true }, root);
  const { questions } = viewMeeting(root);
  assert.deepEqual(['pay', 'start', 'next:level', 'own1', 'work', 'where', 'never'].map((id) => questions.find((q) => q.id === id)).map(({ open }) => open), [true, true, true, true, false, false, false]);
  assert.deepEqual([...new Set(questions.filter(({ open }) => open).map(({ words }) => words))], ['Left open']);
});

test('why they look is one more row of taps, goes where that is kept, and Today does not ask it again', async (t) => {
  const root = await meeting(t, { intro: noQuestions });
  const row = () => viewMeeting(root).questions.find((q) => q.id === 'next:leaving');
  assert.deepEqual([row().page.id, row().many, Boolean(row().box), row().suggested, row().optional], ['next', true, true, [], undefined], 'with nothing tapped Next says so, and Skip is the way past');
  for (const [id, value] of [['work', 'ai'], ['where', 'remote']]) await saveAnswer({ id, picked: [value] }, root);
  await saveAnswer({ rows: [{ id: 'next:leaving', picked: ['The pay', 'My job ended'], said: 'I get 14 lakh now. I want to build models again.' }] }, root);
  await settle({ start: () => {} }, root);
  const notes = profileSections(['Your Exit Narrative'], root);
  assert.match(notes, /Asked "What makes you look now\?" Said by them on [\d-]+: "The pay\. My job ended\. I want to build models again\."/, 'their words, and never a figure');
  assert.match(notes, /Never give pay as the reason\. Say no more about how or why their job ended than they did, and only when an employer asks\.$/m);
  assert.doesNotMatch(notes, /only looking/, 'and nothing about what they did not tap');
  assert.doesNotMatch(whyLooking(root), /14/);
  assert.match(loadYaml(readFileSync(path.join(root, 'config/profile.yml'), 'utf8')).narrative.exit_story, /^The pay\. My job ended/);
  const later = async (one) => { await change(() => ({ done: new Date(Date.now() - 30 * 864e5).toISOString() }), one); return openQuestions({ applications: [], jobs: [] }, one).some(({ id }) => id === 'why:leaving'); };
  const open = await meeting(t, { intro: noQuestions });
  for (const [id, value] of [['work', 'ai'], ['where', 'remote']]) await saveAnswer({ id, picked: [value] }, open);
  await settle({ start: () => {} }, open);
  assert.match(profileSections(['Your Exit Narrative'], open), /Not written yet\. Never invent a reason/);
  assert.deepEqual([await later(root), await later(open)], [false, true], 'and only when it was left open does Today ask it');
  const before = await meeting(t, { intro: { ...noQuestions, questions: [{ kind: 'leaving', ask: 'Why do you leave?', name: '' }] }, answers: { own1: { said: 'I want to grow.', picked: [], at: '2026-12-20T10:00:00Z', on: '2026-12-20' } } });
  assert.equal(viewMeeting(before).questions.find(({ id }) => id === 'next:leaving').known, true, 'nor do I, when they told an older version');
  const graduate = await meeting(t, { intro: { ...noQuestions, employer: null } });
  assert.ok(!viewMeeting(graduate).questions.some(({ id }) => id === 'next:leaving'), 'nobody leaves a job they never had');
});

test('somebody without a job is asked when they can start in one line of the page of taps, and not when their CV says it', async (t) => {
  const between = { ...noQuestions, employer: null, jobs: [{ what: 'job', dates: 'Jun 2021 - Nov 2024' }] };
  const root = await meeting(t, { intro: between });
  const row = () => viewMeeting(root).questions.find(({ id }) => id === 'start');
  assert.deepEqual([row().page.id, row().options.map(({ name }) => name), Boolean(row().box), row().optional], ['next', ['Now', 'In 1 month', 'In 3 months'], true, undefined]);
  const comesBack = (one) => viewMeeting(one).questions.find(({ id }) => id === 'next:leaving').options.some(({ value }) => value === 'I am coming back to work');
  assert.deepEqual([comesBack(root), comesBack(await meeting(t, { intro: noQuestions }))], [true, false], 'after years away none of the other reasons is true');
  assert.deepEqual(viewMeeting(root).questions.find(({ id }) => id === 'next:leaving').options.slice(0, 3).map(({ value }) => value), ['My job ended', 'I am coming back to work', 'I want to grow'], 'what is likely stands first, and nothing is ticked for them');
  assert.deepEqual([roomFor({ intro: between }), roomFor({ intro: { ...between, start: 'June 2027' } })], [2, 2], 'it takes no page');
  await saveAnswer({ rows: [{ id: 'next:level', picked: ['The same level'], said: '' }, { id: 'start', picked: ['0'], said: '' }] }, root);
  assert.deepEqual([factsOf(loadMeeting(root)).notice, row().words], [0, 'Now']);
  const why = (...picked) => saveAnswer({ rows: [{ id: 'next:leaving', picked, said: '' }] }, root);
  await change(() => ({ answers: {} }), root);
  await why('I want to grow');
  assert.deepEqual([factsOf(loadMeeting(root)).notice, row().known], [null, false]);
  await why('My job ended');
  assert.deepEqual([factsOf(loadMeeting(root)).notice, row().known, row().words], [0, true, 'Now'], 'a form that asks for their notice period gets an answer, and the last page shows it');
  await saveAnswer({ id: 'start', picked: ['90'] }, root);
  assert.equal(factsOf(loadMeeting(root)).notice, 90, 'what they say of it themselves comes first');
  await change(() => ({ answers: {}, intro: { ...between, start: '4 January 2027' } }), root);
  assert.deepEqual([row().known, row().words], [true, '4 January 2027']);
});

test('the day their CV names reaches the profile whole, and an answer about something else does not make it "now"', async (t) => {
  const january = `January ${new Date().getFullYear() + 1}`; // still to come, in any year
  const says = `${CV}\nOn a career break. Available from 4 ${january}.`;
  assert.deepEqual([withDay(january, says), withDay('June 2027', 'expected June 2027'), withDay('June 2027', '2019 - 2023 June 2027')], [`4 ${january}`, 'June 2027', 'June 2027']);
  const claude = standIn(t);
  const root = await meeting(t, { source: says, intro: null, agreed: null, cv: { markdown: says, check: [] } });
  Object.assign(process.env, { CALLBACK_ROOT: root });
  t.after(() => { delete process.env.CALLBACK_ROOT; });
  claude.now('fits', [{ ...intro, questions: undefined, years: undefined, abroad: null, permit: null, rights: [], notice: null, pay_in: 'India', start: january, employer: null, jobs: [] }]);
  await take('introduce', root);
  assert.equal(loadMeeting(root).intro?.start, `4 ${january}`);
  await change(() => ({ agreed: '2026-12-24T10:01:00Z' }), root);
  await saveAnswer({ id: 'work', picked: ['ai'], said: 'Models for factories.' }, root);
  claude.now('fits', [{ ...NOTHING, notice: 0 }]);
  await take('answer:work', root);
  assert.deepEqual([loadMeeting(root).answers.work.read?.notice, factsOf(loadMeeting(root)).start], [null, `4 ${january}`]);
  await saveAnswer({ id: 'work', picked: ['ai'], said: 'Models. I was laid off in May.' }, root);
  await take('answer:work', root);
  assert.equal(loadMeeting(root).answers.work.read?.notice, 0, 'and what they do say there counts');
});

test('how many personal questions there is room for is known from the CV, and a page I did not see coming takes the place of a question', async (t) => {
  const room = (more) => roomFor({ intro: { ...noQuestions, ...more } });
  assert.deepEqual([room({}), room({ notice: 60 }), room({ country: 'Germany' }), room({ country: 'Germany', notice: 60, permit: { right: 'free' } })], [1, 2, 1, 2]);
  const root = await meeting(t, { intro: { ...noQuestions, notice: 60 } });
  await saveAnswer({ id: 'work', picked: ['ai'] }, root);
  await saveAnswer({ id: 'where', picked: ['remote'], said: 'or Berlin' }, root);
  await change((m) => ({ plan: { ...PLAN, for: wishOf(m) } }), root);
  assert.deepEqual(open(root).filter((id) => /^(?:you|permit)/.test(id)), ['you:drains', 'you:more']);
  await understood(root, 'where', { cities: ['Berlin'], countries: ['Germany'] });
  assert.deepEqual(open(root).filter((id) => /^(?:you|permit)/.test(id)), ['permit:Germany', 'you:drains']);
  await saveAnswer({ id: 'permit:Germany', picked: ['need'] }, root);
  assert.ok(!open(root).includes('you:more'), 'and it stays that way');
  const abroad = await meeting(t, { intro: { ...noQuestions, country: 'Germany', city: 'Berlin', cities: ['Berlin'], notice: 60 } });
  const waiting = () => viewMeeting(abroad).pages.waiting;
  const before = waiting();
  await saveAnswer({ id: 'where', picked: ['city:Berlin'] }, abroad);
  assert.deepEqual([before, waiting(), open(abroad).includes('permit:Germany')], [2, 1, true], 'a page I see coming is counted before it is there');
});

test('an answer is kept only under the question they saw, and a whole page is kept or nothing of it', async (t) => {
  const root = await meeting(t, { intro: noQuestions, answers: { work: { picked: ['ai'], said: '', at: '', on: '' } } });
  await change((m) => ({ plan: { ...PLAN, for: wishOf(m) } }), root);
  const answer = { id: 'you:drains', picked: [], said: 'The night calls', from: null };
  await assert.rejects(saveAnswer({ ...answer, asked: 'Which of these did you like least?' }, root), (err) => /I changed this question/.test(err.message) && err.now === null);
  await assert.rejects(saveAnswer({ rows: [{ id: 'next:level', picked: ['A step up'], said: '' }, { ...answer, asked: 'Another one?' }] }, root), /I changed this question/);
  assert.deepEqual(Object.keys(loadMeeting(root).answers), ['work']);
  assert.deepEqual(await saveAnswer({ ...answer, asked: PLAN.questions[0].ask }, root), ['answer:you:drains']);
  await assert.rejects(saveAnswer({ id: 'you:more', said: 'x' }, root), (err) => err.now === null, 'one that is gone sends the page to look again');
});

test('a second question is asked only when the search would go wrong without it', () => {
  const read = (because, more = {}) => ({ ...NOTHING, follow_up: { because, ask: 'Which?', options: [] }, ...more });
  assert.deepEqual([['work', 'two_professions'], ['where', 'no_place'], ['where', 'part_time'], ['pay', 'asked_back'], ['never', 'unnamed_limit'], ['never', 'asked_back'], ['work', 'no_place'], ['work', 'unnamed_limit'], ['you:drains', 'asked_back']].map(([id, because]) => mayAskMore(id, read(because))), [true, true, true, true, true, false, false, false, false]);
  assert.deepEqual([mayAskMore('where', read('no_place', { remote: true })), mayAskMore('where', read('no_place', { places: [{ name: 'Goa' }] })), mayAskMore('work', NOTHING)], [false, false, false]);
});

test('of the jobs that are good enough, one they said yes to is made first', () => {
  const good = [{ ids: ['a'] }, { ids: ['b', 'b2'] }, { ids: ['c'] }];
  assert.deepEqual(wantedFirst(good, { posts: { b2: { want: true, ids: ['b2'] }, c: { want: false, ids: ['c'] }, d: undefined } }).map(({ ids }) => ids[0]), ['b', 'a', 'c']);
  assert.deepEqual(wantedFirst(good, {}), good);
});

test('when nothing fits where they want to work, the change that brings most jobs is offered with the number I counted, and none without one', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'wider-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const put = (name, text) => writeWhole(path.join(root, name), text);
  const profile = (words, city = 'Pune') => put('config/profile.yml', `location:\n  country: India\n  city: ${city}\ncompensation:\n  location_flexibility: ${JSON.stringify(words)}\n`);
  const search = (...places) => put('portals.yml', `title_filter:\n  positive: ["Backend Engineer"]\nlocation_filter:\n  allow: ${JSON.stringify(places)}\n`);
  const day = (ago) => new Date(Date.now() - ago * 86_400_000).toISOString().slice(0, 10);
  const passed = (rows) => put('data/scan-history.tsv', ['url\tfirst_seen\tportal\ttitle\tcompany\tstatus\tlocation', ...rows.map(([company, place, status = 'skipped_location', ago = 1], i) => [`https://jobs.example.com/${i}`, day(ago), 'x', 'Backend Engineer', company, status, place].join('\t'))].join('\n'));
  const waiting = (...rows) => put('data/pipeline.md', `## Pending\n\n${rows.map(([company, place], i) => `- [ ] https://boards.example.com/${i} | ${company} | Backend Engineer | ${place}`).join('\n')}\n`);
  put('cv.md', CV);
  profile('An office in Pune.');
  search('India', 'Pune');
  waiting(['Fernway', 'Pune, India'], ['Larkfield', 'Mumbai, India']);
  passed([]);
  assert.deepEqual(widerPlaces(root), { say: 'Look anywhere in India too', was: 'An office in Pune.', places: 'An office in Pune, or anywhere in India', jobs: 1 }, 'the one in Pune is no more than they have');

  passed([['Tidemill', 'Remote'], ['Tidemill', 'Worldwide'], ['Quillon', 'Worldwide'], ['Oakhurst', 'Anywhere'], ['Brackley', 'Remote, United States'], ['Old Mill', 'Worldwide', 'skipped_location', 40], ['Other Work', 'Worldwide', 'skipped_title']]);
  const remote = widerPlaces(root);
  assert.deepEqual([remote.say, remote.places, remote.jobs], ['Look at remote jobs too', 'An office in Pune, or remote from India', 3], 'each job once, none that is closed to them, old, or of other work');

  // They have said what they think of remote work, or have it already.
  profile('An office in Pune, not remote.');
  assert.equal(widerPlaces(root).say, 'Look anywhere in India too');
  profile('Remote from India', '');
  search('India', 'Worldwide', 'Global');
  assert.deepEqual([widerPlaces(root).say, widerPlaces(root).jobs], ['Look at offices in India too', 2]);

  profile('An office in Pune.');
  search('India', 'Pune');
  waiting();
  passed([]);
  assert.equal(widerPlaces(root), null, 'no number, no offer');
  rmSync(path.join(root, 'data'), { recursive: true });
  assert.equal(widerPlaces(root), null, 'nothing was searched yet');
  rmSync(path.join(root, 'portals.yml'));
  assert.equal(widerPlaces(root), null);
});

test('of two jobs about equally good, the first to be prepared is one whose form I can fill, and never a weaker one', () => {
  const job = (id, score, url, order = score) => ({ id, ids: [id], score, url, state: 'read', trust: { verdict: 'verified' }, quality: { order, aside: false, level: 0 } });
  const [workday, amazon] = ['https://kitebird.wd3.myworkdayjobs.com/jobs/1', 'https://www.amazon.jobs/en/jobs/1'];
  const open = 'https://job-boards.greenhouse.io/quillstack/jobs/1';
  const order = (jobs, meeting = {}) => firstToTry(jobs, meeting).map(({ id }) => id).join('');
  assert.deepEqual([order([job('a', 4.4, workday), job('b', 4.3, amazon), job('c', 4.1, open)]), order([job('a', 4.4, open), job('b', 4.4, workday)])], ['cab', 'ab']);
  assert.equal(order([job('a', 4.4, workday), job('b', 4, open, 4.4)]), 'ab', 'clearly weaker');
  assert.equal(order([job('a', 4.4, workday), job('b', 4.3, open, 3.8)]), 'ab', 'something speaks against it');
  assert.equal(order([job('a', 4.4, workday), job('b', 4.4, open)], { posts: { a: { want: true, ids: ['a'] } } }), 'ab', 'they asked for the other one');
});

test('the pay and the lowest are given on one page, and are kept together or not at all', async (t) => {
  const root = await meeting(t, { intro: noQuestions });
  const { within, why } = viewMeeting(root).questions.find((q) => q.id === 'lowest');
  assert.deepEqual([within, why], ['pay', 'I skip jobs that pay less. I never tell an employer.']);
  const both = (pay, lowest) => saveAnswer({ id: 'pay', ...pay, lowest }, root);
  await assert.rejects(both({ said: '40 LPA' }, { said: '45 LPA' }), /lowest you would take is more than the pay/);
  assert.deepEqual(loadMeeting(root).answers, {}, 'one of the two alone would be wrong');
  assert.deepEqual(await both({ picked: ['₹40 lakh fixed'] }, { picked: ['₹36 lakh fixed'] }), []);
  const facts = () => { const { goal, floor } = factsOf(loadMeeting(root)); return [goal, floor]; };
  assert.deepEqual(facts(), ['₹40 lakh fixed', '₹36 lakh fixed']);
  await saveAnswer({ id: 'pay', picked: ['₹50 lakh fixed'] }, root);
  assert.ok(viewMeeting(root).questions.find((q) => q.id === 'lowest').options.some(({ value }) => value === '₹36 lakh fixed'), 'with a higher pay the lowest they gave is still there to keep');
  await both({ picked: ['₹40 lakh fixed'], said: '55 LPA' }, { picked: ['₹36 lakh fixed'], said: '50 LPA' });
  assert.deepEqual(facts(), ['₹55 lakh', '₹50 lakh'], 'the figure they typed is the one they mean');
  await assert.rejects(both({ said: 'something fair' }, { said: '' }), /I need a figure/);
  await both({ said: '50 LPA' }, { picked: [], said: '' });
  assert.deepEqual([facts(), open(root).includes('lowest')], [['₹50 lakh', ''], false], 'going on without the second one is an answer to it');
  const alone = await meeting(t, { intro: noQuestions });
  await saveAnswer({ id: 'pay', said: '', lowest: { said: '30 LPA' } }, alone);
  assert.deepEqual([factsOf(loadMeeting(alone)).goal, factsOf(loadMeeting(alone)).floor], ['', '₹30 lakh'], 'the lowest is theirs to give alone');
});

test('what they want of the next job goes to its own part of their notes, without a pay, and can be changed under You', async (t) => {
  const kinds = [['level', 'Back to building'], ['size', 'Under 50 people'], ['drains', 'Night support'], ['trade', 'Less pay for full remote'], ['companies', 'Tools for engineers']];
  const root = await meeting(t, { intro: noQuestions, plan: { for: '[[["ai"],""],[["remote"],""]]', limits: [], questions: kinds.map(([kind, option]) => ({ kind, ask: `What about ${kind}?`, why: '', options: [option, 'No matter'] })) }, answers: { 'you:level': { picked: ['Back to building'], said: '', at: '', on: '2026-12-30' }, 'you:size': { picked: ['Under 50 people'], said: '', at: '', on: '2026-12-30' }, 'you:drains': { picked: ['Night support'], said: '', at: '', on: '2026-12-30' }, 'you:trade': { picked: [], said: '', at: '', on: '' }, 'you:companies': { picked: ['Tools for engineers'], said: '', at: '', on: '2026-12-30' } }, posts: { x: { want: true, words: 'AI Engineer at Kitebird Labs, startup, Remote', on: '2026-12-30' }, y: { want: false, words: 'Staff Engineer at Orrery', on: '2026-12-30', ids: ['y'], urls: [], company: 'Orrery' } } });
  for (const [id, value] of [['work', 'ai'], ['where', 'remote'], ...kinds.map(([kind, option]) => [`you:${kind}`, option])]) await saveAnswer({ id, picked: [value], ...(id === 'you:trade' && { said: 'I would go down to 38 LPA. Never for a longer commute.' }) }, root);
  await understood(root, 'you:trade', { floor: '38 LPA', note: 'Down to 38 LPA' });
  await settle({ start: () => {} }, root);
  const notes = () => readFileSync(path.join(root, 'modes', '_profile.md'), 'utf8');
  const part = (heading) => notes().split(/^## /m).find((text) => text.startsWith(`${heading}\n`)) ?? '';
  for (const [i, heading] of ['Level They Want', 'Company Size They Want', 'Work They Want Less Of', 'What They Would Trade', 'Companies They Want'].entries()) assert.ok(part(heading).includes(`Asked "What about ${kinds[i][0]}?"`) && part(heading).includes(kinds[i][1]), heading);
  assert.match(part('What They Would Trade'), /Never for a longer commute/);
  assert.doesNotMatch(part('Company Size They Want'), /Said by them on/, 'a company of 50 people that they want is no proof for a line on their CV');
  assert.doesNotMatch(notes(), /38 LPA/, 'the least they would take is for no reader of these notes');
  assert.match(part('Your Natural Level & Company-Stage Calibration'), /Real jobs they said yes to when we met: "AI Engineer at Kitebird Labs, startup, Remote" They have applied to none of them\./);
  assert.doesNotMatch(notes(), /Orrery/);
  await answerQuestion('met:what-about-level', { value: '', words: 'A first team of my own' }, root);
  assert.match(part('Level They Want'), /"A first team of my own"/);
  assert.doesNotMatch(notes(), /Back to building/);
});

test('a few real jobs on the last page differ in what they have not told me, and a no is kept as a pass with its reason', async (t) => {
  const root = await meeting(t, { intro: noQuestions });
  const dir = path.join(root, 'data', 'first-look');
  for (const [id, value] of [['work', 'ai'], ['where', 'remote']]) await saveAnswer({ id, picked: [value] }, root);
  assert.deepEqual(viewLook(root).posts, [], 'nothing found yet');
  await makeDemo(dir, { pdfs: false });
  writeFileSync(path.join(dir, 'progress.json'), JSON.stringify({ stage: 'read' }));
  const posts = () => viewLook(root).posts;
  assert.equal(posts().length, 5);
  assert.ok(posts().every(({ title, reasons, want }) => title && reasons.length >= 2 && reasons.length <= 3 && want === null));
  const [passed, liked] = posts();
  await sayPost({ id: liked.id, want: true }, root);
  await sayPost({ id: passed.id, want: false, why: passed.reasons[0] }, root);
  assert.deepEqual(posts().filter(({ want }) => want !== null).map(({ id, want, why }) => [id, want, why]), [[liked.id, true, ''], [passed.id, false, passed.reasons[0]]]);
  await sayPost({ id: liked.id, want: null }, root);
  assert.deepEqual([posts().length, posts().filter(({ want }) => want !== null).length], [5, 1], 'a second tap takes it back');
  await assert.rejects(sayPost({ id: 'gone', want: true }, root), /do not have that job any more/);

  const asks = () => posts().filter(({ want }) => want === null).map(({ about }) => Number(about.match(/(\d+)\+ years/)?.[1] ?? 0));
  assert.ok(Math.max(...asks()) > 3);
  await change(() => ({ details: { years: 2 } }), root);
  assert.ok(posts().length >= 3 && Math.max(...asks()) <= 3, `a job far above their years is not offered: ${asks()}`);

  carry(root);
  await keepPasses(root);
  const job = loadJobs(root).find(({ ids }) => ids.includes(passed.id));
  assert.equal(job.passed, true, 'no application is made for it');
  assert.ok(passedBecause(root).includes(`${passed.title} at ${passed.company}: ${passed.reasons[0]}`), 'and who reads the next post hears why');
});

test('of many jobs the ones least alike are shown, the better one first', () => {
  const job = (id, employer_type, title, city) => ({ id, title, city, read: { employer_type, workplace: city ? 'office' : 'remote' } });
  const facts = (told) => ({ years: 4, tracks: ['ai', 'data'], titles: [], own: null, from: [], cities: ['Pune', 'Berlin'], told: { size: [], companies: [], level: [], ...told } });
  const jobs = [job('a', 'startup', 'AI Engineer'), job('b', 'startup', 'AI Engineer'), job('c', 'startup', 'AI Engineer'), job('d', 'big_company', 'AI Engineer'), job('e', 'startup', 'Staff AI Engineer', 'Pune')];
  assert.deepEqual(unlike(jobs, facts({})).map(({ id }) => id).slice(0, 3), ['a', 'e', 'd']);
  assert.deepEqual(unlike(jobs, facts({ size: ['x'], level: ['x'] })).map(({ id }) => id).slice(0, 3), ['a', 'e', 'b'], 'what they have told me is no reason to show one more');
});

test('one tap never shuts out every product company, because that is most of them', () => {
  const reasons = (employer_type) => reasonsAgainst({ company: 'Alder', title: 'Backend Engineer', read: { employer_type, workplace: 'remote' } });
  assert.deepEqual([reasons('product_company'), reasons('startup')], [['Not this kind of work', 'Not this company'], ['No startups', 'Not this kind of work', 'Not this company']]);
  const level = (min_years) => reasonsAgainst({ company: 'Alder', title: 'SDE2', read: { employer_type: 'product_company', workplace: 'remote', min_years } }, 5)[0];
  assert.deepEqual([level(3), level(5), level(7)], ['Too junior for me', 'Not this kind of work', 'Too senior for me']);
});

test('a free answer fills every field it speaks of, and what it answered in passing is not asked again', async (t) => {
  const root = await meeting(t);
  await saveAnswer({ id: 'work', picked: ['ai'] }, root);
  assert.deepEqual(await saveAnswer({ id: 'where', said: 'remote, or Berlin if it is great, 35 lakh minimum' }, root), ['answer:where']);
  assert.equal(viewMeeting(root).questions[1].words, 'remote, or Berlin if it is great, 35 lakh minimum', 'their own words until I have read them');
  await understood(root, 'where', { remote: true, cities: ['Berlin'], floor: '35 lakh minimum' });
  const facts = factsOf(loadMeeting(root));
  assert.deepEqual([facts.remote, facts.cities, facts.floor], [true, ['Berlin'], '₹35 lakh']);
  for (const [picked, cities] of [[['remote', 'city:Pune'], ['Pune']], [[], ['Pune']]]) {
    const { remote, cities: places } = factsOf({ intro, answers: { where: { picked, said: 'an office, not remote', read: { ...NOTHING, remote: false, cities: [] }, at: '', on: '' } } });
    assert.deepEqual([remote, places], [false, cities], 'their words count more than a box I ticked');
  }
  assert.deepEqual(facts.place.map(({ words }) => words), ['remote, or Berlin if it is great'], 'the private figure stays out of the notes on places, and nothing else does');
  const where = () => viewMeeting(root).questions[1];
  assert.deepEqual(where().picked, ['remote', 'city:Berlin'], 'what I understood is ticked when they come back to it');
  assert.deepEqual(open(root), ['pay', 'never', 'start', 'next', 'own1']);
  const lowest = viewMeeting(root).questions.find((q) => q.id === 'lowest');
  assert.deepEqual([lowest.answered, lowest.words, lowest.said], [true, '₹35 lakh', '₹35 lakh'], 'the page they agree to shows it, and it can be changed there');
  await saveAnswer({ id: 'pay', said: '45L' }, root);
  assert.equal(factsOf(loadMeeting(root)).goal, '₹45 lakh', 'a plain figure needs no Claude');
  await saveAnswer({ id: 'where', picked: ['remote', 'city:Pune'], said: 'also Utrecht, not from home' }, root);
  assert.equal(where().words, 'Remote, from India, Pune, also Utrecht, not from home', 'the ticks and the words, until I have read them');
  await understood(root, 'where', { remote: false, cities: ['Utrecht', 'Netherlands'] });
  assert.deepEqual([where().picked, where().words], [['city:Pune', 'city:Utrecht', 'city:Netherlands'], 'Pune or Utrecht or the Netherlands']);
});

test('a work permit is asked for in every country they want, and never assumed', async (t) => {
  const root = await meeting(t);
  const row = (id) => viewMeeting(root).questions.find((q) => q.id === id);
  assert.equal(row('permit:India'), undefined, 'not before I know where they want to work');
  await saveAnswer({ id: 'work', picked: ['backend'], said: 'staff or principal, hands-on' }, root);
  await understood(root, 'work', { work: [], note: 'Staff or principal level, hands-on' });
  assert.equal(row('work').words, 'Backend. Staff or principal level, hands-on', 'the level they typed is on the page they agree to');
  await saveAnswer({ id: 'where', picked: ['remote'], said: 'or Berlin' }, root);
  await understood(root, 'where', { cities: ['Berlin'], countries: ['Germany'] });
  assert.deepEqual([row('permit:India').answered, row('permit:India').picked, row('permit:India').words], [true, ['free'], 'You can work in India for any employer.'], 'someone in India is not asked, and can change it');
  assert.deepEqual([row('permit:Germany').answered, row('permit:Germany').suggested], [false, []]);
  await saveAnswer({ id: 'permit:Germany', skipped: true }, root);
  assert.match(row('permit:Germany').words, /You have not told me/);
  assert.deepEqual(factsOf(loadMeeting(root)).permits, { India: 'free', Germany: null });
  await saveAnswer({ id: 'permit:Germany', picked: ['need'] }, root);
  assert.equal(row('permit:Germany').words, 'You need a work permit in Germany.');
});

test('the country the CV names as the goal comes first and brings its permit, and home stays there to pick', async (t) => {
  const quote = 'I want to move to Portugal';
  const abroad = { country: 'Portugal', cities: ['Lisbon', 'Porto'], quote };
  const root = await meeting(t, { source: `${CV}\n${quote}`, intro: { ...intro, abroad } });
  const where = () => viewMeeting(root).questions.find((q) => q.id === 'where');
  assert.deepEqual(where().options.map(({ name }) => name), ['Lisbon', 'Porto', 'Anywhere in Portugal', 'Remote, from Portugal', 'Remote, from India', 'Pune', 'Bengaluru', 'Anywhere in India']);
  assert.deepEqual([where().suggested, where().why.startsWith(`Your CV says “${quote}”`)], [['city:Portugal'], true]);
  await saveAnswer({ id: 'where', picked: ['city:Lisbon', 'city:Pune'] }, root);
  assert.deepEqual(factsOf(loadMeeting(root)).permits, { India: 'free', Portugal: null }, 'a tick has a country, too');
  assert.equal(where().options.filter(({ name }) => name === 'Lisbon').length, 1);
  await saveAnswer({ id: 'where', skipped: true }, root);
  assert.deepEqual(factsOf(loadMeeting(root)).cities, ['Portugal'], 'a skipped place goes by the CV');
  assert.match(checkIntro({ ...intro, abroad }, CV), /"I want to move to Portugal" is not in the CV/, 'and nothing is assumed');
});

test('remote from the country they want to move to is not remote from home, and pay there is in its money', async (t) => {
  const abroad = { country: 'Portugal', cities: ['Lisbon'], quote: 'I want to move to Portugal' };
  const root = await meeting(t, { intro: { ...intro, abroad, pay_in: 'Portugal', pay: [30_000, 40_000, 50_000] } });
  const row = (id) => viewMeeting(root).questions.find((q) => q.id === id);
  await saveAnswer({ id: 'work', picked: ['data'] }, root);
  const said = 'Lisbon, office or remote, but not from India';
  await saveAnswer({ id: 'where', picked: ['remote', 'city:Lisbon'], said }, root);
  const read = { ...NOTHING, remote: true, remote_from: ['Portugal'], places: [{ name: 'Lisbon', quote: 'Lisbon', country: 'Portugal' }] };
  assert.equal(checkAnswer(read, said, 'India'), null);
  assert.match(checkAnswer({ ...read, remote_from: ['Spain'] }, said, 'India'), /did not say that they would work from Spain/);
  await understood(root, 'where', { remote: true, remote_from: ['Portugal'], cities: ['Lisbon'], countries: ['Portugal'] });
  assert.deepEqual([row('where').words, row('where').picked], ['Remote from Portugal, or Lisbon', ['city:Lisbon', 'remote:Portugal']]);
  assert.deepEqual([row('permit:India'), row('permit:Portugal').answered], [undefined, false]);
  assert.deepEqual([row('pay').options.map(({ name }) => name), row('pay').hint], [['€30,000', '€40,000', '€50,000'], 'My own guess for work and experience like yours in Portugal.']);
  for (const id of ['permit:Portugal', 'own1', 'pay', 'never', 'start']) await saveAnswer({ id, skipped: true }, root);
  await settle({ start: () => {} }, root);
  const file = (name) => readFileSync(path.join(root, name), 'utf8');
  const { location, compensation } = loadYaml(file('config/profile.yml'));
  assert.deepEqual([location.country, location.city, location.work_in, compensation.location_flexibility, compensation.currency], ['India', 'Lisbon and Portugal', ['Portugal'], 'Remote from Portugal, or an office in Lisbon', 'EUR']);
  assert.deepEqual(loadYaml(file('portals.yml')).location_filter.always_allow, ['Portugal']);
  assert.match(file('modes/_profile.md'), /open to people living in Portugal: score \*\*5\.0[\s\S]*A job in India: score \*\*2\.0/);
  // From home there is no guess of mine, and a figure for another country says nothing.
  const home = await meeting(t, { intro: { ...intro, abroad, pay_in: 'Portugal', pay: [30_000] } });
  await saveAnswer({ id: 'where', picked: ['remote'] }, home);
  assert.deepEqual(viewMeeting(home).questions.find((q) => q.id === 'pay').options, []);
});

test('the countries they would work in are kept, also when they do not say if they need a permit there', async (t) => {
  const root = await meeting(t);
  await saveAnswer({ id: 'where', picked: ['remote'], said: 'or Hamburg' }, root);
  await understood(root, 'where', { cities: ['Hamburg'], countries: ['Germany'] });
  for (const id of ['work', 'permit:Germany', 'own1', 'pay', 'never']) await saveAnswer({ id, skipped: true }, root);
  await settle({ start: () => {} }, root);
  const { work_in, needs_visa_in } = loadYaml(readFileSync(path.join(root, 'config/profile.yml'), 'utf8')).location;
  assert.deepEqual([work_in, needs_visa_in], [['India', 'Germany'], []]);
  assert.match(readFileSync(path.join(root, 'portals.yml'), 'utf8'), /KI \+ Entwickler/, 'and the usual titles there are looked for');
});

test('a permit the CV names is not asked for, and stands on the page they agree to', async (t) => {
  const abroad = { ...intro, country: 'Germany', city: 'Berlin', cities: ['Berlin'], permit: { right: 'tied', quote: 'EU Blue Card' } };
  const settled = async (answer) => {
    const root = await meeting(t, { intro: abroad });
    for (const id of ['work', 'where', 'own1', 'pay', 'never']) await saveAnswer({ id, skipped: true }, root);
    const { known, picked, words } = viewMeeting(root).questions.find((q) => q.id === 'permit:Germany');
    assert.deepEqual([known, picked, /for one employer only/.test(words)], [true, ['tied'], true], 'the last page says what I go by');
    if (answer) await saveAnswer({ id: 'permit:Germany', ...answer }, root);
    await settle({ start: () => {} }, root);
    const { authorized_in, needs_visa_in, needs_sponsorship } = loadYaml(readFileSync(path.join(root, 'config/profile.yml'), 'utf8')).location;
    return [authorized_in, needs_visa_in, needs_sponsorship];
  };
  assert.deepEqual(await settled(), [['Germany'], ['Germany'], true]);
  assert.deepEqual(await settled({ skipped: true }), [[], [], false], 'both questions of a form stay with them');
  const rights = [{ country: 'Germany', right: 'need', quote: 'I need a visa for Germany and the Netherlands' }, { country: 'Netherlands', right: 'need', quote: 'I need a visa for Germany and the Netherlands' }];
  const both = await meeting(t, { intro: { ...intro, rights } });
  await saveAnswer({ id: 'where', picked: [], said: 'Berlin, Amsterdam or Lisbon' }, both);
  await understood(both, 'where', { cities: ['Berlin', 'Amsterdam', 'Lisbon'], countries: ['Germany', 'Netherlands', 'Portugal'] });
  assert.deepEqual([factsOf(loadMeeting(both)).permits, open(both).filter((id) => id.startsWith('permit:'))], [{ Germany: 'need', Netherlands: 'need', Portugal: null }, ['permit:Portugal']]);
  assert.deepEqual(viewMeeting(both).questions.filter((q) => q.id.startsWith('permit:')).map(({ page, row }) => [page.id, row]), [['permits', 'Germany'], ['permits', 'The Netherlands'], ['permits', 'Portugal']], 'all of them share one page');
  assert.match(checkIntro({ ...intro, rights }, CV), /is not in the CV/);
});

test('a figure for fixed pay keeps the word, and one for a whole package does not get it', async (t) => {
  const root = await meeting(t);
  const names = (id) => viewMeeting(root).questions.find((q) => q.id === id).options.map(({ value }) => value);
  assert.deepEqual(names('pay'), ['₹30 lakh fixed', '₹40 lakh fixed']);
  await saveAnswer({ id: 'pay', picked: ['₹30 lakh fixed'] }, root);
  assert.equal(factsOf(loadMeeting(root)).goal, '₹30 lakh fixed');
  assert.deepEqual(names('lowest'), ['₹30 lakh fixed', '₹27 lakh fixed', '₹24 lakh fixed']);
  await saveAnswer({ id: 'pay', said: '30 LPA CTC' }, root);
  assert.equal(names('lowest')[0], '₹30 lakh');
  const why = () => viewMeeting(root).questions.find((q) => q.id === 'lowest').why;
  assert.doesNotMatch(why(), /too little/);
  await saveAnswer({ id: 'pay', said: '18 LPA' }, root);
  assert.match(why(), /^You said ₹18 lakh\. .*₹30 lakh fixed or more, so you may be asking for too little/, 'somebody who asks for less than my lowest guess hears it');
  await saveAnswer({ id: 'pay', said: '60 LPA' }, root);
  assert.match(why(), /^You said ₹60 lakh\. .*₹30 lakh fixed to ₹40 lakh fixed, so many jobs may pay less than you ask for\. Your number stays\./, 'and so does somebody who asks for far more than my highest');
});

test('a limit on office days, said with their pay in one breath, reaches the plan, the rules and the profile', async (t) => {
  const root = await meeting(t);
  await saveAnswer({ id: 'work', picked: ['ai'] }, root);
  const said = 'Pune, at most 3 days in the office, or remote. At least 45 LPA fixed.';
  await saveAnswer({ id: 'where', said }, root);
  const read = { ...NOTHING, remote: true, places: [{ name: 'Pune', quote: 'Pune' }], office_days: 3, floor: 'At least 45 LPA fixed' };
  assert.equal(checkAnswer(read, said, 'India'), null);
  assert.match(checkAnswer({ ...NOTHING, office_days: 3 }, 'Pune, some days', 'India'), /office_days/);
  await understood(root, 'where', { remote: true, cities: ['Pune'], office_days: 3, floor: 'At least 45 LPA fixed' });
  const row = (id) => viewMeeting(root).questions.find((q) => q.id === id);
  assert.equal(row('where').words, 'Remote from India, or Pune, at most 3 days a week in the office');
  if (readPay) for (const { name } of row('pay').options) assert.ok(readPay(name, 'India').amount >= 4_500_000, `${name} is less than the lowest they gave`);
  await saveAnswer({ id: 'pay', said: '40 LPA' }, root);
  assert.equal(row('lowest').answered, false, 'asking for less than their lowest: one of the two has to change');
  await saveAnswer({ id: 'lowest', picked: ['₹52 lakh'] }, root);
  assert.deepEqual([row('pay').words, row('lowest').words], ['₹52 lakh', '₹52 lakh'], 'what they said last counts for both, so I never ask for less than their lowest');
  await saveAnswer({ id: 'lowest', skipped: true }, root);
  await saveAnswer({ id: 'pay', skipped: true }, root);
  for (const id of ['own1', 'never']) await saveAnswer({ id, skipped: true }, root);
  await settle({ start: () => {} }, root);
  const file = (name) => readFileSync(path.join(root, name), 'utf8');
  assert.match(file('modes/_profile.md'), /- No jobs with 4 or more days in the office/);
  assert.match(file('modes/_profile.md'), /"Pune, at most 3 days in the office, or remote"/);
  assert.equal(loadYaml(file('config/profile.yml')).compensation.location_flexibility, 'Remote from India, or an office in Pune, at most 3 days a week in the office');
});

test('a step that a stop cut off starts again once, and one the account ran out for when it is back', async (t) => {
  const root = await meeting(t, { cv: null, working: { copy: { pid: 999_999, at: new Date().toISOString() }, introduce: null }, problems: { introduce: { limit: true, resets: null, at: new Date(Date.now() - 6 * 60_000).toISOString(), message: '' } } });
  const started = [];
  const resume = () => resumeMeeting(root, async (names) => { started.push(names); });
  await resume();
  assert.deepEqual(started, [['copy', 'introduce']]);
  await resume();
  await change((m) => ({ working: { copy: { ...m.working.copy, pid: 999_999 }, introduce: null }, problems: { introduce: { limit: true, resets: null, at: new Date().toISOString(), message: '' } } }), root);
  await resume();
  assert.equal(started.length, 1, 'not while it runs, not after it died twice, and not before the account is back');
});

test('a few lines with nothing to write a CV from are asked for more at once, not after the search', { skip: process.platform === 'win32' }, async (t) => {
  const root = await meeting(t, { source: 'Kim Sample. I finished college in June.', cv: null, working: { copy: { pid: process.pid } } });
  writeFileSync(path.join(root, 'claude'), `#!/bin/sh\nprintf %s '${JSON.stringify({ structured_output: { markdown: '# CV -- Kim Sample\n\n## Education\n\n- College, June', check: [] } })}'\n`);
  chmodSync(path.join(root, 'claude'), 0o755);
  // Behind a proxy nobody asks whether Claude can be reached, so this needs no network.
  Object.assign(process.env, { PATH: root, HTTPS_PROXY: 'http://proxy.example', CALLBACK_ROOT: root });
  t.after(() => { process.env.PATH = ''; delete process.env.HTTPS_PROXY; delete process.env.CALLBACK_ROOT; });
  await take('copy', root);
  const { cv, problems } = loadMeeting(root);
  assert.equal(cv, null);
  assert.ok(problems.copy.more && /one job, project or piece of coursework/.test(problems.copy.message));
});

test('whoever reads an answer knows their CV and what they said to the questions before it', { skip: process.platform === 'win32' }, async (t) => {
  const root = await meeting(t, { intro: noQuestions, plan: { ...PLAN, for: '[[null,null],[null,null]]' } });
  await saveAnswer({ id: 'pay', said: '28 LPA fixed' }, root);
  assert.deepEqual(await saveAnswer({ id: 'lowest', said: 'depends, what do you think?' }, root), ['answer:lowest']);
  const read = { work: [], titles: [], own: null, remote: null, remote_from: [], places: [], office_days: null, country: null, goal: null, floor: null, current: null, rules: [], avoid: [], notice: null, start: null, permit_ends: null, note: 'Depends on the company', follow_up: { because: 'asked_back', ask: 'On what does it depend?', options: [] } };
  writeFileSync(path.join(root, 'claude'), `#!/bin/sh\n/bin/cat > "${path.join(root, 'asked.txt')}"\nprintf %s '${JSON.stringify({ structured_output: read })}'\n`);
  chmodSync(path.join(root, 'claude'), 0o755);
  Object.assign(process.env, { PATH: root, HTTPS_PROXY: 'http://proxy.example', CALLBACK_ROOT: root });
  t.after(() => { process.env.PATH = ''; delete process.env.HTTPS_PROXY; delete process.env.CALLBACK_ROOT; });
  await take('answer:lowest', root);
  assert.match(readFileSync(path.join(root, 'asked.txt'), 'utf8'), /<cv>\n# CV -- Ira Sample[\s\S]*<known>[\s\S]*Earlier in this talk:\n- What pay should I ask for\? They answered: 28 LPA fixed\n<\/known>/);
  assert.equal(loadMeeting(root).answers.lowest.read.note, 'Depends on the company');
  await saveAnswer({ id: 'you:drains', said: 'it depends' }, root);
  await take('answer:you:drains', root);
  const { lowest, 'you:drains': drains } = loadMeeting(root).answers;
  assert.deepEqual([lowest.read.follow_up.ask, drains.read.follow_up], ['On what does it depend?', null], 'a personal question has no second one');
});

test('one second question for a vague answer, never two, and no search until it is settled', async (t) => {
  const root = await meeting(t);
  await saveAnswer({ id: 'work', picked: ['ai'] }, root);
  await saveAnswer({ id: 'where', said: 'somewhere nice' }, root);
  await understood(root, 'where', { note: 'Somewhere nice', follow_up: { ask: 'Nice in which way?', options: ['Remote'] } });
  assert.deepEqual(open(root).slice(0, 2), ['where+', 'pay']);
  assert.equal(lookFor(loadMeeting(root)), null);
  assert.deepEqual(await saveAnswer({ id: 'where+', picked: ['Goa'] }, root), ['answer:where+'], 'a tapped answer is read like a typed one');
  await understood(root, 'where+', { cities: ['Goa'] });
  assert.deepEqual(factsOf(loadMeeting(root)).cities, ['Goa']);
  await saveAnswer({ id: 'where+', said: 'by the sea' }, root);
  await understood(root, 'where+', { note: 'By the sea' });
  assert.equal(open(root)[0], 'pay');
  assert.ok(lookFor(loadMeeting(root)));
});

test('more work they say yes to in a second question comes on top of what they ticked, and only "only" takes its place', async (t) => {
  const root = await meeting(t);
  const work = () => viewMeeting(root).questions.find((q) => q.id === 'work').words;
  const second = async (said, read) => {
    await saveAnswer({ id: 'work', picked: ['data'], said: 'analytics engineer, I think' }, root);
    await understood(root, 'work', { work: ['data'], titles: ['Analytics Engineer'], note: 'Analytics engineering', follow_up: { ask: 'Do you want to see backend jobs too?', options: ['Data only', 'Yes, show backend too'] } });
    await saveAnswer({ id: 'work+', picked: [said] }, root);
    await understood(root, 'work+', { note: said, ...read });
    const { tracks, titles } = factsOf(loadMeeting(root));
    return [tracks, titles];
  };
  for (const said of ['Yes, show backend too', 'Backend is fine, but only in Pune']) assert.deepEqual(await second(said, { work: ['backend'] }), [['data', 'backend'], ['Analytics Engineer']], said);
  assert.equal(work(), 'Data, Backend. Analytics engineering', 'the page they agree to has both');
  await saveAnswer({ id: 'where', picked: ['remote'] }, root);
  assert.match(lookFor(loadMeeting(root)), /"data","backend"/, 'and so has the search');
  const { target_roles: roles } = answersFor(wantOf(loadMeeting(root)).want);
  assert.ok(['Analytics Engineer', 'Backend Engineer'].every((role) => roles.includes(role)), `and so have the target roles: ${roles}`);
  assert.deepEqual(await second('Only backend, please', { work: ['backend'] }), [['backend'], []]);
  assert.deepEqual(await second('Data only', { work: ['data'] }), [['data'], []]);
});

test('the search cannot start without a country, so that question cannot be skipped', async (t) => {
  const root = await meeting(t, { intro: { ...intro, country: null, city: null, cities: [] } });
  await assert.rejects(saveAnswer({ id: 'where', skipped: true }, root), /cannot start looking/);
  const asks = (one) => /write which country you live in\. Then I start to look/.test(viewMeeting(one).questions.find(({ id }) => id === 'where').why);
  assert.deepEqual([asks(root), asks(await meeting(t))], [true, false], 'so it asks for the country, and only when the CV does not say it');
});

test('a place that comes from a job or a school is said, so that they can put it right, and the kinds of work nearest to theirs come first', async (t) => {
  const page = async (more) => viewMeeting(await meeting(t, { intro: { ...intro, ...more } })).questions;
  const why = async (lives_there) => (await page({ city: 'Indore', cities: ['Indore', 'Pune'], lives_there })).find(({ id }) => id === 'where').why;
  assert.match(await why(false), /^I take it that you live in Indore, India\. If not, write where\. Pick all/);
  assert.match(await why(true), /^Pick all/);
  const [work] = await page({ tracks: ['frontend'] });
  assert.deepEqual(work.options.slice(0, 4).map(({ name }) => name), ['Frontend', 'Full-stack', 'Mobile', 'Backend']);
});

test('everything goes to the files Callback reads, marked with who said it, and private pay stays private', async (t) => {
  const root = await meeting(t);
  await saveAnswer({ id: 'work', picked: ['ai'] }, root);
  await saveAnswer({ id: 'where', picked: ['remote', 'city:Pune'] }, root);
  await saveAnswer({ id: 'own1', picked: ['More ownership'] }, root);
  await saveAnswer({ id: 'pay', picked: ['₹45 lakh'] }, root);
  await saveAnswer({ id: 'lowest', picked: ['₹36 lakh'] }, root);
  await saveAnswer({ id: 'never', picked: ['avoid:Mock Metals', 'No six-day weeks'] }, root);
  await saveAnswer({ id: 'start', picked: ['60'] }, root);
  await next(root);
  assert.equal(viewMeeting(root).moment, 'plan');
  await change((m) => ({ details: { ...m.details, current: '28 LPA' } }), root);
  await settle({ start: () => {} }, root);

  const read = (file) => readFileSync(path.join(root, file), 'utf8');
  const profile = loadYaml(read('config/profile.yml'));
  assert.equal(profile.compensation.target_range, '₹45 lakh');
  assert.equal(earnsNow(root), '₹28 lakh', 'what they told me when we met is not asked for again, and stays private');
  assert.ok(privatePay(root).length > 0);
  assert.equal(profile.cover_letter.notice_period_days, 60);
  assert.equal(profile.language.modes_dir, 'modes/in');
  assert.deepEqual([profile.location.authorized_in, profile.location.needs_visa_in, profile.location.permit_guessed], [['India'], [], true], 'nobody said it, so You says where it came from');
  assert.ok(!profile.narrative.exit_story, 'no reason for leaving but their own');
  assert.match(read('modes/_profile.md'), /Said by them on \d{4}-\d\d-\d\d: "More ownership"/);
  assert.match(read('data/blacklist.md'), /\| Mock Metals \|/);
  const { tracked_companies: companies, job_boards: boards, title_filter: titles } = loadYaml(read('portals.yml'));
  assert.ok(companies.some(({ name }) => name === 'Google') && !companies.some(({ name }) => !bestNames.has(name)), 'their list is the best employers, with nothing left from the template');
  assert.deepEqual(boards, []);
  assert.ok(titles.positive.includes('MLOps'));
  assert.equal(read('cv.md').trim(), CV.trim());
  assert.notEqual(detectColumns(read('data/applications.md').split('\n'))?.url, undefined, 'the new tracker keeps the link of each job');
  assert.ok(read('modes/_custom.md') && read('voice-dna.md'), 'the house rules and the voice guide start as the templates');
  assert.equal(JSON.parse(read('data/cv-approved.json')).experience[0].company, 'Mock Metals');
  process.env.CALLBACK_ROOT = root;
  t.after(() => { delete process.env.CALLBACK_ROOT; });
  assert.deepEqual(privatePay(root).sort(), [2_800_000, 3_600_000]);
  assert.deepEqual(listWork(root).map((item) => item.kind).sort(), ['first', 'talk']);
  assert.deepEqual(viewTalk(root).questions.map(({ ask, quote, quick }) => [ask, quote, quick]), [['What was that worth in a year?', 'Cut scrap by 12%', true]], 'a result is asked while they wait, and never holds up the first job');
  assert.equal(viewMeeting(root).moment, 'job');
  // Stopped halfway, it can be done again and changes nothing that is there.
  const before = read('modes/_profile.md');
  await change(() => ({ done: null }), root);
  await settle({ start: () => {} }, root);
  assert.equal(read('modes/_profile.md'), before);
  await assert.rejects(begin({ text: 'another CV' }, root), /already set up/);
});

test('somebody whose CV names no place has the one where they live on it, and never the one they want to move to', async (t) => {
  const homeless = CV.replace('**Location:** Pune, India\n', '');
  const placed = async (changes) => {
    const root = await meeting(t, { source: homeless, cv: { markdown: homeless, check: [] }, ...changes });
    await saveAnswer({ id: 'work', picked: ['ai'] }, root);
    await saveAnswer({ id: 'where', said: 'Berlin' }, root);
    await understood(root, 'where', { places: [{ name: 'Berlin', country: 'Germany', quote: 'Berlin' }] });
    assert.equal(viewMeeting(root).cv.street, null, 'nothing was taken out');
    await settle({ start: () => {} }, root);
    return [loadYaml(readFileSync(path.join(root, 'config/profile.yml'), 'utf8')).candidate.location, JSON.parse(readFileSync(path.join(root, 'data/cv-approved.json'), 'utf8')).candidate.location];
  };
  assert.deepEqual(await placed({}), ['Pune, India', 'Pune, India']);
  assert.deepEqual(await placed({ intro: { ...intro, city: null } }), ['India', 'India']);
  assert.deepEqual(await placed({ details: { country: 'Nepal' } }), ['Nepal', 'Nepal'], 'the city was of the other country');
});

test('somebody an older version has living in the first city they picked for work lives where they said, unless they changed it themselves', async (t) => {
  const homeless = CV.replace('**Location:** Pune, India\n', '');
  const root = await meeting(t, { source: homeless, cv: { markdown: homeless, check: [] } });
  await saveAnswer({ id: 'work', picked: ['ai'] }, root);
  await saveAnswer({ id: 'where', picked: ['remote', 'city:Bengaluru', 'city:Pune'] }, root);
  await settle({ start: () => {} }, root);
  const [profile, history] = ['config/profile.yml', 'cv.md'].map((name) => path.join(root, name));
  const made = readFileSync(profile, 'utf8');
  const after = (place, cv = homeless) => {
    writeFileSync(profile, made.replace('location: "Pune, India"', `location: "${place}"`));
    writeFileSync(history, cv);
    liveAsTold(root);
    return loadYaml(readFileSync(profile, 'utf8')).candidate.location;
  };
  assert.deepEqual([after('Bengaluru, India'), after('Goa, India'), after(''), after('Bengaluru, India', CV.replace('Pune, India', 'Bengaluru, India'))], ['Pune, India', 'Goa, India', '', 'Bengaluru, India']);
});

test('a street stays off the CV and the forms, and what they said about their CV is kept with its day', async (t) => {
  const address = CV.replace('Pune, India', '7 Sample Lane, Pune 411001, India');
  const root = await meeting(t, { source: `${address}\nOpen to relocate`, cv: { markdown: address, check: ['One thing'] }, fixes: [{ words: 'Laid off in April, the whole team closed. I earned 28 LPA there.' }] });
  await copy(root, async () => ({ markdown: address, check: ['One thing'] }));
  assert.deepEqual([viewMeeting(root).intro.unsure, viewMeeting(root).cv.street], [['One thing'], 'Your CV gives your street. I will take it out and write only “Pune, India”, because an employer needs no more before an offer.']);
  await saveAnswer({ id: 'work', picked: ['ai'] }, root);
  await saveAnswer({ id: 'where', picked: ['remote'] }, root);
  await settle({ start: () => {} }, root);
  const read = (file) => readFileSync(path.join(root, file), 'utf8');
  assert.equal(loadYaml(read('config/profile.yml')).candidate.location, 'Pune, India');
  assert.equal(loadYaml(read('config/profile.yml')).location.willing_to_relocate, true, 'the forms and the top of a CV say it too');
  assert.match(read('cv.md'), /^\*\*Location:\*\* Pune, India$/m);
  assert.equal(JSON.parse(read('data/cv-approved.json')).candidate.location, 'Pune, India');
  assert.match(read('modes/_profile.md'), /Never invent a reason for leaving\.\n\nSaid by them on \d{4}-\d\d-\d\d: "Laid off in April, the whole team closed\."\n/, 'and the pay they named is no part of it');
  // All of it is under You, to change or to take back.
  const answers = () => Object.fromEntries(told(root).answers.map((q) => [q.what, q]));
  const { 'What is not right in how I introduce you?': layoff } = answers();
  assert.equal(layoff.words.value, 'Laid off in April, the whole team closed.', 'what they said is in the box, so a word of it can be changed');
  const long = `My team closed in April. ${'I looked after the last customers. '.repeat(30)}`.trim();
  await answerQuestion(layoff.id, { value: '', words: long }, root);
  assert.ok(read('modes/_profile.md').includes(`"${long}"`), 'the whole of it, however long');
  await takeBack(layoff.id, root);
  assert.doesNotMatch(read('modes/_profile.md'), /team closed in April/);
  assert.deepEqual(answers(), {});
});

test('someone who came without a CV gets a pay example for a first job, and their proof to lead with', async (t) => {
  const root = await meeting(t, { file: 'what you told me', intro: { ...intro, years: 0, pay: [], proof: 'They made the complaint pages of their hostel.' } });
  const asked = (id) => viewMeeting(root).questions.find((q) => q.id === id);
  assert.match(asked('work').why, /^I ticked what I see in what you told me\./);
  assert.deepEqual([asked('pay').box, asked('lowest').box, asked('lowest').options], ['Such as 8 LPA', 'Such as 8 LPA', []], 'an example that nobody takes for an answer, and no "another number" when I gave none');
  for (const id of ['work', 'where', 'own1', 'pay', 'never']) await saveAnswer({ id, skipped: true }, root);
  await settle({ start: () => {} }, root);
  assert.deepEqual(loadYaml(readFileSync(path.join(root, 'config/profile.yml'), 'utf8')).narrative.superpowers, ['They made the complaint pages of their hostel.']);
});

test('years of doctoral research are work, they are named, and nobody with a doctorate is searched a trainee job', async (t) => {
  const now = new Date(2026, 11, 25);
  const phd = { what: 'doctorate', dates: 'Aug 2021 - present', from: '2021-08', to: null, share: null };
  const internship = { what: 'job', dates: '', from: '2020-01', to: '2020-12', share: 0.5 };
  assert.deepEqual([yearsWorked([phd], now), yearsWorked([internship], now), yearsWorked([phd, { ...internship, from: '2022-01', to: '2022-12' }], now)], [5, 0.5, 5], 'half of a week counts half, and a month never counts twice');
  assert.deepEqual([doctorateIn([internship]), doctorateIn([{ ...phd, dates: '2024', from: '2024', to: '2024' }])], [null, 0.33]);
  const root = await meeting(t, { intro: { ...intro, years: 5, doctorate: 5 } });
  await saveAnswer({ id: 'work', picked: ['research'] }, root);
  for (const id of ['where', 'own1', 'pay', 'never']) await saveAnswer({ id, skipped: true }, root);
  await settle({ start: () => {} }, root);
  const read = (file) => readFileSync(path.join(root, file), 'utf8');
  assert.doesNotMatch(loadYaml(read('portals.yml')).title_filter.positive.join(), /Fresher|Trainee/);
  assert.match(read('modes/_profile.md'), /5 years of doctoral research\. .*A junior, trainee or fresher job is below their level/);
  assert.equal(loadYaml(read('config/profile.yml')).candidate.doctoral_years, 5);
  assert.deepEqual([[7, 5], [3, 5], [0, 0], [6, null], [null, null]].map(([years, doctorate]) => yearsWords({ years, doctorate })), ['7 years of experience, 5 of them in doctoral research', '3 years of experience and 5 years of doctoral research', '0 years of experience and a doctorate', '6 years of experience', 'years not given']);
  assert.deepEqual([0.8, 0.02, 1.5, yearsWorked([{ dates: '', from: '2026-03', to: null }], now)].map((years) => yearsWords({ years })), ['10 months of experience', '1 month of experience', '18 months of experience', '9 months of experience'], 'under two years it is months, and March to the end of November is nine');
});

test('the lowest they take or what they earn now never stands as the pay I write on forms', async (t) => {
  const root = await meeting(t);
  const pay = () => viewMeeting(root).questions.find(({ id }) => id === 'pay').words;
  for (const [said, read] of [['Not sure, but not below 35 lakh', { floor: '35 lakh' }], ['No idea, I get 32 lakh now', { current: '32 lakh' }]]) {
    await saveAnswer({ id: 'pay', said }, root);
    await understood(root, 'pay', { ...read, note: said });
    assert.deepEqual([factsOf(loadMeeting(root)).goal, pay()], ['', 'Not decided yet']);
  }
  await saveAnswer({ id: 'pay', said: '45 lakh' }, root);
  assert.equal(pay(), '₹45 lakh');
});

test('beside my figures the box asks for another amount, and "what is normal?" gets an answer from what I know', async (t) => {
  const root = await meeting(t, { intro: { ...intro, pay: [3_500_000, 4_500_000, 6_000_000] } });
  const pay = viewMeeting(root).questions.find(({ id }) => id === 'pay');
  assert.deepEqual([pay.box, pay.options.length > 0], ['Another amount', true]);
  assert.match(pay.hint, /guess for work and experience like yours in India/);
  const back = (ask) => ({ ...NOTHING, follow_up: { ask, options: ['₹35 lakh fixed'] } });
  const known = 'Pay: my own rough estimate is ₹35 lakh fixed, ₹45 lakh fixed, ₹60 lakh fixed a year.';
  assert.equal(checkAnswer(back('My estimate is ₹35 lakh to ₹60 lakh fixed. Which should I ask for?'), 'what is normal?', 'India', { known }), null);
  assert.match(checkAnswer(back('Most get ₹80 lakh. Which should I ask for?'), 'what is normal?', 'India', { known }), /80/);
  await saveAnswer({ id: 'pay', said: 'What is normal?' }, root);
  await understood(root, 'pay', back('Which should I ask for?'));
  await saveAnswer({ id: 'pay+', picked: ['₹35 lakh fixed'] }, root);
  await understood(root, 'pay+', { note: 'About ₹35 lakh' });
  assert.equal(viewMeeting(root).questions.find(({ id }) => id === 'pay').words, 'About ₹35 lakh', 'their question goes once it is answered');
  await saveAnswer({ id: 'pay', said: '40 LPA, is that normal?' }, root);
  await understood(root, 'pay', { ...back('My estimate is ₹35 lakh to ₹60 lakh fixed, so yes. Do you keep it?'), goal: '40 LPA' });
  assert.equal(open(root).includes('pay+'), true, 'a figure with a question still gets its answer');
});

test('nobody is offered a pay under the least they would take, in the question or in a second one', async (t) => {
  const graduate = { ...intro, country: 'France', city: 'Lyon', cities: ['Lyon'], years: 0, employer: null, pay_in: 'France', pay: [36, 32_000, 36_000, 41_000] };
  const root = await meeting(t, { intro: graduate, file: 'what you told me' });
  const offered = (id = 'pay') => viewMeeting(root).questions.find((q) => q.id === id)?.options.map(({ name }) => name);
  assert.deepEqual(offered(), ['€32,000', '€36,000', '€41,000'], 'and 36 euros is no pay for a year');
  await saveAnswer({ id: 'pay', said: 'What is normal?' }, root);
  await understood(root, 'pay', { follow_up: { ask: 'About 32,000 to 41,000 euros. Which do you want?', options: ['€32,000', '€36,000', '€41,000', 'I do not know yet'] } });
  assert.deepEqual(offered('pay+'), ['€32,000', '€36,000', '€41,000', 'I do not know yet']);
  await saveAnswer({ id: 'own1', said: 'Research, and nothing under 3,000 euros a month' }, root);
  await understood(root, 'own1', { floor: '3,000 euros a month' });
  assert.deepEqual([offered(), offered('pay+')], [['€36,000', '€41,000'], ['€36,000', '€41,000', 'I do not know yet']]);
  await understood(root, 'own1', { floor: '45,000 euros' });
  assert.deepEqual([offered(), offered('pay+')], [['€50,000', '€54,000', '€59,000'], ['I do not know yet']]);
});

test('when they can start is one tap, or a month from their CV or in their own words', async (t) => {
  const root = await meeting(t, { intro: { ...intro, start: 'June 2027' } });
  const when = () => { const { notice, start } = factsOf(loadMeeting(root)); return [notice, start]; };
  const row = () => viewMeeting(root).questions.find(({ id }) => id === 'start');
  assert.deepEqual(when(), [null, 'June 2027']);
  assert.deepEqual([row().known, row().words, row().said], [true, 'June 2027', 'June 2027'], 'nobody is asked what their CV says');
  await saveAnswer({ id: 'own1', said: 'I can come next summer after my defence' }, root);
  await understood(root, 'own1', { start: 'next summer after my defence' });
  assert.deepEqual(when(), [null, 'next summer after my defence']);
  assert.deepEqual(row().options.map(({ name }) => name), ['I have already left Mock Metals', 'Now', 'In 1 month', 'In 2 months', 'In 3 months']);
  await saveAnswer({ id: 'start', picked: ['30'] }, root);
  assert.deepEqual([when(), row().words], [[30, ''], 'In 1 month']);
  assert.deepEqual(await saveAnswer({ id: 'start', said: '45 days' }, root), [], 'a plain length needs no Claude');
  assert.deepEqual([when(), row().words], [[45, ''], 'In 45 days']);
  assert.deepEqual(await saveAnswer({ id: 'start', said: 'ask my manager' }, root), ['answer:start']);
  for (const said of ['48 lakh fixed', '€95,000']) await assert.rejects(saveAnswer({ id: 'start', said }, root), /reads like pay/, said);
  await saveAnswer({ id: 'start', said: 'July 2027' }, root);
  await assert.rejects(saveAnswer({ id: 'start', said: 'from 31 February' }, root), /There is no 31 February/);
  assert.deepEqual(when(), [null, 'July 2027'], 'and what they said before stays');
  for (const id of ['work', 'where', 'pay', 'never']) await saveAnswer({ id, skipped: true }, root);
  const wanted = (employer) => { const { notice, start } = wantOf({ ...loadMeeting(root), answers: { ...loadMeeting(root).answers, start: { picked: ['30'], said: '', at: '' } }, intro: { ...intro, employer } }).want; return [notice, start]; };
  assert.deepEqual([wanted('Lumen Labs'), wanted(null)], [[30, ''], [null, '1 month after you sign']], 'with no job to leave, a month is no notice period');
  await settle({ start: () => {} }, root);
  const { cover_letter: letter } = loadYaml(readFileSync(path.join(root, 'config/profile.yml'), 'utf8'));
  assert.deepEqual([letter.start_from, letter.notice_period_days], ['July 2027', undefined]);
  assert.match(noticeWords({ cover_letter: letter }), /When they can start, in their own words: "July 2027"/);
  const now = { cover_letter: { notice_period_days: 0 } };
  assert.match(noticeWords(now), /can start at once\.$/);
  assert.match(noticeWords({ ...now, location: { needs_visa_in: ['United States'] } }), /no notice to serve\. For a job in United States say only that.*never write that they can start at once/, 'a letter never says so while a permit comes first');
  assert.equal(checkAnswer({ ...NOTHING, start: 'June 2027' }, 'from June 2027', 'India'), null);
  assert.match(checkAnswer({ ...NOTHING, start: '2 months' }, 'in 2 months', 'India'), /`start`/, 'a length of time is a notice');
  assert.match(checkAnswer({ ...NOTHING, start: '31 February' }, 'from 31 February', 'India'), /`start`/, 'no calendar has that day');
  assert.match(checkIntro({ ...intro, start: 'June 2019' }, `${CV} June 2019`), /`start` is "June 2019"/, 'long over');
});

test('what stands beside a number of days is kept, and an employer reads it', async (t) => {
  const root = await meeting(t);
  const said = 'three months to the end of a month';
  assert.deepEqual(await saveAnswer({ id: 'start', said }, root), ['answer:start'], 'the days alone would lose a part of it');
  assert.equal(checkAnswer({ ...NOTHING, notice: 90, start: said }, said, 'Germany'), null);
  await understood(root, 'start', { notice: 90, start: said });
  assert.equal(viewMeeting(root).questions.find(({ id }) => id === 'start').words, 'Three months to the end of a month');
  for (const id of ['work', 'where', 'own1', 'pay', 'never']) await saveAnswer({ id, skipped: true }, root);
  await settle({ start: () => {} }, root);
  const { cover_letter: letter } = loadYaml(readFileSync(path.join(root, 'config/profile.yml'), 'utf8'));
  assert.deepEqual([letter.notice_period_days, letter.start_from], [90, said]);
  assert.match(noticeWords({ cover_letter: letter }), /"three months to the end of a month"\. Their notice period is 90 days, and those words count more/);
  // How they left stands between two parts of it, and no employer reads that.
  const permit = 'right away, I am not working. only the new company has to file my transfer first, before 14 February';
  assert.deepEqual(await saveAnswer({ id: 'start', said: permit }, await meeting(t)), ['answer:start']);
  assert.equal(checkAnswer({ ...NOTHING, notice: 0, start: 'right away, only the new company has to file my transfer first, before 14 February' }, permit, 'United States'), null);
});

test('someone who has already left is asked for no notice, and no question takes a job for granted', async (t) => {
  const settled = async (answer) => {
    const root = await meeting(t);
    for (const id of ['work', 'where', 'own1', 'pay', 'never']) await saveAnswer({ id, skipped: true }, root);
    assert.deepEqual(await saveAnswer({ id: 'start', ...answer }, root), []);
    const row = viewMeeting(root).questions.find(({ id }) => id === 'start').words;
    await settle({ start: () => {} }, root);
    const { notice_period_days: notice, start_from: from, left_company: left } = loadYaml(readFileSync(path.join(root, 'config/profile.yml'), 'utf8')).cover_letter;
    return { root, row, left, kept: [notice, from] };
  };
  // "My job ended" on the page after it says the same as "I have already left". With a notice that they still serve, it does not.
  for (const [start, gone, notice] of [[{ picked: ['0'] }, 'Mock Metals', 0], [{ skipped: true }, 'Mock Metals', 0], [{ picked: ['30'] }, undefined, 30]]) {
    const over = await meeting(t);
    await saveAnswer({ id: 'start', ...start }, over);
    await saveAnswer({ id: 'next:leaving', picked: ['My job ended'] }, over);
    for (const id of ['work', 'where', 'own1', 'pay', 'never']) await saveAnswer({ id, skipped: true }, over);
    await settle({ start: () => {} }, over);
    const { left_company, notice_period_days } = loadYaml(readFileSync(path.join(over, 'config/profile.yml'), 'utf8')).cover_letter;
    assert.deepEqual([left_company, notice_period_days], [gone, notice], JSON.stringify(start));
  }
  const { root, row, left, kept } = await settled({ picked: ['left'] });
  assert.deepEqual([left, (await settled({ picked: ['0'] })).left], ['Mock Metals', undefined], '"Now" does not say that they have left');
  assert.deepEqual([row, kept], ['Now', [0, undefined]]);
  assert.match(whyLooking(root), /never write that they work there now/);
  assert.deepEqual((await settled({ picked: ['left'], said: 'from March 2027' })).kept, [0, 'from March 2027'], 'or on the day they say');
  assert.deepEqual((await settled({ picked: ['left'], said: '2 weeks' })).kept, [0, '14 days after you sign'], 'and a length of time is no notice');
  assert.deepEqual((await settled({ said: 'I was laid off in October, so from March 2027' })).kept, [0, 'from March 2027'], 'an employer reads when, and not why');
  assert.deepEqual((await settled({ said: 'I got laid off, my last day is 15 January' })).kept, [undefined, 'my last day is 15 January'], 'they still work there, so no form says that they have no notice');
  assert.equal(noticeWords({ cover_letter: { notice_period_days: 0, start_from: 'March 2027' } }), 'When they can start, in their own words: "March 2027". They have no notice to serve.');
  const other = await meeting(t);
  assert.deepEqual(await saveAnswer({ id: 'start', said: 'I hand in my thesis first and may begin in March 2027' }, other), ['answer:start'], 'a whole sentence is read first, because what is kept goes on forms');
  const asked = viewMeeting(other).questions.flatMap((q) => [q.ask, q.why, q.box, ...q.options.map(({ name }) => name)]).join('\n');
  assert.doesNotMatch(asked, /where you work now|^Your notice period|my employer/m);
});

test('the last day of a permit is kept as a day, wherever they said it, and only with a permit', async (t) => {
  const root = await meeting(t, { intro: { ...intro, country: 'United States', city: 'Austin', cities: [] } });
  await saveAnswer({ id: 'where', picked: ['city:Austin'] }, root);
  await understood(root, 'where', { cities: ['Austin'] });
  await saveAnswer({ id: 'permit:United States', picked: ['tied'] }, root);
  await saveAnswer({ id: 'own1', said: 'anyone who can file for me before Feb 11' }, root);
  await understood(root, 'own1', { note: 'Anyone who can file in time', permit_ends: { on: '2027-02-11', quote: 'before Feb 11' } });
  for (const id of ['work', 'pay', 'never']) await saveAnswer({ id, skipped: true }, root);
  assert.match(viewMeeting(root).questions.find(({ id }) => id === 'permit:United States').words, /for one employer only.* The last day of your permit is 11 February 2027\.$/);
  await settle({ start: () => {} }, root);
  assert.equal(loadYaml(readFileSync(path.join(root, 'config/profile.yml'), 'utf8')).location.permit_ends, '2027-02-11');
  const said = { ...NOTHING, permit_ends: { on: '2027-02-11', quote: 'before Feb 11' } };
  assert.equal(checkAnswer(said, 'file before Feb 11', 'United States', { today: '2026-12-25' }), null);
  assert.match(checkAnswer(said, 'file before Feb 11', 'United States', { today: '2027-02-12' }), /`permit_ends` needs a day/, 'it is behind them');
  assert.match(checkAnswer({ ...said, permit_ends: { on: '2027-02-28', quote: 'before Feb 11' } }, 'file before Feb 11', 'United States', { today: '2026-12-25' }), /`permit_ends`/);
});

test('a day their CV or a correction names stands beside the permit question, and is not asked for again', async (t) => {
  const quote = 'my H-1B ends on 14 February 2027';
  const permit = { right: 'tied', quote: 'my H-1B', ends: { on: '2027-02-14', quote } };
  const us = { ...intro, country: 'United States', city: 'Austin', cities: ['Austin'], permit };
  assert.equal(checkIntro(us, CV, quote, '2026-12-25'), null);
  for (const ends of [{ on: '2027-02-28', quote }, { on: '2027-02-14', quote: 'ends on 14 February' }]) assert.match(checkIntro({ ...us, permit: { ...permit, ends } }, CV, quote, '2027-02-20'), /`permit\.ends` needs a day/, 'another day, and one behind them');
  assert.match(checkIntro(us, CV, 'my H-1B ends in February 2027', '2026-12-25'), /`permit\.ends`/, 'a month is no day');
  const row = (root) => viewMeeting(root).questions.find(({ id }) => id === 'permit:United States');
  const settled = async (answer, intro = us) => {
    const root = await meeting(t, { intro });
    for (const id of ['work', 'where', 'own1', 'pay', 'never']) await saveAnswer({ id, skipped: true }, root);
    const { day } = row(root);
    await saveAnswer({ id: 'permit:United States', ...answer }, root);
    const { words } = row(root);
    await settle({ start: () => {} }, root);
    const { location } = loadYaml(readFileSync(path.join(root, 'config/profile.yml'), 'utf8'));
    return { day, words, ends: location.permit_ends, asked: Boolean(permitToAsk(location)) };
  };
  const agreed = await settled({ picked: ['tied'], ends: '2027-02-14' });
  assert.deepEqual([agreed.day.value, agreed.ends, agreed.asked], ['2027-02-14', '2027-02-14', false]);
  assert.match(agreed.day.hint, /^You told me “my H-1B ends on 14 February 2027”/);
  assert.match(agreed.words, /The last day of your permit is 14 February 2027\.$/);
  assert.equal((await settled({ picked: ['tied'], ends: '2027-02-20' })).ends, '2027-02-20', 'what they change counts');
  const silent = await settled({ picked: ['tied'], ends: '' }, { ...us, permit: { ...permit, ends: null } });
  assert.deepEqual([silent.day.value, silent.ends, silent.asked], ['', undefined, true], 'never a guess, so Today asks');
  assert.equal((await settled({ picked: ['tied'], ends: '' })).ends, undefined, 'a day they take out is gone');
  assert.equal((await settled({ picked: ['free'] })).ends, undefined);
  for (const ends of ['0028-02-26', '20280-02-2', '2028-02']) await assert.rejects(settled({ picked: ['tied'], ends }), /a year of four figures/, 'a slip is never read as a permit with no end');
});

test('a full disk leaves no half CV, which would stay for good', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'half-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const code = `const { writeSetup } = await import(${JSON.stringify(new URL('../../agent/first-meeting.mjs', import.meta.url).href)}); await writeSetup(${JSON.stringify(root)}, { cv: { markdown: 'Nour Example. '.repeat(40) } }, {}).catch((err) => console.log(err.code));`;
  const { stdout } = spawnSync(process.execPath, ['--require', fileURLToPath(new URL('../helpers/full-disk.cjs', import.meta.url)), '--input-type=module', '-e', code], { encoding: 'utf8', env: { ...process.env, CALLBACK_ROOT: root, CALLBACK_TEST_FULL: 'cv\\.md' } });
  assert.deepEqual([stdout.trim(), readdirSync(root).filter((name) => name.startsWith('cv.md'))], ['ENOSPC', []]);
});

test('files that are already there are left alone, and a notice period nobody gave is not made up', async (t) => {
  const root = await meeting(t);
  writeFileSync(path.join(root, 'cv.md'), 'mine');
  mkdirSync(path.join(root, 'data'), { recursive: true });
  const theirs = `${NEW_TRACKER_CONTENT}| 1 | 2026-12-01 | Mock Metals | Analyst | 4.0/5 | Applied | ❌ | | | |\n`;
  writeFileSync(path.join(root, 'data/applications.md'), theirs);
  for (const id of ['work', 'where', 'own1', 'pay', 'never']) await saveAnswer({ id, skipped: true }, root);
  await settle({ start: () => {} }, root);
  assert.equal(readFileSync(path.join(root, 'cv.md'), 'utf8'), 'mine');
  assert.equal(readFileSync(path.join(root, 'data/applications.md'), 'utf8'), theirs);
  assert.equal(loadYaml(readFileSync(path.join(root, 'config/profile.yml'), 'utf8')).cover_letter?.notice_period_days, undefined);
});

test('an introduction is held to the CV', () => {
  const told = { ...intro, jobs: [{ ...intro.jobs[0], dates: 'since 2017', from: '2017', to: '2026-12' }] };
  assert.equal(checkIntro(told, `${CV} since 2017, laid off yesterday`, '', '2026-12-29'), null, 'the end of a job is a day they told');
  assert.match(checkIntro(told, `${CV} since 2017`, '', '2026-12-29'), /2026-12 is not in "since 2017"/);
  assert.equal(checkIntro({ ...intro }, `${CV} 2022`), null);
  assert.match(checkIntro({ ...intro, text: 'She cut scrap by 30%.' }, CV), /30.*Also: you wrote "She"/);
  assert.match(checkIntro({ ...intro, unsure: [{ what: 'Was that with his flatmates?', quote: null }] }, CV), /you wrote "his"/);
  const he = { ...intro, text: 'He cut scrap, and his team uses it.' };
  for (const said of ['"he" is fine. Not sure about principal', 'My pronouns are he/him']) assert.equal(checkIntro(he, CV, said), null, said);
  for (const said of ['do not write "he"', 'please don’t say "he"', '"he" is wrong', 'she/her', 'he was my manager', 'it is fine']) assert.match(checkIntro(he, CV, said), /you wrote "He"/, said);
  const since = { ...intro, text: 'Ira has been at Mock Metals since January 2009.' };
  assert.deepEqual([checkIntro(since, `${CV} Jan'09 - till date`), /uses the number 2009/.test(checkIntro(since, CV))], [null, true], 'a year the CV gives with two digits may be said in full');
  const jobs = [{ dates: 'Aug 2021 - Dec 2026', from: '2021-08', to: '2026-12' }];
  assert.equal(checkIntro({ ...intro, jobs }, `${CV} Aug 2021 - Dec 2026`), null);
  assert.match(checkIntro({ ...intro, jobs }, CV), /"Aug 2021 - Dec 2026" is not in the CV/);
  assert.match(checkIntro({ ...intro, jobs: [{ ...jobs[0], from: '2019-08' }] }, `${CV} Aug 2021 - Dec 2026`), /2019-08 is not in "Aug 2021 - Dec 2026"/);
  for (const dates of ['2021年4月', '令和3年4月', '２０２１年４月', '٢٠٢١', 'เม.ย. 2564', '民國110年4月']) {
    const from = (day) => checkIntro({ ...intro, jobs: [{ ...jobs[0], dates, from: day, to: null }] }, `${CV} ${dates}`);
    assert.equal(from('2021-04'), null, dates);
    assert.match(from('2019-04'), /2019-04 is not in/, dates);
  }
  assert.match(checkIntro({ ...intro, jobs: [{ ...jobs[0], dates: 'Port 2564', from: '2021', to: null }] }, `${CV} Port 2564`), /2021 is not in/, 'only a Thai text counts from the year of Buddha');
  assert.match(checkIntro({ ...intro, text: 'Ira has 6 years of experience.', jobs }, `${CV} Aug 2021 - Dec 2026, a team of 6`), /says "6 years", and the CV does not/);
  assert.match(checkIntro({ ...intro, jobs: [{ ...jobs[0], to: null }] }, `${CV} Aug 2021 - Dec 2026`), /`to` is null, and "Aug 2021 - Dec 2026" names an end/);
  assert.equal(checkIntro({ ...intro, jobs: [{ ...jobs[0], from: '2019-08', to: null }] }, `${CV} Aug 2021 - Dec 2026`, 'I began in 2019, and I still work there'), null, 'they know their own dates better than their CV');
  assert.deepEqual([checkIntro({ ...intro, notice: 60 }, `${CV}Notice period: 2 months`), /`notice` is 60/.test(checkIntro({ ...intro, notice: 60 }, CV))], [null, true], 'a notice period is only the one the CV names');
  assert.match(checkIntro({ ...intro, employer: 'Acme' }, CV), /"Acme" is not on the CV/);
});

test('years of experience are counted from the dates, each month once, and never rounded up', () => {
  const now = new Date(2026, 11, 25);
  const job = (from, to, dates = '') => ({ from, to, dates });
  assert.equal(yearsWorked([job('2016-08', '2019-06'), job('2019-07', '2021-06'), job('2022-03', null)], now), 9, 'nine years and eight months, with a break between');
  assert.equal(yearsWorked([job('2020-01', '2022-12'), job('2021-01', '2022-12')], now), 3, 'two jobs at once');
  assert.equal(yearsWorked([job('2017-01', null)], now), 9, 'the month that runs is not over yet');
  assert.deepEqual([yearsWorked([job('2025-06', null)], now), yearsWorked([job('2023', '2026')], now), yearsWorked([job(null, null, '2 months')], now), yearsWorked([], now)], [1.5, 3, 0.17, 0]);
  assert.deepEqual([yearsWorked([job(null, null, '1 yr 6 mos')], now), yearsWorked([job('2022', '2022', '2022 - 2022')], now)], [1.5, 0.33], 'the way LinkedIn writes it, and a stay inside one year');
  assert.deepEqual([yearsFrom([job('2022-03', null), job(null, null)]), yearsFrom([job(null, null, '2 months')]), yearsFrom([])], [null, 0.17, 0], 'a job without dates is asked about, and never counts as no work');
});

test('a job title they named is kept, and one they did not name is not', () => {
  const kept = (said, ...titles) => titles.filter((title) => namesTitle(title, said));
  assert.deepEqual(kept('staff only, platform or infra. full stack is fine', 'Staff Infrastructure Engineer', 'Full-Stack Engineer', 'Staff Manager', 'Data Engineer'), ['Staff Infrastructure Engineer', 'Full-Stack Engineer']);
  assert.deepEqual(kept('data analyst, both is good', 'Data Analyst', 'Data Engineer', 'Analytics Engineer'), ['Data Analyst']);
});

test('a note is held to what they said', () => {
  const said = 'Remote is best, or Berlin, 90k minimum';
  assert.equal(checkAnswer({ ...NOTHING, remote: true, places: [{ name: 'Berlin', quote: 'Berlin' }], floor: '90k minimum', note: '90k at least' }, said, 'Germany'), null);
  assert.match(checkAnswer({ ...NOTHING, places: [{ name: 'Munich', quote: 'Munich' }] }, said, 'Germany'), /never said "Munich"/);
  assert.match(checkAnswer({ ...NOTHING, goal: '95k' }, said, 'Germany'), /not in their answer/);
  assert.match(checkAnswer({ ...NOTHING, country: 'France', notice: 30 }, said, 'Germany'), /live in France.*$/);
  const spoken = 'I’m on fifty two now. I’d love sixty five, but I’d take fifty eight';
  assert.equal(checkAnswer({ ...NOTHING, goal: 'sixty five', floor: 'fifty eight', current: 'fifty two', note: 'On 52, wants 65' }, spoken, 'Germany'), null, 'pay is said in words');
  assert.match(checkAnswer({ ...NOTHING, goal: 'sixty six', floor: 'fifty nine' }, spoken, 'Germany'), /`goal` is not.*`floor` is not/, 'all of it at once');
  const never = (quote) => checkAnswer({ ...NOTHING, rules: [{ rule: 'No betting companies', quote }] }, 'Nothing with betting, please', 'Germany');
  assert.equal(never('Nothing with betting'), null);
  assert.match(never('agency work'), /did not say "No betting companies"/, 'a limit that only their CV suggests is for them to tick');
});

test('what they earn or would take is not in what I know of the work, the place and the limits', async (t) => {
  const root = await meeting(t, { intro: noQuestions });
  await saveAnswer({ id: 'work', picked: ['ai'], said: 'Search systems. I would go down to 32 for those.' }, root);
  await saveAnswer({ id: 'where', picked: ['remote'], said: 'Pune is fine. Even for 30.' }, root);
  await understood(root, 'where', { rules: ['No betting companies', 'No jobs under ₹30 lakh'] });
  const { wish, place, rules } = factsOf(loadMeeting(root));
  assert.deepEqual([wish.map(({ words }) => words), place.map(({ words }) => words), rules], [['Search systems.'], ['Pune is fine.'], ['No betting companies']]);
});

test('whoever reads jobs for them reads every part of their notes that holds a wish', () => {
  assert.deepEqual(Object.values(WISHES).filter((heading) => !PROFILE_SECTIONS.includes(heading)), []);
});

test('a country, a notice period and office days count in the words people use for them', () => {
  const refused = (said, read) => checkAnswer({ ...NOTHING, ...read }, said, 'India');
  for (const [said, country] of [['I live in the UK now', 'United Kingdom'], ['I moved to the US last month', 'United States'], ['I am in the UAE now', 'United Arab Emirates'], ['ich wohne jetzt in Deutschland', 'Germany'], ['今は日本に住んでいます', 'Japan']]) assert.equal(refused(said, { country }), null, said);
  for (const [said, country] of [['Contact us any time', 'United States'], ['Remote, or South America', 'United States'], ['London or remote', 'United Kingdom'], ['ich wohne jetzt in Deutschland', 'Austria']]) assert.match(refused(said, { country }), /did not say they live in/, said);
  for (const [said, notice] of [['drei Monate', 90], ['a fortnight', 14], ['ninety', 90], ['三か月', 90]]) assert.equal(refused(said, { notice }), null, said);
  for (const said of ['whenever you like', 'zero notice', 'sofort', 'お願いします']) assert.match(refused(said, { notice: 30 }), /no notice period/, said);
  assert.equal(refused('drei Tage im Büro', { office_days: 3 }), null);
  assert.match(refused('drei Tage im Büro', { office_days: 4 }), /no number of days/, 'another number than the one they said');
});

test('the boards I ask first are the best employers for where they live', () => {
  const named = (want) => [...new Set(quickPortals({}, want).tracked_companies.map((board) => board.name.replace(/ \(board \d+\)$/, '')))];
  const [pune, berlin] = [named({ country: 'India', remote: true, cities: ['Pune'], tracks: ['ai'] }), named({ country: 'Germany', remote: true, cities: ['Berlin'], tracks: ['backend'] })];
  assert.equal(pune.length, 40);
  assert.ok(berlin.length && berlin.join() !== pune.join());
});

test('a first search that was stopped goes on from there, and keeps the pages it got when the wish changes', async (t) => {
  const root = await meeting(t);
  process.env.HTTPS_PROXY = 'none'; // so that nothing asks whether Claude can be reached
  t.after(() => { delete process.env.HTTPS_PROXY; });
  await saveAnswer({ id: 'work', picked: ['ai'] }, root);
  await saveAnswer({ id: 'where', skipped: true }, root);
  const dir = path.join(root, 'data', 'first-look');
  const file = (...names) => path.join(dir, 'data', ...names);
  const urls = Array.from({ length: 20 }, (_, i) => `https://jobs.example.com/${i}`);
  const did = [];
  let stop = 'scan';
  const parts = {
    script: async (name, args) => {
      if (name === 'engine/scan.mjs') {
        const more = JSON.parse(readFileSync(path.join(dir, 'portals.yml'), 'utf8')).tracked_companies.length > 100;
        did.push(more ? 'more employers' : existsSync(file('cache', 'http', 'page.json')) ? 'scan with its pages' : 'scan');
        assert.ok(more || !existsSync(file('scan-history.tsv')), 'a job that was seen but is on no list would never be found again');
        mkdirSync(file('cache', 'http'), { recursive: true });
        writeFileSync(file('cache', 'http', 'page.json'), '{}');
        writeFileSync(file('scan-history.tsv'), 'seen');
        if (stop === 'scan') throw new Error('stopped');
        writeFileSync(file('pipeline.md'), urls.map((url, i) => `- [ ] ${url} | Mock ${i} | ML Engineer\n`).join(''));
        return { stdout: '\nErrors (1):\n  ✗ Open job index: HTTP 503\n' };
      }
      const [left, spare] = ['--limit', '--spare'].map((flag) => Number(args[args.indexOf(flag) + 1]));
      assert.ok(args.includes('--by-years'), 'I know their years, so a post that asks for far more takes no place');
      did.push(`read ${left}${spare ? `, or of ${spare} more` : ''}`);
      const have = readFileSync(file('pipeline.md'), 'utf8').split('\n').filter((line) => line.startsWith('- [ ]')).map((line) => line.slice(6).split(' | ')[0]);
      const done = existsSync(file('job-reads.jsonl')) ? readFileSync(file('job-reads.jsonl'), 'utf8') : '';
      const next = have.filter((url) => !done.includes(jobId(url))).slice(0, stop === 'read' ? 5 : left);
      for (const url of next) saveRead({ id: jobId(url), url, state: 'dropped' }, dir);
      if (stop === 'read') throw new ClaudeLimitError('resets 5pm');
    },
    pick: async (jobs) => { did.push('choose'); if (stop === 'choose') throw new ClaudeLimitError('resets 5pm'); return jobs.slice(2); },
  };
  for (stop of ['scan', 'choose', 'read']) await assert.rejects(look(() => {}, root, parts), stop);
  assert.deepEqual(did, ['scan', 'scan with its pages', 'more employers', 'choose', 'choose', 'read 16, or of 2 more'], 'without the index more employers are asked');
  stop = null;
  await look(() => {}, root, parts);
  assert.deepEqual(did.slice(6), ['read 11, or of 2 more', 'read 2'], 'the five it read are not read again, and the rest of what I chose stands in for one that cannot be read');
  assert.deepEqual([viewLook(root).stage, viewLook(root).found, viewLook(root).missed], ['found', 20, true], 'when the biggest list is down, that is known at the end');

  await saveAnswer({ id: 'work', picked: ['backend'] }, root);
  await look(() => {}, root, parts);
  assert.deepEqual(did.slice(8), ['scan with its pages', 'more employers', 'choose', 'read 16, or of 2 more', 'read 2']);
});

test('a wish that changes while I look is looked for at once, not after all of the old one', async (t) => {
  const root = await meeting(t);
  await saveAnswer({ id: 'work', picked: ['ai'] }, root);
  await saveAnswer({ id: 'where', picked: ['remote'] }, root);
  const dir = path.join(root, 'data', 'first-look');
  const urls = Array.from({ length: 20 }, (_, i) => `https://jobs.example.com/${i}`);
  const did = [];
  const chosen = [];
  const cities = ['Pune', 'Mumbai', 'Delhi'];
  const changeAt = async (what) => { did.push(what); if (did.filter((one) => one === what).length === 1) await saveAnswer({ id: 'where', picked: ['remote', `city:${cities.shift()}`] }, root); };
  const parts = {
    script: async (name) => {
      const list = path.join(dir, 'data', 'pipeline.md');
      if (name === 'engine/scan.mjs') {
        mkdirSync(path.dirname(list), { recursive: true });
        writeFileSync(list, urls.map((url, i) => `- [ ] ${url} | Mock ${i} | ML Engineer\n`).join(''));
        return changeAt('scan');
      }
      chosen.push(viewLook(root).chosen);
      const next = readFileSync(list, 'utf8').split('\n').filter((line) => line.startsWith('- [ ]')).map((line) => line.slice(6).split(' | ')[0]).slice(0, 16).filter((url) => !loadReads(dir).has(jobId(url)));
      for (const url of next) saveRead({ id: jobId(url), url, state: 'read', score: 4, read: { fit: { work: 5, skills: 4, level: 5, place: 5, company: 3 } } }, dir);
      return changeAt('read');
    },
    pick: async (jobs) => { await changeAt('choose'); return did.includes('read') ? jobs.slice(4) : jobs.slice(0, 16); }, // the second time, four that I had read are not chosen
    research: async () => { did.push('research'); },
  };
  await look(() => {}, root, parts);
  assert.deepEqual(did.slice(0, 7), ['scan', 'scan', 'choose', 'scan', 'choose', 'read', 'scan']);
  assert.deepEqual(chosen.slice(0, 2), [16, 20], 'the page never says that it read more than it chose');
});

test('of one job in two cities the one near them is weighed, and no copy is lost from the list', async (t) => {
  const root = await meeting(t);
  await saveAnswer({ id: 'work', picked: ['backend'] }, root);
  await saveAnswer({ id: 'where', picked: ['city:Bengaluru'] }, root);
  const dir = path.join(root, 'data', 'first-look');
  const list = path.join(dir, 'data', 'pipeline.md');
  const found = [['1', 'Backend Engineer', 'Bengaluru, India', '2026-12-20'], ['2', 'Backend Engineer', 'Hyderabad, India', '2026-12-28'], ['3', 'C++ Developer', 'Bengaluru, India', '2026-12-20'], ['4', 'C# Developer', 'Bengaluru, India', '2026-12-21']];
  let weighed, wanted, told;
  await look(() => {}, root, {
    script: async (name) => {
      if (name !== 'engine/scan.mjs') return;
      await saveAnswer({ rows: [{ id: 'next:companies', picked: [], said: 'Sarvam, or somebody like them' }, { id: 'next:level', picked: [], said: 'I lead people, and write no code' }, { id: 'never', picked: [], said: 'No gambling' }] }, root);
      mkdirSync(path.dirname(list), { recursive: true });
      writeFileSync(list, found.map(([n, title, place, posted]) => `- [ ] https://acme.example.com/jobs/${n} | Acme | ${title} | ${place} | posted: ${posted}\n`).join(''));
    },
    pick: async (jobs, about) => { wanted = about.wanted; told = [about.work, about.avoid]; weighed = jobs.map(({ url }) => url.at(-1)).sort(); return jobs.slice(0, 1); },
    research: async () => {},
  });
  assert.deepEqual(weighed, ['1', '3', '4']);
  assert.equal(wanted, '"Sarvam, or somebody like them"', 'a company they dream of counts from the first pick on, also when they name it while I search');
  assert.match(told[0], /^Backend\nAsked ".+" they said "I lead people, and write no code"$/, 'and so does all they say about the work: a manager would get the jobs of an engineer');
  assert.equal(told[1], 'No gambling');
  assert.deepEqual([...readFileSync(list, 'utf8').matchAll(/jobs\/(\d)/g)].map(([, n]) => n).sort(), ['1', '2', '3', '4'], 'a scan never finds one again that it has seen');
});

test('one job that I found is spoken of as one', async (t) => {
  const root = await meeting(t);
  await saveAnswer({ id: 'work', picked: ['ai'] }, root);
  await saveAnswer({ id: 'where', picked: ['remote'] }, root);
  const dir = path.join(root, 'data', 'first-look');
  const url = 'https://jobs.example.com/1';
  const said = [];
  await look((words) => said.push(words), root, {
    script: async (name) => {
      if (name !== 'engine/scan.mjs') return saveRead({ id: jobId(url), url, state: 'read', score: 4, read: { fit: { work: 5, skills: 4, level: 5, place: 5, company: 3 } } }, dir);
      mkdirSync(path.join(dir, 'data'), { recursive: true });
      writeFileSync(path.join(dir, 'data', 'pipeline.md'), `- [ ] ${url} | Mock | ML Engineer\n`);
    },
    pick: async (jobs) => jobs,
    research: async () => {},
  });
  assert.deepEqual(said.filter((words) => /of [0-9]+ jobs?$|posts?$/.test(words)), ['Choosing the best of 1 job', 'Reading 1 post']);
});

test('what the first search found joins their files, and its calls to Claude join the list of calls', async (t) => {
  const root = await meeting(t);
  const dir = path.join(root, 'data', 'first-look', 'data');
  mkdirSync(dir, { recursive: true });
  for (const name of ['claude-calls.jsonl', 'contacts.tsv', 'scan-history.tsv']) writeFileSync(path.join(dir, name), 'search\n');
  for (const name of ['claude-calls.jsonl', 'contacts.tsv']) writeFileSync(path.join(root, 'data', name), 'talk\n');
  carry(root);
  assert.deepEqual(['claude-calls.jsonl', 'contacts.tsv', 'scan-history.tsv'].map((name) => readFileSync(path.join(root, 'data', name), 'utf8')), ['talk\nsearch\n', 'talk\n', 'search\n']);
});

test('a post is read once: another place asks only for the ones it can change, and a new limit for the ones it is about', async (t) => {
  const root = await meeting(t);
  await saveAnswer({ id: 'work', picked: ['ai'] }, root);
  await saveAnswer({ id: 'where', picked: ['remote'] }, root);
  const dir = path.join(root, 'data', 'first-look');
  const urls = Array.from({ length: 6 }, (_, i) => `https://jobs.example.com/${i}`);
  const did = [];
  let listed = urls;
  const parts = {
    script: async (name, args) => {
      const list = path.join(dir, 'data', 'pipeline.md');
      if (name === 'engine/scan.mjs') { mkdirSync(path.dirname(list), { recursive: true }); return writeFileSync(list, listed.map((url, i) => `- [ ] ${url} | Mock ${i} | ML Engineer\n`).join('')); }
      const next = listed.filter((url) => !loadReads(dir).has(jobId(url)));
      did.push([Number(args.at(-1)), next.map((url) => urls.indexOf(url))]);
      for (const url of next) saveRead({ id: jobId(url), url, state: 'read', score: 3, read: { city: urls.indexOf(url) === 1 ? 'Pune' : null, fit: { work: 5, skills: 4, level: 5, place: urls.indexOf(url) < 4 ? 5 : 3, company: 3 } } }, dir);
    },
    pick: async (jobs) => jobs,
  };
  await look(() => {}, root, parts);
  await saveAnswer({ id: 'where', picked: ['remote', 'city:Pune'] }, root);
  listed = urls.slice(1);
  await look(() => {}, root, parts);
  assert.deepEqual(did, [[6, [0, 1, 2, 3, 4, 5]], [2, [4, 5]]], 'the ones in a place that was right already are not read again');
  assert.ok(!loadReads(dir).has(jobId(urls[0])), 'and one that is not on the new list is gone');
  await saveAnswer({ id: 'where', picked: ['remote'] }, root);
  await look(() => {}, root, parts);
  assert.deepEqual(did.at(-1), [3, [1, 4, 5]], 'a job in a city they took back is judged again, although the list for remote work still has it');
  await saveAnswer({ id: 'work', picked: ['backend'] }, root);
  await look(() => {}, root, parts);
  assert.equal(did.at(-1)[0], 5, 'other work is another question to every post');

  const notes = (name, rule, cv) => `# ${name}: the short version\n\n- **Walk-away:** [private]${name}. Never tell.\n- An office in Pune: score **4.5**.\n${rule}\n\n## Their CV\n\n${cv}`;
  assert.deepEqual(saidSince(notes('New here', '- None given.', 'Built it'), notes('Asha', '- No sales work\n- No sales work', 'Built it for 40 people')), ['- No sales work'], 'a name, the pay and the CV change no reading');
  const jobs = urls.slice(0, 3).map((url, i) => ({ id: jobId(url), title: 'ML Engineer', company: `Mock ${i}`, place: 'Pune' }));
  let prompt;
  const again = await changedBy(jobs, ['- No sales work'], dir, { ask: async (call) => { prompt = call.prompt; assert.match(call.check({ again: [4] }), /1 to 3/); return { again: [2] }; } });
  assert.deepEqual([again.map(({ company }) => company), /2\. ML Engineer \| Mock 1/.test(prompt), prompt.endsWith('<new>\n- No sales work\n</new>')], [['Mock 1'], true, true]);
  assert.equal((await changedBy(jobs, ['- No sales work'], dir, { ask: async () => { throw new Error('broken'); } })).length, 3, 'without an answer it can be any of them');
  assert.deepEqual(await changedBy(jobs, [], dir, { ask: () => assert.fail('nothing was said since') }), []);
});

test('while they still talk, I read on the web only about the employer of the best job so far', async (t) => {
  const root = await meeting(t);
  await saveAnswer({ id: 'work', picked: ['ai'] }, root);
  await saveAnswer({ id: 'where', skipped: true }, root);
  const dir = path.join(root, 'data', 'first-look');
  await makeDemo(dir, { pdfs: false });
  writeFileSync(path.join(dir, 'progress.json'), JSON.stringify({ for: lookFor(loadMeeting(root)), stage: 'read', picked: 9 }));
  const about = [];
  await look(() => {}, root, { script: async () => {}, research: async ({ company }) => { about.push(company); } });
  const { best } = viewLook(root);
  assert.deepEqual([about, best.length], [[best[0].company], 3]);
});

test('a good job whose CV broke off is shown as good, and one I judged and turned down as only the closest', async (t) => {
  const root = await meeting(t);
  const [turnedDown, brokeOff] = [{ id: 'aaaaaaaaaaaa' }, { id: 'bbbbbbbbbbbb' }];
  const end = (job, status) => {
    addWork({ kind: 'prepare', subject: job.id, label: 'Mock Metals: application' }, root);
    const file = path.join(root, 'data', 'work', `${workId('prepare', job.id)}.json`);
    writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), status }));
  };
  end(turnedDown, 'done');
  assert.deepEqual(firstOf(null, [turnedDown], root, 4), { id: turnedDown.id, ready: false });
  end(brokeOff, 'failed');
  assert.deepEqual(firstOf(null, [turnedDown, brokeOff], root, 4), { id: brokeOff.id, ready: false, unfinished: true });
  assert.deepEqual(firstOf(turnedDown, [turnedDown, brokeOff], root, 4), { id: turnedDown.id, ready: true });
  assert.deepEqual(firstOf(null, [], root, 4), { id: null, ready: false });
});

test('one application at a time for the first job, and the next only when the one before it fell short or broke off', async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'first-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  t.mock.method(console, 'error', () => {});
  await makeDemo(root, { pdfs: false });
  const jobs = ['Orrery Science', 'Hollis Voice', 'Quillstack', 'Lumen Labs'].map((name) => loadJobs(root, { years: 5 }).find(({ company }) => company === name));
  const does = {
    'Orrery Science': ({ tracked }) => saveKit(tracked.report, ({ evaluation }) => ({ evaluation: { ...evaluation, score: 3.2 } }), root),
    'Hollis Voice': () => { throw new Error('It broke off.'); },
    Quillstack: ({ tracked }) => saveKit(tracked.report, { cv: { json: 'output/cv.json' } }, root),
  };
  const [prepared, together] = [[], new Set()];
  let ready = null;
  addWork({ kind: 'first', subject: 'first job' }, root);
  await runQueue(async ({ kind, subject }) => {
    if (kind === 'first') { ready = await firstReady(jobs, root, { wait: 1 }); return; }
    const job = jobs.find(({ id }) => id === subject);
    prepared.push(job.company);
    together.add(subject);
    assert.equal(together.size, 1, 'never two at once');
    await new Promise((done) => { setTimeout(done, 20); });
    together.delete(subject);
    does[job.company](job);
  }, root, { idleMs: 1 });
  assert.deepEqual([ready?.company, prepared], ['Quillstack', ['Orrery Science', 'Hollis Voice', 'Quillstack']], 'nothing is written for the fourth');
  // What every CV needs from them is missing from the next one too.
  const last = jobs[3];
  addWork({ kind: 'first', subject: 'first job' }, root);
  await runQueue(async ({ kind }) => {
    if (kind === 'first') { ready = await firstReady([last, jobs[2]], root, { wait: 1 }); return; }
    throw Object.assign(new Error('Your CV has no email address.'), { theirs: true });
  }, root, { idleMs: 1 });
  assert.deepEqual([ready, firstOf(ready, [last], root, 5).unfinished], [null, true]);
});

test('my "worth a try" is enough for a job they want, and better than nothing when no other one held up', async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'first-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  await makeDemo(root, { pdfs: false });
  const jobs = ['Orrery Science', 'Quillstack', 'Lumen Labs'].map((name) => loadJobs(root, { years: 5 }).find(({ company }) => company === name));
  const [weak, maybe, other] = jobs;
  const go = async (options) => {
    const [asked, ahead] = [[], []];
    let ready;
    addWork({ kind: 'first', subject: 'first job' }, root);
    await runQueue(async ({ kind, subject, input }) => {
      if (kind === 'first') { ready = await firstReady(jobs, root, { wait: 1, ahead: (job) => ahead.push(job?.company), ...options }); return; }
      const job = jobs.find(({ id }) => id === subject);
      asked.push([job.company, Boolean(input.wanted)]);
      if (job !== maybe || !input.wanted) return { stopped: job === maybe ? 'ask' : true }; // as `prepare` in tasks.mjs
      saveKit(job.tracked.report, { evaluation: { score: 4 }, cv: { json: 'output/cv.json' } }, root);
    }, root, { idleMs: 1 });
    return [ready?.company, asked, ahead];
  };
  assert.deepEqual(await go({}), [maybe.company, [[weak.company, false], [maybe.company, false], [other.company, false], [maybe.company, true]], [maybe.company, other.company, undefined]]);
  assert.deepEqual((await go({ wanted: (job) => job === maybe })).slice(0, 2), [maybe.company, [[weak.company, false], [maybe.company, true]]], 'and I look no further');
});

test('when no job is a clear yes, the one that comes closest gets its papers, and one I would skip gets none', async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'first-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  await makeDemo(root, { pdfs: false });
  const jobs = ['Orrery Science', 'Quillstack', 'Northpier'].map((name) => loadJobs(root, { years: 5 }).find(({ company }) => company === name));
  const go = async (scores) => {
    jobs.forEach(({ tracked }, i) => saveKit(tracked.report, ({ evaluation }) => ({ cv: null, evaluation: { ...evaluation, pay_below_floor: false, ...scores[i] } }), root));
    const wrote = [];
    let ready;
    addWork({ kind: 'first', subject: 'first job' }, root);
    await runQueue(async ({ kind, subject, input }) => {
      if (kind === 'first') { ready = await firstReady(jobs, root, { wait: 1 }); return; }
      if (!input.closest) return { stopped: true }; // as `prepare` in tasks.mjs
      const job = jobs.find(({ id }) => id === subject);
      wrote.push(job.company);
      saveKit(job.tracked.report, { cv: { json: 'output/cv.json' } }, root);
    }, root, { idleMs: 1 });
    return [ready?.company, wrote];
  };
  const [maybe, no] = [{ decision: 'Consider' }, { decision: 'Skip' }];
  assert.deepEqual(await go([{ ...maybe, score: 3.5 }, { ...maybe, score: 3.7 }, { ...no, score: 3.9 }]), ['Quillstack', ['Quillstack']]);
  assert.deepEqual(await go([{ ...maybe, score: 3.4 }, { ...no, score: 3.7 }, { ...maybe, score: 3.8, pay_below_floor: true }]), [undefined, []]);
});

test('a good job whose employer I could not confirm is tried after the others, and its study may go on', async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'first-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  await makeDemo(root, { pdfs: false });
  await change(() => ({ intro, answers: {}, fixes: [] }), root);
  const jobs = toTry(root, 5);
  assert.deepEqual([jobs.at(-1).company, jobs.filter(({ trust }) => trust.verdict !== 'verified').length], ['Larkspur Learning', 1]);
  const asked = [];
  addWork({ kind: 'first', subject: 'first job' }, root);
  await runQueue(async ({ kind, input }) => {
    if (kind === 'first') await firstReady(jobs.slice(-2), root, { wait: 1 });
    else asked.push(Boolean(input.unsure));
  }, root, { idleMs: 1 });
  assert.deepEqual(asked, [false, true]);
});

test('somebody who only told me about themselves taps what they have used, and it stands on their CV', async (t) => {
  const root = await meeting(t, { file: 'what you told me', cv: { markdown: `${CV}- Wrote the alarm in Python\n`, check: [] } });
  const used = () => viewMeeting(root).questions.find(({ id }) => id === 'used');
  const skills = () => loadMeeting(root).cv.markdown.split('## Skills\n\n')[1];
  assert.deepEqual([used().options[0].name, used().suggested], ['Python', ['Python']], 'the one they told me is ticked');
  await saveAnswer({ id: 'used', picked: ['Python', 'Docker'], said: 'grafana' }, root);
  assert.equal(skills(), '- Python, Docker, Grafana');
  await saveAnswer({ id: 'work', picked: ['frontend'] }, root);
  assert.ok(used().options.some(({ name }) => name === 'Docker'), 'another kind of work takes no tick away');
  // My next copy of their CV, after a correction, keeps them.
  await change(() => ({ fixes: [{ words: 'I also made the login page.' }] }), root);
  await copy(root, async () => ({ markdown: `${CV}- Made the login page\n`, check: [] }));
  assert.equal(skills(), '- Python, Docker, Grafana');
  await saveAnswer({ id: 'used', skipped: true }, root);
  assert.equal(skills(), undefined);
  const theirs = await meeting(t);
  assert.ok(!viewMeeting(theirs).questions.some(({ id }) => id === 'used'), 'a CV of theirs names what they want on it');
});

test('the first search shows the boards it has checked and the job it is on, from what its scripts print', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'first-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, 'data', 'first-look'), { recursive: true });
  const heard = hearing(root);
  for (const line of ['scan: 12/41 boards, 5210 jobs, 46 MB', 'reading | Lumen Labs | Speech Scientist', 'reading | Kitebird Labs | Applied Scientist | Voice', 'a warning', '1/16 read 4.2 verified | Kitebird Labs | Applied Scientist | Voice']) heard(line);
  const { boards, now, quiet } = viewLook(root);
  assert.deepEqual([boards, now, quiet], [{ done: 12, all: 41, seen: 5210, mb: 46 }, { company: 'Lumen Labs', title: 'Speech Scientist' }, 0]);
  const ahead = Date.now() / 1000 + 5;
  utimesSync(path.join(root, 'data', 'first-look', 'progress.json'), ahead, ahead);
  assert.equal(viewLook(root).quiet, 0, 'the clock of the disk can be ahead of mine');
});

test('after two answers the introduction asks nothing new, so they get past it', async () => {
  const { doubtsOf } = await import('../../agent/first-meeting.mjs');
  const asks = (...fixes) => doubtsOf({ intro: { unsure: [{ what: 'How many people use it?' }] }, cv: { check: ['Two dates overlap.'] }, fixes });
  assert.deepEqual(asks({}, { earlier: true }), ['How many people use it?', 'Two dates overlap.'], 'an answer about an older CV does not count');
  assert.deepEqual(asks({}, {}), ['Two dates overlap.'], 'what is wrong in the CV itself is still asked');
});

test('the third copy of their CV asks no new questions of its own', async (t) => {
  const checks = async (...fixes) => { const root = await meeting(t, { cv: { markdown: CV, check: [], fixed: fixes.length - 1 }, fixes }); await copy(root, async () => ({ markdown: CV, check: ['Is March 2022 the right month?'] })); return loadMeeting(root).cv.check; };
  const said = { words: 'It was March 2022' };
  assert.deepEqual([await checks(said), await checks(said, said)], [['Is March 2022 the right month?'], []]);
});

test('what is right as I read it takes one tap and no new reading, and what is not right does', async (t) => {
  const { doubtsOf, putRight } = await import('../../agent/first-meeting.mjs');
  const { NOT, OUT, RIGHT, tapsFor } = await import('../../web/src/lib/you/doubts.mjs');
  const [date, gap] = ['Is March 2022 the right month?', 'Your CV has no work after 2023. What would you like me to say about that time? I can also leave it out.'];
  assert.deepEqual([date, gap, 'Two dates overlap.', 'Was it a contract, or did they let you go?', 'Do you know which month it was?', 'Is it 3.5 years?'].map(tapsFor), [[RIGHT, NOT], [OUT], [RIGHT, NOT], [], [], [RIGHT, NOT]]);
  const root = await meeting(t, { cv: { markdown: CV, check: [date], fixed: 0 }, intro: { ...intro, unsure: [{ what: gap, quote: null }] } });
  const right = { words: RIGHT, asked: date };
  assert.deepEqual([await putRight([right], root), await putRight([right], root), loadMeeting(root).fixes.length], [[], [], 1], 'said twice, it is kept once');
  assert.deepEqual([doubtsOf(loadMeeting(root)), viewMeeting(root).intro.again, viewMeeting(root).behind], [[gap], false, null]);
  assert.deepEqual(await putRight([{ words: OUT, asked: gap }], root), ['copy', 'introduce']);
  const asked = [];
  await copy(root, async ({ prompt }) => { asked.push(prompt); return { markdown: CV, check: [] }; });
  assert.ok(asked[0].includes(`You asked: ${gap}\nThey said: ${OUT}`) && !asked[0].includes(date), 'only what changes something is read again');
});

test('what they write under any question is in their notes, with Claude away as well', async (t) => {
  const root = await meeting(t, { intro: noQuestions });
  await saveAnswer({ id: 'work', said: 'something with models' }, root);
  await understood(root, 'work', { work: ['ai'], follow_up: { ask: 'Full time?', options: [], because: 'unclear' } });
  await saveAnswer({ id: 'work+', said: 'Part time, 32 hours a week' }, root);
  await saveAnswer({ id: 'where', picked: ['remote'] }, root);
  assert.deepEqual(await saveAnswer({ id: 'never', said: 'No defence companies' }, root), ['answer:never']);
  await settle({ start: () => {} }, root);
  const notes = readFileSync(path.join(root, 'modes', '_profile.md'), 'utf8');
  assert.match(notes, /32 hours a week/);
  assert.match(notes, /^- No defence companies/m);
});

test('words that are only a figure of pay are not taken in silence, and what is kept is what they see', async (t) => {
  const root = await meeting(t, { intro: noQuestions });
  await assert.rejects(next(root, { leaving: 'I get 14 lakh' }), /stays out of my notes/);
  await next(root, { leaving: 'I get 14 lakh. I want to build again.' });
  assert.equal(viewMeeting(root).questions.find(({ id }) => id === 'next:leaving').words, 'I want to build again.');
});

test('Back and then Next with nothing changed asks Claude nothing, and keeps what followed', async (t) => {
  const root = await meeting(t, { intro: noQuestions });
  await saveAnswer({ id: 'where', said: 'somewhere warm' }, root);
  await understood(root, 'where', { note: 'warm', follow_up: { ask: 'Which places?', options: [], because: 'no_place' } });
  await saveAnswer({ id: 'where+', said: 'Lisbon' }, root);
  const before = loadMeeting(root).answers;
  assert.deepEqual(await saveAnswer({ id: 'where', said: 'somewhere warm' }, root), []);
  assert.deepEqual(loadMeeting(root).answers, before);
  assert.deepEqual(await saveAnswer({ id: 'where', said: 'somewhere cold' }, root), ['answer:where']);
  assert.equal(loadMeeting(root).answers['where+'], undefined);
});
