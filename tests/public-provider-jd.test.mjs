import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { fetchJdViaKnownApi } from '../engine/browser-extract.mjs';
import { resolveAtsApi } from '../engine/liveness-api.mjs';

const bamboo = 'https://acme.bamboohr.com/careers/38?source=job-board';
const bambooApi = 'https://acme.bamboohr.com/careers/38/detail';
const himalayas = JSON.parse(readFileSync(new URL('./fixtures/himalayas-job.json', import.meta.url), 'utf8'));
const jobicy = 'https://jobicy.com/jobs/123-platform-engineer';

test('BambooHR JD reads only the requested open job from its tenant detail API', async (t) => {
  const opening = { jobOpeningShareUrl: bamboo, jobOpeningStatus: 'Open', jobOpeningName: 'Platform Engineer',
    description: '<p>Build &amp; operate services.</p><ul><li>Node.js</li></ul>' };
  const mock = t.mock.method(globalThis, 'fetch', async (url, opts) => {
    assert.equal(String(url), bambooApi);
    assert.equal(opts.redirect, 'error');
    return Response.json({ result: { jobOpening: opening } });
  });
  assert.equal(resolveAtsApi(bamboo), null);
  assert.deepEqual(await fetchJdViaKnownApi(bamboo), {
    url: bamboo, title: 'Platform Engineer', text: 'Build & operate services.\n\n- Node.js', ats: 'bamboohr',
  });
  opening.jobOpeningStatus = 'Closed';
  assert.equal(await fetchJdViaKnownApi(bamboo), null);
  opening.jobOpeningStatus = 'Open';
  opening.jobOpeningShareUrl = 'https://acme.bamboohr.com/careers/39';
  assert.equal(await fetchJdViaKnownApi(bamboo), null);
  assert.equal(await fetchJdViaKnownApi('https://acme.bamboohr.com.example.org/careers/38'), null);
  assert.equal(mock.mock.callCount(), 3);
});

test('Himalayas JD reuses publisher identity checks and caps the returned description', async (t) => {
  const { job } = himalayas;
  job.expiryDate = Math.floor(Date.now() / 1000) + 3600;
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    assert.equal(String(url), 'https://himalayas.app/jobs/api/companies/fixture-labs/jobs/product-manager');
    assert.equal(opts.redirect, 'error');
    return Response.json(himalayas);
  });
  const result = await fetchJdViaKnownApi(job.applicationLink, 100, 1000);
  assert.equal(result.ats, 'himalayas');
  assert.equal(result.url, job.applicationLink);
  assert.equal(result.title, job.title);
  assert.equal(result.text.length, 101);
  assert.match(result.text, /…$/);
  job.guid += '-another';
  assert.equal(await fetchJdViaKnownApi(job.applicationLink), null);
});

test('the text of a job on 4 Day Week comes from its API, and its page is never opened in its place', async (t) => {
  const link = 'https://4dayweek.io/job/data-engineer-at-acme-1a2b3c4d';
  let answer = Response.json({ slug: 'data-engineer-at-acme-1a2b3c4d', title: 'Data Engineer', description: '**What you do**\n\nBuild pipelines.' });
  t.mock.method(globalThis, 'fetch', async (url) => { assert.equal(String(url), 'https://4dayweek.io/api/v2/jobs/data-engineer-at-acme-1a2b3c4d'); return answer; });
  assert.deepEqual(await fetchJdViaKnownApi(link), { url: link, title: 'Data Engineer', text: '**What you do**\n\nBuild pipelines.', ats: '4dayweek' });
  answer = Response.json({ error: { code: 404 } }, { status: 404 });
  assert.equal((await fetchJdViaKnownApi(link)).closed, true);
  answer = Response.json({}, { status: 429 });
  assert.equal((await fetchJdViaKnownApi(link)).refused, 429);
  answer = Response.json({}, { status: 500 });
  await assert.rejects(fetchJdViaKnownApi(link), /no clear answer/);
});

test('the text of an ad on Platsbanken comes from the open API, with where to apply', async (t) => {
  const link = 'https://arbetsformedlingen.se/platsbanken/annonser/12345678';
  const ad = { id: 12345678, headline: 'Systemutvecklare', removed: false, description: { text: 'Du bygger tjänster.' }, application_deadline: '2027-01-20T23:59:59', application_details: { url: 'https://exempel.se/jobb' }, workplace_model: { label: 'Hybridarbete' } };
  t.mock.method(globalThis, 'fetch', async (url) => { assert.equal(String(url), 'https://jobsearch.api.jobtechdev.se/ad/12345678'); return Response.json(ad); });
  const { title, text } = await fetchJdViaKnownApi(link);
  assert.deepEqual([title, text], ['Systemutvecklare', 'Work model: Hybridarbete\nLast day to apply: 2027-01-20\nApply at: https://exempel.se/jobb\n\nDu bygger tjänster.']);
  ad.removed = true;
  assert.equal((await fetchJdViaKnownApi(link)).closed, true);
  ad.id = 87654321;
  assert.equal(await fetchJdViaKnownApi(link), null, 'an answer about another ad');
});

test('a Himalayas posting the API answers 410 expired is a closure, not a miss', async (t) => {
  const link = himalayas.job.applicationLink;
  t.mock.method(globalThis, 'fetch', async () => Response.json(
    { ok: false, errors: 'This job has expired.', expired: true, expiryDate: Math.floor(Date.now() / 1000) - 3600 }, { status: 410 }));
  const result = await fetchJdViaKnownApi(link, 1000, 1000);
  assert.equal(result?.closed, true, JSON.stringify(result));
  assert.equal(result.evidence, 'Himalayas API 410: posting expired');
  assert.equal(result.text, '');
});

test('interactive Jobicy extraction reads posting JSON-LD without launching a browser', () => {
  const posting = {
    '@context': 'https://schema.org', '@type': 'JobPosting', title: 'Platform Engineer', url: jobicy,
    description: '<p>' + 'Build and operate reliable production services with the platform engineering team. '.repeat(15) + '</p>',
  };
  const html = '<script type="application/ld+json">' + JSON.stringify(posting) + '</script>';
  const script = [
    "const { setHostResolver } = await import('./engine/liveness-browser.mjs');",
    "setHostResolver(async () => ['93.184.216.34']);",
    'globalThis.fetch = async (url) => {',
    '  if (String(url) !== ' + JSON.stringify(jobicy) + ') throw Error("Unexpected URL");',
    '  return new Response(' + JSON.stringify(html) + ', { headers: { "content-type": "text/html" } });',
    '};',
    'process.argv = [process.execPath, "engine/browser-extract.mjs", ' + JSON.stringify(jobicy) + '];',
    "await import('./engine/browser-extract.mjs');",
  ].join('\n');
  const run = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
    cwd: fileURLToPath(new URL('../', import.meta.url)),
    encoding: 'utf8',
    env: { ...process.env, CALLBACK_NO_DNS_CACHE: '', NODE_USE_ENV_PROXY: '' },
    timeout: 5000,
  });
  assert.equal(run.status, 0, run.stderr);
  const result = JSON.parse(run.stdout);
  assert.equal(result.title, posting.title);
  assert.match(result.text, /Build and operate reliable production services/);
});
