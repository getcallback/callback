// "Permanent contract" is an employee's term, not `contract`. The labels are written for this test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeEmploymentType } from '../../engine/providers/_employment-type.mjs';

test('a permanent contract is not a contractor arrangement', () => {
  for (const label of [
    'Permanent contract',
    'Permanent contracts',
    'permanent_contract',
    'PermanentContract',
    'Permanent employment contract',
    'Indefinite contract',
    'Open-ended contract',
    'Unlimited contract',
    'Vast contract',
    'Contract voor onbepaalde tijd',
  ]) {
    assert.equal(normalizeEmploymentType(label), undefined, label);
  }
});

test('the hours stated next to a permanent contract still read', () => {
  assert.equal(normalizeEmploymentType('Full-time, permanent contract'), 'full_time');
  assert.equal(normalizeEmploymentType('Permanent contract (part-time)'), 'part_time');
  assert.equal(normalizeEmploymentType(['Permanent contract', 'Full-time']), 'full_time');
  assert.equal(normalizeEmploymentType('Vast contract, voltijd'), 'full_time');
});

test('contract still reads where the label does not call it permanent', () => {
  for (const label of ['Contract', 'Full-time Contract', 'Long-term contract', 'Contract to permanent']) {
    assert.equal(normalizeEmploymentType(label), 'contract', label);
  }
  assert.equal(normalizeEmploymentType('Permanent / Contract'), 'contract');
  assert.equal(normalizeEmploymentType('Permanent, Contract'), 'contract');
  assert.equal(normalizeEmploymentType(['Permanent', 'Contract']), 'contract');
  assert.equal(normalizeEmploymentType('Non-permanent contract'), 'contract');
  assert.equal(normalizeEmploymentType('Fixed-term contract'), 'temporary');
  assert.equal(normalizeEmploymentType('Contract voor bepaalde tijd'), 'temporary');
  assert.equal(normalizeEmploymentType('Tijdelijk contract'), 'temporary');
});
