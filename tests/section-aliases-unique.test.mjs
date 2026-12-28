// Two SECTION_ALIASES spellings that fold alike are one key, and the second silently overrides the first.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SECTION_ALIAS_ENTRIES, foldDiacritics } from '../engine/lib/cv-section-aliases.mjs';
import { sectionKey } from '../engine/generate-pdf.mjs';

test('no two SECTION_ALIASES entries fold to the same key', () => {
  const first = new Map();
  const repeats = [];
  for (const [alias, key] of SECTION_ALIAS_ENTRIES) {
    const folded = foldDiacritics(alias);
    const earlier = first.get(folded);
    if (earlier) repeats.push(`"${alias}" (${key}) folds to the key of "${earlier.alias}" (${earlier.key})`);
    else first.set(folded, { alias, key });
  }
  assert.deepEqual(repeats, []);
});

test('every SECTION_ALIASES entry resolves to its own section', () => {
  const unreachable = SECTION_ALIAS_ENTRIES
    .filter(([alias, key]) => sectionKey(alias) !== key)
    .map(([alias, key]) => `"${alias}" resolves to "${sectionKey(alias)}", not "${key}"`);
  assert.deepEqual(unreachable, []);
});
