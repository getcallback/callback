// No mojibake (UTF-8 read as Windows-1252 and encoded again) in templates/ or modes/.
// This file holds such literals, so it must stay outside its own scan.

import { readFileSync } from 'fs';
import { relative } from 'path';
import { trackedFiles } from './helpers/mjs-files.mjs';
import { pass, fail, ROOT } from './helpers.mjs';

console.log('\nmojibake-canary — double-encoded UTF-8 detection in templates/ and modes/');

// Windows-1252 bytes 0x80-0x9F; 0xA0-0xFF map to the same code points.
const CP1252_HIGH = [
  0x20ac,0x0081,0x201a,0x0192,0x201e,0x2026,0x2020,0x2021,
  0x02c6,0x2030,0x0160,0x2039,0x0152,0x008d,0x017d,0x008f,
  0x0090,0x2018,0x2019,0x201c,0x201d,0x2022,0x2013,0x2014,
  0x02dc,0x2122,0x0161,0x203a,0x0153,0x009d,0x017e,0x0178,
];

const CODEPOINT_TO_BYTE = new Map();
for (let b = 0; b < 0x80; b++) CODEPOINT_TO_BYTE.set(b, b);
for (let b = 0xa0; b <= 0xff; b++) CODEPOINT_TO_BYTE.set(b, b);
for (let i = 0; i < 32; i++) CODEPOINT_TO_BYTE.set(CP1252_HIGH[i], 0x80 + i);

// E0, ED, F0 and F4 allow a narrower first continuation byte: that keeps Slovak "ôž" from matching.
function allowedContinuationRange(leadByte) {
  if (leadByte >= 0xc2 && leadByte <= 0xdf) return [0x80, 0xbf];
  if (leadByte === 0xe0) return [0xa0, 0xbf];
  if (leadByte >= 0xe1 && leadByte <= 0xec) return [0x80, 0xbf];
  if (leadByte === 0xed) return [0x80, 0x9f];
  if (leadByte >= 0xee && leadByte <= 0xef) return [0x80, 0xbf];
  if (leadByte === 0xf0) return [0x90, 0xbf];
  if (leadByte >= 0xf1 && leadByte <= 0xf3) return [0x80, 0xbf];
  if (leadByte === 0xf4) return [0x80, 0x8f];
  return null;
}

// Every continuation byte is needed: "é—" in "Café—menu" passes a check of the first one only.
function continuationByteCount(leadByte) {
  if (leadByte >= 0xc2 && leadByte <= 0xdf) return 1;
  if (leadByte >= 0xe0 && leadByte <= 0xef) return 2;
  if (leadByte >= 0xf0 && leadByte <= 0xf4) return 3;
  return 0;
}

function findMojibakePair(text) {
  const chars = [...text];
  for (let i = 0; i < chars.length; i++) {
    const leadCp = chars[i].codePointAt(0);
    if (leadCp < 0xc2 || leadCp > 0xf4) continue;
    const leadByte = CODEPOINT_TO_BYTE.get(leadCp);
    if (leadByte === undefined) continue;
    const needed = continuationByteCount(leadByte);
    if (needed === 0 || i + needed >= chars.length) continue;
    const firstRange = allowedContinuationRange(leadByte);
    let ok = true;
    for (let j = 1; j <= needed; j++) {
      const cp = chars[i + j].codePointAt(0);
      const byte = CODEPOINT_TO_BYTE.get(cp);
      if (byte === undefined) { ok = false; break; }
      const range = j === 1 ? firstRange : [0x80, 0xbf];
      if (byte < range[0] || byte > range[1]) { ok = false; break; }
    }
    if (ok) return { pair: chars.slice(i, i + 1 + needed).join(''), index: i };
  }
  return null;
}

/**
 * Check if a line contains any mojibake fingerprint.
 * @param {string} line - Line to check.
 * @returns {boolean} True if mojibake is detected.
 */
function containsMojibake(line) {
  return findMojibakePair(line) !== null;
}

console.log('  Unit tests: detection logic');

const mojibakeLine = 'This text contains Ã© as a double-encoded artifact';
containsMojibake(mojibakeLine)
  ? pass('containsMojibake correctly flags a string with Ã©')
  : fail('containsMojibake failed to flag Ã© (double-encoded é)');

const spanishMojibakeLine = 'InformaciÃ³n general del aÃ±o segÃºn el documento';
containsMojibake(spanishMojibakeLine)
  ? pass('containsMojibake correctly flags Spanish mojibake')
  : fail('containsMojibake failed to flag Spanish mojibake (InformaciÃ³n / aÃ±o / segÃºn)');

const japaneseMojibakeLine = 'Double-encoded Japanese: ãƒ†ã‚¹ãƒˆ';
containsMojibake(japaneseMojibakeLine)
  ? pass('containsMojibake correctly flags double-encoded Japanese mojibake')
  : fail('containsMojibake failed to flag double-encoded Japanese mojibake');

const smartQuoteMojibakeLine = 'it\u00e2\u20ac\u2122s'; // â€™s — the real right-single-quote mojibake
containsMojibake(smartQuoteMojibakeLine)
  ? pass('containsMojibake correctly flags smart-quote mojibake (â€™s)')
  : fail('containsMojibake failed to flag smart-quote mojibake (â€™s)');

const ligatureMojibakeLine = '\u00ef\u00ac\u0081x'; // ï¬ plus invisible U+0081 control character + x
containsMojibake(ligatureMojibakeLine)
  ? pass('containsMojibake correctly flags ligature mojibake (ï¬)')
  : fail('containsMojibake failed to flag ligature mojibake (ï¬)');

const legitimateUnicode = [
  'café',           // French with accent
  '日本語',         // Japanese
  'مرحبا',         // Arabic
  'naïve façade',   // French with diacritics
  'Мир',           // Russian
  '你好',          // Chinese
  'Café—menu',     // a review exact example: café + em dash + "menu" must NOT be flagged
];

let allLegitimatePassed = true;
for (const text of legitimateUnicode) {
  if (containsMojibake(text)) {
    fail(`containsMojibake incorrectly flagged legitimate Unicode: "${text}"`);
    allLegitimatePassed = false;
  }
}
if (allLegitimatePassed) {
  pass('containsMojibake does NOT flag legitimate Unicode (café, 日本語, مرحبا, naïve façade, Мир, 你好)');
}

// Accented pairs that look like a lead and a continuation byte but are no legal pair.
const latinExtendedCleanWords = [
  'môžeš',          // Slovak — a review exact example (ô + ž)
  'kôš',            // Slovak — a review exact example (ô + š)
  'Größe',          // German
  'não',            // Portuguese
  'žluťoučký kůň',  // Czech
  'güneş',          // Turkish
];

let allLatinExtendedPassed = true;
for (const text of latinExtendedCleanWords) {
  if (containsMojibake(text)) {
    fail(`containsMojibake incorrectly flagged legitimate Latin-Extended text: "${text}"`);
    allLatinExtendedPassed = false;
  }
}
if (allLatinExtendedPassed) {
  pass('containsMojibake does NOT flag adjacent-diacritic Latin-Extended words (môžeš, kôš, Größe, não, žluťoučký kůň, güneş)');
}

console.log('  Repo-wide scan: templates/ and modes/');

const TREES = ['templates/', 'modes/'];
let filesScanned = 0;
let filesWithMojibake = 0;

for (const file of trackedFiles(ROOT, (rel) => TREES.some((t) => rel.startsWith(t)))) {
  const relativePath = relative(ROOT, file).split('\\').join('/');
  filesScanned++;
  const lines = readFileSync(file, 'utf-8').split('\n');

  for (let i = 0; i < lines.length; i++) {
    if (containsMojibake(lines[i])) {
      filesWithMojibake++;
      fail(`Mojibake found in ${relativePath} at line ${i + 1}: "${lines[i].trim()}"`);
      // One failure per file is enough.
      break;
    }
  }
}

if (filesScanned === 0) {
  fail('Repo-wide scan found 0 files — check scan root paths (templates/ and modes/ exist?)');
} else if (filesWithMojibake === 0) {
  pass(`No mojibake found in ${filesScanned} files across templates/ and modes/`);
}
