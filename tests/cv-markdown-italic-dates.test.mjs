// tests/cv-markdown-italic-dates.test.mjs — toPlainText() drops an italic
// wrapper around a whole value, so a cv.md dates line written as
// `*September 2024 - Present*` reads as the plain dates.
//
// Run:  node --test tests/cv-markdown-italic-dates.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toPlainText } from '../engine/lib/cv-markdown.mjs';

test('a value italic from end to end loses its wrapper', () => {
  assert.equal(toPlainText('*September 2024 - Present*'), 'September 2024 - Present');
  assert.equal(toPlainText('_2020 - 2024_'), '2020 - 2024');
  assert.equal(toPlainText('***2020 - 2024***'), '2020 - 2024');
  assert.equal(toPlainText('  *2020*  '), '2020');
});

test('text that is not one italic span is left alone', () => {
  assert.equal(toPlainText('*A* and *B*'), '*A* and *B*');
  assert.equal(toPlainText('* not emphasis *'), '* not emphasis *');
  assert.equal(toPlainText('\\*literal\\*'), '*literal*');
  assert.equal(toPlainText('snake_case_name'), 'snake_case_name');
  assert.equal(toPlainText('2020 - 2024'), '2020 - 2024');
});
