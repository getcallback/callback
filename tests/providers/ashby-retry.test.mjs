// ashby must not retry a permanent failure (dead boards are many) but must retry a transient one. Requests are
// counted, because the call fails either way.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
// pathToFileURL: a bare Windows path is not an ESM specifier.
const { default: ashby } = await import(pathToFileURL(join(ROOT, 'engine/providers/ashby.mjs')).href);

const ENTRY = { name: 'DeadCo', careers_url: 'https://jobs.ashbyhq.com/deadco' };

async function requestsFor(err) {
  let calls = 0;
  const ctx = {
    fetchJson: async () => { calls++; throw err; },
    sleep: async () => {}, // no real backoff
  };
  await assert.rejects(() => ashby.fetch(ENTRY, ctx));
  return calls;
}

const httpErr = (status) => Object.assign(new Error(`HTTP ${status}`), { status });

test('a permanent failure costs exactly one request', async () => {
  for (const status of [404, 401, 410, 403, 429, 400]) {
    const calls = await requestsFor(httpErr(status));
    assert.equal(calls, 1, `HTTP ${status} made ${calls} requests, want 1 — it cannot succeed on a retry`);
  }
});

test('a transient failure still gets the full attempt budget', async () => {
  // Narrows which errors are retried, not how often.
  for (const status of [500, 502, 503]) {
    const calls = await requestsFor(httpErr(status));
    assert.equal(calls, 3, `HTTP ${status} made ${calls} requests, want 3`);
  }
});

test('a network error with no status is still retried', async () => {
  const calls = await requestsFor(new Error('socket hang up'));
  assert.equal(calls, 3, `network error made ${calls} requests, want 3`);
});

test('a successful fetch still parses, and makes exactly one request', async () => {
  let calls = 0;
  const ctx = {
    fetchJson: async () => {
      calls++;
      return { jobs: [{ title: 'Staff Engineer', jobUrl: 'https://jobs.ashbyhq.com/deadco/1', publishedAt: '2026-08-01T00:00:00Z' }] };
    },
    sleep: async () => {},
  };
  const jobs = await ashby.fetch(ENTRY, ctx);
  assert.equal(calls, 1);
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].title, 'Staff Engineer');
  assert.equal(jobs[0].company, 'DeadCo');
  assert.equal(jobs[0].postedAt, Date.parse('2026-08-01T00:00:00Z'));
});

test('a transient failure that then succeeds returns the jobs', async () => {
  let calls = 0;
  const ctx = {
    fetchJson: async () => {
      calls++;
      if (calls === 1) throw httpErr(503);
      return { jobs: [{ title: 'Recovered', jobUrl: 'https://jobs.ashbyhq.com/deadco/2' }] };
    },
    sleep: async () => {},
  };
  const jobs = await ashby.fetch(ENTRY, ctx);
  assert.equal(calls, 2, 'should have retried once and then succeeded');
  assert.equal(jobs[0].title, 'Recovered');
});
