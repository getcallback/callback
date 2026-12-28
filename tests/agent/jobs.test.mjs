import assert from 'node:assert/strict';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import { tmpdir } from 'node:os';
import { makeDemo } from '../../agent/demo.mjs';
import { loadJobs } from '../../agent/jobs.mjs';
import { loadReads, saveNote } from '../../agent/job-reads.mjs';
import { writeWhole } from '../../agent/kits.mjs';

test('the list is made once, and again as soon as any file it is made from changes', async (t) => {
  const root = fs.mkdtempSync(path.join(tmpdir(), 'callback-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  await makeDemo(root, { pdfs: false });
  const asked = new Set();
  for (const name of ['readFileSync', 'existsSync']) {
    const real = fs[name];
    t.mock.method(fs, name, (file, ...rest) => { if (String(file).startsWith(root)) asked.add(String(file)); return real(file, ...rest); });
  }
  syncBuiltinESMExports();
  const list = loadJobs(root);
  t.mock.restoreAll();
  syncBuiltinESMExports();

  assert.equal(loadJobs(root), list, 'nothing changed');
  assert.ok(asked.size > 20, [...asked].join('\n'));
  for (const file of asked) {
    const before = loadJobs(root);
    if (fs.existsSync(file)) writeWhole(file, `${fs.readFileSync(file, 'utf8')}\n`);
    else writeWhole(file, file.endsWith('.json') ? '[]' : '');
    assert.notEqual(loadJobs(root), before, `a change in ${path.relative(root, file)} is not seen`);
  }

  const [{ id }] = loadJobs(root).filter(({ said, state }) => !said && state === 'read');
  saveNote(id, { said: 'fake', said_of: loadReads(root).get(id).url }, root);
  assert.equal(loadJobs(root).find((job) => job.ids.includes(id)).said, 'fake');
  const later = new Date(Date.now() + 3 * 86_400_000);
  assert.equal(loadJobs(root, { now: later }).find((job) => job.ids.includes(id)).ageDays, loadJobs(root).find((job) => job.ids.includes(id)).ageDays + 3, 'an age is from now');
  assert.throws(() => { loadJobs(root)[0].score = 5; }, TypeError, 'one caller cannot change the list of the others');
});
