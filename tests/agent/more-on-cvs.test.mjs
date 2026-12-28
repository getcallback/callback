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
  assert.deepEqual([renamed.page.experience.map(({ company }) => company), renamed.still], [['Fernway Systems'], []], 'a new name is no second job');
});

test('a company, a title or a date is put right in one place, and the page keeps what it says in its own way', () => {
  const page = firstCv(CV);
  const job = ({ experience: [{ company, role, location, dates, bullets }], candidate }) => [candidate.title, company, role, location, dates, bullets.length];
  const right = CV.replace('### Fernway -- Pune', '### Fernway Labs -- Goa').replace('**Engineer**\n2022 - 2023', '**Data Engineer**\nMar 2022 - 2023');
  assert.deepEqual(job(afterEdit(page, CV, right).page), ['Data Engineer', 'Fernway Labs', 'Data Engineer', 'Goa', 'Mar 2022 - 2023', 1]);
  const own = { ...page, candidate: { ...page.candidate, title: 'Engineer for boats' }, experience: [{ ...page.experience[0], dates: '2021 - 2023', bullets: ['Moved training, by hand'] }] };
  assert.deepEqual(job(afterEdit(own, CV, right).page), ['Engineer for boats', 'Fernway Labs', 'Data Engineer', 'Goa', '2021 - 2023', 1]);
  const twice = CV.replace('## Projects', '### Fernway -- Pune\n\n**Engineer**\n2018 - 2019\n\n- Wrote tests\n\n## Projects');
  const both = afterEdit(firstCv(twice), twice, twice.replace('2018 - 2019', '2017 - 2019')).page.experience;
  assert.deepEqual(both.map(({ dates, bullets }) => [dates, bullets.length]), [['2022 - 2023', 1], ['2017 - 2019', 1]], 'of two jobs with one name, only the one they changed');
  assert.equal(afterEdit(page, CV, CV.replace('2022 - 2023\n', '')).page.experience[0].dates, '2022 - 2023', 'a job without dates stops every CV');
  const other = CV.replace('### Fernway', '### Oakline').replace('**Engineer**\n2022 - 2023', '**Teacher**\n2015 - 2016').replace('Moved training to a pipeline', 'Taught physics');
  assert.deepEqual(job(afterEdit(page, CV, other).page), job(page), 'another job in its place is not this one put right');
  const described = { ...page, projects: page.projects.map((project) => ({ ...project, description: 'In my words' })) };
  assert.deepEqual(afterEdit(described, CV, CV.replace('**Kite** (Side Project)', '**Kite** (2024)')).page.projects[0], { name: 'Kite', badge: '2024', description: 'In my words' });
});
