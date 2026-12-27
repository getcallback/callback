// tests/listing-fingerprint.test.mjs: one posting has one key, and two postings never share one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { listingKeyOf } from '../engine/listing-fingerprint.mjs';

const STRONG = { ats_provider: 'greenhouse', board_slug: 'example', posting_id: '12345' };
// Pinned: keys that are already in a person's scan-history.tsv must keep matching.
const KEY = 'listing_v1_a8b20889013d5069bc5173d8f948309aef3a2bf1946e7190f628ea053271ecc6';

test('the key of a posting never changes', () => {
  assert.equal(listingKeyOf(STRONG), KEY);
  assert.equal(listingKeyOf(Object.assign(Object.create(null), STRONG)), KEY);
});

test('every part counts, and an id keeps its case and its marks', () => {
  const identities = [
    STRONG,
    { ...STRONG, ats_provider: 'lever' },
    { ...STRONG, board_slug: 'other' },
    { ...STRONG, posting_id: '12346' },
    { ...STRONG, board_slug: 'Example' },
    { ...STRONG, posting_id: 'REQ-1' },
    { ...STRONG, posting_id: 'req-1' },
    { ...STRONG, posting_id: '012345' },
    { ...STRONG, board_slug: 'a:b', posting_id: 'c' },
    { ...STRONG, board_slug: 'a', posting_id: 'b:c' },
    { ...STRONG, board_slug: 'a|b', posting_id: 'c' },
    { ...STRONG, board_slug: 'a', posting_id: 'b|c' },
    { ...STRONG, posting_id: 'req/1' },
    { ...STRONG, posting_id: 'req%2F1' },
    { ...STRONG, posting_id: 'caf\u00e9' },
    { ...STRONG, posting_id: 'cafe\u0301' },
  ];
  assert.equal(new Set(identities.map(listingKeyOf)).size, identities.length);
});

test('an incomplete identity has no key', () => {
  for (const identity of [
    {},
    { ats_provider: 'greenhouse' },
    { ats_provider: 'greenhouse', board_slug: 'example' },
    { board_slug: 'example', posting_id: '12345' },
    { ...STRONG, posting_id: '' },
    { ...STRONG, board_slug: '   ' },
  ]) assert.equal(listingKeyOf(identity), null);
});

test('an id is never turned into text, trimmed or repaired', () => {
  for (const field of Object.keys(STRONG)) {
    for (const value of [12345, false, null, {}, [], ' invalid', 'invalid ', 'in\nvalid', 'in\u0000valid']) {
      assert.throws(() => listingKeyOf({ ...STRONG, [field]: value }), TypeError);
    }
  }
  assert.throws(() => listingKeyOf({ ...STRONG, ats_provider: 'Greenhouse' }), TypeError);
});

test('only the three parts are taken, from a plain object that owns them', () => {
  for (const [field, value] of Object.entries({
    company: 'Example', title: 'Engineer', location: 'Remote', url: 'https://boards.greenhouse.io/example/jobs/12345',
    email: 'candidate@example.test', cv: 'private CV',
  })) assert.throws(() => listingKeyOf({ ...STRONG, [field]: value }), TypeError);
  for (const value of [null, [], 'identity', 1, true, new Date(), Object.create(STRONG)]) assert.throws(() => listingKeyOf(value), TypeError);
  for (const field of ['private_note', Symbol('private_note')]) {
    assert.throws(() => listingKeyOf(Object.defineProperty({ ...STRONG }, field, { value: 'private', enumerable: false })), TypeError);
  }
  let reads = 0;
  assert.throws(() => listingKeyOf(Object.defineProperty({ ...STRONG }, 'posting_id', { enumerable: true, get() { reads++; return '1'; } })), TypeError);
  assert.equal(reads, 0, 'a getter is refused, not run');
});
