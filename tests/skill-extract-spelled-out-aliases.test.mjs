import test from 'node:test';
import assert from 'node:assert/strict';
import { canonicalize, extractSkills } from '../engine/skill-extract.mjs';

for (const [spelling, canonical] of [
  ['ReactJS', 'React'],
  ['React.js', 'React'],
  ['Mongo', 'MongoDB'],
  ['Amazon Web Services', 'AWS'],
  ['Google Cloud Platform', 'GCP'],
  ['Google Cloud', 'GCP'],
  ['C Sharp', 'C#'],
  ['dotnet', '.NET'],
  ['Python3', 'Python'],
]) {
  test('canonical name: ' + spelling, () => {
    assert.equal(canonicalize(spelling), canonical);
  });
}

test('umbrella words stay out: "cloud" is not AWS', () => {
  assert.equal(extractSkills('- Cloud infrastructure').has('AWS'), false);
});
