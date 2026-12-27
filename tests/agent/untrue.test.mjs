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
const { history } = await import('../../agent/person.mjs');
const { answerQuestion, openQuestions, questionsNow, takeBack } = await import('../../agent/questions.mjs');
const { today } = await import('../../agent/today.mjs');
const { deniedClaim, deniedWords, markAgain, says, untrueLines, untrueOn, withoutThem } = await import('../../agent/untrue.mjs');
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

test('a longer sentence is another claim', () => {
  assert.equal(says(page(LED), LED), true);
  assert.equal(says(page('Led the move of search to a new index with no downtime for one team.'), LED), false);
});

test('a line that is not true stays marked until it is off the page and out of the letter', async () => {
  const [n] = await twoReady('Taught 150 pupils.');
  const marks = () => { markAgain(n, root); return loadKit(n, root).cv.untrue.map(({ line }) => line); };
  saveKit(n, { cv: { ...loadKit(n, root).cv, untrue: [{ line: 'Taught 150 pupils.', instead: 'Taught 180 pupils' }] }, letter: 'I taught 150 pupils.' }, root);
  assert.deepEqual(marks(), ['Taught 150 pupils.'], 'they changed another line by hand');
  writeFileSync(file(n), JSON.stringify(page('Taught 180 pupils.')));
  assert.deepEqual(marks(), ['Taught 150 pupils.'], 'the letter still says it');
  saveKit(n, { letter: 'I taught 180 pupils.' }, root);
  assert.deepEqual(marks(), []);
});
