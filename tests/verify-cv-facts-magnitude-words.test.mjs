// "50 million users" must not lose "million": it is the same claim as "50M users", and a
// source saying 50 users must not back it.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { metricClaims } from '../engine/verify-cv-facts.mjs';
import { auditClaims } from './helpers/audit-claims.mjs';
import { describeSpawn } from './helpers/describe-spawn.mjs';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

test('a spelled-out magnitude is part of the claim, not a dropped modifier', () => {
  assert.deepEqual([...metricClaims('Served 50 million users.')], ['50m users']);
  assert.deepEqual([...metricClaims('Served 50 thousand users.')], ['50k users']);
  assert.deepEqual([...metricClaims('Served 2 billion users.')], ['2b users']);
});

test('a plain count cannot support a spelled-out magnitude', () => {
  const source = 'Served 50 users.';
  assert.deepEqual(auditClaims('Served 50 million users.', source).invented, ['50m users']);
  assert.deepEqual(auditClaims('Served 50 thousand users.', source).invented, ['50k users']);
});

test('the two spellings of one quantity compare equal, both directions', () => {
  assert.deepEqual(auditClaims('Served 50M users.', 'Served 50 million users.').invented, []);
  assert.deepEqual(auditClaims('Served 50 million users.', 'Served 50M users.').invented, []);
  assert.deepEqual(auditClaims('Served 50k users.', 'Served 50 thousand users.').invented, []);
});

test('one amount is the same in full, with a magnitude, and in the Indian way', () => {
  for (const [target, source] of [['Served 50K users.', 'Served 50,000 users.'], ['Served 1,200,000 users.', 'Served 12 lakh users.'], ['Saved ₹12 lakh.', 'Saved ₹12,00,000'], ['Saved $1,200,000.', 'Saved $1.2M a year'], ['Served 1.2 crore users.', 'Served 12 million users.'], ['Closed two thirds of the tickets.', 'Closed 67% of the tickets.']]) {
    assert.deepEqual(auditClaims(target, source).invented, [], target);
  }
  assert.deepEqual(auditClaims('Served 500K users.', 'Served 50,000 users.').invented, ['500k users']);
  assert.deepEqual(auditClaims('Saved ₹12 crore.', 'Saved ₹12 lakh.').invented, ['₹12cr']);
});

test('an amount is the same in every language, and another amount is not', () => {
  const equal = [
    ['Traité 1,2 million de commandes par an.', 'Traité 1 200 000 commandes par an.'],
    ['Traité 1 200 000 commandes par an.', 'Traité 1,2 million de commandes par an.'],
    ['Servi 1,2 million de clients.', 'Servi 1 200 000 clients.'],
    ['Budget de 5 millions d’euros.', 'Budget de 5 M€.'],
    ['1,2 Millionen Nutzer betreut.', '1,2 Mio. Nutzer betreut.'],
    ['1,250 Millionen Nutzer betreut.', '1.250.000 Nutzer betreut.'],
    ['Atendí a 1,2 millones de usuarios.', 'Atendí a 1.200.000 usuarios.'],
    ['Gestioné 3 mil millones de euros.', 'Gestioné 3.000 millones de euros.'],
    ['Atendi 2,5 milhões de usuários.', 'Atendi 2.500.000 usuários.'],
    ['Servito 1,5 milioni di utenti.', 'Servito 1.500.000 utenti.'],
    ['Umsatz von 1,2 Milliarden Euro.', 'Umsatz von 1.200 Millionen Euro.'],
    ['Reached 1.2B users.', 'Reached 1,200 million users.'],
    ['Reached 1,2M users.', 'Reached 1.2 million users.'],
  ];
  for (const [target, source] of equal) assert.deepEqual(auditClaims(target, source).invented, [], `${target} | ${source}`);
  const different = [
    ['Traité 12 millions de commandes par an.', 'Traité 1,2 million de commandes par an.', '12m'],
    ['Servi 1,2 million de clients.', 'Servi 120 000 clients.', '1.2m customers'],
    ['Servi 90 000 clients.', 'Servi 10 000 clients.', '90000 customers'],
    ['5 Millionen Nutzer betreut.', '5 Nutzer betreut.', '5m users'],
    ['1,2 Milliarden Nutzer betreut.', '1,2 Millionen Nutzer betreut.', '1.2b users'],
    ['Reached 1,200 million users.', 'Reached 1.2 million users.', '1200m users'],
    ['Reached 1.2 million users.', 'Reached 1,200 million users.', '1.2m users'],
  ];
  for (const [target, source, claim] of different) assert.deepEqual(auditClaims(target, source).invented, [claim], `${target} | ${source}`);
});

test('decimal magnitudes fold the same way', () => {
  assert.deepEqual([...metricClaims('Served 1.5 million customers.')], ['1.5m customers']);
  assert.deepEqual(auditClaims('Served 1.5 million customers.', 'Served 1.5M customers.').invented, []);
  assert.deepEqual(
    auditClaims('Served 1.5 million customers.', 'Served 50 customers.').invented,
    ['1.5m customers'],
  );
});

test('ordinary modifiers are not magnitudes', () => {
  assert.deepEqual([...metricClaims('Served 50 active users.')], ['50 users']);
  assert.deepEqual([...metricClaims('Served 50 millionaire users.')], ['50 users']);
  assert.deepEqual(auditClaims('Served 50 active users.', 'Served 50 users.').invented, []);
});

test('the adjacent-suffix behaviour is unchanged', () => {
  assert.deepEqual([...metricClaims('Grew to 50k users')], ['50k users']);
  assert.deepEqual(auditClaims('Grew the product to 50k users', 'Reached 50 users.').invented, ['50k users']);
  assert.deepEqual([...metricClaims('Drove 1.5M downloads')], ['1.5m downloads']);
  assert.deepEqual([...metricClaims('Shipped 50kg servers')], ['50 servers']);
});

function run({ source, generated }, args = []) {
  const dataRoot = mkdtempSync(join(tmpdir(), 'callback-magnitude-'));
  writeFileSync(join(dataRoot, 'cv.md'), `# CV\n\n- ${source}\n`);
  writeFileSync(join(dataRoot, 'generated.md'), `# Generated CV\n\n- ${generated}\n`);
  try {
    const r = spawnSync(
      process.execPath,
      [join(ROOT, 'engine/verify-cv-facts.mjs'), join(dataRoot, 'generated.md'), ...args],
      {
        cwd: dataRoot,
        encoding: 'utf-8',
        timeout: 60_000,
        env: { ...process.env, CALLBACK_ROOT: dataRoot, CALLBACK_DATA_DIR: '' },
      },
    );
    assert.equal(r.error, undefined, `spawn failed: ${r.error?.message}`);
    return { ...r, all: `${r.stdout ?? ''}${r.stderr ?? ''}` };
  } finally {
    rmSync(dataRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}

test('the CLI blocks a count inflated by a spelled-out magnitude', () => {
  const r = run({ source: 'Served 50 users.', generated: 'Served 50 million users.' });
  assert.equal(r.status, 1, describeSpawn(r, `an inflated count passed the gate:\n${r.all.slice(0, 400)}`));
  assert.match(r.all, /absent from sources/i);
  assert.match(r.all, /50m users/);
});

test('the CLI passes the same fact written two equivalent ways', () => {
  const r = run({ source: 'Served 50 million users.', generated: 'Served 50M users.' });
  assert.equal(r.status, 0, describeSpawn(r, `an equivalent restatement failed the gate:\n${r.all.slice(0, 400)}`));
  assert.match(r.all, /passed/i);
});

test('the CLI still passes a count the source states plainly', () => {
  const r = run({ source: 'Served 50 users.', generated: 'Served 50 users.' });
  assert.equal(r.status, 0, describeSpawn(r, `a plain count failed the gate:\n${r.all.slice(0, 400)}`));
});

test('the CLI reports the magnitude claim in --json', () => {
  const r = run({ source: 'Served 50 users.', generated: 'Served 50 million users.' }, ['--json']);
  assert.equal(r.status, 1, describeSpawn(r));
  const parsed = JSON.parse(r.stdout);
  assert.equal(parsed.verdict, 'block');
  assert.deepEqual(parsed.invented, ['50m users']);
});
