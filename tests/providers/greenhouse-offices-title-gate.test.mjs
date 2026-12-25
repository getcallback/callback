// tests/providers/greenhouse-offices-title-gate.test.mjs — on an oversized
// board (the plain /jobs fallback), a work-model-only posting ("Remote") gets
// its city only when the scan keeps it: the title filter passes it and no
// detail read already brought its offices[]. A few such postings are read one
// by one from their own record; /offices, which repeats the whole board once
// per office, is the fallback. Anduril's /offices answers 502 after about three
// minutes, so asking it for one remote posting's city cost every scan a 60 s
// wait.
//
// Run:  node --test tests/providers/greenhouse-offices-title-gate.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
const { default: greenhouse } = await import(pathToFileURL(join(ROOT, 'engine/providers/greenhouse.mjs')).href);

const BASE = 'https://boards-api.greenhouse.io/v1/boards/acme';
const OFFICES_URL = `${BASE}/offices`;
const tooLarge = () => Object.assign(new Error('HTTP body exceeded maxBytes of 10485760'), { code: 'response_too_large' });

const BOARD = {
  jobs: [
    { id: 1, title: 'Software Engineer', absolute_url: 'https://job-boards.greenhouse.io/acme/jobs/1', location: { name: 'Hybrid' } },
    { id: 2, title: 'Mechanical Technician', absolute_url: 'https://job-boards.greenhouse.io/acme/jobs/2', location: { name: 'Remote' } },
    { id: 3, title: 'Software Engineer, Platform', absolute_url: 'https://job-boards.greenhouse.io/acme/jobs/3', location: { name: 'Costa Mesa, CA' } },
  ],
};

const OFFICES = {
  offices: [
    { name: 'Austin, TX', departments: [{ jobs: [{ id: 1 }] }] },
    { name: 'Seattle, WA', departments: [{ jobs: [{ id: 2 }] }] },
  ],
};

/**
 * @param {{ titleWanted?: (title: string) => boolean, details?: Record<number, unknown>, extra?: object }} [opts]
 */
function boardCtx({ titleWanted, details = {}, extra = {} } = {}) {
  const calls = [];
  const ctx = {
    fetchJson: async (url) => {
      calls.push(url);
      if (url.includes('content=true')) throw tooLarge();
      if (url === OFFICES_URL) return OFFICES;
      const detail = url.match(/\/jobs\/(\d+)$/);
      if (detail) {
        const body = details[Number(detail[1])];
        if (body instanceof Error) throw body;
        if (body === undefined) throw new Error(`unexpected detail fetch ${url}`);
        return body;
      }
      if (url === `${BASE}/jobs`) return structuredClone(BOARD); // the provider writes onto the jobs it reads
      throw new Error(`unexpected fetch ${url}`);
    },
    sleep: async () => {},
    ...(titleWanted ? { titleWanted } : {}),
    ...extra,
  };
  return { ctx, calls };
}

const ENTRY = { name: 'Acme', careers_url: 'https://job-boards.greenhouse.io/acme', api: `${BASE}/jobs` };
const DETAIL_ENTRY = { ...ENTRY, greenhouse: { fetchDetails: true } };
const softwareOnly = (title) => /software/i.test(title);
const byId = (jobs, id) => jobs.find((j) => j.url.endsWith(`/jobs/${id}`));
const detailUrl = (id) => `${BASE}/jobs/${id}`;
const officesCalls = (calls) => calls.filter((u) => u === OFFICES_URL).length;

test('asks for no city when the title filter drops every work-model-only posting', async () => {
  const { ctx, calls } = boardCtx({ titleWanted: (title) => title === 'Software Engineer, Platform' });
  const jobs = await greenhouse.fetch(ENTRY, ctx);

  assert.deepEqual(calls, [`${BASE}/jobs?content=true`, `${BASE}/jobs`]);
  assert.equal(byId(jobs, 1).location, 'Hybrid');
  assert.equal(byId(jobs, 2).location, 'Remote');
  assert.ok(!('locations' in byId(jobs, 1)));
  assert.equal(byId(jobs, 3).location, 'Costa Mesa, CA');
});

test('reads a kept work-model-only posting from its own record, not /offices', async () => {
  const { ctx, calls } = boardCtx({
    titleWanted: softwareOnly,
    details: { 1: { content: '<p>Build things.</p>', offices: [{ id: 9, name: 'Denver, CO' }] } },
  });
  const jobs = await greenhouse.fetch(ENTRY, ctx);

  assert.equal(officesCalls(calls), 0, `requested ${JSON.stringify(calls)}`);
  assert.deepEqual(calls.filter((u) => /\/jobs\/\d+$/.test(u)), [detailUrl(1)]);
  assert.equal(byId(jobs, 1).location, 'Hybrid · Denver, CO');
  assert.deepEqual(byId(jobs, 1).locations, ['Denver, CO']);
  // Only the city is taken: without greenhouse.fetchDetails the body stays out.
  assert.ok(!('description' in byId(jobs, 1)));
  assert.equal(byId(jobs, 2).location, 'Remote');
});

test('still requests /offices when the scan supplies no title filter', async () => {
  const { ctx, calls } = boardCtx();
  const jobs = await greenhouse.fetch(ENTRY, ctx);

  assert.equal(officesCalls(calls), 1);
  assert.ok(!calls.some((u) => /\/jobs\/\d+$/.test(u)));
  assert.equal(byId(jobs, 1).location, 'Hybrid · Austin, TX');
  assert.equal(byId(jobs, 2).location, 'Remote · Seattle, WA');
});

test('still requests /offices on a portal probe', async () => {
  const { ctx, calls } = boardCtx({ titleWanted: softwareOnly, extra: { maxPages: 1 } });
  const jobs = await greenhouse.fetch(ENTRY, ctx);

  assert.equal(officesCalls(calls), 1);
  assert.ok(!calls.some((u) => /\/jobs\/\d+$/.test(u)));
  assert.equal(byId(jobs, 1).location, 'Hybrid · Austin, TX');
});

test('requests /offices when more postings need a city than detailLimit allows', async () => {
  const { ctx, calls } = boardCtx({ titleWanted: () => true });
  const jobs = await greenhouse.fetch({ ...ENTRY, greenhouse: { detailLimit: 1 } }, ctx);

  assert.equal(officesCalls(calls), 1);
  assert.ok(!calls.some((u) => /\/jobs\/\d+$/.test(u)));
  assert.equal(byId(jobs, 1).location, 'Hybrid · Austin, TX');
  assert.equal(byId(jobs, 2).location, 'Remote · Seattle, WA');
});

test('takes offices[] from the fetchDetails body read, with no second read and no /offices', async () => {
  const { ctx, calls } = boardCtx({
    titleWanted: softwareOnly,
    details: {
      1: { content: '<p>Build things.</p>', offices: [{ id: 9, name: 'Denver, CO' }] },
      3: { content: '<p>Platform.</p>', offices: [{ id: 8, name: 'Costa Mesa, CA' }] },
    },
  });
  const jobs = await greenhouse.fetch(DETAIL_ENTRY, ctx);

  assert.equal(officesCalls(calls), 0, `requested ${JSON.stringify(calls)}`);
  assert.equal(calls.filter((u) => u === detailUrl(1)).length, 1);
  assert.equal(byId(jobs, 1).location, 'Hybrid · Denver, CO');
  assert.deepEqual(byId(jobs, 1).locations, ['Denver, CO']);
  assert.equal(byId(jobs, 1).description, 'Build things.');
  assert.equal(byId(jobs, 3).location, 'Costa Mesa, CA');
});

test('a record with empty offices[] leaves the bare work model, with no /offices call', async () => {
  const { ctx, calls } = boardCtx({
    titleWanted: softwareOnly,
    details: { 1: { content: '<p>x</p>', offices: [] } },
  });
  const jobs = await greenhouse.fetch(ENTRY, ctx);

  assert.equal(officesCalls(calls), 0);
  assert.equal(byId(jobs, 1).location, 'Hybrid');
  assert.ok(!('locations' in byId(jobs, 1)));
});

test('falls back to /offices when a kept posting\'s record cannot be read', async () => {
  const { ctx, calls } = boardCtx({
    titleWanted: softwareOnly,
    details: { 1: Object.assign(new Error('HTTP 404'), { status: 404 }) },
  });
  const jobs = await greenhouse.fetch(ENTRY, ctx);

  assert.equal(officesCalls(calls), 1);
  assert.equal(byId(jobs, 1).location, 'Hybrid · Austin, TX');
});

test('does not re-request a record whose fetchDetails body read failed', async () => {
  const { ctx, calls } = boardCtx({
    titleWanted: softwareOnly,
    details: {
      1: Object.assign(new Error('HTTP 404'), { status: 404 }),
      3: { content: '<p>y</p>', offices: [] },
    },
  });
  const jobs = await greenhouse.fetch(DETAIL_ENTRY, ctx);

  assert.equal(calls.filter((u) => u === detailUrl(1)).length, 1);
  assert.equal(officesCalls(calls), 1);
  assert.equal(byId(jobs, 1).location, 'Hybrid · Austin, TX');
});

// A scan that reads no text asks for the plain list: a board of 700 is then 40 KB and not 2 MB.
const LIST = { jobs: Array.from({ length: 30 }, (_, i) => ({ id: i + 1, title: 'Software Engineer', absolute_url: `https://job-boards.greenhouse.io/acme/jobs/${i + 1}`, location: { name: 'Pune, India' }, first_published: '2026-12-20T00:00:00Z' })) };
const textless = (place) => {
  const calls = [];
  const jobs = LIST.jobs.map((job) => ({ ...job, location: { name: place } }));
  const fetchJson = async (url) => { calls.push(url); return { jobs: jobs.map((job) => ({ ...job, ...(url.includes('content=true') && { content: 'x', offices: [{ name: 'Pune' }] }) })) }; };
  return { calls, ctx: { fetchJson, sleep: async () => {}, titleWanted: () => true, textsUnused: true } };
};

test('a scan whose filters read no text gets the plain list, with the same places and dates', async () => {
  const { calls, ctx } = textless('Pune, India');
  const jobs = await greenhouse.fetch({ name: 'Acme', careers_url: 'https://job-boards.greenhouse.io/acme' }, ctx);
  assert.deepEqual(calls, [`${BASE}/jobs`]);
  assert.deepEqual([jobs.length, jobs[0].location, jobs[0].postedAt, jobs.truncated], [30, 'Pune, India', Date.parse('2026-12-20'), undefined]);
});

test('a board that says only Hybrid for many wanted jobs is still read with its offices', async () => {
  const { calls, ctx } = textless('Hybrid');
  const jobs = await greenhouse.fetch({ name: 'Acme', careers_url: 'https://job-boards.greenhouse.io/acme' }, ctx);
  assert.deepEqual(calls, [`${BASE}/jobs`, `${BASE}/jobs?content=true`]);
  assert.equal(jobs[0].location, 'Hybrid · Pune');
});
