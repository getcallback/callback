// extractVisibleText decoded four entities, and build-cv-html escapes more than
// that: every apostrophe is &#39; and every quote &quot;. So a check that reads
// this text saw "Master&#39;s degree" where the CV says "Master's degree".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractVisibleText } from '../engine/verify-ats.mjs';

const reads = (cases) => { for (const [line, words] of cases) assert.equal(extractVisibleText(`<p>${line}</p>`), words, line); };

test('decimal, hex, named and quote forms decode', () => reads([
  ['Master&#39;s degree', "Master's degree"],
  ['Master&#x27;s degree', "Master's degree"],
  ['Master&apos;s degree', "Master's degree"],
  ['the &quot;north star&quot; metric', 'the "north star" metric'],
  ['R&amp;D lead', 'R&D lead'],
]));

// A CV written by hand or exported from an editor spells curly quotes as named entities.
test('the named curly quote entities decode too', () => reads([
  ['Master&rsquo;s degree', 'Master’s degree'],
  ['&lsquo;zero to one&rsquo; launches', '‘zero to one’ launches'],
  ['the &ldquo;north star&rdquo; metric', 'the “north star” metric'],
]));

test('decoding is one pass: an escaped entity stays text', () => reads([
  ['literal &amp;lt;b&amp;gt; in a bullet', 'literal &lt;b&gt; in a bullet'],
]));
