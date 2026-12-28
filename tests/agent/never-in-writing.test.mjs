/** What no employer may read, on the way a CV, a letter and an answer are really written, with a stand-in for Claude: the least the person would take, and a skill that nothing of theirs proves. */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { writeAnswers, writeApplication } from '../../agent/application.mjs';
import { writeCv } from '../../agent/cv.mjs';
import { formQuestions } from '../../agent/form.mjs';

const root = mkdtempSync(path.join(tmpdir(), 'never-in-writing-'));
process.env.CALLBACK_ROOT = root;
test.after(() => rmSync(root, { recursive: true, force: true }));

// The figure is in their history too, so on the CV no other check has a reason to refuse it.
const PAY = 'Ran the cloud budget of ₹42 lakh for the search team';
const work = { company: 'Kitebird Labs', role: 'Engineer', dates: 'July 2021 to present', location: 'Pune', context: '', bullets: ['Built the search that 200 people use every day to find a claim', 'Moved the index to a new machine without a minute of downtime'] };
const page = { lang: 'en', page_format: 'a4', candidate: { name: 'Tara Quill', title: 'Engineer', phone: '', email: 'tara@example.com', location: 'Pune' }, sections: { experience: 'Experience', education: 'Education', skills: 'Skills' }, experience: [work], education: [{ title: 'BSc Physics', org: 'Example College', year: '2020' }], skills: [{ category: '', items: 'Python | SQL' }], projects: [], awards: [], certifications: [] };
for (const dir of ['data', 'config', 'modes']) mkdirSync(path.join(root, dir));
writeFileSync(path.join(root, 'config', 'profile.yml'), 'compensation:\n  target_range: ₹55 lakh\n  minimum: ₹42 lakh fixed\n  currency: INR\n');
writeFileSync(path.join(root, 'cv.md'), `# CV -- Tara Quill\n\n## Work Experience\n\n### Kitebird Labs -- Pune\n\n**Engineer**\n${work.dates}\n\n- ${work.bullets[0]}\n- ${work.bullets[1]}\n- ${PAY}\n\n## Education\n\n- BSc Physics, Example College (2020)\n\n## Skills\n\n- Python, SQL\n`);
writeFileSync(path.join(root, 'data', 'cv-approved.json'), JSON.stringify(page));

const job = { url: 'https://wellfound.com/jobs/1', title: 'Engineer', company: 'Lumen Labs', place: 'Pune' };
const post = 'Lumen Labs looks for an engineer who knows search and Kubernetes.';
const evaluation = { needs: [], gaps: [], strengths: [] };
const REVEALS = /private pay figure/;
/** As the real one asks: what the check lets through is the answer, and after the last try there is none. */
const says = (answer, tries) => async ({ check }) => {
  let wrong;
  for (const attempt of tries) if (!(wrong = await check(answer, attempt))) return answer;
  throw new Error(wrong);
};

test('a CV with the least they would take, or with a skill nothing proves, is refused', async () => {
  const cv = (bullets, skills, tries) => writeCv({ number: '7', job, post, evaluation, ask: says({ headline: 'Engineer, search', experience: [{ job: 'Engineer, Kitebird Labs', bullets }], projects: [], skills: [{ category: '', items: skills }], awards: [], certifications: [], asks: [], left_out: [] }, tries) });
  assert.ok((await cv(work.bullets, 'Python | SQL', [4])).pdf, 'without them it is a CV');
  await assert.rejects(cv([...work.bullets, PAY], 'Python | SQL', [0, 4]), REVEALS);
  await assert.rejects(cv(work.bullets, 'Python | SQL | Kubernetes', [0]), /"kubernetes" is not in their history/i);
});

test('a letter and an answer with the least they would take are refused', async () => {
  const said = `I ${PAY[0].toLowerCase()}${PAY.slice(1)}.`;
  const { questions } = await formQuestions(job.url);
  const letter = { letter: said, answers: questions.map(() => ({ answer: '', needs_you: true })) };
  await assert.rejects(writeApplication({ job, post, evaluation, research: {}, ask: says(letter, [0, 3]) }), REVEALS);
  const kit = { company: job.company, title: job.title, letter: 'A letter.', evaluation };
  await assert.rejects(writeAnswers({ kit, post, questions: [{ question: 'What did you do there?', options: [] }], ask: says({ answers: [{ question: 'x', answer: said, needs_you: false }] }, [0]) }), REVEALS);
});
