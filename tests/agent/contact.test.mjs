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
  saveKit(n, (kit) => ({ cv: { ...kit.cv, json: 'output/cv.json', html: 'output/cv.html', pdf: 'output/cv.pdf' }, evaluation: { ...kit.evaluation, where: { countries: ['Germany'], permission: null } }, letter: 'I built it.\n\nI may work in Germany without a sponsor.' }), root);
  const permit = () => JSON.parse(readFileSync(json, 'utf8')).candidate.permit;
  const answer = (right) => writeFileSync(getProfilePath(root), JSON.stringify({ ...readProfile(root), location: { ...readProfile(root).location, ...answerVisa(readProfile(root).location, 'Germany', right) } }));
  const before = countOutdated(root);
  answer('free');
  assert.equal(countOutdated(root), before + 1);
  await refreshCvs(() => {}, root);
  assert.deepEqual([permit(), countOutdated(root)], ['May work in Germany without a sponsor', 0]);
  answer('need');
  await refreshCvs(() => {}, root);
  assert.deepEqual([permit(), loadKit(n, root).letter, countOutdated(root)], [undefined, 'I built it.', 0]);
});
