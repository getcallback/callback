import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const root = mkdtempSync(path.join(os.tmpdir(), 'callback-demo-'));
process.env.CALLBACK_ROOT = root;
const { makeDemo } = await import('../../agent/demo.mjs');
const { loadJobs, viewOf } = await import('../../agent/jobs.mjs');
const { loadApplications } = await import('../../agent/applications.mjs');
const { toCheck } = await import('../../agent/grounding.mjs');
const { loadKit } = await import('../../agent/kits.mjs');
const { loadPost } = await import('../../agent/job-reads.mjs');
const { linksNow } = await import('../../agent/links.mjs');
test.after(() => rmSync(root, { recursive: true, force: true }));

test('the demo fills every list, and never writes over a folder with something in it', async () => {
  await makeDemo(root, { pdfs: false });
  const views = new Set(loadJobs(root, { years: 5 }).map(viewOf));
  assert.deepEqual([...views].sort(), ['applied', 'best', 'closed', 'fake', 'passed', 'stretch', 'weak']);
  const stages = new Set(loadApplications(root).map((a) => a.stage));
  for (const stage of ['interview', 'applied', 'looked', 'closed']) assert.ok(stages.has(stage), stage);
  assert.equal(linksNow(root).length, 3, 'and the page of jobs that only they can open');
  assert.doesNotMatch(readFileSync(path.join(root, 'data', 'job-reads.jsonl'), 'utf8'), /https:\/\/(?!jobs\.example\.com)/);
  await assert.rejects(makeDemo(root, { pdfs: false }), /not empty/);
});

test('the best jobs of the demo stand in the order I would look at them, each with a sentence that passes the check on a real one', async () => {
  const { makeShortlist } = await import('../../agent/shortlist.mjs');
  const best = () => loadJobs(root, { years: 5 }).filter((job) => job.rank).map(({ company, rank, why_here }) => ({ company, rank, why_here }));
  const shown = best();
  assert.deepEqual(shown.map(({ company, rank }) => [company, rank]), ['Lumen Labs', 'Quillstack', 'Orrery Science', 'Hollis Voice', 'Mosslight', 'Pinwheel Data', 'Larkspur Learning', 'Birchwell', 'Pennant Supply', 'Halden Books'].map((company, i) => [company, i + 1]));
  await makeShortlist(root, { ask: async ({ prompt, check }) => {
    const number = Object.fromEntries([...prompt.matchAll(/<job n="(\d+)">\n.+ at (.+?), /g)].map(([, n, company]) => [company, Number(n)]));
    const answer = { order: shown.map(({ company, why_here }) => ({ n: number[company], why_here })) };
    assert.equal(check(answer, 0), null);
    return answer;
  } });
  assert.deepEqual(best(), shown);
});

test('what is new at an employer of the demo, and what its study says of it, would pass the check on a real one', async () => {
  const [{ checkResearch }, { checkEvaluation }, { allResearch }, { newThere, sizeOf }] = await Promise.all(['../../agent/research.mjs', '../../agent/evaluate.mjs', '../../agent/companies.mjs', '../../web/src/lib/new-there.mjs'].map((file) => import(file)));
  const all = [...allResearch(root).values()];
  const news = all.flatMap(({ new_there }) => new_there);
  assert.deepEqual([news.length, all.flatMap((one) => newThere(one)).length], [3, 3], 'and none of it is old');
  assert.equal(checkResearch({ new_there: news }, news.map(({ source, quote, when }) => `${source} ${when} ${quote}`).join('\n')), null);
  assert.deepEqual([...new Set(all.map(sizeOf))].sort(), ['About 140 people', 'About 60 people']);
  const studies = loadApplications(root).map(({ n, job_id }) => ({ post: loadPost(job_id, root), ...loadKit(n, root) }));
  for (const { company, post, evaluation: { close_to, try_first, ...rest }, research } of studies) {
    const about = { post, about: '', pages: Object.values(research).flat().map(({ source }) => source), last: true };
    assert.equal(checkEvaluation({ ...rest, close_to, try_first, needs: [], fit_why: null, pay: null }, about), null, company);
  }
  assert.equal(studies.filter(({ evaluation }) => evaluation.try_first).length, 1);
});

test('the CV in the demo passes every check a real one goes through, and so do the lines found for it', async () => {
  const { buildCv, cvFiles, sameOpening, unproven } = await import('../../agent/cv.mjs');
  const { wrongEntries } = await import('../../agent/grow.mjs');
  const { approvedCv } = await import('../../agent/person.mjs');
  const { knownOf, theirWords } = await import('../../agent/told.mjs');
  const [cv, approved] = [readFileSync(path.join(root, 'cv.md'), 'utf8'), approvedCv(root)];
  assert.ok(approved.experience.some(({ role }) => role === approved.candidate.title), `"${approved.candidate.title}" is no title they held`);
  mkdirSync(path.join(root, 'output'), { recursive: true });
  for (const jobs of [3, 2]) { // their own CV, and the page for a job, which leaves the internship out
    const page = { ...approved, experience: approved.experience.slice(0, jobs) };
    assert.deepEqual(unproven(page, approved, theirWords(knownOf(root))), { wrong: null, fresh: [] });
    assert.equal(sameOpening(page.experience.flatMap((job) => job.bullets)), null);
    const { wrong, polish, unsure } = await buildCv(page, cvFiles('000', `Page ${jobs}`, 'Tara Quill', root));
    assert.deepEqual({ wrong, polish, unsure }, { wrong: undefined, polish: null, unsure: [] });
  }
  const { entries } = JSON.parse(readFileSync(path.join(root, 'data', 'found.json'), 'utf8'));
  for (const entry of entries) assert.equal(wrongEntries([entry], { cv, theirs: `${cv}\n${entry.facts.map(({ quote }) => quote).join('\n')}` }), null, entry.title);
});

test('opening the interview in the demo asks Claude for nothing, because its plan is there', async () => {
  const { planAhead, viewSession } = await import('../../agent/interview.mjs');
  const { listWork } = await import('../../agent/work.mjs');
  const { n } = loadApplications(root).find((a) => a.company === 'Oakline Health');
  const { plan, working, problems } = viewSession(planAhead(n, root), root);
  assert.deepEqual([working.plan, problems.plan, listWork(root)], [false, null, []]);
  const { checkPlan } = await import('../../agent/interview-ai.mjs');
  const suggested = (says) => ({ asks_about: 'them', sentences: [{ says, from: [says] }] });
  const days = plan.days.map(({ date }) => date);
  assert.equal(checkPlan({ ...plan, anchor: suggested(plan.anchor), likely: plan.likely.map((q) => ({ ...q, open_with: suggested(q.open_with) })) }, { from: days[0], to: days.at(-1), minutes: 120, sources: readFileSync(path.join(root, 'cv.md'), 'utf8'), given: '', job: '' }, 1), null, 'it would pass the check on a real one');
});

test('every letter in the demo would pass the check on a real one, beside all the others', async () => {
  const { checkApplication } = await import('../../agent/application.mjs'); // it makes a folder as it loads
  const cv = readFileSync(path.join(root, 'cv.md'), 'utf8');
  const kits = loadApplications(root).map((a) => loadKit(a.n, root)).filter((kit) => kit?.letter);
  assert.equal(kits.length, 8);
  for (const { company, letter, job_id } of kits) {
    const post = loadPost(job_id, root);
    const used = { letters: kits.filter((kit) => kit.company !== company).map((kit) => kit.letter), answers: [] };
    assert.equal(checkApplication({ letter, answers: [] }, { questions: [], sources: `${cv} ${post}`, own: cv, theirs: post, company, forbidden: [], used }), null, company);
    assert.deepEqual(toCheck(letter, cv, post), [], company);
  }
});
