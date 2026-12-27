// tests/ascii-fold-punctuation.test.mjs — the punctuation option is a
// behaviour switch, not a spelling preference.
//
// 'delete' removes residual punctuation, 'space' turns it into a separator. A
// caller that then matches words gains words it never had:
//
//   Smith&Jones   space  -> [smith, jones]   `smith` matches smithfield.com
//                 delete -> [smithjones]     no match
//
// Run:  node --test tests/ascii-fold-punctuation.test.mjs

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
  // `[^a-z0-9 ]` vs `[^a-z0-9\s]` — the second difference between the two
  // folds, and the one the issue's design note did not mention.
  assert.equal(asciiFold('a\tb', { punctuation: 'delete' }), 'ab');
  assert.equal(asciiFold('a\tb'), 'a b');
});

test('a name with no Latin content still folds to empty', () => {
  for (const name of ['楽天', 'Сбербанк', 'Ελλάκτωρ']) {
    assert.equal(asciiFold(name, { punctuation: 'delete' }), '');
    assert.equal(asciiFold(name), '');
  }
});
