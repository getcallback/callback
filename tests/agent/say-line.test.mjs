import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const root = mkdtempSync(path.join(os.tmpdir(), 'callback-say-'));
process.env.CALLBACK_ROOT = root;
const { makeDemo } = await import('../../agent/demo.mjs');
await makeDemo(root, { pdfs: false });
const { approvedCv } = await import('../../agent/person.mjs');
const { takeBack, tellOfLine } = await import('../../agent/questions.mjs');
const { waysToSay } = await import('../../agent/say-line.mjs');
const { knownOf } = await import('../../agent/told.mjs');
test.after(() => rmSync(root, { recursive: true, force: true }));
writeFileSync(path.join(root, 'config', 'profile.yml'), 'candidate:\n  full_name: "Tara Quill"\n  email: "tara@example.com"\ncompensation:\n  minimum: "30 LPA"\n');

const cv = approvedCv(root);
const line = cv.experience[0].bullets.find((one) => /2\.4 million claims to a new/.test(one));
const row = { rows: 2, last: 0.4 };
const ways = async (own, ...versions) => (await waysToSay({ page: cv, line: own, how: 'stronger', row, ask: async () => ({ lines: [{ n: 1, versions }] }) })).map(({ text }) => text);

test('of the other ways to say a line only those are offered that the page could be saved with', async () => {
  const good = 'Moved all 2.4 million claims to a new search index **with no downtime**, by filling it beside the old one';
  assert.deepEqual(await ways(line, good, good.replace('2.4', '4.8'), 'Led a team that moved 2.4 million claims to a new search index with no downtime', `${good}, for at least 30 LPA`), [good]);
  assert.deepEqual(await ways(line, 'Responsible for moving all 2.4 million claims to a new search index **with no downtime**', good), [good], 'none opens with a duty');
  assert.deepEqual(await ways(cv.candidate.title, '**Senior AI Engineer**: search, evaluation', 'Principal AI Engineer: search', 'Senior AI Engineer: search and ranking and evaluation of answers over many claims'), ['Senior AI Engineer: search, evaluation']);
});

test('a line that is not on the page as I check it gets no versions, and a headline of their own that names no job stops none', async () => {
  const lie = 'Led a team of 40 engineers that moved 9.9 million claims and saved $12 million a year';
  assert.deepEqual(await ways(`${line} `, lie), [], 'nothing would be checked');
  const file = path.join(root, 'data', 'cv-approved.json');
  const was = readFileSync(file, 'utf8');
  for (const title of ['Search and retrieval specialist', undefined]) {
    writeFileSync(file, JSON.stringify({ ...cv, candidate: { ...cv.candidate, title } }));
    const good = 'Moved all 2.4 million claims to a new search index **with no downtime**, by filling it beside the old one';
    assert.deepEqual(await ways(line, good, lie), [good], String(title));
  }
  writeFileSync(file, was);
});

test('what they tell me beside a line is in their history for the next version, a second fact is added to the first, and all of it can be taken back', async () => {
  const more = 'Moved all 2.4 million claims to a new search index **with no downtime** in 11 nights';
  assert.deepEqual(await ways(line, more), []);
  const told = await tellOfLine({ line, words: 'The move of the claims to the new search index took 11 nights' }, root);
  assert.deepEqual(await ways(line, more), [more]);
  await tellOfLine({ line, words: 'Two people did it' }, root);
  assert.match(knownOf(root), /11 nights Two people did it/);
  assert.ok(told, 'the answer is there to be changed');
  await tellOfLine({ line, words: 'Two people did it' }, root);
  assert.doesNotMatch(knownOf(root), /did it Two people did it/, 'a second try after an error says nothing twice');
  await takeBack(told.q?.id ?? told.id, root);
  assert.doesNotMatch(knownOf(root), /11 nights/);
});

test('a fact beside a line never puts that line into their history', async () => {
  const typed = [`${line.replace('2.4', '9.9')} and led a team of 40 engineers`, 'Ran a bakery for 40 people'];
  for (const own of typed) await tellOfLine({ line: own, of: 'Kitebird Labs', words: 'About 300 adjusters use it' }, root);
  const known = knownOf(root).replaceAll('**', '');
  assert.doesNotMatch(known, /9\.9 million|40 engineers|bakery/);
  assert.match(known, /^- Moved all 2\.4 million claims [^\n]*: About 300 adjusters use it/m, 'it stands behind the line of theirs that this one is about');
  assert.match(known, /^- Kitebird Labs: About 300 adjusters use it/m);
});
