// The text of a HireHive posting comes from its own public address.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fetchJdViaKnownApi, normalizeHireHiveJob } from '../engine/browser-extract.mjs';

const POSTING = 'https://acme.hirehive.com/backend-engineer-berlin-Ab12Cd';
const V2 = 'https://acme.hirehive.com/api/v2/jobs/job_Ab12Cd';
const BY_NUMBER = 'https://acme.hirehive.com/job/214176/backend-engineer';

const posting = (over = {}) => ({
  id: 'job_Ab12Cd',
  title: 'Backend Engineer',
  location: 'Berlin',
  state_code: null,
  country: { name: 'Germany', code: 'DE' },
  description: { html: '<p>Build <strong>APIs</strong> &amp; tools for ExampleCo customers.</p>', text: 'Build APIs & tools.' },
  type: { type: 'FullTime', name: 'Full Time' },
  language: { name: 'English', code: 'en-US' },
  published_date: '2026-10-20T09:30:00Z',
  hosted_url: POSTING,
  ...over,
});

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

async function withFetch(mock, run) {
  const previous = globalThis.fetch;
  globalThis.fetch = mock;
  try { return await run(); } finally { globalThis.fetch = previous; }
}

test('normalizeHireHiveJob shapes the JD and rejects another posting', () => {
  const jd = normalizeHireHiveJob(posting(), 'job_Ab12Cd', POSTING);
  assert.equal(jd.url, POSTING);
  assert.equal(jd.title, 'Backend Engineer');
  assert.match(jd.text, /Location: Berlin, Germany/);
  const countryOnly = normalizeHireHiveJob(posting({ location: 'Germany' }), 'job_Ab12Cd', POSTING);
  assert.match(countryOnly.text, /Location: Germany\n/);
  assert.match(jd.text, /Job type: Full Time/);
  assert.match(jd.text, /Posted: 2026-10-20/);
  assert.match(jd.text, /Build APIs & tools for ExampleCo customers\./);
  assert.equal(normalizeHireHiveJob(posting(), 'job_Other1', POSTING), null);
  assert.equal(normalizeHireHiveJob(posting({ description: { html: '', text: '' } }), 'job_Ab12Cd', POSTING), null);
  assert.equal(normalizeHireHiveJob(null, 'job_Ab12Cd', POSTING), null);
  const v1 = normalizeHireHiveJob({ id: 214176, title: 'Backend Engineer', publishedDate: 1793724762, description: { html: '<p>Body</p>' } }, '214176', BY_NUMBER);
  assert.match(v1.text, /Posted: 2026-11-03/);
});

test('fetchJdViaKnownApi reads the JD through the per-posting API', async () => {
  const calls = [];
  const jd = await withFetch(async (url, opts) => {
    calls.push([String(url), opts.redirect]);
    return json(posting());
  }, () => fetchJdViaKnownApi(POSTING));
  assert.equal(jd.ats, 'hirehive');
  assert.equal(jd.title, 'Backend Engineer');
  assert.match(jd.text, /Build APIs/);
  assert.deepEqual(calls, [[V2, 'error']]);

  const gone = await withFetch(async () => json({ message: 'Job is not published' }, 404), () => fetchJdViaKnownApi(POSTING));
  assert.equal(gone, null);
});
