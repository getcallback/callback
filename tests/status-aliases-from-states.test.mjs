// tests/status-aliases-from-states.test.mjs — analyze-patterns resolves
// statuses through templates/states.yml.
//
// It carried a hand-copied alias table that had drifted from states.yml (no
// Turkish alias in it), so a localized interview, offer or hire row was counted
// as "pending" by the pattern analysis.
//
// Every assertion below iterates states.yml itself, so an alias added there is
// covered here without touching this file.
import { pass, fail, ROOT } from './helpers.mjs';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const ok = (name, fn) => { try { fn(); pass(name); } catch (e) { fail(`${name} — ${e.message}`); } };
const load = (file) => import(pathToFileURL(join(ROOT, file)).href);

const { loadCanonicalStates, resolveCanonicalStateId } = await load('engine/tracker-utils.mjs');
const states = loadCanonicalStates(join(ROOT, 'templates', 'states.yml'));
// Every spelling states.yml accepts for a state: its id, label and aliases.
const spellings = (s) => [s.id, s.label, ...s.aliases];

ok('resolveCanonicalStateId maps every states.yml spelling to its id', () => {
  for (const s of states) {
    for (const text of spellings(s)) {
      assert.equal(resolveCanonicalStateId(text, states), s.id, `"${text}"`);
    }
  }
  assert.equal(resolveCanonicalStateId('**Mülakat** 2026-06-01', states), 'interview', 'bold and a trailing date are stripped');
  assert.equal(resolveCanonicalStateId('TEKLİF', states), 'offer', 'Turkish dotted capital I folds');
  assert.equal(resolveCanonicalStateId('not a status', states), null);
  assert.equal(resolveCanonicalStateId('', states), null);
});

ok('analyze-patterns carries no alias table of its own', () => {
  const src = readFileSync(join(ROOT, 'engine/analyze-patterns.mjs'), 'utf-8');
  assert.match(src, /resolveCanonicalStateId\(/, 'analyze-patterns.mjs resolves through states.yml');
  assert.match(src, /loadCanonicalStates\(/, 'analyze-patterns.mjs loads states.yml');
  // An alias is by definition not an id; a quoted one is a
  // table growing back.
  for (const s of states) {
    for (const alias of s.aliases.filter(a => !states.some(o => o.id === a))) {
      assert.ok(!src.includes(`'${alias}':`), `analyze-patterns.mjs hardcodes the alias '${alias}'`);
    }
  }
});

const { classifyOutcome } = await load('engine/analyze-patterns.mjs');
ok('analyze-patterns buckets every states.yml spelling like its canonical label', () => {
  for (const s of states) {
    for (const text of spellings(s)) {
      assert.equal(classifyOutcome(text), classifyOutcome(s.label), `"${text}" vs "${s.label}"`);
    }
  }
  assert.equal(classifyOutcome('Mülakat'), 'positive');
  assert.equal(classifyOutcome('işe alındı'), 'positive');
  assert.equal(classifyOutcome('reddedildi'), 'negative');
  assert.equal(classifyOutcome('başvuruldu 2026-06-01'), 'awaiting');
});
