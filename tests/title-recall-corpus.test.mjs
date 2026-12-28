// tests/title-recall-corpus.test.mjs: a change to the title matcher must not silently stop matching real
// roles. A drift is a decision: update the fixture in the same commit and say which titles moved.

import { readFileSync } from 'fs';
import { join } from 'path';
import { pass, fail, ROOT } from './helpers.mjs';
import { buildTitleFilter } from '../engine/title-keywords.mjs';

console.log('\ntitle recall corpus — real titles, checked against the current matcher');

const FIXTURE = join(ROOT, 'tests', 'fixtures', 'title-recall-corpus.json');
const corpus = JSON.parse(readFileSync(FIXTURE, 'utf-8'));
const filter = buildTitleFilter(corpus.title_filter);

// 1. The whole corpus, naming the first titles that drifted.
const drift = corpus.titles.filter(({ title, matches }) => filter(title) !== matches);
if (drift.length === 0) {
  pass(`all ${corpus.titles.length} corpus titles match the recorded verdict`);
} else {
  const lost = drift.filter(d => d.matches);      // matched before, does not now
  const gained = drift.filter(d => !d.matches);   // newly matching
  const sample = drift.slice(0, 8)
    .map(d => `    ${d.matches ? 'LOST  ' : 'GAINED'} ${d.title}`).join('\n');
  fail(`${drift.length} corpus titles drifted (${lost.length} lost, ${gained.length} gained):\n${sample}` +
       (drift.length > 8 ? `\n    ... and ${drift.length - 8} more` : '') +
       `\n  If the change is intended, regenerate ${FIXTURE} in the same commit.`);
}

// 2. A corpus that all matches or never matches would guard nothing.
const matching = corpus.titles.filter(t => t.matches).length;
if (matching > 0 && matching < corpus.titles.length) {
  pass(`corpus discriminates: ${matching} match, ${corpus.titles.length - matching} do not`);
} else {
  fail(`corpus is degenerate: ${matching}/${corpus.titles.length} match — it can no longer detect a matcher change`);
}

// 3. Cases that must hold by name. `synthetic` marks a title no board has shown yet (checked by 4).
const SYNTHETIC = 'synthetic';
const CASES = [
  // [keyword, title, expected, why, origin?]
  ['Solana', 'Genomic Breeder (Solanaceae)', true, 'unanchored by default, still a substring'],
  ['word:Solana', 'Genomic Breeder (Solanaceae)', false, 'word: closes it'],
  ['word:Solana', 'Senior Solana Engineer', true, 'word: keeps the real match'],
  ['Rust Engineer', 'Sr. Zero Trust Engineer III (6794)', true, '"Trust Engineer" inside'],
  ['word:DeFi + Engineer', 'Engineering Lead - Crypto and DeFi', true, 'the recall case that settled the default'],
  ['word:DeFi + Engineer', 'Senior Systems Engineer, Product Definition', false, 'word: composes inside an AND-group'],
  ['DeFi + Engineer', 'Senior Systems Engineer, Product Definition', true, 'control: unprefixed AND-group still bleeds'],
  ['word:Astar', 'NASTAR/Events Crew - Winter 26-27', false, 'observed 2026-08-22: Astar inside NASTAR'],
  ['word:Astar', 'Astar Network Rust Engineer', true, 'and the real one survives', SYNTHETIC],
  ['C++', 'Senior C++ Engineer', true, 'non-word edges keep substring matching — \\b could never match here', SYNTHETIC],
];
let ok = 0;
for (const [kw, title, want, why] of CASES) {
  const matched = buildTitleFilter({ positive: [kw], negative: [] })(title);
  if (matched === want) { ok++; } else {
    fail(`"${kw}" vs "${title}" → ${matched}, expected ${want} (${why})`);
  }
}
if (ok === CASES.length) pass(`${CASES.length} documented matching cases from an earlier change hold`);

// 4. A synthetic case must not be in the corpus, and every other must be.
const corpusTitles = new Set(corpus.titles.map(t => t.title));
const mismarked = CASES
  .map(([, title, , , origin]) => ({ title, synthetic: origin === SYNTHETIC, observed: corpusTitles.has(title) }))
  .filter(c => c.synthetic === c.observed);
if (mismarked.length === 0) {
  pass('every pinned case is marked synthetic if and only if it is absent from the corpus');
} else {
  fail('pinned cases mismarked:\n' + mismarked
    .map(c => `    ${c.observed ? 'marked synthetic but IS in the corpus' : 'unmarked but NOT in the corpus'}: ${c.title}`)
    .join('\n'));
}
