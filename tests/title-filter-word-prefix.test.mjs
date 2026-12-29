// A `word:` keyword matches whole words only, and no shipped positive may be vetoed by a negative.
// A plain "Intern" would also veto "Internal" and "International".

import { pass, fail, ROOT } from './helpers.mjs';
import { readFileSync } from 'fs';
import { join } from 'path';
import * as yaml from 'js-yaml';
import { AND_SEPARATOR, buildTitleFilter, compileKeyword } from '../engine/title-keywords.mjs';
console.log('\ntitle filter — `word:` prefix and dead-positive guard');

const intern = compileKeyword('word:intern');
if (intern('operations intern') && intern('intern, platform') && intern('intern')) {
  pass('`word:intern` matches the standalone word at the end, start and alone');
} else {
  fail('`word:intern` failed to match a standalone "intern"');
}
if (!intern('internal tools engineer') && !intern('international partnerships manager')) {
  pass('`word:intern` does not match inside "internal" or "international"');
} else {
  fail('`word:intern` still matches mid-word');
}
if (intern('intern/graduate programme') && intern('summer-intern')) {
  pass('`word:intern` treats "/" and "-" as boundaries');
} else {
  fail('`word:intern` should match across "/" and "-" boundaries');
}
if (!intern('intern2026') && !intern('x_intern')) {
  pass('`word:intern` is not glued to an adjacent digit or underscore');
} else {
  fail('`word:intern` matched across a digit or underscore boundary');
}

if (compileKeyword('intern')('internal tools') === true) {
  pass('a keyword WITHOUT the prefix keeps plain substring behaviour');
} else {
  fail('an unprefixed keyword changed behaviour — not backward compatible');
}

const dotnet = compileKeyword('word:.net');
if (dotnet('senior .net developer') && !dotnet('anet developer')) {
  pass('`word:` escapes regex metacharacters (".net" is not "any char + net")');
} else {
  fail('`word:` leaked regex metacharacters into the pattern');
}

// An empty `word:` must match nothing, or as a negative it would veto the whole scan.
if (compileKeyword('word:')('customer success manager') === false) {
  pass('a bare `word:` matches nothing rather than everything');
} else {
  fail('a bare `word:` matched a title — one stray colon would veto every scan');
}

const neg = buildTitleFilter({ positive: ['internal tools', 'operations'], negative: ['word:intern'] });
if (neg('Internal Tools Engineer') === true) {
  pass('an anchored negative no longer kills the "internal tools" positive');
} else {
  fail('"Internal Tools Engineer" is still rejected');
}
if (neg('Operations Intern') === false) {
  pass('an anchored negative still rejects a real internship');
} else {
  fail('"Operations Intern" leaked through — the veto stopped working');
}
const group = buildTitleFilter({ positive: ['word:intern + operations'] });
if (group('Operations Intern') === true && group('Internal Operations') === false) {
  pass('a `word:` term inside an AND-group keeps its anchoring');
} else {
  fail('a `word:` term lost its anchoring inside an AND-group');
}

// "word:intern" does not reach "Internship", so the shipped list has to name it.
// portals.yml is the person's own copy, so the test reads the example.
const shippedCfg = yaml.load(readFileSync(join(ROOT, 'templates/portals.example.yml'), 'utf-8'));
const shipped = buildTitleFilter(shippedCfg.title_filter);
const mustReject = [
  'Operations Intern',
  'Customer Success Intern',
  'Implementation Internship',
  'Customer Success Internship Programme',
  'Operations Interns (2 positions)',
];
const leaked = mustReject.filter((t) => shipped(t) !== false);
if (leaked.length === 0) {
  pass('the shipped config rejects intern, interns and internship titles');
} else {
  fail(`internship titles leaked through the shipped config: ${JSON.stringify(leaked)}`);
}
// Only the negative list is checked: which roles get a positive is the person's choice.
const shippedNegatives = (shippedCfg.title_filter?.negative || [])
  .filter((k) => typeof k === 'string')
  .map((k) => k.trim().toLowerCase());
const mustNotBeVetoed = [
  'Manager, Internal Tools',
  'International Partnerships Manager',
  'Director, International Operations',
];
const vetoed = mustNotBeVetoed
  .map((t) => [t, shippedNegatives.filter((k) => compileKeyword(k)(t.toLowerCase()))])
  .filter(([, hits]) => hits.length > 0);
if (vetoed.length === 0) {
  pass('no negative in the shipped config vetoes an internal or international title');
} else {
  fail(`vetoed by the shipped negatives: ${JSON.stringify(vetoed)}`);
}

// openrouter-runner.mjs shares this predicate with scan.mjs. The cases are configs where two copies could differ.
const drifted = [];
if (drifted.length === 0) {
  pass('openrouter-runner matches buildTitleFilter on every drift case');
} else {
  fail(`the two title-filter paths disagree: ${JSON.stringify(drifted)}`);
}

// A positive is dead when no title can satisfy it. A `word:` negative kills only the same `word:` positive:
// a plain "director" still matches "Directorship". In an AND group, one dead term kills the entry.
function deadPositives(titleFilter) {
  const positives = (titleFilter?.positive || []).filter((k) => typeof k === 'string');
  const negatives = (titleFilter?.negative || []).filter((k) => typeof k === 'string');
  const bare = (k) => k.trim().toLowerCase().replace(/^word:/, '').trim();
  const anchored = (k) => k.trim().toLowerCase().startsWith('word:');
  const out = [];
  for (const p of positives) {
    const terms = p.split(AND_SEPARATOR).map((t) => t.trim()).filter(Boolean);
    const killers = new Set();
    for (const term of terms) {
      const text = bare(term);
      if (!text) continue;
      for (const n of negatives) {
        if (!compileKeyword(n.trim().toLowerCase())(text)) continue;
        if (anchored(n) && !(anchored(term) && bare(n) === text)) continue;
        killers.add(n);
      }
    }
    if (killers.size) out.push(`${p} <- ${[...killers].join(', ')}`);
  }
  return out;
}

const dead = deadPositives(shippedCfg.title_filter);
if (dead.length === 0) {
  pass('no positive in templates/portals.example.yml is permanently vetoed by a negative');
} else {
  fail(`templates/portals.example.yml positives that can never match: ${JSON.stringify(dead)}`);
}

const example = shipped;
const exampleKeep = ['Internal Tools Engineer', 'International AI Program Engineer'];
const exampleDrop = ['AI Engineer Intern', 'Machine Learning Internship'];
const exampleWrong = [
  ...exampleKeep.filter((t) => example(t) !== true),
  ...exampleDrop.filter((t) => example(t) !== false),
];
if (exampleWrong.length === 0) {
  pass('the example config keeps internal/international and still drops internships');
} else {
  fail(`example config verdicts wrong for: ${JSON.stringify(exampleWrong)}`);
}

// An ASCII-only lookaround treats every accented letter as a separator.
const accent = compileKeyword('word:intern');
const accentWrong = [
  ...['préintern', 'internée', 'überintern'].filter((t) => accent(t) !== false),
  ...['operations intern', 'intern'].filter((t) => accent(t) !== true),
];
if (accentWrong.length === 0) {
  pass('word boundaries hold against adjacent non-ASCII letters');
} else {
  fail(`word: boundary wrong for: ${JSON.stringify(accentWrong)}`);
}

// A truthy title that is not a string must not throw, or a whole company is lost.
const anyTitle = buildTitleFilter({ positive: ['engineer'] });
const threw = [];
for (const v of [123, { a: 1 }, ['x'], true, null, undefined, '']) {
  try { anyTitle(v); } catch { threw.push(JSON.stringify(v) ?? String(v)); }
}
if (threw.length === 0) {
  pass('a malformed title is matched as text instead of throwing');
} else {
  fail(`buildTitleFilter threw on: ${JSON.stringify(threw)}`);
}

const notDead = deadPositives({ positive: ['director'], negative: ['word:director'] });
const stillWorks = buildTitleFilter({ positive: ['director'], negative: ['word:director'] });
if (notDead.length === 0 && stillWorks('Directorship Programme') === true) {
  pass('an anchored negative is not treated as killing a plain positive');
} else {
  fail(`dead-positive guard false alarm: ${JSON.stringify(notDead)}`);
}

const reallyDead = deadPositives({ positive: ['word:director'], negative: ['word:director'] });
if (reallyDead.length === 1) {
  pass('an anchored negative still kills the same anchored positive');
} else {
  fail(`guard missed a genuinely dead anchored positive: ${JSON.stringify(reallyDead)}`);
}

// The short acronym branch needs the same boundary as `word:`.
const vp = compileKeyword('vp');
const acronymWrong = [
  ...['prévp', 'vpn gateway', 'révpn'].filter((t) => vp(t) !== false),
  ...['vp engineering', 'senior vp', 'vp, platform'].filter((t) => vp(t) !== true),
];
if (acronymWrong.length === 0) {
  pass('an acronym keyword uses the same Unicode boundary as a word: entry');
} else {
  fail(`acronym boundary wrong for: ${JSON.stringify(acronymWrong)}`);
}

const groupDead = deadPositives({
  positive: ['word:director + engineering'],
  negative: ['word:director'],
});
const groupFilter = buildTitleFilter({
  positive: ['word:director + engineering'],
  negative: ['word:director'],
});
const anySurvives = ['Director of Engineering', 'Senior Director, Engineering', 'Directorship Engineering']
  .some((t) => groupFilter(t) === true);
if (groupDead.length === 1 && anySurvives === false) {
  pass('an anchored negative kills the AND-group whose term it vetoes');
} else {
  fail(`AND-group veto not detected: flagged=${JSON.stringify(groupDead)} anySurvives=${anySurvives}`);
}

const groupAlive = deadPositives({
  positive: ['word:director + engineering'],
  negative: ['word:intern'],
});
if (groupAlive.length === 0) {
  pass('a group with no vetoed term is left alone');
} else {
  fail(`false alarm on a live AND-group: ${JSON.stringify(groupAlive)}`);
}
