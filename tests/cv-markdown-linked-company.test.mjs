// tests/cv-markdown-linked-company.test.mjs — engine/lib/cv-markdown.mjs reads a
// linked company heading (`### [Acme](https://acme.example) — Remote`) as its
// link text, as cv-title-check.mjs does.
//
// parseCompanyHeading() kept the link markup in the company name, so the ATS
// plain-text export wrote "Senior Engineer at [Acme](https://acme.example)"
// into text meant for pasting into an application form, and the web CV
// studio listed the company as the raw markup.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as cvMarkdown from '../engine/lib/cv-markdown.mjs';
const { normalizePandocLine, parseCompanyHeading } = cvMarkdown;
const heading = (line) => parseCompanyHeading(normalizePandocLine(line));


test('a linked company heading is read as its link text', () => {
  assert.deepEqual(heading('### [Acme](https://acme.example) — Remote'), { company: 'Acme', location: 'Remote' });
  assert.deepEqual(heading('### [Acme](https://acme.example "Acme - home") -- Remote'), { company: 'Acme', location: 'Remote' });
  assert.deepEqual(heading('### [Acme](https://en.wikipedia.org/wiki/Acme_(company)) — New York, NY'), { company: 'Acme', location: 'New York, NY' });
  assert.deepEqual(heading('### **[Acme Health](https://acme.example)** --- New York, NY · Series B'), { company: 'Acme Health', location: 'New York, NY · Series B' });
  assert.deepEqual(heading('### Acme — [Remote](https://acme.example/remote)'), { company: 'Acme', location: 'Remote' });
  assert.equal(cvMarkdown.stripMarkdownLinks('[Acme](https://acme.example) and [Globex](https://globex.example)'), 'Acme and Globex');
});

test('a link after a literal backslash is still a link', () => {
  // `\\` is a literal backslash; only an odd run of backslashes escapes a bracket.
  assert.deepEqual(heading('### \\\\[Acme](https://acme.example) — Remote'), { company: '\\Acme', location: 'Remote' });
  assert.deepEqual(heading('### [Acme\\\\](https://acme.example) — Remote'), { company: 'Acme\\', location: 'Remote' });
  assert.equal(cvMarkdown.stripMarkdownLinks('\\\\[Acme](https://acme.example)'), '\\\\Acme');
  // Three: a literal backslash, then an escaped bracket.
  assert.deepEqual(heading('### \\\\\\[Acme\\](https://acme.example) — Remote'), { company: '\\[Acme](https://acme.example)', location: 'Remote' });
});

test('a link label keeps a trailing # or {…}, and the heading still drops its own', () => {
  assert.deepEqual(heading('### Acme — [Remote #](https://acme.example)'), { company: 'Acme', location: 'Remote #' });
  assert.deepEqual(heading('### Acme — [Remote {US}](https://acme.example)'), { company: 'Acme', location: 'Remote {US}' });
  assert.deepEqual(heading('### Acme — [Remote #](https://acme.example) ##'), { company: 'Acme', location: 'Remote #' });
  assert.deepEqual(heading('### [Acme](https://acme.example) — Remote ##'), { company: 'Acme', location: 'Remote' });
  assert.deepEqual(heading('### [Acme](https://acme.example) — Remote {#acme}'), { company: 'Acme', location: 'Remote' });
});

test('control: brackets without a link and plain headings stay as written', () => {
  assert.deepEqual(heading('### [Acme Labs] — Berlin'), { company: '[Acme Labs]', location: 'Berlin' });
  assert.deepEqual(heading('### Acme — Remote'), { company: 'Acme', location: 'Remote' });
  assert.equal(heading('### [Acme](https://acme.example)'), null, 'a heading without a separator is still not an entry');
  assert.deepEqual(heading('### Acme [EU] (Holdings) — Berlin'), { company: 'Acme [EU] (Holdings)', location: 'Berlin' });
  // Escaped brackets are literal text in Markdown, not a link.
  assert.deepEqual(heading('### \\[Acme\\](https://acme.example) — Remote'), { company: '[Acme](https://acme.example)', location: 'Remote' });
});

