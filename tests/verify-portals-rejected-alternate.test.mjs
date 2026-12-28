// A live board on another ATS that the identity check refuses is reported, never adopted.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const { verifyCompanies } = await import(pathToFileURL(join(ROOT, 'engine/verify-portals.mjs')).href);

/**
 * Exact hostname, for fixture routing (CodeQL flags `url.includes(host)`).
 */
function hostOf(url) {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
}

const GH_BOARD = 'https://job-boards.greenhouse.io/temporal';
const COMPANY = 'Temporal';
const ALT_SLUG = 'temporal';

const entry = () => ({ name: COMPANY, enabled: true, api: GH_BOARD });
const notFound = () => Object.assign(new Error('404'), { status: 404 });

/**
 * The configured Greenhouse slug 404s; an Ashby board answers at the same slug.
 *
 * @param {{ boardTitle?: string, jobs?: any[] }} opts
 */
function fetchers({ boardTitle = 'Temporal Technologies', jobs = [{ id: 1, title: 'Engineer' }] } = {}) {
  const fetchJson = async (url) => {
    if (hostOf(url) === 'job-boards.greenhouse.io') throw notFound();
    if (url.includes('posting-api/job-board')) return { jobs };
    throw notFound();
  };
  const fetchText = async (url) => (hostOf(url) === 'jobs.ashbyhq.com' ? `<title>${boardTitle}</title>` : '');
  return { fetchJson, fetchText };
}

const deadFetchers = () => ({
  fetchJson: async () => { throw notFound(); },
  fetchText: async () => '',
});

const rowFor = (rows) => rows.find((r) => r.name === COMPANY);

test('a live alternate the gate refuses is reported with its reason', async () => {
  const rows = await verifyCompanies([entry()], fetchers());
  const row = rowFor(rows);
  assert.ok(row, 'the entry must still produce a row');
  assert.equal(row.status, 'missing', 'a refused board is never live');

  const rejected = row.suggested?.rejectedAlternate;
  assert.ok(rejected, 'the refused live alternate must be reported');
  assert.equal(rejected.ats, 'ashby');
  assert.equal(rejected.slug, ALT_SLUG);
  assert.equal(rejected.ownerBoardName, 'Temporal Technologies');
  assert.ok(rejected.ownerReason, 'the refusal must carry a reason');
});

test('the refused alternate carries no adoptable target', async () => {
  // `fix-slugs` keys off `r.suggested`.
  const rows = await verifyCompanies([entry()], fetchers());
  const suggested = rowFor(rows).suggested;
  assert.ok(suggested, 'the suggestion object still exists so the refusal can ride on it');
  assert.equal(suggested.ats, undefined, 'no ATS may be adopted from a refused board');
  assert.equal(suggested.slug, undefined, 'no slug may be adopted from a refused board');
});

test('a genuinely dead slug reports no refusal', async () => {
  const rows = await verifyCompanies([entry()], deadFetchers());
  const row = rowFor(rows);
  assert.equal(row.status, 'missing');
  assert.equal(row.suggested?.rejectedAlternate, undefined);
});

test('an empty unconfirmed board is not reported as a refusal', async () => {
  const rows = await verifyCompanies([entry()], fetchers({ boardTitle: 'Somebody Else Ltd', jobs: [] }));
  assert.equal(rowFor(rows).suggested?.rejectedAlternate, undefined);
});

test('a confirmed live alternate is still suggested and adoptable', async () => {
  const title = COMPANY;
  const fetchJson = async (url) => {
    if (hostOf(url) === 'job-boards.greenhouse.io') throw notFound();
    if (url.includes('posting-api/job-board')) return { jobs: [{ id: 1, title: 'Eng' }] };
    throw notFound();
  };
  const fetchText = async (url) => (hostOf(url) === 'jobs.ashbyhq.com' ? `<title>${title}</title>` : '');

  const rows = await verifyCompanies([entry()], { fetchJson, fetchText });
  const suggested = rowFor(rows).suggested;
  assert.equal(suggested?.ats, 'ashby', 'an owner-matched board is still adoptable');
  assert.equal(suggested?.slug, ALT_SLUG);
  assert.equal(suggested?.rejectedAlternate, undefined);
});
