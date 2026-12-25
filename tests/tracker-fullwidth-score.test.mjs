import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseScore } from '../engine/tracker-parse.mjs';

test('a fullwidth score is the number in front of the slash', () => {
  assert.equal(parseScore('４.２/5'), 4.2);
  assert.equal(parseScore('１.０/5'), 1);
  assert.equal(parseScore('4.2/5'), 4.2);
  assert.equal(parseScore('4,2/5'), 4.2);
  assert.equal(parseScore('**4.2/5**'), 4.2);
});
