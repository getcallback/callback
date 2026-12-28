// tests/provider-config-utils.test.mjs — intInRange is the only guard between a
// hand-edited portals.yml and a provider's outbound query.
//
// Its own docstring states the stake: a stray value "cannot produce an empty
// (e.g. size=0) or pathological query". A silent `size: 0` returns nothing and
// reads as "this board has no jobs"; a silent `maxPages: 100000` is a very long
// sweep against someone else's API. Neither errors.
//
// Run:  node --test tests/provider-config-utils.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const { intInRange, hasControlChar, maxPagesOf } = await import(pathToFileURL(join(ROOT, 'engine', 'providers', '_config-utils.mjs')).href);

test('a value inside the range is returned unchanged', () => {
  assert.equal(intInRange(50, 100, 1, 100), 50);
  assert.equal(intInRange(1, 100, 1, 100), 1, 'the lower bound is inclusive');
  assert.equal(intInRange(100, 100, 1, 100), 100, 'the upper bound is inclusive');
});

test('out-of-range values are clamped, not rejected', () => {
  // Clamping rather than throwing is the deliberate choice: a portals.yml typo
  // should degrade one board's query, not abort a sweep across all of them.
  assert.equal(intInRange(0, 100, 1, 100), 1, 'size=0 must not survive — it returns an empty result set');
  assert.equal(intInRange(-5, 100, 1, 100), 1);
  assert.equal(intInRange(999999, 100, 1, 100), 100, 'an unbounded page count must not reach someone else\'s API');
});

test('a value Number() cannot read falls back to the default', () => {
  // The docstring's promise, exactly: "falling back to `def` for NaN".
  for (const bad of [undefined, 'many', 'abc', NaN, {}]) {
    assert.equal(intInRange(bad, 42, 1, 100), 42, `${JSON.stringify(String(bad))} did not fall back to the default`);
  }
});

test('a blank, null or boolean value takes the default, not the minimum', () => {
  // Number(null), Number(''), Number([]) and Number(false) are all 0, and
  // Number(true) is 1. An empty YAML key (`size:`) is null, so letting those
  // through would clamp it to the lower bound: one result per page instead of
  // the default 100, 100x the requests. A value that was never set is the
  // default; a real number, including a quoted zero, is still clamped.
  for (const unset of [null, undefined, '', '   ', [], true, false]) {
    assert.equal(
      intInRange(unset, 42, 1, 100), 42,
      `${JSON.stringify(unset)} must fall back to the default, not clamp to the minimum`,
    );
  }
  assert.equal(intInRange(0, 42, 1, 100), 1, 'an explicit 0 is a number and still clamps to the minimum');
});

test('a numeric string is accepted — YAML quotes numbers more often than not', () => {
  assert.equal(intInRange('50', 100, 1, 100), 50);
  assert.equal(intInRange('0', 100, 1, 100), 1, 'a quoted zero is clamped like a bare one');
});

test('a fractional value is truncated toward zero, then clamped', () => {
  // Order matters: truncating 0.9 to 0 and returning it would reintroduce the
  // empty-query case the clamp exists to prevent.
  assert.equal(intInRange(9.9, 100, 1, 100), 9);
  assert.equal(intInRange(0.9, 100, 1, 100), 1, 'truncation must not slip a 0 past the lower bound');
  assert.equal(intInRange(-0.9, 100, 1, 100), 1);
});

test('Infinity is not a page count', () => {
  // Number('Infinity') is finite:false, so this rides the default path — worth
  // pinning, because a clamp that let it through would be an unbounded sweep.
  assert.equal(intInRange(Infinity, 42, 1, 100), 42);
  assert.equal(intInRange(-Infinity, 42, 1, 100), 42);
});

test('the real caller bounds hold', () => {
  // Sampled from the three importers rather than invented, so this reddens if a
  // provider widens a bound without thinking about the empty/pathological ends.
  assert.equal(intInRange(0, 30, 1, 1000), 1, 'vdab days');
  assert.equal(intInRange(5000, 100, 1, 100), 100, 'vdab size');
  assert.equal(intInRange('none', 25, 1, 100), 25, 'smartrecruiters detailLimit');
});

test('hasControlChar: plain text is false; a newline, a tab and DEL are true', () => {
  assert.equal(hasControlChar('python'), false);
  assert.equal(hasControlChar('a\nb'), true, 'newline');
  assert.equal(hasControlChar('a\tb'), true, 'tab');
  assert.equal(hasControlChar('a\u007fb'), true, 'DEL');
});

test('max_pages counts when it is a whole number above 0, and never goes past the ceiling', () => {
  for (const [value, pages] of [[3, 3], [100, 100], [5000, 100], [undefined, 25], [null, 25], [0, 25], [-2, 25], [1.5, 25], ['7', 25], [Infinity, 25]]) {
    assert.equal(maxPagesOf({ max_pages: value }, 25, 100), pages, String(value));
  }
  assert.equal(maxPagesOf(undefined, 25, 100), 25);
});
