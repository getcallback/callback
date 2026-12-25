// tests/add-entry.test.mjs: an entry goes into its section of cv.md, once.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addEntry, cvHasEntry } from '../engine/add-entry.mjs';

const CV = '# CV\n\n## Work Experience\n\n### Acme -- Remote\n\n**Engineer**\n2020-2022\n\n- Did things\n\n## Projects\n\n- **Mailer** (OSS) -- sends email digests\n\n## Education\n\n- BS CS\n';
const project = (name) => ({ section: 'Projects', dedupKey: name, entry: `- **${name}** (OSS) -- fraud detection` });

test('an entry goes at the end of its section, and every other line stays', () => {
  const out = addEntry(CV, project('FraudShield'));
  assert.equal(out, CV.replace('email digests\n', 'email digests\n- **FraudShield** (OSS) -- fraud detection\n'));
  assert.equal(addEntry(out, project('FraudShield')), null, 'the second time it is already there');
  assert.equal(addEntry(out, project('fraud-shield')), null, 'however it is spelled');
});

test('a section the CV does not have is added at the end', () => {
  const entry = { section: 'Certifications', dedupKey: 'Cloud Practitioner', entry: '- **Cloud Practitioner** (Acme, 2026-11)' };
  const out = addEntry(CV, entry);
  assert.ok(out.startsWith(CV) && out.endsWith('\n## Certifications\n\n- **Cloud Practitioner** (Acme, 2026-11)\n'));
  assert.equal(addEntry(out, entry), null);
});

test('a short name is not found inside another word', () => {
  assert.equal(cvHasEntry(CV, 'Projects', 'AI'), false);
  assert.equal(cvHasEntry(CV, 'Projects', 'Mail'), false);
  assert.ok(addEntry(CV, project('AI')));
});

test('an entry without a name, a text or a section on one line is refused', () => {
  for (const wrong of [{ dedupKey: '' }, { entry: ' ' }, { section: 'Projects\n\n## Forged' }, { section: ['Projects'] }]) {
    assert.throws(() => addEntry(CV, { ...project('FraudShield'), ...wrong }), /An entry needs/);
  }
});

test('a CV that is not in the Latin alphabet keeps its sections apart', () => {
  const cv = '# CV\n\n## プロジェクト\n\n- 既存\n\n## 職務経歴\n\n- 既存\n';
  const one = { section: 'プロジェクト', dedupKey: 'フラウドシールド', entry: '- **フラウドシールド**' };
  const out = addEntry(addEntry(cv, one), { section: '職務経歴', dedupKey: '別プロジェクト', entry: '- **別プロジェクト**' });
  assert.equal(out, '# CV\n\n## プロジェクト\n\n- 既存\n- **フラウドシールド**\n\n## 職務経歴\n\n- 既存\n- **別プロジェクト**\n');
  assert.equal(addEntry(out, one), null);
});
