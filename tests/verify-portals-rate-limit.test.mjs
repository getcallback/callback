import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyFetchError, verifyCompanies } from '../engine/verify-portals.mjs';

const rateLimit = () => Object.assign(new Error('HTTP 429'), { status: 429 });

test('classifyFetchError names HTTP 429 as a rate limit', () => {
  assert.equal(classifyFetchError({ status: 429 }), 'rate_limit');
  assert.equal(classifyFetchError(rateLimit()), 'rate_limit');
  assert.equal(classifyFetchError(new Error('HTTP 429 Too Many Requests')), 'rate_limit');
  assert.equal(classifyFetchError({ status: 404 }), 'slug_gone');
  assert.equal(classifyFetchError({ status: 503 }), 'server');
});

test('a rate-limited board is not reported as a healthy empty board', async () => {
  const fetchJson = async (url) => {
    if (String(url).includes('/fixtureco')) throw rateLimit();
    return [];
  };
  const fetchText = async () => '<title>Fixture Co jobs</title>';
  const [row] = await verifyCompanies(
    [{ name: 'Fixture Co', careers_url: 'https://jobs.lever.co/fixtureco' }],
    { fetchJson, fetchText },
  );
  assert.equal(row.status, 'missing');
  assert.equal(row.errorKind, 'rate_limit');
  assert.equal(row.suggested, undefined);
});

test('a real empty board stays empty', async () => {
  const [row] = await verifyCompanies(
    [{ name: 'Fixture Co', careers_url: 'https://jobs.lever.co/fixtureco' }],
    { fetchJson: async () => [] },
  );
  assert.equal(row.status, 'empty');
  assert.equal(row.jobCount, 0);
});
