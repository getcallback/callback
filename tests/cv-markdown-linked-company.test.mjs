// A linked company heading in cv.md is read as the link text.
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
  assert.deepEqual(heading('### \\\\[Acme](https://acme.example) — Remote'), { company: '\\Acme', location: 'Remote' });
  assert.deepEqual(heading('### [Acme\\\\](https://acme.example) — Remote'), { company: 'Acme\\', location: 'Remote' });
  assert.equal(cvMarkdown.stripMarkdownLinks('\\\\[Acme](https://acme.example)'), '\\\\Acme');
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
  assert.deepEqual(heading('### \\[Acme\\](https://acme.example) — Remote'), { company: '[Acme](https://acme.example)', location: 'Remote' });
});

