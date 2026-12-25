import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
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
test.after(() => rmSync(root, { recursive: true, force: true }));

test('the demo fills every list, and never writes over a folder with something in it', async () => {
  await makeDemo(root, { pdfs: false });
  const views = new Set(loadJobs(root, { years: 5 }).map(viewOf));
  assert.deepEqual([...views].sort(), ['applied', 'best', 'closed', 'fake', 'passed', 'stretch', 'weak']);
  const stages = new Set(loadApplications(root).map((a) => a.stage));
  for (const stage of ['interview', 'applied', 'looked', 'closed']) assert.ok(stages.has(stage), stage);
  assert.doesNotMatch(readFileSync(path.join(root, 'data', 'job-reads.jsonl'), 'utf8'), /https:\/\/(?!jobs\.example\.com)/);
  await assert.rejects(makeDemo(root, { pdfs: false }), /not empty/);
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
