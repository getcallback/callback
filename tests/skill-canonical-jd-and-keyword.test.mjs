import test from 'node:test';
import assert from 'node:assert/strict';
import { canonicalize, extractSkills } from '../engine/skill-extract.mjs';
test('skill-extract canonicalize maps cicd to CI/CD consistently', () => {
  assert.equal(canonicalize('CICD'), 'CI/CD');
  assert.ok(extractSkills('Maintained CICD workflows').has('CI/CD'));
});
