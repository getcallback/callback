// tests/generate-pdf-markdown-link.test.mjs — normalizeTextForATS renders a
// Markdown link in body text as an <a>. cv.md links a paper or a repository
// inside a bullet, tailored payloads copy it, and the PDF used to print
// "[paper](https://…)". Only a full http(s) URL links; anything else stays as
// written, so findLineProblems() can report it.
import { pass, fail, ROOT } from './helpers.mjs';
import { join } from 'path';
import { pathToFileURL } from 'url';

console.log('\ngenerate-pdf.mjs — a Markdown link becomes a real link');

const { normalizeTextForATS } = await import(pathToFileURL(join(ROOT, 'engine/generate-pdf.mjs')).href);
const body = (html) => normalizeTextForATS(`<p>${html}</p>`).html;

const cases = [
  ['See the [paper](https://example.com/p).', 'See the <a href="https://example.com/p">paper</a>.'],
  ['[A](https://a.example) and [B](http://b.example)', '<a href="https://a.example">A</a> and <a href="http://b.example">B</a>'],
  // No later rule may rewrite the URL: not italics, not the dash or dot rules.
  ['[x](https://example.com/_y_/a–b·c)', '<a href="https://example.com/_y_/a–b·c">x</a>'],
  // DOIs hold parentheses.
  ['[study](https://doi.org/10.1016/S0140-6736(20)30183-5)', '<a href="https://doi.org/10.1016/S0140-6736(20)30183-5">study</a>'],
  // The builder has already escaped the text, so the query string stays escaped.
  ['[q](https://example.com/?a=1&amp;b=2)', '<a href="https://example.com/?a=1&amp;b=2">q</a>'],
  ['**Peer-reviewed [paper](https://example.com/p)**', '<strong><span style="white-space:nowrap">Peer-reviewed</span> <a href="https://example.com/p">paper</a></strong>'],
  ['[**paper**](https://example.com/p)', '<a href="https://example.com/p"><strong>paper</strong></a>'],
  // Not a full http(s) URL, or not a link at all.
  ['[x](javascript:alert(1))', '[x](javascript:alert(1))'],
  ['[x](example.com/p)', '[x](example.com/p)'],
  ['[x](https://example.com/&quot; onclick=&quot;y)', '[x](https://example.com/&quot; onclick=&quot;y)'],
  ['Call arr[0](x) twice', 'Call arr[0](x) twice'],
  // Links do not nest.
  ['<a href="https://example.com">[x](https://example.org)</a>', '<a href="https://example.com">[x](https://example.org)</a>'],
];
for (const [input, want] of cases) {
  const got = body(input);
  if (got === `<p>${want}</p>`) pass(`"${input}" -> "${want}"`);
  else fail(`"${input}" became ${got}, want <p>${want}</p>`);
}

const title = normalizeTextForATS('<title>[x](https://example.com)</title>').html;
if (title === '<title>[x](https://example.com)</title>') pass('leaves text-only elements as written');
else fail(`title changed: ${title}`);

const started = Date.now();
body('[a](https://'.repeat(20000));
body(`[a](https://${'(a)'.repeat(20000)} `);
if (Date.now() - started < 2000) pass('unclosed links do not slow the pass down');
else fail(`unclosed links took ${Date.now() - started} ms`);
