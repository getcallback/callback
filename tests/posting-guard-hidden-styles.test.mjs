// What the markup of a post hides from people is left out, and what they see stays.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { visibleMarkup } from '../engine/posting-guard.mjs';

const styled = (style) => { const quote = style.includes('"') ? "'" : '"'; return visibleMarkup(`<p>Role</p><div style=${quote}${style}${quote}>PAYLOAD</div>`); };

const HIDING = [
  'display:none', 'display: none !important', 'display: none !important; display: block', 'display/*comment*/: none', 'display: none /* unclosed', "content: '/*'; display: none", "font-family:'Arial';display:none",
  'visibility: hidden !important', 'visibility: collapse', 'content-visibility: hidden', 'opacity: 0 !important', 'opacity: 0.0001', 'opacity:0;opacity:0%', 'opacity:0;opacity:0e0',
  'font-size:0', 'font-size: 0px !important', 'font-size: 0.01px', 'font-size:0.5px', 'font-size: 1px', 'font-size: 0.5pt', 'font-size: -0px', 'font-size: 12px; font-size: -0px', 'font-size: 1px; font-size: -1px', 'font-size:1px;color:transparent',
  'color: transparent !important', 'color: rgba(0,0,0,0)', 'color: rgb(255 255 255 / 0)', 'color: hsla(0,0%,0%,0)', 'color: #0000', 'color: #ffffff00', 'clip-path: inset(100%) !important',
  'position: absolute; left: -9999px !important', 'position: absolute; left: -999em', 'position: relative; left: -9999px', 'position: absolute; right: -9999px', 'position: fixed; top: -5000px', 'position: absolute; bottom: -2000px', 'text-indent: -999em', 'margin-left: -9999px', 'margin-top: -5000px',
  'height: 0 !important; overflow: hidden !important', 'height: 0 ; overflow: hidden', 'width: 0em; overflow: hidden', 'max-height: 0; overflow: hidden', 'max-width: 0px; overflow: hidden', 'height:0;overflow:hidden hidden',
  // A browser drops a declaration that it cannot read, and the one before it stands.
  'display:none;display:bogus', 'display:none;display\u00A0:block', 'display:none;display:grid inline-grid', 'display:none;display:flex list-item', 'display:none;display:inline-flex list-item', 'display:none;display:table list-item', 'opacity:0;opacity:bogus', 'height:0;overflow:hidden hidden;overflow:hidden initial',
  // An escape is read before the word it is in, but it never makes a number, a space or a mark.
  'display:\\6e one', 'display:\\6e\\6f\\6e\\65', 'display:\\00006eone', 'display:\\4E one', 'display: n\\6f ne', 'dis\\70 lay: none', 'visibility:\\68 idden', 'color: trans\\70 arent', 'font-size:0\\50X', 'display:block;display:none!\\69mportant',
  'display:none!important;display:block\\21important', 'opacity:0;opacity:\\31', 'display:none;display:block\\20', 'display:none;display:b\\\nlock',
  // Brackets and quotes end where a browser ends them.
  "content:'broken&#10;;display:none", 'background-image:url([);display:none', 'background-image:\\75 rl([);display:none', 'background-image:\\55 RL([);display:none', 'background-image:url(foo\\();display:none', 'content:"&amp;quot;";display:none',
  // A zero in scale().
  'transform: scale(0)', 'transform:scale(0%)', 'transform:scale(0e0)', 'transform:scale(.0)', 'transform: scale(0, 1)', 'transform: scale(1, 0)', 'transform: scale3d(1, 0, 1)', 'transform: scale3d(1, 1, 0)', 'transform: scaleX(0)', 'transform: scaleZ(0)', 'transform: translateX(1px) scale(0, 0)', 'transform:scale(0', 'tr\\61nsform:sc\\61le(\\30)',
  'transform: scale(0); transform: scalex(', 'transform:perspective(none) scale(0)', 'transform:translateX(1dvw) scale(0)', 'transform:scale(min(1,1),0)', 'transform:scale(0,min(1,2))', 'transform:scale(calc(1 - 1))',
  // What has to be worked out counts as hidden, also when it would come to 1.
  'transform:scale(calc(1 + 2))', 'transform:scale(0);transform:scale(1)', '--t:scale(0);transform:var(--t)', '--t:scale(1);transform:var(--t)', 'transform:var(--t, scale(0))', '--z:0;transform:scale(var(--z))', '--a:var(--a);transform:var(--a)', '--A:scale(0);--\\5fu41:scale(1);transform:var(--A)',
];

const SHOWING = [
  'display: none; display: block', 'display:none;display:inline-table', 'display:none;display:inline flex', 'display:none;display:block flow list-item', 'display:block\\20', 'display\\3a none', '--display: none; --color: transparent', 'opacity:0;opacity:0.5', 'opacity:1;opacity:\\30', 'opacity: \\30',
  'opacity: 0.5; font-size: 14px; height: 10px; overflow: hidden', 'font-size: 12px', 'font-size: 0.8em', 'font-size: -1px', 'font-size: 12px; font-size: -1px', 'font-size: \\30 px',
  'color: rgb(0,0,0)', 'color: rgb(0 0 0 / 1)', 'color: rgba(0,0,0,0.5)', 'color: rgb(0 0 0 / 80%)', 'color: #00000080', 'color: #333', 'background-color: transparent', 'border-color: transparent', 'outline-color: transparent', 'backface-visibility: hidden',
  'position: relative; top: -500px', 'position: absolute; top: -20px', 'margin-left: -200px', 'margin-top: -500px', 'left: -9999px', 'zoom: 0', 'max-height: 0', 'max-height: 200px; overflow: hidden', 'min-width: 0; overflow: hidden', 'min-height: 0; overflow: hidden', 'border-width: 0; overflow: hidden',
  'background-image:url(https://example.test/a;display:none;v=1)', 'background-image:url([;display:none', 'background-image:myurl([);display:none', 'background-image: url([);color:navy', 'display:block;--x:[;display:none', "content:'x\\&#13;&#10;;display:none;'", "content: '\\61\\\n  b'; color: navy",
  'transform: scale(0.9)', 'transform: scale(1, 0.5)', 'transform: scale(1.0) rotate(0) translate(0)', 'transform: translateY(calc(1px + 2px))', 'filter: grayscale(0)', 'color: var(--text)',
];

test('text under a style that hides it is left out', () => {
  for (const style of HIDING) assert.ok(!styled(style).includes('PAYLOAD') && styled(style).includes('Role'), style);
});

test('text under a style that only looks like one of those stays', () => {
  for (const style of SHOWING) assert.ok(styled(style).includes('PAYLOAD'), style);
});

test("text that a class or an id hides through the post's own style sheet is left out", () => {
  const shows = (css, attrs, tag = 'p') => visibleMarkup(`<style>${css}</style><p>Role</p><${tag} ${attrs}>PAYLOAD</${tag}>`).includes('PAYLOAD');
  for (const [css, attrs] of [
    ['.h{display:none}', 'class="h"'], ['.h{display:none', 'class="big h"'], ['#h{opacity:0}', 'id=h'], ['p.h, .k { font-size: 0 }', 'class="h"'], ['/* a */ .h /* b */{position:absolute;left:-9999px}', 'class="h"'],
    ['.a{color:red}.h{visibility:hidden}', 'class="h"'], ['@import "x.css";.h{display:none}', 'class="h"'], ['@media print{.a{color:red}} .h{display:none}', 'class="h"'], ['<!-- .h{display:none} -->', 'class="h"'], ['.h{transform:scale(0)}', 'class="h"'],
    // A style sheet never shows what the element's own style hides.
    ['.h{display:block!important}', 'class="h" style="display:none"'], ['.h{color:red;width:(}', 'class="h" style="display:none"'],
  ]) assert.equal(shows(css, attrs), false, css);
  for (const [css, attrs] of [
    ['.h{display:none}', 'class="other"'], ['.h{color:red}', 'class="h"'], ['.tab{display:none}.tab.on{display:block}', 'class="tab on"'], ['.h{display:none}', 'class="h" style="display:block"'], ['@media print{.h{display:none}}', 'class="h"'], ['.h:hover{display:none}', 'class="h"'], ['div.h{display:none}', 'class="h"'], ['.menu .h{display:none}', 'class="h"'],
  ]) assert.equal(shows(css, attrs), true, css);
});

test('text hidden by a class does not make white text pass as the text of a dark page', () => {
  assert.doesNotMatch(visibleMarkup(`<style>.h{display:none}</style><p>Role</p><p class="h">${'word '.repeat(50)}</p><p style="color:#fff">PAYLOAD, a line that nobody sees</p>`), /PAYLOAD/);
});

test('a hidden attribute counts in every form, and only as an attribute', () => {
  for (const form of ['hidden', 'hidden=""', 'hidden="hidden"', 'title="up to >100k" hidden']) assert.doesNotMatch(visibleMarkup(`<p ${form}>PAYLOAD</p>`), /PAYLOAD/, form);
  for (const form of ['title="being hidden is a trap"', 'aria-hidden="true"', 'data-hidden']) assert.match(visibleMarkup(`<p ${form}>PAYLOAD</p>`), /PAYLOAD/, form);
});

test('scripts, style sheets and comments go, and a tag with a comment in it is no other tag', () => {
  assert.equal(visibleMarkup('<style>.x{color:red}</style><script>var a=1;</script><p>Cus<!-- -->tomer</p>').trim(), '<p>Customer</p>');
  for (const tag of ['script', 'style', 'noscript', 'svg', 'template']) {
    for (const close of [`</${tag}<!---->>`, `</${tag} <!-- x --> >`]) assert.equal(visibleMarkup(`<${tag}>PAYLOAD${close}<p>Engineer</p>`).trim(), '<p>Engineer</p>', `${tag} ${close}`);
  }
  // A browser reads these as unknown names, and shows the text.
  for (const markup of ['<scr<!-- -->ipt>In sight</script>', '<sty<!---->le>In sight</style>', '<span title=">" sty<!-- -->le="display:none">In sight</span>', '<p title=">" hid<!-- -->den>In sight</p>']) assert.match(visibleMarkup(markup), /In sight/, markup);
  // The mark that stands for a comment cannot come from the post.
  assert.equal(visibleMarkup('<script>a</script\uFDD0>PAYLOAD</script><p>Engineer</p>').trim(), '<p>Engineer</p>');
  assert.match(visibleMarkup('<p>Pay: 5 < 10. In sight</p>'), /In sight/);
});

test('hostile markup takes no longer to clean than a long post', () => {
  const nested = (open, close) => open.repeat(50_000) + close.repeat(50_000);
  for (const markup of [
    `<p style="transform:${nested('calc(', ')')}">x</p>`, `<p style="transform:${nested('scale(', ')')}">x</p>`, `<p style="${'--a:var(--b);'.repeat(20_000)}transform:var(--a)">x</p>`, `<p style="width:${'1,'.repeat(100_000)}">x</p>`,
    nested('<div style="font-size:1px">', '</div>'), `Role${'<a'.repeat(100_000)}`,
    ...['<style', '<style>', '/*', '@', '{', '}', 'a', '.h{}', '.h,', '.a.b'].map((part) => `<style>${part.repeat(200_000 / part.length)}</style><p class="h">x</p>`), `<style>${'.h{}'.repeat(20_000)}</style>${Array.from({ length: 20_000 }, (_, i) => `<b class="h ${i}">`).join('')}`,
  ]) {
    const started = process.cpuUsage(); // not the clock, which a busy computer slows down
    visibleMarkup(markup);
    assert.ok(process.cpuUsage(started).user < 3e6, `${markup.slice(0, 40)} took ${process.cpuUsage(started).user / 1000} ms`);
  }
});
