// The fact gate reads structured CV fields by class, whatever the element or quote. No claims would pass unseen.
// Run: node --test tests/verify-cv-facts-structured-field-layouts.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const { structuredFieldClaims } = await import(pathToFileURL(join(ROOT, 'engine/verify-cv-facts.mjs')).href);

const kinds = (html) => structuredFieldClaims(html).map((c) => `${c.kind}:${c.value}`);

test('a table cell renders an employer claim', () => {
  assert.deepEqual(kinds('<td class="job-company">Initech</td>'), ['employer:initech']);
});

test('a list item and a paragraph render an employer claim', () => {
  assert.deepEqual(kinds('<li class="job-company">Globex</li>'), ['employer:globex']);
  assert.deepEqual(kinds('<p class="job-company">Umbrella</p>'), ['employer:umbrella']);
});

test('a single-quoted class renders an employer claim', () => {
  assert.deepEqual(kinds("<td class='job-company'>Initech</td>"), ['employer:initech']);
});

test('the element the template already used still works', () => {
  assert.deepEqual(kinds('<span class="job-company">Acme</span>'), ['employer:acme']);
});

test('a nested organization is still read apart from its education title', () => {
  assert.deepEqual(
    kinds('<td class="edu-title">BSc <td class="edu-org">MIT</td></td>'),
    ['education:bsc', 'education:mit'],
  );
});

test('a nested organization is read apart whatever element wraps it', () => {
  assert.deepEqual(
    kinds('<td class="edu-title">BSc <strong class="edu-org">MIT</strong></td>'),
    ['education:bsc', 'education:mit'],
  );
  assert.deepEqual(
    kinds('<section class="edu-title">MSc <section class="edu-org">Stanford</section></section>'),
    ['education:msc', 'education:stanford'],
  );
  assert.deepEqual(
    kinds("<strong class='edu-title'>PhD <em class='edu-org'>ETH</em></strong>"),
    ['education:phd', 'education:eth'],
  );
});

test('a class that merely contains the name is not a match', () => {
  assert.deepEqual(kinds('<span class="not-job-companyish">Nope</span>'), []);
});

test('a data-class attribute is not a class attribute', () => {
  // `\bclass=` also matches `data-class=`.
  assert.deepEqual(kinds('<td data-class="job-company">Initech</td>'), []);
  assert.deepEqual(kinds('<td data-edu-org="MIT" class="edu-title">BSc</td>'), ['education:bsc']);
});