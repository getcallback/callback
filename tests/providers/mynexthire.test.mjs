// tests/providers/mynexthire.test.mjs — MyNextHire careers provider. Rows are cut from a live answer, names changed.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import mynexthire, { parseMyNextHire, resolveTenant } from '../../engine/providers/mynexthire.mjs';
import { loadProviders, resolveProvider } from '../../engine/providers/_registry.mjs';

const BOARD = 'https://acme.mynexthire.com/employer/jobs/careers';
const row = { reqId: 2597, reqTitle: ' Machine Learning Engineer ', location: 'Bangalore', approvedOn: '2026-11-23T04:37:53.734+0000', employmentType: 'full_time', jdDisplay: 'About us\n\nWe build <b>players</b> &amp; feeds.', coordinatorEmployeeId: 4305 };

test('a posting has its title, place, day, text and the page a person opens', () => {
  const [job] = parseMyNextHire({ reqDetailsBOList: [row] }, 'Acme', 'acme');
  assert.equal(job.title, 'Machine Learning Engineer');
  assert.equal(job.company, 'Acme');
  assert.equal(job.location, 'Bangalore');
  assert.equal(new Date(job.postedAt).toISOString(), '2026-11-23T04:37:53.734Z');
  assert.match(job.description, /players & feeds/);
  assert.deepEqual(job.listingIdentity, { ats_provider: 'mynexthire', board_slug: 'acme', posting_id: '2597' });
  assert.equal(job.url, 'https://acme.mynexthire.com/employer/jobs?p=eyJwYWdlVHlwZSI6ImpkIiwiY3ZTb3VyY2UiOiJjYXJlZXJzIiwicmVxSWQiOjI1OTcsInJlcXVlc3RlciI6eyJpZCI6IiIsImNvZGUiOiIiLCJuYW1lIjoiIn0sInBhZ2UiOiJjYXJlZXJzIiwiYnVmaWx0ZXIiOi0xLCJjdXN0b21GaWVsZHMiOnt9fQ==');
});

test('a bad row is dropped, an empty board is empty, and any other answer is an error', () => {
  const jobs = parseMyNextHire({ reqDetailsBOList: [null, 'x', { reqId: 1 }, { reqTitle: 'No id' }, { reqId: '7', reqTitle: 'Text id' }, { reqId: 8, reqTitle: 'Kept', approvedOn: 'soon' }] }, 'Acme', 'acme');
  assert.deepEqual(jobs.map((job) => job.title), ['Kept']);
  assert.ok(!('postedAt' in jobs[0]) && !('description' in jobs[0]));
  assert.deepEqual(parseMyNextHire({ reqDetailsBOList: [] }, 'Acme', 'acme'), []);
  for (const body of [{ errorMessage: 'no such tenant' }, { reqDetailsBOList: null }, null, 'x', []]) assert.throws(() => parseMyNextHire(body, 'Acme', 'acme'), /unexpected response/);
});

test('only an https tenant address is claimed, and the registry sends it here', async () => {
  assert.equal(resolveTenant({ careers_url: BOARD }), 'acme');
  assert.equal(resolveTenant({ careers_url: 'https://acme.mynexthire.com:8443/employer/jobs?p=abc' }), 'acme');
  for (const careers_url of ['http://acme.mynexthire.com/', 'https://www.mynexthire.com/', 'https://acme.mynexthire.com.evil.example/', 'https://mynexthire.com/', 'nonsense', undefined, 5]) assert.equal(mynexthire.detect({ careers_url }), null, String(careers_url));
  const providers = await loadProviders(new URL('../../engine/providers', import.meta.url).pathname);
  assert.equal(resolveProvider({ name: 'Acme', careers_url: BOARD }, providers)?.provider?.id, 'mynexthire');
});

test('one request, to the tenant only, and a failure is passed on', async () => {
  const calls = [];
  const ctx = { maxPages: 1, sleep: async () => {}, fetchJson: async (url, opts) => { calls.push({ url, ...opts }); return { reqDetailsBOList: [row] }; } };
  assert.equal((await mynexthire.fetch({ name: 'Acme', careers_url: `${BOARD}?x=1` }, ctx)).length, 1);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://acme.mynexthire.com/employer/careers/reqlist/get');
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[0].redirect, 'error');
  await assert.rejects(mynexthire.fetch({ name: 'Acme', careers_url: 'https://169.254.169.254/' }, ctx), /needs an https/);
  assert.equal(calls.length, 1, 'the guard runs before any request');
  const boom = new Error('budget');
  await assert.rejects(mynexthire.fetch({ name: 'Acme', careers_url: BOARD }, { ...ctx, fetchJson: async () => { throw boom; } }), (err) => err === boom);
});
