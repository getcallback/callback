// tests/board-of-link-workday-site.test.mjs: a myworkdaysite.com link and a CXS API link give the
// Workday board they name, with the tenant kept from the path.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { atsBoardUrlOf } from '../engine/lib/board-of-link.mjs';
import workday from '../engine/providers/workday.mjs';

test('a myworkdaysite link gives its board, and the provider reads that address as the link\'s board', () => {
  for (const [link, page] of [
    ['https://wd1.myworkdaysite.com/recruiting/acme/External/job/Austin-TX/Software-Engineer_R123', 'https://wd1.myworkdaysite.com/recruiting/acme/External'],
    ['https://wd3.myworkdaysite.com/recruiting/acme_corp/Careers/details/Analyst_JR-7?q=1', 'https://wd3.myworkdaysite.com/recruiting/acme_corp/Careers'],
    ['https://wd1.myworkdaysite.com/recruiting/acme/External', 'https://wd1.myworkdaysite.com/recruiting/acme/External'],
  ]) {
    assert.equal(atsBoardUrlOf(link, 'workday'), page, link);
    const board = workday.detect({ careers_url: page });
    assert.ok(board, `provider reads ${page}`);
    assert.deepEqual(board, workday.detect({ careers_url: link }), link);
  }
});

test('a myworkdaysite link copied from the browser, with its locale, gives the same board', () => {
  // A pasted link can carry /en-US/, which is dropped.
  const plain = 'https://wd5.myworkdaysite.com/recruiting/acme/External/job/Austin-TX/Engineer_R1';
  const page = 'https://wd5.myworkdaysite.com/recruiting/acme/External';
  assert.equal(atsBoardUrlOf(plain, 'workday'), page);
  for (const locale of ['en-US', 'fr-CA']) {
    const link = plain.replace('/recruiting/', `/${locale}/recruiting/`);
    assert.equal(atsBoardUrlOf(link, 'workday'), page, link);
  }
  assert.ok(workday.detect({ careers_url: page }), `provider reads ${page}`);
});

test('a CXS API link gives the board it names, not a site called "wday"', () => {
  for (const [link, page, api] of [
    ['https://acme.wd5.myworkdayjobs.com/wday/cxs/acme/External/jobs',
      'https://acme.wd5.myworkdayjobs.com/wday/cxs/acme/External',
      'https://acme.wd5.myworkdayjobs.com/wday/cxs/acme/External/jobs'],
    // The host label and the tenant can differ.
    ['https://careers.wd1.myworkdayjobs.com/wday/cxs/acmecorp/Global/job/London/Analyst_R9',
      'https://careers.wd1.myworkdayjobs.com/wday/cxs/acmecorp/Global',
      'https://careers.wd1.myworkdayjobs.com/wday/cxs/acmecorp/Global/jobs'],
  ]) {
    assert.equal(atsBoardUrlOf(link, 'workday'), page, link);
    assert.deepEqual(workday.detect({ careers_url: page }), { url: api }, page);
  }
});

test('a myworkdaysite or CXS link that names no board gives nothing', () => {
  for (const link of [
    'https://wd1.myworkdaysite.com/',
    'https://wd1.myworkdaysite.com/recruiting',
    'https://wd1.myworkdaysite.com/recruiting/acme',
    'https://wd1.myworkdaysite.com/recruiting/acme.corp/External',
    'https://acme.wd5.myworkdayjobs.com/wday/cxs/acme',
  ]) {
    assert.equal(atsBoardUrlOf(link, 'workday'), null, link);
  }
});

test('control: myworkdayjobs posting links reduce to their careers page as before', () => {
  assert.equal(atsBoardUrlOf('https://acme.wd5.myworkdayjobs.com/External/job/Austin/Engineer_R1'), 'https://acme.wd5.myworkdayjobs.com/External');
  assert.equal(atsBoardUrlOf('https://acme.wd5.myworkdayjobs.com/en-US/External/job/Austin/Engineer_R1'), 'https://acme.wd5.myworkdayjobs.com/External');
  assert.equal(atsBoardUrlOf('https://acme.wd5.myworkdayjobs.com/wdayCareers/job/X/R1'), 'https://acme.wd5.myworkdayjobs.com/wdayCareers');
});
