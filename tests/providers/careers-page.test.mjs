// The reader for a careers page that an employer wrote itself, on a made-up page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { barePage, createCareersPageProvider } from '../../engine/providers/careers-page.mjs';
import { loadProviders, resolveProvider } from '../../engine/providers/_registry.mjs';
import { cpuMs } from '../helpers/cpu-ms.mjs';

const card = (title, href, place = 'HYD/BLR') => `<div class="x1 card">\n  <h5 style="color: red">${title}</h5> <!-- open --> <svg><path d="M0 0"/></svg>\n <small>${place}</small><a class="b" href="${href}" target="_blank">View <b>job</b></a></div>`;
const ENTRY = { name: 'Acme', provider: 'careers-page', careers_url: 'https://careers.acme.example/open/', job: '<h5>(?<title>[^<]+)</h5><small>(?<place>[^<]*)</small><a href="(?<url>[^"]+)">', places: { HYD: 'Hyderabad, India', BLR: 'Bengaluru, India' } };
const open = { allowed: true, code: 'robots_allowed', reason: 'permits' };
const read = (pages, entry = {}, gate = async () => open) => {
  const asked = [];
  const fetchText = async (url) => { asked.push(url); return pages[url] ?? '<html></html>'; };
  return createCareersPageProvider({ robotsGate: gate }).fetch({ ...ENTRY, ...entry }, { fetchText }).then((jobs) => ({ jobs, asked }));
};
const FIRST = 'https://careers.acme.example/open/';

test('one card is one job, whatever its colours, and a link to another site is left out', async () => {
  const { jobs } = await read({ [FIRST]: `<script>var a = '${card('In a script', '/jobs/0')}'</script>${card('Data &amp; AI Engineer', '/jobs/1#top')}${card('Data &amp; AI Engineer', '/jobs/1')}${card('Tester', '../jobs/2?a=1&amp;b=2', 'Pune')}${card('Elsewhere', 'https://other.example/jobs/3')}` });
  assert.deepEqual(jobs, [
    { title: 'Data & AI Engineer', url: 'https://careers.acme.example/jobs/1', company: 'Acme', location: 'Hyderabad, India; Bengaluru, India' },
    { title: 'Tester', url: 'https://careers.acme.example/jobs/2?a=1&b=2', company: 'Acme', location: 'Pune' },
  ]);
  const { jobs: [one] } = await read({ [FIRST]: card('Tester', '/jobs/2', '') }, { place: 'London, United Kingdom' });
  assert.equal(one.location, 'London, United Kingdom');
});

test('more pages are read until one has nothing new', async () => {
  const pages = { [FIRST]: card('One', '/jobs/1'), [`${FIRST}?page=2`]: card('Two', '/jobs/2'), [`${FIRST}?page=3`]: card('Two', '/jobs/2') };
  const { jobs, asked } = await read(pages, { more: '?page={n}' });
  assert.deepEqual([jobs.map(({ title }) => title), asked.length], [['One', 'Two'], 3]);
  assert.deepEqual((await read(pages)).asked, [FIRST]);
});

test('a page without a job, a closed robots.txt and a bad entry are errors, never "no jobs"', async () => {
  await assert.rejects(read({}), /no job on .*may have changed/);
  await assert.rejects(read({ [FIRST]: card('One', '/jobs/1') }, {}, async () => ({ allowed: false, code: 'robots_disallowed', reason: 'forbids /open/' })), { code: 'robots_disallowed' });
  await assert.rejects(read({}, { job: '<h5>(?<title>.*)</h5>' }), /\(\?<url>/);
  await assert.rejects(read({}, { job: '(?<url>(?<title>' }), /not a valid regex/);
  await assert.rejects(read({}, { careers_url: 'https://127.0.0.1/open/' }), /public https/);
});

test('only an entry that names it is read by it, and a page full of open tags takes no time', async () => {
  const providers = await loadProviders(fileURLToPath(new URL('../../engine/providers', import.meta.url)));
  assert.equal(resolveProvider(ENTRY, providers)?.provider.id, 'careers-page');
  assert.notEqual(resolveProvider({ ...ENTRY, provider: undefined }, providers)?.provider?.id, 'careers-page');
  const started = cpuMs();
  barePage('<script '.repeat(100_000) + '<a href="'.repeat(50_000));
  assert.ok(cpuMs() - started < 2000);
});
