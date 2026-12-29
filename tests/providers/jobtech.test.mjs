import { test } from 'node:test';
import assert from 'node:assert/strict';
import board from '../../engine/providers/jobtech.mjs';

const AD = {
  id: '12345678', headline: 'Systemutvecklare', publication_date: '2026-12-20T09:00:00', removed: false, webpage_url: 'https://arbetsformedlingen.se/platsbanken/annonser/12345678',
  application_details: { url: null }, employer: { name: 'Exempel AB', workplace: 'Exempel' }, workplace_address: { municipality: 'Lund', country: 'Sverige' }, working_hours_type: { label: 'Heltid' },
};
async function read(entry, hits, total = hits.length, sinceMs = null) {
  const asked = [];
  const jobs = await board.fetch({ name: 'Platsbanken', provider: 'jobtech', ...entry }, { sinceMs, sleep: async () => {}, fetchJson: async (url, { headers }) => { asked.push([new URL(url), headers]); return { total: { value: total }, hits }; } });
  return { jobs: [...jobs], asked };
}

test('an ad links to its own page, with place and date', async () => {
  const { jobs } = await read({}, [AD]);
  assert.deepEqual(jobs, [{ title: 'Systemutvecklare', url: AD.webpage_url, company: 'Exempel AB', location: 'Lund, Sweden', postedAt: Date.parse('2026-12-20T09:00:00Z'), employmentType: 'full_time' }]);
});

test("the employer's link is taken only when it leads to the post, and never to an empty form", async () => {
  const urls = {
    'https://exempel.teamtailor.com/jobs/123-utvecklare/applications/new?promotion=9': 'https://exempel.teamtailor.com/jobs/123-utvecklare',
    'https://jobb.exempel.se/jobs/123-utvecklare/applications/new?promotion=9': 'https://jobb.exempel.se/jobs/123-utvecklare',
    'https://exempel.varbi.com/se/what:job/jobID:123/type:job/where:125/apply:1': 'https://exempel.varbi.com/se/what:job/jobID:123/type:job/where:125',
    'https://recruit.exempel.se/apply/abc': AD.webpage_url,
    'http://www.exempel.se': AD.webpage_url,
    'www.exempel.se': AD.webpage_url,
  };
  const { jobs } = await read({}, Object.keys(urls).slice(0, 4).map((url, i) => ({ ...AD, webpage_url: AD.webpage_url + (i < 3 ? i : ''), application_details: { url } })));
  assert.deepEqual(jobs.map(({ url }) => url), Object.values(urls).slice(0, 4));
  for (const url of Object.keys(urls).slice(4)) assert.equal((await read({}, [{ ...AD, application_details: { url } }])).jobs[0].url, urls[url]);
});

test('an ad that was taken down, or without a title or an employer, is left out', async () => {
  assert.deepEqual((await read({}, [{ ...AD, removed: true }, { ...AD, headline: ' ' }, { ...AD, employer: {} }])).jobs, []);
});

test('it asks for data and IT, the newest first, from the last look on, and only for the parts it needs', async () => {
  const { asked: [[url, headers], second] } = await read({}, [AD], 150, Date.parse('2026-12-28T00:00:00Z'));
  assert.deepEqual(Object.fromEntries(url.searchParams), { 'occupation-field': 'apaJ_2ja_LuF', limit: '100', sort: 'pubdate-desc', 'published-after': '2026-12-28T00:00:00', offset: '0' });
  assert.match(headers['X-Fields'], /^total\{value\},hits\{/);
  assert.equal(second[0].searchParams.get('offset'), '100');
  await assert.rejects(read({ field: 3 }, []), /field in entry "Platsbanken"/);
});
