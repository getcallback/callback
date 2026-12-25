// tests/upskill-known-skills-link-targets.test.mjs — upskill reads a markdown
// link in cv.md by its text, not its target, when it builds the known skills.
//
// "[FraudShield](https://github.com/jane/kafka-terraform-operator)" made Kafka
// and Terraform known skills through the URL alone, so a job asking for them
// did not show them as gaps.
//
// Run:  node --test tests/upskill-known-skills-link-targets.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractSkills } from '../engine/skill-extract.mjs';
import { knownSkillsText } from '../engine/upskill.mjs';

const cv = (projects) => [
  '# Jane Doe', '', '## Projects', '', projects, '', '## Skills', '', '- Python, Go', '',
].join('\n');

const INLINE = cv('- [FraudShield](https://github.com/jane/kafka-terraform-operator) -- fraud detection in Python');

const known = (cvText) => extractSkills(knownSkillsText(cvText, ''));

test('a skill named only in an inline link target is not known', () => {
  const skills = known(INLINE);
  assert.equal(skills.has('Kafka'), false);
  assert.equal(skills.has('Terraform'), false);
  assert.equal(skills.has('Python'), true);
});

test('a skill named only in a reference link definition is not known', () => {
  const skills = known(cv([
    '- [FraudShield][fs] -- fraud detection in Python',
    '',
    '[fs]: https://github.com/jane/kafka-terraform-operator',
  ].join('\n')));
  assert.equal(skills.has('Kafka'), false);
  assert.equal(skills.has('Terraform'), false);
  assert.equal(skills.has('Python'), true);
});

test('bracketed skills with no reference definition still count', () => {
  const skills = known(cv('- Skills: [Python] [SQL] [AWS]'));
  assert.equal(skills.has('SQL'), true);
  assert.equal(skills.has('AWS'), true);
});

test('a line shaped like a link definition that no link uses still counts', () => {
  const skills = known(cv('[Databases]: Postgres\n\n[Streaming]: Kafka'));
  assert.equal(skills.has('Kafka'), true);
});

test('a skill in the link text still counts', () => {
  const skills = known(cv('- [Kafka and Terraform operator](https://github.com/jane/fraudshield) -- fraud detection'));
  assert.equal(skills.has('Kafka'), true);
  assert.equal(skills.has('Terraform'), true);
});
