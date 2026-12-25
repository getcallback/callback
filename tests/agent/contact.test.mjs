import assert from 'node:assert/strict';
import test from 'node:test';
import { inHistory, onCv } from '../../agent/contact.mjs';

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
