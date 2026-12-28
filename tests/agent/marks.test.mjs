import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const root = mkdtempSync(path.join(os.tmpdir(), 'callback-marks-'));
process.env.CALLBACK_ROOT = root;
const { makeDemo } = await import('../../agent/demo.mjs');
await makeDemo(root, { pdfs: false });
const { checkMarksAgain } = await import('../../agent/cv.mjs');
const { loadKit, saveKit } = await import('../../agent/kits.mjs');
const { approvedCv } = await import('../../agent/person.mjs');
test.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

test('a line that waits to be confirmed is checked again, and only one I still cannot prove keeps waiting', async () => {
  const page = structuredClone({ awards: [], certifications: [], ...approvedCv(root) });
  const mine = 'Kept the reviewers calm on a hard week';
  page.experience[0].bullets.push(mine);
  writeFileSync(path.join(root, 'output', 'page.json'), JSON.stringify(page));
  saveKit(1, { cv: { json: 'output/page.json', new_wording: [page.experience[0].bullets[0], mine] } }, root);
  await checkMarksAgain(root);
  assert.deepEqual(loadKit(1, root).cv.new_wording, [mine]);
  // A page that no longer passes keeps all it asks about.
  page.experience[0].bullets.push('Saved $94,772 a year');
  writeFileSync(path.join(root, 'output', 'page.json'), JSON.stringify(page));
  saveKit(1, ({ cv }) => ({ cv: { ...cv, new_wording: [page.experience[0].bullets[0], mine] } }), root);
  await checkMarksAgain(root);
  assert.equal(loadKit(1, root).cv.new_wording.length, 2);
  // An old application with a PDF and no page behind it stops nothing.
  saveKit(1, { cv: { pdf: 'output/x.pdf', new_wording: [mine] } }, root);
  await checkMarksAgain(root);
  assert.deepEqual(loadKit(1, root).cv.new_wording, [mine]);
});
