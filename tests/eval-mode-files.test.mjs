// engine/lib/eval-mode-files.mjs: which market rules a profile names.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ROOT } from './helpers.mjs';
import { resolveEvalModeFiles } from '../engine/lib/eval-mode-files.mjs';

const markets = (modesDir) => resolveEvalModeFiles(ROOT, modesDir).markets;

test('a profile that names no set, or no set we have, gets none', () => {
  for (const value of [undefined, null, '', 'modes', ['modes'], [], 42, '/etc', 'modes/../etc', 'modes/in/extra', 'modes/pdf', 'modes/nowhere']) {
    assert.deepEqual(markets(value), ['modes'], JSON.stringify(value));
  }
});

test('a set is named with or without a slash, and once', () => {
  for (const value of ['modes/in', 'modes/in/', './modes/in', ' modes/in ', ['modes/in', 'modes/in']]) assert.deepEqual(markets(value), ['modes/in'], JSON.stringify(value));
  assert.deepEqual(markets(['modes/at', 'modes/sg']), ['modes/at', 'modes/sg']);
});

test('a later set never takes the place of a first one we do not have', () => {
  assert.deepEqual(markets(['modes/nowhere', 'modes/at']), ['modes', 'modes/at']);
});
