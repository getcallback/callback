import test from 'node:test';
import assert from 'node:assert/strict';
import { canonicalize, extractSkills } from '../engine/skill-extract.mjs';

test('PySpark canonicalizes to Spark', () => {
  assert.equal(canonicalize('PySpark'), 'Spark');
  assert.equal(canonicalize('pyspark'), 'Spark');
});

test('a CV skills line with PySpark yields Spark', () => {
  const skills = extractSkills('Python, SQL, PySpark, dbt, Databricks');
  assert.ok(skills.has('Spark'));
  assert.ok(!skills.has('PySpark'));
});

test('Spark inside PySpark is still bounded: "Sparkle" is not Spark', () => {
  assert.equal(extractSkills('- Sparkle design system').has('Spark'), false);
});
