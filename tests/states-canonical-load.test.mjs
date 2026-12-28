// The canonical states come from templates/states.yml, not from a list in merge-tracker.
import { mkdirSync, writeFileSync, rmSync } from 'fs';
import { join } from 'path';
import { pathToFileURL } from 'url';
import { pass, fail, ROOT } from './helpers.mjs';
import { SCRATCH_PREFIX } from '../engine/lib/walk-tree.mjs';

console.log('\nstates — canonical load from states.yml');

const { loadCanonicalStates } = await import(
  pathToFileURL(join(ROOT, 'engine/tracker-utils.mjs')).href
);

const STATES_FILE = join(ROOT, 'templates/states.yml');

{
  const states = loadCanonicalStates(STATES_FILE);
  const ids = states.map(s => s.id);
  const expected = ['evaluated', 'applied', 'responded', 'interview', 'offer',
                    'rejected', 'discarded', 'skip', 'hired'];
  const missing = expected.filter(id => !ids.includes(id));
  if (missing.length === 0) pass(`all ${expected.length} canonical states present`);
  else fail(`missing state ids: ${missing.join(', ')}`);
}

{
  const states = loadCanonicalStates(STATES_FILE);
  const noLabel = states.filter(s => !s.label);
  if (noLabel.length === 0) pass('every state has a non-empty label');
  else fail(`states with empty label: ${noLabel.map(s => s.id).join(', ')}`);
}

{
  const states = loadCanonicalStates(STATES_FILE);
  const allAliases = states.flatMap(s => s.aliases.map(a => a.toLowerCase()));
  const checked = ['evaluada', 'aplicado', 'entrevista', 'contratado', 'rechazado'];
  const missing = checked.filter(a => !allAliases.includes(a));
  if (missing.length === 0) pass('Spanish alias coverage maintained');
  else fail(`missing Spanish aliases: ${missing.join(', ')}`);
}

{
  const tmp = join(ROOT, `${SCRATCH_PREFIX}states-test-${process.pid}`);
  mkdirSync(tmp, { recursive: true });
  try {
    writeFileSync(join(tmp, 'custom-states.yml'), `
states:
  - id: evaluated
    label: Evaluated
    aliases: []
  - id: pending
    label: Pending
    aliases: [waiting, hold]
`);
    const states = loadCanonicalStates(join(tmp, 'custom-states.yml'));
    if (states.length === 2 && states[1].id === 'pending') {
      pass('custom states.yml with extra state parsed correctly');
    } else {
      fail(`unexpected parse result: ${JSON.stringify(states)}`);
    }

    const aliasMap = Object.fromEntries(
      states.flatMap(s => s.aliases.map(a => [a.toLowerCase(), s.label]))
    );
    if (aliasMap['waiting'] === 'Pending' && aliasMap['hold'] === 'Pending') {
      pass('alias map from custom states resolves correctly');
    } else {
      fail(`alias map unexpected: ${JSON.stringify(aliasMap)}`);
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

{
  const tmp = join(ROOT, `${SCRATCH_PREFIX}states-bad-${process.pid}`);
  mkdirSync(tmp, { recursive: true });
  try {
    writeFileSync(join(tmp, 'bad.yml'), 'not_states: true\n');
    try {
      loadCanonicalStates(join(tmp, 'bad.yml'));
      fail('malformed states file should throw');
    } catch (err) {
      if (/malformed/i.test(err.message)) pass('malformed states file throws with clear message');
      else fail(`malformed states file threw unexpected: ${err.message}`);
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}
