// boldLineText() accepts only a line bold from end to end, not two bold runs with text between.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boldLineText, normalizePandocLine } from '../engine/lib/cv-markdown.mjs';

test('a line bold from end to end yields its plain text', () => {
  assert.equal(boldLineText('**Senior Engineer**'), 'Senior Engineer');
  assert.equal(boldLineText('__Senior Engineer__'), 'Senior Engineer');
  assert.equal(boldLineText('**Senior Engineer**  '), 'Senior Engineer');
});

test('two bold runs separated by plain text are not one bold line', () => {
  assert.equal(boldLineText('**Title** · **2020**'), null);
  assert.equal(boldLineText('**Senior Engineer** | **Acme**'), null);
  assert.equal(boldLineText('**A** **B**'), null);
  assert.equal(boldLineText('__A__ and __B__'), null);
});

test('a line that is only partly bold is still not a title line', () => {
  assert.equal(boldLineText('**Title** · 2020'), null);
  assert.equal(boldLineText('Title **2020**'), null);
});

test('a trailing italic qualifier is a note on the bold line, not mixed prose', () => {
  assert.equal(
    boldLineText('**Lyon | January 2021 – December 2025** *(contract signed in October 2020)*'),
    'Lyon | January 2021 – December 2025',
  );
  assert.equal(boldLineText('**Senior Engineer** *contract*'), 'Senior Engineer');
  assert.equal(boldLineText('**Senior Engineer** _contract_'), 'Senior Engineer');
});

test('the other delimiter and escaped markers inside a bold line are kept', () => {
  assert.equal(boldLineText('**Lead __Platform__ Engineer**'), 'Lead Platform Engineer');
  assert.equal(boldLineText('**Costs \\*\\*extra\\*\\***'), 'Costs **extra**');
});

test('a Pandoc hard break after the bold run still parses', () => {
  assert.equal(boldLineText(normalizePandocLine('**Senior Engineer**\\')), 'Senior Engineer');
});
