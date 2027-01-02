// A `$` pattern in the `style:` section of the profile must go into <head> literally.
// As a string replacement, $' would copy the whole body into the style element.
import { pass, fail } from './helpers.mjs';
import { injectThemeStyle, styleTokensFrom } from '../engine/theme-style.mjs';
import { injectPrintPageCss } from '../engine/generate-pdf.mjs';

console.log('\ntheme-style / generate-pdf — $-pattern head injection');

const HTML = '<html><head><title>CV</title></head><body>BODY-SENTINEL</body></html>';

for (const [label, value] of [
  ["$' (everything after the match)", "Fira$'Sans"],
  ['$& (the matched text)', 'Fira$&Sans'],
  ['$` (everything before the match)', 'Fira$`Sans'],
  ['$$ (an escaped dollar)', 'Fira$$Sans'],
]) {
  const out = injectThemeStyle(HTML, styleTokensFrom({ accent_color: value }));
  const head = out.split('</head>')[0];
  const declared = (head.match(/--accent-color:\s*([^;]*)/) || [])[1];

  if (!/BODY-SENTINEL/.test(head)) {
    pass(`${label} does not splice document content into <head>`);
  } else {
    fail(`${label} spliced the body into <head>: ${JSON.stringify(head.slice(-120))}`);
  }
  if (declared === value) {
    pass(`${label} is inserted literally into the CSS value`);
  } else {
    fail(`${label} was interpreted: declared ${JSON.stringify(declared)}, expected ${JSON.stringify(value)}`);
  }
}

{
  const out = injectThemeStyle(HTML, styleTokensFrom({ accent_color: '#2563eb' }));
  if (out.includes('--accent-color: #2563eb;') && out.includes('BODY-SENTINEL') && out.split('BODY-SENTINEL').length === 2) {
    pass('an ordinary style block is injected exactly once, unchanged');
  } else {
    fail(`ordinary injection regressed: ${out}`);
  }
}

{
  const out = injectPrintPageCss(HTML, 'a4');
  const head = out.split('</head>')[0];
  if (!/BODY-SENTINEL/.test(head) && /@page/.test(head) && out.split('BODY-SENTINEL').length === 2) {
    pass('injectPrintPageCss injects the page setup without disturbing the body');
  } else {
    fail(`injectPrintPageCss output looks wrong: ${JSON.stringify(head.slice(-140))}`);
  }
}
