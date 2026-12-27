// What the start page writes for six people, against the labels that job boards write.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildLocationFilter } from '../engine/scan.mjs';

const listFor = (country, city, remote) => ({ always_allow: [country], allow: [country, city, ...(remote ? ['Worldwide', 'Global'] : [])] });
const PEOPLE = [
  { country: 'United States', city: 'Austin',
    remote: ['Remote', 'Remote - US', 'Remote (US)', 'USA', 'Remote, North America', 'Remote, Americas'], home: ['San Francisco', 'Seattle (Remote)', 'Austin, TX'],
    never: ['Berlin, Germany', 'Remote - Canada', 'Remote, Europe', 'Remote - EMEA', 'Remote (Hong Kong)', 'London', 'Bengaluru', 'Remote (Non-US)'] },
  { country: 'United Kingdom', city: 'London', remote: ['Remote', 'Remote, Europe', 'Remote - EMEA', 'EMEA'], home: ['UK', 'Remote - UK', 'Manchester, UK', 'Remote, UK or Ireland'],
    never: ['Remote - US', 'New York, NY', 'Remote - LATAM', 'Bengaluru, India', 'Remote - Germany', 'Remote (EU)', 'Remote (Non-UK)'] },
  { country: 'Germany', city: 'Berlin', remote: ['Remote', 'Homeoffice', 'Remote - Europe', 'Remote (EU)', 'Remote - DACH'], home: ['München', 'Remote, Germany'],
    never: ['Remote - US', 'Paris, France', 'London, UK', 'Remote - Brazil', 'Remote - APAC', 'Hybrid, Europe'] },
  { country: 'Brazil', city: 'São Paulo', remote: ['Remote', 'Remoto', 'Remote - LATAM', 'Remote, Latin America', 'LATAM or Europe'], home: ['Brasil', 'Sao Paulo, Brazil'],
    never: ['Remote - US', 'Remote - Germany', 'Remote, Europe', 'Remote - EMEA', 'Lisbon, Portugal'] },
  { country: 'Nigeria', city: 'Lagos', remote: ['Remote', 'Remote, Africa', 'Remote - EMEA'], home: ['Abuja, Nigeria'],
    never: ['Remote - US', 'London, UK', 'Remote, Europe', 'Remote - LATAM', 'Remote - Kenya'] },
  { country: 'India', city: 'Bengaluru', remote: ['Remote', 'Remote, APAC', 'Remote - Asia'], home: ['Bangalore', 'Hyderabad', 'Pune, IN'],
    never: ['Remote - US', 'San Francisco, CA', 'Remote - EMEA', 'Singapore', 'Indianapolis, IN'] },
];

for (const { country, city, remote, home, never } of PEOPLE) {
  test(`${country}: a remote job they may take gets through, and one they may not stays out`, () => {
    const wants = buildLocationFilter(listFor(country, city, true));
    for (const label of [...remote, ...home, city, 'Worldwide']) assert.equal(wants(label, '', 'Engineer', {}), true, label);
    for (const label of never) assert.equal(wants(label, '', 'Engineer', {}), false, label);
    const office = buildLocationFilter(listFor(country, city, false));
    for (const label of [...home, city]) assert.equal(office(label, '', 'Engineer', {}), true, `${label}, without Remote ticked`);
    for (const label of ['Remote', 'Worldwide', ...never]) assert.equal(office(label, '', 'Engineer', {}), false, `${label}, without Remote ticked`);
  });
}

test('a plain "Remote" does not hide what the board or the address says', () => {
  const wants = buildLocationFilter(listFor('India', 'Bengaluru', true));
  assert.equal(wants('Remote', '', 'Engineer', { workplaceType: 'hybrid' }), false);
  assert.equal(wants('Remote', 'https://acme.wd1.myworkdayjobs.com/en-US/jobs/job/Austin-TX/Engineer_R1', 'Engineer', {}), false);
  assert.equal(buildLocationFilter({ ...listFor('India', 'Bengaluru', true), block: ['Remote'] })('Remote', '', 'Engineer', {}), false);
});
