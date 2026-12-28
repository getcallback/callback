// tests/outcome-vocabulary-drift.test.mjs: whatever outcome.mjs writes to a journal, calibrate.mjs must read.
// The cases come from OUTCOME_MAP, so a new synonym is covered at once.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { OUTCOME_MAP, CANONICAL_OUTCOMES, canonicalOutcome } from '../engine/lib/outcome-types.mjs';
import { parseOutcomeJournal, computeCalibration, JOURNAL_OUTCOMES } from '../engine/calibrate.mjs';

const journal = (...types) => types.map((t) => `## Entry: 2026-01-01\n- **Outcome Type**: ${t}\n`).join('');

test('every spelling outcome.mjs accepts carries a meaning calibrate can read', () => {
  const orphans = [];
  for (const key of Object.keys(OUTCOME_MAP)) {
    const canonical = canonicalOutcome(key);
    if (!canonical) { orphans.push(`${key}: no canonical type`); continue; }
    if (!JOURNAL_OUTCOMES[canonical]) orphans.push(`${key} -> ${canonical}: absent from calibrate's JOURNAL_OUTCOMES`);
  }
  assert.deepEqual(orphans, [], `outcome types the writer accepts and the reader cannot resolve:\n  ${orphans.join('\n  ')}`);
});

test('calibrate knows exactly the canonical set, no more and no less', () => {
  // Both directions.
  assert.deepEqual(Object.keys(JOURNAL_OUTCOMES).sort(), [...CANONICAL_OUTCOMES].sort());
});

test('a journal written with an alias resolves to its canonical meaning', () => {
  for (const [alias, canonical] of [
    ['declined', 'offer_declined'],
    ['ghosted', 'no_response'],
    ['rejection', 'rejected'],
    ['accepted', 'hired'],
    ['offer', 'offer_received'],
    ['interview', 'interview_progress'],
    ['stage_reached', 'interview_progress'],
  ]) {
    assert.equal(parseOutcomeJournal(journal(alias)).latestType, canonical, `alias ${alias}`);
  }
});

test('the LAST entry wins even when it is an alias', () => {
  // The last entry wins, also when it is an alias.
  assert.equal(parseOutcomeJournal(journal('interview_progress', 'ghosted')).latestType, 'no_response');
  assert.equal(parseOutcomeJournal(journal('interview_progress', 'rejection')).latestType, 'rejected');
  assert.equal(parseOutcomeJournal(journal('offer_received', 'declined')).latestType, 'offer_declined');
});

test('a hand-edited journal spelling still resolves', () => {
  // The journal can be edited by hand, so it is normalized on reading too.
  assert.equal(parseOutcomeJournal(journal('Offer-Declined')).latestType, 'offer_declined');
  assert.equal(parseOutcomeJournal(journal('REJECTED')).latestType, 'rejected');
});

test('an unrecognized FINAL entry clears the earlier one', () => {
  // An unknown last type must not leave the earlier one standing: null falls back to the tracker status.
  assert.equal(parseOutcomeJournal(journal('interview_progress', 'withdrawn_by_employer')).latestType, null);
  assert.equal(parseOutcomeJournal(journal('offer_received', 'something_new')).latestType, null);
  const rows = [{ num: 1, company: 'Acme', score: 4.6, status: 'Rejected' }];
  const journals = new Map([[1, parseOutcomeJournal(journal('offer_received', 'something_new'))]]);
  const out = computeCalibration(rows, journals, { minBandN: 1 });
  assert.equal(out.resolved, 1, 'the row must resolve from its tracker status');
  assert.equal(out.bands.find((b) => b.band === '>=4.5').offers, 0, 'the stale offer must not survive');
});

test('an unrecognized type is still unrecognized', () => {
  assert.equal(parseOutcomeJournal(journal('withdrawn_by_employer')).latestType, null);
  assert.equal(canonicalOutcome('nonsense'), null);
  assert.equal(canonicalOutcome(''), null);
  assert.equal(canonicalOutcome(null), null);
  assert.equal(canonicalOutcome('constructor'), null);
  assert.equal(canonicalOutcome('valueOf'), null);
  assert.equal(canonicalOutcome('__proto__'), null);
  assert.equal(parseOutcomeJournal(journal('constructor')).latestType, null);
});

test('a declined offer counts as reaching an offer, whichever spelling recorded it', () => {
  // Both spellings are Discarded in the tracker, which calibrate would skip without the journal.
  const rows = [{ num: 1, company: 'Acme', score: 4.6, status: 'Discarded' }];
  for (const spelling of ['offer_declined', 'declined']) {
    const journals = new Map([[1, parseOutcomeJournal(journal(spelling))]]);
    const out = computeCalibration(rows, journals, { minBandN: 1 });
    assert.equal(out.resolved, 1, `${spelling}: dropped from the population`);
    const band = out.bands.find((b) => b.band === '>=4.5');
    assert.equal(band.offers, 1, `${spelling}: not counted as reaching an offer`);
    assert.equal(band.interviews, 1, `${spelling}: not counted as reaching an interview`);
  }
});
