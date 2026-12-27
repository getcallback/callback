import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

const root = mkdtempSync(path.join(tmpdir(), 'contact-'));
process.env.CALLBACK_ROOT = root;
test.after(() => rmSync(root, { recursive: true, force: true }));
const { countOutdated, inHistory, onCv, refreshCvs } = await import('../../agent/contact.mjs');
const { makeDemo } = await import('../../agent/demo.mjs');
const { loadApplications } = await import('../../agent/applications.mjs');
const { loadKit, saveKit } = await import('../../agent/kits.mjs');
const { readProfile } = await import('../../agent/person.mjs');
const { answerVisa } = await import('../../agent/sponsor.mjs');
const { writeApplication } = await import('../../agent/application.mjs');
const { printAgain } = await import('../../agent/questions.mjs');
const { listWork } = await import('../../agent/work.mjs');
const { getProfilePath } = await import('../../engine/path-resolver.mjs');

const CV = '# CV -- Tara Quill\n\n**Email:** tara@example.com\n**LinkedIn:** linkedin.com/in/example\n\n## Experience\n\n**Email:** is not a contact line down here\n';

test('a contact detail is changed, added and removed at the top of the history only', () => {
  assert.match(inHistory(CV, 'email', 'new@example.com'), /^\*\*Email:\*\* new@example\.com\n\*\*LinkedIn/m);
  assert.match(inHistory(CV, 'email', 'new@example.com'), /is not a contact line down here/);
  assert.match(inHistory(CV, 'phone', '+91 90000 00000'), /example\n\*\*Phone:\*\* \+91 90000 00000\n\n## Experience/);
  assert.doesNotMatch(inHistory(CV, 'linkedin', ''), /LinkedIn/);
  assert.match(inHistory(CV, 'name', 'T. Quill'), /^# CV -- T\. Quill\n/);
  assert.match(inHistory('# CV -- Tara\n\n## Experience\n', 'email', 'a@b.co'), /^# CV -- Tara\n\n\*\*Email:\*\* a@b\.co\n\n## Experience/);
});

test('a link on the CV keeps its address and a short name, and goes when it is emptied', () => {
  const cv = { candidate: { name: 'Tara Quill', title: 'Engineer', github: { url: 'x', display: 'x' } }, projects: [] };
  assert.deepEqual(onCv(cv, 'github', 'https://github.com/tara/?tab=repositories').candidate.github, { url: 'https://github.com/tara', display: 'github.com/tara' });
  assert.equal('github' in onCv(cv, 'github', '').candidate, false);
  assert.equal(onCv(cv, 'phone', '123').candidate.title, 'Engineer');
});

test('an answer about a work permit reaches every CV and letter that has not gone out, both ways', async () => {
  rmSync(path.join(root, 'output'), { recursive: true, force: true }); // made when the modules load, and the demo wants an empty folder
  await makeDemo(root, { pdfs: false });
  mkdirSync(path.join(root, 'output'), { recursive: true });
  const { n } = loadApplications(root).find(({ stage, after }) => stage === 'looked' && !after);
  const [json, main] = ['output/cv.json', 'data/cv-approved.json'].map((name) => path.join(root, name));
  writeFileSync(json, readFileSync(main));
  saveKit(n, (kit) => ({ cv: { ...kit.cv, json: 'output/cv.json', html: 'output/cv.html', pdf: 'output/cv.pdf' }, evaluation: { ...kit.evaluation, where: { countries: ['Germany'], permission: null } }, letter: 'I built it.', letter_before: { letter: 'I made it.' }, letter_permit: null }), root);
  const letters = () => { const kit = loadKit(n, root); return [kit.letter, kit.letter_before.letter]; };
  const permit = () => JSON.parse(readFileSync(json, 'utf8')).candidate.permit;
  const answer = (right) => writeFileSync(getProfilePath(root), JSON.stringify({ ...readProfile(root), location: { ...readProfile(root).location, ...answerVisa(readProfile(root).location, 'Germany', right) } }));
  const before = countOutdated(root);
  answer('free');
  assert.equal(countOutdated(root), before + 1);
  await refreshCvs(() => {}, root);
  assert.deepEqual([permit(), countOutdated(root)], ['May work in Germany without a sponsor', 0]);
  const said = 'I may work in Germany without a sponsor.';
  saveKit(n, { letter: `I built it.\n\n${said}`, letter_before: { letter: `I made it.\n\n${said}` }, letter_permit: permit() }, root);
  // The page is right already, and the letter is not.
  answer('need');
  writeFileSync(json, JSON.stringify({ ...JSON.parse(readFileSync(json, 'utf8')), candidate: { ...JSON.parse(readFileSync(json, 'utf8')).candidate, permit: undefined } }));
  assert.equal(countOutdated(root), 1);
  await refreshCvs(() => {}, root);
  assert.deepEqual([permit(), ...letters(), countOutdated(root)], [undefined, 'I built it.', 'I made it.', 0], 'the letter they can go back to is put right too');

  // A new letter keeps quiet about it too, unless the employer asked.
  const { job_id: _, letter: __, ...study } = loadKit(n, root);
  const write = async (asked, said, wish = null) => {
    let wrong;
    const made = await writeApplication({ job: { company: 'Lumen Labs', title: 'Engineer', place: 'Berlin', url: 'https://jobs.example.com/lumen' }, post: asked, evaluation: { ...study.evaluation, to_answer: [asked] }, research: null, wish, ask: async ({ prompt, check }) => {
      const answers = prompt.match(/<questions>\n([\s\S]*?)\n<\/questions>/)[1].match(/^\d+\./gm).map(() => ({ question: 'x', answer: '', needs_you: true }));
      wrong = check({ letter: said, answers });
      return { letter: said, answers, left_out: [] };
    } });
    return [made, wrong ?? ''];
  };
  const [need, speaks] = ['I built it. I would need a visa for Germany.', /the letter speaks of a work permit or a sponsor: "need a visa"/];
  assert.match((await write('Why us?', need))[1], speaks);
  for (const quiet of [write('Do you need visa sponsorship?', need), write('Why us?', need, 'Say that I would need a visa.'), write('Why us?', 'I built it.')]) assert.doesNotMatch((await quiet)[1], speaks);

  // A CV from before the update, or an answer given while I wrote: the next morning finds it.
  answer('free');
  await printAgain(root);
  assert.deepEqual(listWork(root).filter(({ kind }) => kind === 'contact').map(({ status }) => status), ['queued']);
  const [made] = await write('Why us?', 'I built it.');
  assert.deepEqual([made.letter, made.letter_permit], [`I built it.\n\n${said}`, 'May work in Germany without a sponsor']);
});
