// normalizeTextKey must keep combining marks: without them, Hindi and Thai employers would merge.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeTextKey } from '../engine/tracker-parse.mjs';

test('a Devanagari name keeps its vowel signs', () => {
  const key = normalizeTextKey('कंपनी लिमिटेड');
  assert.ok(key.includes('ं'), `the anusvara was stripped: ${JSON.stringify(key)}`);
  assert.ok(key.includes('ी'), `a vowel sign was stripped: ${JSON.stringify(key)}`);
});

test('two Hindi names differing only in vowel signs do not collide', () => {
  assert.notEqual(
    normalizeTextKey('शर्मा टेक'),
    normalizeTextKey('शरमा टेक'),
    'two distinct Hindi employers keyed identically',
  );
});

test('a Thai name survives', () => {
  assert.ok(normalizeTextKey('บริษัท').length > 4, `Thai name was reduced to ${JSON.stringify(normalizeTextKey('บริษัท'))}`);
});

test('Latin punctuation and case folding are unchanged', () => {
  assert.equal(normalizeTextKey('Acme Corp.'), normalizeTextKey('acme corp'));
  assert.equal(normalizeTextKey('José Ltd'), 'joséltd');
  assert.equal(normalizeTextKey(''), '');
  assert.equal(normalizeTextKey(null), '');
  assert.equal(normalizeTextKey('?'), '', 'the placeholder marker must still key to empty');
});

test('Żubr and Zubr stay distinct', () => {
  // Decompose, strip and recompose would merge Polish, Lithuanian and Maltese letters.
  assert.notEqual(normalizeTextKey('Żubr'), normalizeTextKey('Zubr'));
  assert.notEqual(normalizeTextKey('Ġenerali'), normalizeTextKey('Generali'));
});

test('İstanbul and Istanbul still key together', () => {
  assert.equal(normalizeTextKey('İstanbul Tekstil'), normalizeTextKey('Istanbul Tekstil'));
});
