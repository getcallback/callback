// tests/providers/_html-entities.test.mjs: the shared entity decoder, engine/providers/_html-entities.mjs.
import { pass, fail, ROOT } from '../helpers.mjs';
import { readFileSync } from 'fs';
import { join } from 'path';
import { pathToFileURL } from 'url';

console.log('\nProvider — _html-entities (shared HTML entity decoder)');
try {
  const { decodeEntities } = await import(pathToFileURL(join(ROOT, 'engine/providers/_html-entities.mjs')).href);

  if (decodeEntities('Program &amp; Release') === 'Program & Release') pass('decodeEntities decodes named entities (&amp;)');
  else fail(`named entity wrong: ${JSON.stringify(decodeEntities('Program &amp; Release'))}`);

  if (decodeEntities('f&#252;r Z&#xfc;rich') === 'für Zürich') pass('decodeEntities decodes decimal and hex numeric entities');
  else fail(`numeric entity wrong: ${JSON.stringify(decodeEntities('f&#252;r Z&#xfc;rich'))}`);

  if (decodeEntities('Z&#Xfc;rich') === 'Zürich') pass('decodeEntities decodes an uppercase hex marker (&#X..;)');
  else fail(`uppercase hex entity wrong: ${JSON.stringify(decodeEntities('Z&#Xfc;rich'))}`);

  // Above 0x10FFFF String.fromCodePoint throws, and a lone surrogate is not a character: both stay as written.
  if (decodeEntities('Huge&#x110000;Entity') === 'Huge&#x110000;Entity') pass('decodeEntities degrades an out-of-range numeric entity (no RangeError crash)');
  else fail(`out-of-range entity wrong: ${JSON.stringify(decodeEntities('Huge&#x110000;Entity'))}`);

  if (decodeEntities('Bad&#xD800;Entity') === 'Bad&#xD800;Entity') pass('decodeEntities degrades a lone surrogate half');
  else fail(`surrogate entity wrong: ${JSON.stringify(decodeEntities('Bad&#xD800;Entity'))}`);

  if (decodeEntities('Negative&#-1;Entity') === 'Negative&#-1;Entity') pass('decodeEntities leaves a non-matching negative entity untouched');
  else fail(`negative entity wrong: ${JSON.stringify(decodeEntities('Negative&#-1;Entity'))}`);

  // A decimal reference with a hex letter is malformed and passes through.
  if (decodeEntities('X&#1a2;Y') === 'X&#1a2;Y') pass('decodeEntities does not let hex letters leak into the decimal branch');
  else fail(`decimal/hex leak regression: ${JSON.stringify(decodeEntities('X&#1a2;Y'))}`);

  // XML 1.0 §2.2: characters that can be built but must not be output.
  const eq = (label, actual, expected) => {
    if (actual === expected) pass(label);
    else fail(`${label} — got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
  };

  eq('decodeEntities refuses NUL (&#0;)', decodeEntities('Sr&#0;Manager'), 'Sr&#0;Manager');
  eq('decodeEntities refuses a hex NUL (&#x00;)', decodeEntities('Sr&#x00;Manager'), 'Sr&#x00;Manager');
  eq('decodeEntities refuses a C0 control (&#8;)', decodeEntities('A&#8;B'), 'A&#8;B');
  eq('decodeEntities refuses a C0 control (&#x1F;)', decodeEntities('A&#x1F;B'), 'A&#x1F;B');
  eq('decodeEntities refuses the U+FFFE noncharacter', decodeEntities('A&#xFFFE;B'), 'A&#xFFFE;B');
  eq('decodeEntities refuses the U+FFFF noncharacter', decodeEntities('A&#xFFFF;B'), 'A&#xFFFF;B');

  // The three control characters §2.2 allows.
  eq('decodeEntities still decodes tab (&#9;)', decodeEntities('A&#9;B'), 'A\tB');
  eq('decodeEntities still decodes LF (&#10;)', decodeEntities('A&#10;B'), 'A\nB');
  eq('decodeEntities still decodes CR (&#13;)', decodeEntities('A&#13;B'), 'A\rB');

  // Both sides of each excluded range.
  eq('decodeEntities decodes U+0020, the first printable', decodeEntities('A&#32;B'), 'A B');
  eq('decodeEntities decodes U+D7FF, last before the surrogates', decodeEntities('A&#xD7FF;B'), 'A퟿B');
  eq('decodeEntities refuses U+DFFF, last surrogate', decodeEntities('A&#xDFFF;B'), 'A&#xDFFF;B');
  eq('decodeEntities decodes U+E000, first after the surrogates', decodeEntities('A&#xE000;B'), 'AB');
  eq('decodeEntities decodes U+FFFD, the replacement char', decodeEntities('A&#xFFFD;B'), 'A�B');
  eq('decodeEntities decodes U+10000, first astral', decodeEntities('A&#x10000;B'), 'A\u{10000}B');
  eq('decodeEntities decodes U+10FFFF, the last code point', decodeEntities('A&#x10FFFF;B'), 'A\u{10FFFF}B');

  // C1 controls are allowed by §2.2 and left alone on purpose.
  eq('decodeEntities still decodes a C1 reference unchanged (&#146;)', decodeEntities('A&#146;B'), 'AB');

  // A rejected reference comes back exactly, with its semicolon.
  eq('a rejected entity keeps its exact source text',
    decodeEntities('&#0;&#xD800;&#x110000;&#xFFFF;'), '&#0;&#xD800;&#x110000;&#xFFFF;');

  // bareNumeric: as a browser reads an attribute value. The default mode still needs the semicolon.
  eq('bareNumeric decodes a decimal reference without a semicolon', decodeEntities('https&#58//x', { bareNumeric: true }), 'https://x');
  eq('bareNumeric decodes a hex reference without a semicolon', decodeEntities('a&#x3a//x', { bareNumeric: true }), 'a://x');
  eq('bareNumeric still decodes semicolon-terminated references', decodeEntities('&#106;s &amp;', { bareNumeric: true }), 'js &');
  // `&amp` decodes without its semicolon unless an alphanumeric or `=` follows, as a browser does in an attribute.
  eq('bareNumeric decodes a legacy name with no semicolon before other punctuation', decodeEntities('&amp#58', { bareNumeric: true }), '&#58');
  eq('bareNumeric leaves a legacy name alone before an alphanumeric or =', decodeEntities('&ampx &amp=1', { bareNumeric: true }), '&ampx &amp=1');
  eq('bareNumeric leaves a semicolon-free name outside the legacy set alone', decodeEntities('&colon&sol', { bareNumeric: true }), '&colon&sol');
  eq('bareNumeric maps the C1 numeric range to windows-1252', decodeEntities('&#128;&#x9F;&#129;', { bareNumeric: true }), '\u20ac\u0178\u0081');
  eq('bareNumeric keeps &nbsp; as U+00A0 and names case-sensitive', decodeEntities('&nbsp;&AMP;&Amp;', { bareNumeric: true }), '\u00a0&&Amp;');
  eq('bareNumeric leaves Object.prototype names as written', decodeEntities('&toString;&constructor;&valueOf;&hasOwnProperty;&__proto__;', { bareNumeric: true }), '&toString;&constructor;&valueOf;&hasOwnProperty;&__proto__;');
  eq('default mode leaves Object.prototype names as written', decodeEntities('&toString;&constructor;&__proto__;'), '&toString;&constructor;&__proto__;');
  eq('bareNumeric decodes a C0 control reference, as a browser does', decodeEntities('&#1;x', { bareNumeric: true }), '\u0001x');
  eq('bareNumeric turns NUL, a surrogate and an out-of-range reference into U+FFFD', decodeEntities('&#0;&#xD800;&#x110000;', { bareNumeric: true }), '\ufffd\ufffd\ufffd');
  eq('the default mode still leaves a C0 control reference as written', decodeEntities('&#1;x'), '&#1;x');
  eq('the default mode leaves a semicolon-free numeric reference alone', decodeEntities('https&#58//x'), 'https&#58//x');

  // The whole WHATWG table: &bsol;, &lpar; and &rpar; can disguise a remote URL.
  eq('bareNumeric decodes &bsol;&bsol;host (scheme-relative)', decodeEntities('&bsol;&bsol;example.com/a.png', { bareNumeric: true }), '\\\\example.com/a.png');
  eq('bareNumeric decodes /&bsol;host', decodeEntities('/&bsol;example.com/a.png', { bareNumeric: true }), '/\\example.com/a.png');
  eq('bareNumeric decodes &sol;&bsol;host', decodeEntities('&sol;&bsol;example.com/a.png', { bareNumeric: true }), '/\\example.com/a.png');
  eq('bareNumeric decodes &lpar; and &rpar;', decodeEntities('url&lpar;https://x/a.png&rpar;', { bareNumeric: true }), 'url(https://x/a.png)');
  eq('the default mode still leaves &bsol; as written (its table is the title decoder\'s)', decodeEntities('&bsol;&lpar;'), '&bsol;&lpar;');
  eq('bareNumeric decodes names with digits and two-character names', decodeEntities('&frac12;&sup2;&NotEqualTilde;', { bareNumeric: true }), '\u00bd\u00b2\u2242\u0338');
  eq('bareNumeric decodes a legacy name with no semicolon before punctuation or a space', decodeEntities('&copy 2024 &eacute.', { bareNumeric: true }), '\u00a9 2024 \u00e9.');
  eq('bareNumeric leaves a legacy name alone before an alphanumeric or =', decodeEntities('&copyx &copy=1 &eacute9', { bareNumeric: true }), '&copyx &copy=1 &eacute9');
  eq('bareNumeric leaves a semicolon-terminated name alone when only a legacy prefix of it is in the table', decodeEntities('&notit; &ampy;', { bareNumeric: true }), '&notit; &ampy;');
  eq('bareNumeric takes the longest name: &notin; is not &not', decodeEntities('&notin; &not;', { bareNumeric: true }), '\u2209 \u00ac');
  eq('bareNumeric decodes a legacy name at the end of the value', decodeEntities('a&amp', { bareNumeric: true }), 'a&');
  eq('bareNumeric still leaves a name outside the legacy set without its semicolon', decodeEntities('&bsol&lpar', { bareNumeric: true }), '&bsol&lpar');
  eq('bareNumeric is case-sensitive: &Bsol; is not in the table', decodeEntities('&Bsol;&BSOL;', { bareNumeric: true }), '&Bsol;&BSOL;');
  {
    const { ENTITIES, LEGACY_NAMES } = await import(pathToFileURL(join(ROOT, 'engine/providers/_html-entity-table.mjs')).href);
    // The spec's table has 2125 names ending in a semicolon, 106 of which also work without one.
    eq('the table holds the 2125 semicolon names of the WHATWG table', Object.keys(ENTITIES).length, 2125);
    eq('the table marks the 106 legacy names', LEGACY_NAMES.size, 106);
    eq('every legacy name is in the table', [...LEGACY_NAMES].filter((n) => !Object.hasOwn(ENTITIES, n)).length, 0);
    let wrong = 0;
    for (const [name, chars] of Object.entries(ENTITIES)) if (decodeEntities(`&${name};`, { bareNumeric: true }) !== chars) wrong++;
    eq('every table name decodes to its characters in attribute mode', wrong, 0);
    wrong = 0;
    for (const name of LEGACY_NAMES) if (decodeEntities(`&${name} `, { bareNumeric: true }) !== `${ENTITIES[name]} `) wrong++;
    eq('every legacy name decodes with no semicolon before a space', wrong, 0);
    const { generated } = JSON.parse(readFileSync(join(ROOT, 'tests/fixtures/html-entities.json'), 'utf-8'));
    eq('attribute mode decodes every recorded value as Chromium does', generated.filter(({ value, decoded }) => decodeEntities(value, { bareNumeric: true }) !== decoded).length, 0);
  }

  // A scheme written as references must decode.
  eq('decodeEntities decodes &colon; and &sol;', decodeEntities('https&colon;&sol;&sol;x'), 'https://x');
} catch (e) {
  fail(`_html-entities tests crashed: ${e.message}`);
}
