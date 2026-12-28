// 'delete' and 'space' are not interchangeable: with 'space', `smith` from "Smith&Jones"
// would match smithfield.com.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { asciiFold } from '../engine/lib/ascii-fold.mjs';

test("'space' separates on punctuation, 'delete' does not", () => {
  assert.equal(asciiFold("Smith&Jones"), 'smith jones');
  assert.equal(asciiFold("Smith&Jones", { punctuation: 'delete' }), 'smithjones');
  assert.equal(asciiFold("O'Brien"), 'o brien');
  assert.equal(asciiFold("O'Brien", { punctuation: 'delete' }), 'obrien');
});

test("'space' is the default, so existing callers are unchanged", () => {
  assert.equal(asciiFold('Société Générale'), 'societe generale');
  assert.equal(asciiFold('Telefónica'), 'telefonica');
  assert.equal(asciiFold('Ørsted'), 'orsted');
});

test("'delete' uses a literal space, so a tab is removed not collapsed", () => {
  // The other difference: [^a-z0-9 ] against [^a-z0-9\s].
  assert.equal(asciiFold('a\tb', { punctuation: 'delete' }), 'ab');
  assert.equal(asciiFold('a\tb'), 'a b');
});

test('a name with no Latin content still folds to empty', () => {
  for (const name of ['楽天', 'Сбербанк', 'Ελλάκτωρ']) {
    assert.equal(asciiFold(name, { punctuation: 'delete' }), '');
    assert.equal(asciiFold(name), '');
  }
});
