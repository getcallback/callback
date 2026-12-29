import { test } from 'node:test';
import assert from 'node:assert/strict';
import board from '../../engine/providers/4dayweek.mjs';

const JOB = {
  slug: 'data-engineer-at-acme-1a2b3c4d', title: ' Data Engineer ', url: 'https://4dayweek.io/job/data-engineer-at-acme-1a2b3c4d',
  work_arrangement: 'hybrid', contract_type: 'contract', posted_at: '2026-12-20T09:00:00Z', company: { name: 'Acme' },
  locations: [{ city: 'Pune', state: 'Maharashtra', country: 'India' }, { city: 'Singapore', country: 'Singapore' }, { continent: 'Europe' }, {}],
  salary_min: 5_000_000, salary_max: 7_550_000, salary_currency: 'USD', salary_period: 'year',
};
/** The jobs, and the addresses asked, for one page with `rows`. */
async function read(entry, rows = [], sinceMs = null) {
  const asked = [];
  const jobs = await board.fetch({ name: '4 Day Week', provider: '4dayweek', ...entry }, { sinceMs, sleep: async () => {}, fetchJson: async (url) => { asked.push(new URL(url)); return { data: rows, has_more: false }; } });
  return { jobs: [...jobs], asked: Object.fromEntries(asked[0].searchParams) };
}

test('a job has all its places, its true date and its pay in whole money', async () => {
  const { jobs } = await read({}, [JOB]);
  assert.deepEqual(jobs, [{
    title: 'Data Engineer', url: JOB.url, company: 'Acme', location: 'Pune, Maharashtra, India · Singapore · Europe', postedAt: Date.parse('2026-12-20T09:00:00Z'),
    workplaceType: 'hybrid', employmentType: 'contract', salary: { min: 50_000, max: 75_500, currency: 'USD', period: 'year' },
  }]);
});

test('a job without a title, an employer or a link to the board is left out, and pay by the hour is not taken for a year', async () => {
  const { jobs } = await read({}, [{ ...JOB, title: '' }, { ...JOB, company: null }, { ...JOB, url: 'https://4dayweek.io.example/job/x' }, { ...JOB, salary_period: 'hour', locations: undefined }]);
  assert.deepEqual(jobs.map(({ salary, location }) => [salary, location]), [[undefined, '']]);
});

test('it asks for the country by name, and without one for remote jobs', async () => {
  const { asked } = await read({ country: 'IN', category: ['engineering', 'data'] });
  assert.deepEqual(asked, { limit: '100', country: 'India', category: 'engineering,data', posted_after: '60', page: '1' });
  assert.equal((await read({ country: 'TR' })).asked.country, 'Turkey');
  assert.deepEqual((({ country, work_arrangement }) => [country, work_arrangement])((await read({ worldwide: true })).asked), [undefined, 'remote']);
  await assert.rejects(read({ country: 'Atlantis' }), /"Atlantis" in entry "4 Day Week" is not a country/);
});

test('a later look goes back three days more than the last one, because a job shows up two days after its date', async () => {
  assert.equal((await read({}, [], Date.now() - 2 * 86_400_000 + 60_000)).asked.posted_after, '5');
  assert.equal((await read({}, [], Date.now() - 300 * 86_400_000)).asked.posted_after, '60');
});

test('only an entry that names it is read', () => {
  assert.ok(board.detect({ name: 'x', provider: '4dayweek' }));
  assert.equal(board.detect({ name: 'x', careers_url: 'https://4dayweek.io/jobs' }), null);
});
