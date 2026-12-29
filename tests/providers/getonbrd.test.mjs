import { test } from 'node:test';
import assert from 'node:assert/strict';
import board from '../../engine/providers/getonbrd.mjs';
import { boardTruncation } from '../../engine/lib/board-truncation.mjs';

const list = (...all) => ({ data: all.map((attributes) => ({ attributes })) });
const job = (name, more = {}) => ({ links: { public_url: `https://www.getonbrd.com/jobs/${name}` }, attributes: {
  title: name, remote: false, remote_modality: 'hybrid', countries: ['Chile'], published_at: 1_797_000_000, company: { data: { attributes: { name: 'Ejemplo SpA' } } },
  location_cities: list({ name: 'Santiago', country: 'Chile' }), location_regions: list(), modality: { data: { attributes: { name: 'Full time' } } }, ...more } });
/** `pages` by the path and the page: the jobs there. Anything else is a 404. */
async function read(entry, pages, ctx = {}) {
  const asked = [];
  const jobs = await board.fetch({ name: 'Get on Board', provider: 'getonbrd', ...entry }, { sleep: async () => {}, fetchJson: async (address) => {
    const url = new URL(address);
    const key = `${url.pathname.split('/')[4]} ${url.searchParams.get('page')}`;
    asked.push(key);
    if (!pages[key]) throw Object.assign(new Error('HTTP 404'), { status: 404 });
    return { data: pages[key], meta: { total_pages: Object.keys(pages).filter((name) => name.startsWith(key.split(' ')[0])).length } };
  }, ...ctx });
  return { jobs, asked };
}

test('a job has its cities or its region, how it is done, and its date', async () => {
  const { jobs } = await read({ categories: ['programming'] }, { 'programming 1': [job('a'),
    job('b', { remote: true, remote_modality: 'remote_local', countries: ['Remote'], location_cities: list(), location_regions: list({ name: 'Sudamérica' }) }),
    job('c', { remote: true, remote_modality: 'fully_remote', countries: ['Remote'], location_cities: list() }), job('d', { remote_modality: 'no_remote', location_cities: list({ name: 'Lima', country: 'Peru' }, { name: 'Santiago', country: 'Chile' }) })] });
  assert.deepEqual({ ...jobs[0] }, { title: 'a', url: 'https://www.getonbrd.com/jobs/a', company: 'Ejemplo SpA', location: 'Santiago, Chile', workplaceType: 'hybrid', postedAt: 1_797_000_000_000, employmentType: 'full_time' });
  assert.deepEqual(jobs.slice(1).map(({ location, workplaceType }) => [location, workplaceType]), [['South America', 'remote'], ['Remote', 'remote'], ['Lima, Peru · Santiago, Chile', 'onsite']]);
});

test('a job without an employer, or with a link to another site, is left out', async () => {
  const { jobs } = await read({ categories: ['programming'] }, { 'programming 1': [job('a', { company: { data: null } }), { ...job('b'), links: { public_url: 'https://getonbrd.com.example/jobs/b' } }] });
  assert.deepEqual([...jobs], []);
});

test('every category is read to its end, a job in two of them stays one, and a break is told', async () => {
  const pages = { 'programming 1': [job('a')], 'programming 2': [job('b')], 'cybersecurity 1': [job('b'), job('c')] };
  const { jobs, asked } = await read({ categories: ['programming', 'cybersecurity'] }, pages);
  assert.deepEqual([jobs.map(({ title }) => title), asked, boardTruncation(jobs)], [['a', 'b', 'c'], ['programming 1', 'programming 2', 'cybersecurity 1'], null]);
  const broken = (await read({ categories: ['programming', 'gone'] }, pages)).jobs;
  assert.deepEqual([broken.length, boardTruncation(broken)?.reason], [2, 'fetch-error']);
  await assert.rejects(read({ categories: ['gone', 'programming'] }, pages), /404/);
  await assert.rejects(read({ categories: ['a\nb'] }, pages), /not a category/);
});

test('a probe asks once', async () => {
  assert.deepEqual((await read({}, { 'programming 1': [job('a')], 'programming 2': [job('b')] }, { maxPages: 1 })).asked, ['programming 1']);
});
