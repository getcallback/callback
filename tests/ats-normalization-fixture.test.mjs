// tests/fixtures/ats-normalization.md lists what normalizeTextForATS replaces, and is held to the code.
import { pass, fail, ROOT } from './helpers.mjs';
import { readFileSync } from 'fs';
import { join } from 'path';
import { pathToFileURL } from 'url';

console.log('\nATS normalization fixture — tests/fixtures/ats-normalization.md');

try {
  const { normalizeTextForATS } = await import(pathToFileURL(join(ROOT, 'engine/generate-pdf.mjs')).href);
  const fixture = readFileSync(join(ROOT, 'tests/fixtures/ats-normalization.md'), 'utf8');
  const source = readFileSync(join(ROOT, 'engine/generate-pdf.mjs'), 'utf8');

  // A `\|` in a cell is a literal pipe.
  const section = fixture.split('## What the normalizer converts')[1]?.split('\n## ')[0] ?? '';
  const rows = section.split('\n')
    .filter((l) => l.startsWith('| ') && !/^\|\s*(Name|-)/.test(l))
    .map((l) => l.replace(/\\\|/g, '\u0000').split('|').slice(1, -1)
      .map((c) => c.replace(/\u0000/g, '|').trim()));

  if (rows.length >= 17) pass(`fixture table has ${rows.length} rows`);
  else fail(`fixture table has ${rows.length} rows; expected one per normalizer rule (17)`);

  const seenKeys = new Set();
  for (const [name, codepoints, sample, expected, keyCell] of rows) {
    const key = keyCell.replace(/`/g, '');
    seenKeys.add(key);

    // Every named character must be there, or an editor turning one quote into ASCII passes. Only the
    // first codepoint list counts.
    const codepoint = (ch) => `U+${ch.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}`;
    const named = [...codepoints.split('(')[0].matchAll(/U\+([0-9A-F]{4,6})/g)].map((m) => String.fromCodePoint(parseInt(m[1], 16)));
    const missing = named.filter((ch) => !sample.includes(ch));
    if (missing.length) {
      fail(`${name}: the sample line no longer contains ${missing.map(codepoint).join(' / ')} — an editor replaced it`);
      continue;
    }

    const { html, replacements } = normalizeTextForATS(`<p>${sample}</p>`);
    const got = html.replace(/^<p>|<\/p>$/g, '');
    if (got === expected && replacements[key] > 0) {
      pass(`${name}: converts as documented (${key})`);
    } else {
      fail(`${name}: got ${JSON.stringify(got)} with ${JSON.stringify(replacements)}; the fixture says ${JSON.stringify(expected)} via ${key}`);
    }
  }

  const codeKeys = new Set([...source.matchAll(/bump\('([a-z-]+)'/g)].map((m) => m[1]));
  const undocumented = [...codeKeys].filter((k) => !seenKeys.has(k));
  const unknown = [...seenKeys].filter((k) => !codeKeys.has(k));
  if (codeKeys.size > 0 && undocumented.length === 0 && unknown.length === 0) {
    pass(`the fixture documents all ${codeKeys.size} replacement keys in generate-pdf.mjs`);
  } else {
    fail(`fixture and generate-pdf.mjs disagree: undocumented ${JSON.stringify(undocumented)}, unknown ${JSON.stringify(unknown)}`);
  }
} catch (err) {
  fail(`ATS normalization fixture test crashed: ${err.message}`);
}
