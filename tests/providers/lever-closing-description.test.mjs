import assert from 'node:assert/strict';
import { test } from 'node:test';

import { normalizeLeverJob } from '../../engine/browser-extract.mjs';
import { leverDescription } from '../../engine/providers/lever.mjs';

const url = 'https://jobs.lever.co/example/engineer';

test('Lever retains HTML-only closing copy after the intro and requirements', () => {
  const posting = {
    descriptionPlain: 'Build services.',
    lists: [{ text: 'Requirements', content: '<p>Node.js experience.</p>' }],
    additionalPlain: '  ',
    additional: '<p>Visa sponsorship &amp; relocation offered.</p>',
  };
  const closing = 'Visa sponsorship & relocation offered.';
  for (const text of [leverDescription(posting), normalizeLeverJob(posting, url)?.text]) {
    assert.match(text, /Build services\.[\s\S]*Requirements[\s\S]*Node\.js experience\./);
    assert.ok(text.endsWith(closing));
  }
});

test('Lever closing copy is taken once: plain for the scan, from the HTML for the post itself', () => {
  const posting = { additionalPlain: 'Closing text.', additional: '<p>Alternate HTML.</p>' };
  assert.equal(leverDescription(posting), 'Closing text.');
  // Only the HTML shows which text the page hides.
  assert.equal(normalizeLeverJob(posting, url)?.text, 'Alternate HTML.');
});
