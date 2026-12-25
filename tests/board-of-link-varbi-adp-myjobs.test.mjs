// tests/board-of-link-varbi-adp-myjobs.test.mjs: a link to a Varbi or ADP
// myjobs posting gives the board its provider reads.
//
// engine/providers/varbi.mjs reads <tenant>.varbi.com and engine/providers/adp-myjobs.mjs
// reads myjobs.adp.com/<site>/; ats-vendor.mjs needs a rule for each host.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { atsVendorOf } from '../engine/ats-vendor.mjs';
import { atsBoardUrlOf } from '../engine/lib/board-of-link.mjs';
import varbi from '../engine/providers/varbi.mjs';
import adpMyjobs, { buildPostingUrl, resolveSite } from '../engine/providers/adp-myjobs.mjs';

const PROVIDERS = { varbi, 'adp-myjobs': adpMyjobs };

// The board a provider reads from a careers_url, or null. Varbi's feed URL
// names the tenant; every myjobs site shares one list URL, so the site slug
// names the board.
const BOARD_OF = {
  varbi: (url) => varbi.detect({ name: 'Acme', careers_url: url })?.url ?? null,
  'adp-myjobs': (url) => (adpMyjobs.detect({ name: 'Acme', careers_url: url }) ? resolveSite({ careers_url: url }) : null),
};

// [provider id, the board's careers page, two postings on it in the form the
// provider writes job.url, the board address]
const BOARDS = [
  ['varbi', 'https://acme.varbi.com/se/',
    ['https://acme.varbi.com/en/what:job/jobID:101/', 'https://acme.varbi.com/se/what:job/jobID:102'],
    'https://acme.varbi.com'],
  ['adp-myjobs', 'https://myjobs.adp.com/acme/cx/job-listing',
    [buildPostingUrl('acme', '9000123'), buildPostingUrl('acme', '9000124')],
    'https://myjobs.adp.com/acme/cx/job-listing'],
];

test('atsVendorOf names the provider of a Varbi or ADP myjobs posting', () => {
  for (const [id, , postings] of BOARDS) {
    for (const posting of postings) assert.equal(atsVendorOf(posting), id, posting);
  }
});

test('www.varbi.com and look-alike hosts keep their hostname, and neither provider reads them', () => {
  for (const [url, host] of [
    ['https://www.varbi.com/', 'www.varbi.com'],
    ['https://varbi.com/', 'varbi.com'],
    ['https://evilvarbi.com/se/what:job/jobID:1', 'evilvarbi.com'],
    ['https://a.b.varbi.com/se/', 'a.b.varbi.com'],
    ['https://acme.varbi.com.example.org/se/', 'acme.varbi.com.example.org'],
    ['https://myjobs.adp.com.example.org/acme/cx/job-listing', 'myjobs.adp.com.example.org'],
    ['https://acme.myjobs.adp.com/acme/cx/job-listing', 'acme.myjobs.adp.com'],
  ]) {
    assert.equal(atsVendorOf(url), host, url);
    for (const provider of Object.values(PROVIDERS)) {
      assert.equal(provider.detect({ name: 'Acme', careers_url: url }), null, `${provider.id}: ${url}`);
    }
  }
});

test('two postings on one board give one address, which the provider reads as that board', () => {
  for (const [id, careersPage, postings, page] of BOARDS) {
    const board = BOARD_OF[id](careersPage);
    assert.ok(board, `${id} reads ${careersPage}`);
    assert.equal(BOARD_OF[id](page), board, `${id}: ${page} reads as ${careersPage}`);
    for (const posting of postings) {
      assert.equal(atsBoardUrlOf(posting), page, posting);
      assert.equal(BOARD_OF[id](posting), board, `${id}: ${posting} names the same board`);
    }
  }
});

test('an http:// link gives the HTTPS board, and a myjobs route that names no site gives nothing', () => {
  assert.equal(atsBoardUrlOf('http://acme.varbi.com/se/what:job/jobID:103'), 'https://acme.varbi.com');
  assert.equal(
    atsBoardUrlOf('http://myjobs.adp.com/acme/cx/job-details?rb=CareerSite&reqId=9000125'),
    'https://myjobs.adp.com/acme/cx/job-listing',
  );
  for (const url of [
    'https://myjobs.adp.com/',
    'https://myjobs.adp.com/public/staffing/v1/career-site/acme',
    'https://myjobs.adp.com/admin/acme',
  ]) {
    assert.equal(adpMyjobs.detect({ name: 'Acme', careers_url: url }), null, `provider: ${url}`);
    assert.equal(atsBoardUrlOf(url), null, url);
  }
});
