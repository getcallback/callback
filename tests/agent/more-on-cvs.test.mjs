import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { afterEdit, firstCv } from '../../agent/grow.mjs';
import { loadKit, saveKit } from '../../agent/kits.mjs';
import { cvsToUpdate, noteAdded, stillOld, updateCvs, writeMarked } from '../../agent/more-on-cvs.mjs';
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

test('a number they put right is found wherever I still say the old one, and such a CV waits to be written again', () => {
  mkdirSync(path.join(root, 'config'), { recursive: true });
  const line = (n) => `Taught physics to ${n} pupils a year, aged 11 to 18`;
  writeFileSync(path.join(root, 'config', 'profile.yml'), JSON.stringify({ narrative: { superpowers: [`${line(150)}.`, 'Ran 150 miles for charity'] } }));
  const own = (n) => CV.replace('- Moved training to a pipeline', `- Moved training to a pipeline\n- ${line(n)}`);
  const says = (i, ...bullets) => writeFileSync(path.join(root, 'output', `${i}.json`), JSON.stringify({ experience: [{ company: 'Fernway', role: 'Engineer', bullets }], skills: [] }));
  says(0, 'Taught physics to **150** pupils', 'Moved training to a pipeline');
  says(1, line(150)); // sent
  says(2, 'Moved training to a pipeline');
  says(3, 'Moved training to a pipeline');
  saveKit(4, { letter: 'Hello. I taught physics to 150 pupils.', answers: [{ question: 'Pupils?', answer: line(150), from_you: true }] }, root);
  const marks = () => [1, 2, 3, 4].map((n) => (loadKit(n, root).cv.untrue ?? []).map((one) => [one.line, one.instead]));
  const at = (old) => old.map(({ company, line: words, now }) => [company, words, now]);
  const found = [[null, `${line(150)}.`, `${line(180)}.`], ['Northwind', 'Taught physics to 150 pupils', line(180)], ['Oakline', 'I taught physics to 150 pupils.', line(180)]];
  assert.deepEqual(at(stillOld(own(150), own(180), root)), found);
  const marked = [[['Taught physics to 150 pupils', line(180)]], [], [], [['I taught physics to 150 pupils.', line(180)]]];
  assert.deepEqual(marks(), marked, 'what they sent stays, and so does a CV that never said it');
  assert.deepEqual([at(stillOld(own(150), own(180), root)), marks()], [found, marked], 'asked twice, it finds the same');
  for (let i = 0; i < 2; i += 1) assert.deepEqual(at(stillOld(own(180), own(190), root)), found.map(([company, words, now]) => [company, words, now.replace('180', '190')]).map(([company, words, now]) => [company, words, company ? now : line(190)]), 'put right a second time before I wrote it again');
  assert.deepEqual(marks()[0], [['Taught physics to 150 pupils', line(190)]]);
  const before = listWork(root).length;
  writeMarked(root, ['1', '2']);
  assert.deepEqual(listWork(root).slice(before).map(({ kind, label, input }) => [kind, label, input]), [], 'the CV that is on its way already is asked for once');
  stillOld(own(190), own(150), root);
  assert.deepEqual(marks(), [[], [], [], []], 'taken back');
  assert.deepEqual(at(stillOld(own(150), CV, root)).map(([company, , now]) => [company, now]), [[null, null], ['Northwind', null], ['Oakline', null]], 'a line they took out of their history');
  assert.deepEqual(stillOld(CV, CV.replace('2022 - 2023', '2021 - 2023'), root), [], 'a date is printed again, and no words change');
  says(2, 'Moved training to a pipeline');
  assert.deepEqual(at(stillOld(CV, CV.replace('### Fernway', '### Fernway Labs'), root)).filter(([company]) => company === 'Kitebird'), [['Kitebird', 'Engineer, Fernway', 'Engineer, Fernway Labs']]);
});
