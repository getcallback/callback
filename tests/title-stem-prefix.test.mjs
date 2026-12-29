// `stem:` anchors only the start of a word, between plain (open) and `word:` (both sides).
// Cases are triples: against plain alone, anchoring both sides would pass.

import { pass, fail, ROOT } from './helpers.mjs';
import { readFileSync } from 'fs';
import { join } from 'path';
import * as yaml from 'js-yaml';
import { compileKeyword, buildTitleFilter } from '../engine/title-keywords.mjs';

console.log('\ntitle filter — `stem:` prefix');

const TRIPLES = [
  ['agent', 'Agentforce Developer', true, true, false],
  ['agent', 'AI Agents Manager', true, true, false],
  ['agent', 'Account Manager Instrumentation & Reagents', true, false, false],
  ['crypto', 'Cryptocurrency Analyst', true, true, false],
  ['crypto', 'Encrypto Systems Lead', true, false, false],
  ['fellows', 'Fellowship Programme Lead', true, true, false],
  ['rust engineer', 'Rust Engineering Lead', true, true, false],
  ['rust engineer', 'Sr. Zero Trust Engineer III (6794)', true, false, false],
];
const wrong = [];
for (const [kw, title, wantPlain, wantStem, wantWord] of TRIPLES) {
  const l = title.toLowerCase();
  const got = [compileKeyword(kw)(l), compileKeyword(`stem:${kw}`)(l), compileKeyword(`word:${kw}`)(l)];
  const want = [wantPlain, wantStem, wantWord];
  if (String(got) !== String(want)) wrong.push(`"${kw}" vs "${title}": got ${got}, want ${want}`);
}
if (wrong.length === 0) {
  pass('stem: sits strictly between a plain keyword and word: on every case');
} else {
  fail(`stem: semantics wrong: ${JSON.stringify(wrong)}`);
}

const loosenedByStem = TRIPLES.some(([, , , s, w]) => s && !w);
const tightenedByStem = TRIPLES.some(([, , p, s]) => p && !s);
if (loosenedByStem && tightenedByStem) {
  pass('stem: is neither word: nor the default — it differs from both, in the right directions');
} else {
  fail(`stem: collapsed into a neighbour: looser-than-word=${loosenedByStem} tighter-than-default=${tightenedByStem}`);
}

const compound = 'Gebäudeautomation Ingenieur (m/w/d)'.toLowerCase();
if (compileKeyword('automation')(compound) && !compileKeyword('stem:automation')(compound)) {
  pass('stem: does not reach a keyword that ends a compound — the plain form still does');
} else {
  fail('the compound case behaves differently from what the template documents');
}

// A word that starts with the keyword: stem: matches by design, only word: does not.
const startsTheWord = [
  ['solana', 'Genomic Breeder (Solanaceae)'],
  ['neutron', 'Senior Neutronics Engineer - Isotope Production'],
];
const unclosed = startsTheWord.filter(([kw, title]) => {
  const l = title.toLowerCase();
  return !(compileKeyword(`stem:${kw}`)(l) && !compileKeyword(`word:${kw}`)(l));
});
if (unclosed.length === 0) {
  pass('stem: does not close a keyword that STARTS the unwanted word — only word: does');
} else {
  fail(`the start-of-word case differs from what the template documents: ${JSON.stringify(unclosed)}`);
}

if (compileKeyword('stem:')('customer success manager') === false) {
  pass('a bare `stem:` matches nothing rather than everything');
} else {
  fail('a bare `stem:` matched a title — one stray colon would flood or veto a scan');
}
const dotnet = compileKeyword('stem:.net');
if (dotnet('safety .netting specialist') && !dotnet('anet developer')) {
  pass('`stem:` escapes regex metacharacters (".net" is not "any char + net")');
} else {
  fail('`stem:` leaked regex metacharacters into the pattern');
}
const group = buildTitleFilter({ positive: ['stem:crypto + engineer'] });
if (group('Cryptocurrency Engineer') === true && group('Encrypto Engineer') === false) {
  pass('a `stem:` term inside an AND-group keeps its boundary');
} else {
  fail('a `stem:` term lost its boundary inside an AND-group');
}

// Negatives the recall corpus has no title for.
const NEGATIVE_BLIND_SPOT = [
  ['intern', 'Internal Tools Engineer', true, true, false],
  ['intern', 'International Sales Manager', true, true, false],
  ['intern', 'Software Engineering Internship', true, true, false],
  ['crypto', 'Cryptocurrency Analyst', true, true, false],
  ['agent', 'Agentforce Developer', true, true, false],
  ['automation', 'Gebäudeautomation Ingenieur', true, false, false],
];
const negWrong = [];
for (const [kw, title, plain, stemR, wordR] of NEGATIVE_BLIND_SPOT) {
  const rejects = (entry) => buildTitleFilter({ positive: [], negative: [entry] })(title) === false;
  const got = [rejects(kw), rejects(`stem:${kw}`), rejects(`word:${kw}`)];
  const want = [plain, stemR, wordR];
  if (String(got) !== String(want)) negWrong.push(`"${kw}" vs "${title}": rejects ${got}, want ${want}`);
}
if (negWrong.length === 0) {
  pass('the six negative cases the recall corpus is blind to behave as documented');
} else {
  fail(`negative-side behaviour wrong: ${JSON.stringify(negWrong)}`);
}

// A config without the prefix must behave as before.
const cfg = yaml.load(readFileSync(join(ROOT, 'templates/portals.example.yml'), 'utf-8'));
const shipped = buildTitleFilter(cfg.title_filter);
const unchanged = [
  ['Internal Tools Engineer', true],
  ['International AI Program Engineer', true],
  ['Operations Intern', false],
  ['Machine Learning Internship', false],
];
const drifted = unchanged.filter(([t, want]) => shipped(t) !== want);
if (drifted.length === 0) {
  pass('the shipped template is unaffected: no entry uses the new prefix yet');
} else {
  fail(`shipped-config verdicts moved: ${JSON.stringify(drifted)}`);
}
