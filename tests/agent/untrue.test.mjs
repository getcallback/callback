import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

const root = mkdtempSync(path.join(tmpdir(), 'untrue-'));
process.env.CALLBACK_ROOT = root;
const { makeDemo } = await import('../../agent/demo.mjs');
const { applicationsNow } = await import('../../agent/applications.mjs');
const { loadJobs, viewOf } = await import('../../agent/jobs.mjs');
const { loadKit, saveKit } = await import('../../agent/kits.mjs');
const { history, profileSections } = await import('../../agent/person.mjs');
const { answerQuestion, leaveOut, linesToAsk, openQuestions, questionsNow, takeBack, told } = await import('../../agent/questions.mjs');
const { today } = await import('../../agent/today.mjs');
const { deniedClaim, deniedWords, markAgain, sameButForm, says, untrueLines, untrueOn, withoutThem } = await import('../../agent/untrue.mjs');
const { lineHolding } = await import('../../web/src/lib/cv-page/edits.mjs');
const { doWork } = await import('../../agent/tasks.mjs');
const { listWork } = await import('../../agent/work.mjs');
test.after(() => rmSync(root, { recursive: true, force: true }));

const LED = 'Led the move of search to a new index with no downtime.';
const ON_CALL = 'Ran the on-call rota for four teams.';
const page = (...bullets) => ({ experience: [{ role: 'Engineer', company: 'Kitebird Labs', bullets }], projects: [] });
const now = async () => ({ applications: await applicationsNow(root), jobs: loadJobs(root, { years: 5 }).map((job) => ({ ...job, view: viewOf(job) })) });
const find = async (n) => (await now()).applications.find((a) => a.n === n);
const file = (n) => path.join(root, 'output', `cv-${n}.json`);
/** Two applications ready to send, whose CVs say these lines, and none of them answered. */
async function twoReady(...lines) {
  for (const name of readdirSync(root)) rmSync(path.join(root, name), { recursive: true, force: true });
  await makeDemo(root, { pdfs: false });
  mkdirSync(path.join(root, 'output'), { recursive: true });
  const ns = (await now()).applications.filter((a) => /^(ready|looked)$/.test(a.stage) && !a.after).slice(0, 2).map((a) => a.n);
  for (const n of ns) {
    writeFileSync(file(n), JSON.stringify(page('Built **billing** in Go.', ...lines.map((line) => line.replace('search', '**search**')))));
    saveKit(n, { cv: { json: `output/cv-${n}.json`, html: 'output/x.html', pdf: 'output/x.pdf', new_wording: lines }, letter: 'Hello', decided: 'send', answers: [] }, root);
  }
  assert.deepEqual((await Promise.all(ns.map(find))).map((a) => a.stage), ['ready', 'ready']);
  return ns;
}
const say = async (line, answer) => {
  const q = questionsNow(await now(), root).waiting.find((other) => other.quote === line);
  assert.ok(q, `${line} is asked`);
  await answerQuestion(q.id, answer, root);
  return q.id;
};
const work = (n) => path.join(root, 'data', 'work', `${listWork(root).find((item) => item.kind === 'cv' && item.subject === loadKit(n, root).job_id).id}.json`);

test('a line they said is untrue holds back every application that says it, until a CV without it is saved', async () => {
  const ns = await twoReady(LED, ON_CALL);
  for (const line of [LED, ON_CALL]) await say(line, { value: 'no' });
  for (const n of ns) {
    const { cv } = loadKit(n, root);
    assert.deepEqual([cv.untrue.map(({ line }) => line), cv.new_wording], [[LED, ON_CALL], []], 'both lines, on both');
    assert.match(withoutThem(cv.untrue, 'Lead with Go.'), /new index with no downtime\."\. Take it out.*\n.*on-call rota.*\nLead with Go\./s, 'and the writer hears of both, with what they asked before');
    assert.deepEqual([(await find(n)).stage, (await find(n)).next], ['looked', 'Wait for the new CV']);
  }
  assert.deepEqual(listWork(root).filter((item) => item.kind === 'cv').map((item) => item.input), [{ untrue: true }, { untrue: true }]);

  // The rewrite waits for the Claude account, then fails.
  const [n, other] = ns;
  const item = JSON.parse(readFileSync(work(n), 'utf8'));
  writeFileSync(work(n), JSON.stringify({ ...item, status: 'waiting' }));
  assert.equal((await find(n)).next, 'Wait for the new CV');
  writeFileSync(work(n), JSON.stringify({ ...item, status: 'failed', error: 'x' }));
  assert.deepEqual([(await find(n)).stage, (await find(n)).untrue], ['looked', 'stopped']);
  const { next, waiting } = today({ ...await now(), looks: '7am' });
  assert.match([next, ...waiting].find((step) => step.href === `/applications/${n}`).title, /needs a new CV/);
  assert.ok(![next, ...waiting].some((step) => step.href === `/applications/${other}`), 'the one I am still writing is not theirs to do');

  // A CV without them is saved.
  saveKit(n, { cv: { ...loadKit(n, root).cv, untrue: untrueOn(page('Built billing in Go.'), root) } }, root);
  assert.equal((await find(n)).stage, 'ready');
});

test('no draft for any job may say it again, in those words or in near ones', async () => {
  await twoReady(LED);
  const id = await say(LED, { value: 'fix', words: 'Led the move of search to a new index with no downtime with two others.' });
  assert.deepEqual(untrueLines(root).map(({ line }) => line), [LED]);
  assert.match(deniedClaim(page('Led the move of **search** to a new index with no downtime'), [], root), /is not true of them: "Led the move/);
  assert.match(deniedClaim(page('x'), ['Moved search to a new index without any downtime.'], root), /claim nothing like it/);
  assert.equal(deniedClaim(page('Led the move of search to a new index with no downtime with two others.'), [], root), null, 'what they said instead is fine');
  assert.match(deniedWords('Dear team. I led the move of search to a new index with no downtime.', 'Led the move of search to a new index.', root), /is not true of them/, 'a letter may not say it either');
  assert.equal(deniedWords('I led the move of search to a new index with no downtime with two others.', history(root), root), null);
  assert.match(history(root), /with two others/);
  await takeBack(id, root);
  assert.deepEqual([untrueLines(root), /with two others/.test(history(root))], [[], false]);
});

test('a line they left out of their CV is true, and no draft for an employer says it', async () => {
  await twoReady();
  writeFileSync(path.join(root, 'cv.md'), '# Ira Holm\n\n## Work\n\n- Built a site of 200 practice questions that 5 other schools still use\n- Wrote tests for the booking site\n');
  await leaveOut(['- Built a site of 200 practice questions that 5 other schools still use, with about 600 pupils, estimated from its **counter**', '- Found that Sunday lessons showed an hour early after the clocks went back, and fixed the time zone'], root);
  const says = (line) => deniedClaim(page(line), [], root);
  assert.match(says('Built a practice site that about 600 pupils use.'), /left out of their CV what this says: "Built a practice site that about 600 pupils use\."/);
  assert.match(says('Fixed a time zone fault that showed Sunday lessons an hour early.'), /left out/, 'also in other words');
  assert.match(deniedWords('Hello. I fixed a time zone fault that showed Sunday lessons an hour early.', history(root), root), /left out/, 'and in a letter');
  for (const line of ['Built a site of 200 practice questions that 5 other schools still use.', 'Wrote tests for the booking site, 600 in all.']) assert.equal(says(line), null, line);
  assert.match(profileSections(['Claims To Keep Out'], root), /about 600 pupils, estimated from its counter" Say only/);
  const [no] = told(root).answers.filter(({ quote }) => /600/.test(quote ?? ''));
  assert.equal(no.answer.say, 'No, leave it out');
  await takeBack(no.id, root);
  assert.equal(says('Built a practice site that about 600 pupils use.'), null, 'taken back, it may be said');
  assert.doesNotMatch(profileSections(['Claims To Keep Out'], root), /600 pupils/);
});

test('an answer changed later still reaches a CV written since', async () => {
  const [n, other] = await twoReady(LED);
  const id = await say(LED, { value: 'yes' });
  assert.deepEqual([loadKit(n, root).cv.new_wording, loadKit(other, root).cv.new_wording], [[], []], 'said once for both');
  await answerQuestion(id, { value: 'no' }, root);
  assert.deepEqual([(await find(n)).stage, (await find(other)).stage], ['looked', 'looked']);
  writeFileSync(file(other), JSON.stringify(page('Built billing in Go.'))); // written again without it
  saveKit(other, { cv: { ...loadKit(other, root).cv, untrue: [] } }, root);
  await takeBack(id, root);
  assert.deepEqual([loadKit(n, root).cv.new_wording, loadKit(other, root).cv.new_wording], [[LED], []]);
});

test('a line on two CVs is one question, and two long lines that start alike are two', async () => {
  const start = 'Built the retrieval service that answers clinical questions for eight hundred nurses';
  await twoReady(`${start} and cut its cost by half.`, `${start} and led the team that ran it.`);
  const lines = openQuestions(await now(), root).filter((q) => q.kind === 'line');
  assert.equal(lines.length, 2);
  assert.equal(new Set(lines.map((q) => q.id)).size, 2);
  assert.match(lines[0].why, /^I put it on your CVs for \S+.* and /);
});

test('a claim that is one sentence of its line is asked about beside that line, and settled alone', async () => {
  const cv = { candidate: { title: 'Billing Engineer' }, experience: [{ role: 'Engineer', company: 'Oakline', bullets: [`Built billing in **Go**. ${LED} ${ON_CALL}`] }], projects: [{ name: '[Orbit](https://example.com/o)', badge: '40 users', description: 'A search for maps. It runs offline.' }], skills: [{ category: 'Tools', items: 'Go | Quiet hours' }] };
  const claims = { [LED]: 'experience.0.bullets.0', [`${LED} ${ON_CALL}`]: 'experience.0.bullets.0', 'Orbit: A search for maps.': 'projects.0.description', 'It runs offline.': 'projects.0.description', '40 users': 'projects.0.badge', 'Quiet hours': 'skills.0.items', 'Billing Engineer': 'candidate.title', 'Built billing': null, billing: null, 'Led the move': null };
  for (const [claim, at] of Object.entries(claims)) assert.deepEqual([lineHolding(cv, claim), says(cv, claim)], [at, at !== null], claim);

  const [n, other] = await twoReady(LED);
  const whole = `${LED} ${ON_CALL}`;
  writeFileSync(file(n), JSON.stringify(page(whole)));
  saveKit(n, { cv: { ...loadKit(n, root).cv, new_wording: [LED, ON_CALL] } }, root);
  const asked = async () => linesToAsk(await find(n), root).map(({ line }) => line);
  assert.deepEqual(await asked(), [LED, ON_CALL]);
  await answerQuestion(linesToAsk(await find(n), root)[0].id, { value: 'yes' }, root);
  assert.deepEqual([await asked(), loadKit(n, root).cv.new_wording, loadKit(other, root).cv.new_wording], [[ON_CALL], [ON_CALL], []]);
  // A line and a sentence of it are one question, and its answer is for both.
  saveKit(n, { cv: { ...loadKit(n, root).cv, new_wording: [ON_CALL, whole] } }, root);
  assert.deepEqual(await asked(), [whole]);
  await answerQuestion(linesToAsk(await find(n), root)[0].id, { value: 'yes' }, root);
  assert.deepEqual(loadKit(n, root).cv.new_wording, []);
});

test('the same words in another form make nothing untrue', () => {
  for (const [a, b] of [['08/2020 - March 2022', '08/2020 – 03/2022'], ['Dez. 2019', '12/2019'], ['2018 to 2019', '2018-2019'], ['mars 2021 - déc. 2022', '03.2021 - 12.2022'], ['2022-03', 'Mar 2022'], ['Kotlin -  java', 'Kotlin – Java']]) assert.ok(sameButForm(a, b), `${a} is ${b}`);
  for (const [a, b] of [['03/2022', '04/2022'], ['01/03/2022', '03/2022'], ['January 2020 - now', '01/2020 - 2022'], ['Led a team of 3', 'Led a team of 4']]) assert.ok(!sameButForm(a, b), `${a} is not ${b}`);
});

test('a longer sentence is another claim', () => {
  assert.equal(says(page(LED), LED), true);
  assert.equal(says(page('Led the move of search to a new index with no downtime for one team.'), LED), false);
  const aside = { experience: [], projects: [{ name: 'Orbit', description: 'A search', bullets: [LED] }] };
  assert.deepEqual([says(aside, LED), says({ ...aside, hidden: ['projects'] }, LED)], [true, false], 'an employer does not see a hidden section');
});

test('a line that is not true stays marked until it is off the page and out of the letter', async () => {
  assert.equal(says(page('Taught 150 pupils with [the atlas](https://example.com/atlas).'), 'Taught 150 pupils with [the atlas](https://example.com/atlas).'), true, 'a link in it changes nothing');
  const [n] = await twoReady('Taught 150 pupils.');
  const marks = () => { markAgain(n, root); return loadKit(n, root).cv.untrue.map(({ line }) => line); };
  saveKit(n, { cv: { ...loadKit(n, root).cv, untrue: [{ line: 'Taught 150 pupils.', instead: 'Taught 180 pupils' }] }, letter: 'I taught 150 pupils.' }, root);
  assert.deepEqual(marks(), ['Taught 150 pupils.'], 'they changed another line by hand');
  writeFileSync(file(n), JSON.stringify(page('Taught 180 pupils.')));
  assert.deepEqual(marks(), ['Taught 150 pupils.'], 'the letter still says it');
  saveKit(n, { letter: 'I taught 180 pupils.' }, root);
  assert.deepEqual(marks(), []);
});

test('an answer about one line asks for a new CV only where that line stands', async () => {
  const [n, other] = await twoReady(LED);
  const rota = [{ line: ON_CALL, instead: null }];
  writeFileSync(file(other), JSON.stringify(page(ON_CALL)));
  saveKit(other, { cv: { ...loadKit(other, root).cv, new_wording: [], untrue: rota } }, root);
  const id = await say(LED, { value: 'yes' });
  const asked = () => listWork(root).filter(({ kind }) => kind === 'cv').map(({ subject }) => subject);
  assert.deepEqual(asked(), []);
  await answerQuestion(id, { value: 'no' }, root);
  assert.deepEqual([asked(), loadKit(other, root).cv.untrue], [[loadKit(n, root).job_id], rota]);
});

const unix = { skip: process.platform === 'win32' && 'a script cannot stand in for a program there' };

/** A stand-in for Claude. Each time it is asked, it first does `before`, and then answers with the next of these. */
function writer(t, answers, before) {
  const bin = path.join(root, 'bin');
  mkdirSync(bin, { recursive: true });
  writeFileSync(path.join(bin, 'claude.mjs'), `import { existsSync, readFileSync, writeFileSync } from 'node:fs';
const [root, count] = ${JSON.stringify([root, path.join(bin, 'count')])};
if (process.argv[2] === 'auth') { console.log('{"loggedIn": true}'); process.exit(); }
let asked = '';
for await (const some of process.stdin) asked += some;
const n = existsSync(count) ? Number(readFileSync(count, 'utf8')) : 0;
writeFileSync(count, String(n + 1));
if (!n) { ${before} }
const said = ${JSON.stringify(answers)}[n];
if (said.letter) said.answers = asked.match(/<questions>\\n([^]*?)\\n<\\/questions>/)[1].match(/^\\d+\\./gm).map(() => ({ question: 'x', answer: '', needs_you: true }));
console.log(JSON.stringify({ is_error: false, structured_output: said, usage: {} }));
`);
  writeFileSync(path.join(bin, 'claude'), `#!/bin/sh\nexec '${process.execPath}' '${path.join(bin, 'claude.mjs')}' "$@"\n`, { mode: 0o755 });
  const { PATH } = process.env;
  process.env.PATH = `${bin}:${PATH}`;
  t.after(() => { process.env.PATH = PATH; });
  return () => Number(readFileSync(path.join(bin, 'count'), 'utf8'));
}

test('a letter that I wrote while they took a line out of their history waits for them, as nobody has seen it', unix, async (t) => {
  const [n] = await twoReady();
  const own = path.join(root, 'cv.md');
  const line = 'Taught 6 backend engineers to read an evaluation report';
  writeFileSync(own, readFileSync(own, 'utf8').replace(/^- Taught \*\*6 backend.*$/m, `- ${line}`));
  writeFileSync(file(n), readFileSync(path.join(root, 'data', 'cv-approved.json')));
  writer(t, [{ letter: 'Hello. I taught 6 backend engineers to read an evaluation report.' }], `writeFileSync('${own}', readFileSync('${own}', 'utf8').replace('- ${line}\\n', ''));`);
  await doWork({ kind: 'letter', subject: loadKit(n, root).job_id, input: null }, () => {});
  assert.match(loadKit(n, root).letter, /^Hello\. I taught 6/);
  assert.deepEqual(loadKit(n, root).cv.untrue, [{ line: 'I taught 6 backend engineers to read an evaluation report.', instead: null }]);
});

test('a line they press for while I write that CV comes off it, also when the page before it read better', unix, async (t) => {
  const [n, other] = await twoReady();
  const main = JSON.parse(readFileSync(path.join(root, 'data', 'cv-approved.json'), 'utf8'));
  for (const one of [n, other]) writeFileSync(file(one), JSON.stringify(main));
  for (const name of ['x.html', 'x.pdf']) writeFileSync(path.join(root, 'output', name), 'the page before');
  const doubts = [{ quote: null, doubt: 'No scale is given.', fix: 'Say how many people used it.', needs_fact: false }];
  saveKit(n, (kit) => ({ letter: null, cv: { ...kit.cv, review: { advance: 'maybe', doubts } } }), root);
  const kit = readdirSync(path.join(root, 'data', 'applications')).map((name) => path.join(root, 'data', 'applications', name)).find((name) => Number(path.basename(name, '.json')) === Number(n));
  const line = main.experience[0].bullets.at(-1);
  const draft = (jobs) => ({ headline: main.candidate.title, experience: jobs.map((job) => ({ job: `${job.role}, ${job.company}`, bullets: job.bullets })), projects: main.projects ?? [], skills: main.skills, awards: [], certifications: [], asks: [], left_out: [] });
  const without = main.experience.map((job) => ({ ...job, bullets: job.bullets.filter((one) => one !== line) }));
  const times = writer(t, [draft(main.experience), draft(without), { advance: 'no', doubts: [] }], `const kit = JSON.parse(readFileSync('${kit}', 'utf8')); kit.cv.untrue = [{ line: ${JSON.stringify(line.replaceAll('**', ''))}, instead: null }]; writeFileSync('${kit}', JSON.stringify(kit));`);
  await doWork({ kind: 'cv', subject: loadKit(n, root).job_id, input: { improve: true } }, () => {});
  const { cv } = loadKit(n, root);
  assert.deepEqual([says(JSON.parse(readFileSync(path.join(root, cv.json), 'utf8')), line.replaceAll('**', '')), cv.untrue, times()], [false, [], 3]);
});
