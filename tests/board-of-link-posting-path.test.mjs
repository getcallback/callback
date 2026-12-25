// tests/board-of-link-posting-path.test.mjs: a Deel, Kula, Darwinbox,
// Paycom or CareerPuck posting gives its board, not itself.
//
// Each of these providers reads a board from part of the URL (a slug, a
// company id, a client key, a permalink) and ignores the posting path after
// it, so the posting path must not stay in the board address.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { atsBoardUrlOf } from '../engine/lib/board-of-link.mjs';
import careerpuck from '../engine/providers/careerpuck.mjs';
import darwinbox from '../engine/providers/darwinbox.mjs';
import deel from '../engine/providers/deel.mjs';
import kula from '../engine/providers/kula.mjs';
import paycom from '../engine/providers/paycom.mjs';

const PAYCOM_KEY = '0123456789ABCDEF0123456789ABCDEF';

// [vendor, provider, two postings on one board, the board]
const CASES = [
  ['deel', deel, [
    'https://jobs.deel.com/acme/job-details/a1b2c3/overview',
    'https://jobs.deel.com/acme/job-details/d4e5f6/overview',
  ], 'https://jobs.deel.com/acme'],
  ['kula', kula, [
    'https://careers.kula.ai/acme/101',
    'https://careers.kula.ai/acme/202/apply',
  ], 'https://careers.kula.ai/acme'],
  ['darwinbox', darwinbox, [
    'https://acme.darwinbox.in/ms/candidatev2/a6f1c2e/careers/jobDetails/a1',
    'https://acme.darwinbox.in/ms/candidatev2/a6f1c2e/careers/jobDetails/b2',
  ], 'https://acme.darwinbox.in/ms/candidatev2/a6f1c2e/careers/allJobs'],
  ['paycom', paycom, [
    `https://www.paycomonline.net/v4/ats/web.php/portal/${PAYCOM_KEY}/jobs/111`,
    `https://www.paycomonline.net/v4/ats/web.php/portal/${PAYCOM_KEY}/jobs/222`,
  ], `https://www.paycomonline.net/v4/ats/web.php/portal/${PAYCOM_KEY}/career-page`],
  ['careerpuck', careerpuck, [
    'https://app.careerpuck.com/job-board/acme/job/1',
    'https://app.careerpuck.com/job-board/acme/job/2',
  ], 'https://app.careerpuck.com/job-board/acme'],
];

test('a posting gives the board the provider reads from it', () => {
  for (const [vendor, provider, postings, page] of CASES) {
    for (const link of postings) {
      assert.equal(atsBoardUrlOf(link), page, link);
      // The provider reads the same board from this address as from the posting.
      const board = provider.detect({ careers_url: page });
      assert.ok(board, `${vendor} provider reads ${page}`);
      assert.deepEqual(board, provider.detect({ careers_url: link }), link);
    }
  }
});

test('an http:// posting is upgraded to the https board the provider reads', () => {
  for (const [, , postings, page] of CASES) {
    assert.equal(atsBoardUrlOf(postings[0].replace(/^https:/, 'http:')), page, postings[0]);
  }
});

test('a link that names no board gives nothing', () => {
  for (const [vendor, provider, link] of [
    ['deel', deel, 'https://jobs.deel.com/'],
    ['kula', kula, 'https://careers.kula.ai/api/v1/jobs'],
    ['darwinbox', darwinbox, 'https://acme.darwinbox.in/ms/candidate/careers'],
    ['paycom', paycom, 'https://www.paycomonline.net/v4/ats/web.php/portal/not-a-key/jobs/1'],
    ['careerpuck', careerpuck, 'https://app.careerpuck.com/login'],
  ]) {
    assert.equal(provider.detect({ careers_url: link }), null, `${vendor} provider: ${link}`);
    assert.equal(atsBoardUrlOf(link, vendor), null, link);
  }
});
