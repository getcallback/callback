// The text of a HiBob posting comes from the address its page reads, with the tenant's name in a header.
// Company names, titles and ids are fictional.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fetchJdViaKnownApi, normalizeHibobJob } from '../engine/browser-extract.mjs';

const ID = '0b1c2d3e-0000-4000-8000-000000000001';
const POSTING = `https://acme.careers.hibob.com/jobs/${ID}`;
const API = `https://acme.careers.hibob.com/api/job-ad/${ID}/application-form`;

async function withFetch(mock, run) {
  const previous = globalThis.fetch;
  globalThis.fetch = mock;
  try { return await run(); } finally { globalThis.fetch = previous; }
}

const field = (name) => `/jobAd/descriptionId./jobDescription/${name}`;
function applicationForm(overrides = {}) {
  return {
    metadata: { applicationForm: [] },
    data: {
      jobAd: {
        applicationForm: { id: 123 },
        type: 'api',
        title: 'Senior Backend Engineer',
        site: 'Berlin, Germany',
        languageCode: 'en',
        employmentType: 'Permanent',
        workspaceType: 'Hybrid',
        postingLocations: [],
        jobDescription: {
          [field('sectionLabels')]: { value: { requirements: 'What you bring' } },
          [field('description')]: { value: '<p>Build &amp; run services.</p>' },
          [field('responsibilities')]: { value: '<ul><li>Own the API</li></ul>' },
          [field('requirements')]: { value: '<ul><li>Node.js</li></ul>' },
          [field('benefits')]: { value: '<p>Learning budget</p>' },
          [field('payTransparencyMinSalary')]: { value: 70000 },
          [field('payTransparencyMaxSalary')]: { value: 85000 },
          [field('payTransparencySalaryCurrency')]: { value: 'EUR' },
          [field('payTransparencySalaryPayPeriod')]: { value: 'Annual' },
        },
        ...overrides,
      },
      companyLists: {},
      agency: null,
    },
  };
}

test('normalizeHibobJob builds the JD text with metadata, section labels and salary', () => {
  const jd = normalizeHibobJob(applicationForm(), POSTING);
  assert.equal(jd.url, POSTING);
  assert.equal(jd.title, 'Senior Backend Engineer');
  const lines = jd.text.split('\n');
  assert.deepEqual(lines.slice(0, 4), [
    'Location: Berlin, Germany',
    'Work model: Hybrid',
    'Type: Permanent',
    'Salary: 70,000 – 85,000 EUR Annual',
  ]);
  assert.match(jd.text, /Description:\nBuild & run services\./);
  assert.match(jd.text, /Responsibilities:\n- Own the API/);
  assert.match(jd.text, /What you bring:\n- Node\.js/, 'the tenant label replaces the default one');
  assert.match(jd.text, /Benefits:\nLearning budget/);
});

test('normalizeHibobJob leaves out a missing salary and returns null without text', () => {
  const noSalary = applicationForm();
  for (const name of ['payTransparencyMinSalary', 'payTransparencyMaxSalary']) noSalary.data.jobAd.jobDescription[field(name)] = { value: null };
  assert.doesNotMatch(normalizeHibobJob(noSalary, POSTING).text, /Salary:/);
  assert.equal(normalizeHibobJob(applicationForm({ jobDescription: {} }), POSTING), null);
  assert.equal(normalizeHibobJob({ data: {} }, POSTING), null);
  assert.equal(normalizeHibobJob(null, POSTING), null);
});

test('fetchJdViaKnownApi reads a HiBob posting through the same endpoint and header', async () => {
  const calls = [];
  const jd = await withFetch(async (url, opts) => {
    calls.push([String(url), opts.redirect, opts.headers.companyidentifier]);
    return new Response(JSON.stringify(applicationForm()), { status: 200 });
  }, () => fetchJdViaKnownApi(`${POSTING}/apply`));
  assert.equal(jd.ats, 'hibob');
  assert.equal(jd.title, 'Senior Backend Engineer');
  assert.deepEqual(calls, [[API, 'error', 'acme']]);
  const gone = await withFetch(async () => new Response('{}', { status: 404 }), () => fetchJdViaKnownApi(POSTING));
  assert.equal(gone, null);
});
