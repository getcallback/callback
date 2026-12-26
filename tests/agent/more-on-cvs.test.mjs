import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { afterEdit, firstCv } from '../../agent/grow.mjs';
import { saveKit } from '../../agent/kits.mjs';
import { cvsToUpdate, noteAdded, updateCvs } from '../../agent/more-on-cvs.mjs';
import { listWork } from '../../agent/work.mjs';

const root = mkdtempSync(path.join(tmpdir(), 'callback-more-'));
test.after(() => rmSync(root, { recursive: true, force: true }));
for (const dir of ['data/applications', 'output']) mkdirSync(path.join(root, dir), { recursive: true });
const JOBS = [['Northwind', 'Evaluated', ['Python', 'reranking', 'FastAPI']], ['Fernway', 'Applied', ['reranking', 'FastAPI']], ['Kitebird', 'Evaluated', ['Swift']], ['Oakline', 'Evaluated', ['reranking', 'search']]];
writeFileSync(path.join(root, 'data', 'applications.md'), `# Applications Tracker\n\n| # | Date | Company | Role | Score | Status | PDF | Report | Notes | URL |\n|---|------|---------|------|-------|--------|-----|--------|-------|-----|\n${JOBS.map(([company, status], i) => `| ${i + 1} | 2026-10-01 | ${company} | Engineer | 4.2/5 | ${status} | ✅ | [${i + 1}](reports/00${i + 1}-job-2026-10-01.md) |  | https://example.com/${i} |`).join('\n')}\n`);
JOBS.forEach(([company, , keywords], i) => {
  writeFileSync(path.join(root, 'output', `${i}.json`), JSON.stringify({ skills: [{ category: 'Languages', items: 'Python' }] }));
  saveKit(i + 1, { job_id: `00000000000${i}`, company, title: 'Engineer', evaluation: { needs: [], keywords }, cv: { json: `output/${i}.json` }, letter: 'Hello' }, root);
});

test('only a CV that is not sent, for a job that asks for it, can still get what they add', () => {
  noteAdded(['- Baked bread every Sunday', '- Wrote a script in Python'], root);
  assert.deepEqual(cvsToUpdate(root), [], 'one more line about what the page shows already is no reason to write it again');
  for (let i = 0; i < 2; i += 1) noteAdded(['- Moved the reranking service to FastAPI'], root);
  assert.deepEqual(cvsToUpdate(root).map(({ company, lines }) => [company, lines]).sort(), [['Northwind', 1], ['Oakline', 1]], 'the same line counts once, and the one that went out stays as it is');
  let started = 0;
  assert.deepEqual(updateCvs(['1', '2'], root, () => { started += 1; }), []);
  assert.deepEqual([started, listWork(root).map(({ label }) => label)], [1, ['Northwind: CV']]);
  assert.match(listWork(root)[0].input.wish, /reranking service to FastAPI/);
  assert.deepEqual(cvsToUpdate(root).map(({ company }) => company), ['Oakline']);
  updateCvs([], root, () => { throw new Error('nothing to do'); });
  assert.deepEqual(cvsToUpdate(root), []);
});

const CV = `# CV -- Mira

## Work Experience

### Fernway -- Pune

**Engineer**
2022 - 2023

- Moved training to a pipeline

## Projects

- **Kite** (Side Project) -- Checks the wind
- **Tides** (Side Project) -- Draws the tides
`;
test('the approved page follows a change by hand, and I say what it still has', () => {
  const page = firstCv(CV);
  const edited = afterEdit(page, CV, CV.replace('Moved training', 'Moved the training'));
  assert.deepEqual([edited.page.experience[0].bullets, edited.still], [['Moved the training to a pipeline'], []]);
  const gone = afterEdit(page, CV, CV.replace('- **Tides** (Side Project) -- Draws the tides\n', ''));
  assert.deepEqual([gone.page, gone.still], [page, ['Tides', 'Draws the tides']], 'what they took out of their history is still theirs to take off the page');
  const renamed = afterEdit(page, CV, CV.replace('### Fernway', '### Fernway Systems'));
  assert.deepEqual([renamed.page.experience.length, renamed.still], [1, ['Fernway']], 'a new name is no second job');
});
