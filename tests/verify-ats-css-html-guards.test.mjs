// Only what stands on the page counts: a design can hold comments, scripts, quoted words and rules that look like a fault.
import test from 'node:test';
import assert from 'node:assert/strict';
import { auditAts, readPage } from '../engine/verify-ats.mjs';

const HEADINGS = ['Experience', 'Education', 'Skills'];
const page = (css, body = '', headings = HEADINGS.map((name) => `<div class="section-title">${name}</div>`).join('')) =>
  `<!DOCTYPE html><html><head><meta charset="UTF-8"><style>${css}</style></head><body>` +
  `<p>jane@example.com +1 415 555 0100 ${'word '.repeat(70)}</p>${headings}${body}</body></html>`;
const ids = (css, body, headings) => auditAts(page(css, body, headings)).issues.map((issue) => issue.id);
const words = (html) => readPage(html).text.replace(/\s+/g, ' ').trim();
const TABLE = '<table><tr><td>x</td></tr></table>';

test('a rule counts only as it is written', () => {
  for (const css of [
    '/* font-size:0; display:none; visibility:hidden; position:absolute; column-count:2; font-family:"Comic Sans MS"; it\'s off */ body{font-family:Arial}',
    ':root{--columns:2}.g{grid-template-columns:1fr 2}', '.a{column-count:1;columns:11px}', 'p{font-size:0.85rem}',
    '.a::before{content:"; display:none;"}', '@font-face{font-family:Lato;src:url(data:font/woff2;base64,AA;display:none)}',
    '/* <span style="color:#fff"> */',
  ]) assert.deepEqual(ids(css), [], css);
  for (const [css, id] of [
    ['p{font-size:0.0rem}', 'hidden-text'], ['p{font-size:0 ! important}', 'hidden-text'], ['a:hover{display:none!IMPORTANT ;}', 'hidden-text'],
    ['.a{column-count:1}.b{column-count:2}', 'multi-column'], ['@media print{.a{color:red;columns:200px 2}}', 'multi-column'],
    ['.a::before{content:"<!--"}</style><style>.b{column-count:2}', 'multi-column'], ['/*</style><style>.b{column-count:2}', 'multi-column'],
  ]) assert.deepEqual(ids(css), [id], css);
});

test('what stands in a comment, a script or a quoted value is not on the page', () => {
  for (const body of [
    `<!-- ${TABLE} <span style="color:#fff"></span> -->`, `<script>const s = "</style>${TABLE}";</script>`, '<a title="<table>">x</a>',
    '<a title="<style>.a{column-count:2}</style>">x</a>', `<p title="a style='font-size:0'">x</p>`,
  ]) assert.deepEqual(ids('', body), [], body);
  assert.ok(ids('', `<img alt="class='cv-photo'" src="x.png">`).includes('images-text-baked'));
  assert.deepEqual(ids('', '<img class="round cv-photo" src="x.png">'), []);
  const noCharset = page('').replace('<meta charset="UTF-8">', '<!-- $& -->');
  assert.deepEqual(auditAts(noCharset).issues.map((issue) => issue.id), ['charset']);
});

test('a quoted value that looks like a comment, a script or a style does not hide what follows', () => {
  for (const [open, close] of [['<!--', '-->'], ['<script>', '</script>'], ['<style>', '</style>']]) {
    assert.deepEqual(ids('', `<a title="${open}">x</a>${TABLE}<a title="${close}">y</a>`), ['layout-tables'], open);
  }
});

test('a heading is found however the design writes it', () => {
  const written = (heading) => HEADINGS.map(heading).join('');
  for (const headings of [
    written((name) => `<div class='big section-title'><div>1</div><div><b>${name}</b></div></div>`), written((name) => `<div class=section-title>${name}</div>`),
    written((name) => `<H2>${name} (< 10 years)</H2><p>x</p>`), written((name) => `<p class="section-title">${name}<p>Details</p>`),
  ]) assert.deepEqual(ids('', '', headings), [], headings);
  for (const headings of [
    written((name) => `<div data-class="section-title">${name}</div>`), written((name) => `<div title=" class='section-title'">${name}</div>`),
    written((name) => `<p class="section-title">x<p>${name}</p>`),
  ]) assert.deepEqual(ids('', '', headings), ['section-headings'], headings);
});

test('a declaration and the end of a tag are not words, a literal "<" is', () => {
  assert.equal(words('<!DOCTYPE html><p title="a>b">Experience < 10 years</p>'), 'Experience < 10 years');
  assert.equal(words('<?xml version="1.0"?><p>5 < 10 > 3</p>'), '5 < 10 > 3');
});
