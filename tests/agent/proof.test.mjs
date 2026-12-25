import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

const root = mkdtempSync(path.join(tmpdir(), 'proof-'));
process.env.CALLBACK_ROOT = root;
const { makeDemo } = await import('../../agent/demo.mjs');
const { applicationsNow } = await import('../../agent/applications.mjs');
const { loadKit, saveKit } = await import('../../agent/kits.mjs');
const { history } = await import('../../agent/person.mjs');
const { takeBack, tellOnCv, told } = await import('../../agent/questions.mjs');
const { listWork } = await import('../../agent/work.mjs');
test.after(() => rmSync(root, { recursive: true, force: true }));

test('a gap in a CV is closed where it is seen, with their words and none of the employer\'s', async () => {
  await makeDemo(root, { pdfs: false });
  const applications = await applicationsNow(root);
  const ready = applications.find((a) => a.stage === 'looked');
  const need = '5+ years with "Terraform" at scale';
  const doubt = 'You do not say how many people used it.';
  saveKit(ready.n, { cv: { asks: [{ need, line: null }, { need: 'Python', line: 'Built it in Python' }], new_wording: ['Wrote the billing tool.'], review: { doubts: [{ doubt, quote: 'the billing tool', fix: 'x', needs_fact: true }, { doubt: 'Too long.', quote: null, fix: 'x', needs_fact: false }] } } }, root);
  const jobs = () => listWork(root).filter((item) => item.kind === 'cv' && item.subject === ready.job_id).map((item) => item.input);
  const waits = () => (loadKit(ready.n, root).cv.told ?? []).map(({ words, done, gone }) => [words, Boolean(done), Boolean(gone)]);
  await assert.rejects(tellOnCv({ n: ready.n, need: 'Python', words: 'I have used it for years' }, root), /has changed since/, 'the page proves that one');
  await assert.rejects(tellOnCv({ n: ready.n, doubt: 'Too long.', words: 'I like long pages, all of them' }, root), /has changed since/, 'and no fact settles a page that is too long');
  await tellOnCv({ n: ready.n, need: need.replace('"Terraform"', '“Terraform”'), words: 'moved our two regions to it' }, root);
  assert.match(history(root), /\n- Terraform: moved our two regions to it\n/);
  assert.doesNotMatch(history(root), /5\+ years with/, 'what the post asks for is not a fact about them');
  assert.deepEqual([waits(), jobs()], [[['moved our two regions to it', false, false]], [{ told: true }]]);
  await assert.rejects(tellOnCv({ n: ready.n, doubt, words: 'About forty' }, root), /one whole sentence/);
  await tellOnCv({ n: ready.n, doubt, words: 'Forty finance teams used the billing tool every week' }, root);
  assert.match(history(root), /\n- Forty finance teams used/, 'a line they have not confirmed does not become a fact with it');
  assert.equal(waits().length, 2);
  const mine = told(root).answers.filter((q) => q.kind === 'proof');
  assert.deepEqual(mine.map((q) => q.quote).sort(), [need, doubt].sort(), 'both can be changed under You');

  // One was written in, the other was not yet. Taking both back takes the first out of the page.
  saveKit(ready.n, (kit) => ({ cv: { ...kit.cv, told: kit.cv.told.map((said) => (said.about === need ? { ...said, done: true } : said)) } }), root);
  for (const { id } of mine) await takeBack(id, root);
  assert.deepEqual(waits(), [['moved our two regions to it', false, true]]);
  assert.doesNotMatch(history(root), /two regions|Forty finance/);
  await assert.rejects(tellOnCv({ n: applications.find((a) => a.stage === 'applied').n, need, words: 'moved our two regions to it' }, root), /no longer waiting/);
});
