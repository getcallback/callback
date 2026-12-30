// What the start page writes for six people, against the labels that job boards write.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildLocationFilter } from '../engine/scan.mjs';

const listFor = (country, city, remote) => ({ always_allow: [country], allow: [country, city, ...(remote ? ['Worldwide', 'Global'] : [])] });
const PEOPLE = [
  { country: 'United States', city: 'Austin',
    remote: ['Remote', 'Remote - US', 'Remote (US)', 'Remote (US only)', 'Remote in the US', 'Remote-first, US', 'WFH, US', 'USA', 'Remote, North America', 'Remote, Americas'], home: ['San Francisco', 'Seattle (Remote)', 'Austin, TX', 'Los Angeles, USA', 'Hamburg, NY'],
    never: ['Berlin, Germany', 'Remote - Canada', 'Remote, Europe', 'Remote - EMEA', 'Remote (Hong Kong)', 'London', 'Bengaluru', 'Remote (Non-US)'] },
  { country: 'United Kingdom', city: 'London', remote: ['Remote', 'Remote, Europe', 'Remote - EMEA', 'EMEA'], home: ['UK', 'Remote - UK', 'Manchester, UK', 'Remote, UK or Ireland', 'Cardiff, Wales', 'London, New York'],
    never: ['Remote - US', 'New York, NY', 'Remote - LATAM', 'Bengaluru, India', 'Remote - Germany', 'Remote (EU)', 'Remote (Non-UK)', 'Sydney, New South Wales, Australia', 'Flex - Cambridge, Massachusetts', 'Birmingham, Alabama'] },
  { country: 'Germany', city: 'Berlin', remote: ['Remote', 'Homeoffice', 'Remote - Europe', 'Remote (EU)', 'Remote - DACH', 'Remote within the EU', 'Remote in Europe', 'Remote (EU timezones)', 'Remote (CET)'], home: ['München', 'Remote, Germany', 'Hamburg', 'Hamburg, DE', 'Stuttgart', 'Frankfurt', 'Koeln', 'Leipzig', 'Bundesweit', 'Freiburg', 'Potsdam', 'Bayern'],
    never: ['Remote - US', 'Remote (IST)', 'Hamburg, NY', 'Potsdam, NY', 'Dresden, Ohio', 'Paris, France', 'London, UK', 'Remote - Brazil', 'Remote - APAC', 'Remote in APAC', 'Remote, IN', 'Hybrid, Europe'] },
  { country: 'Brazil', city: 'São Paulo', remote: ['Remote', 'Remoto', 'Remote - LATAM', 'Remote, Latin America', 'LATAM or Europe'], home: ['Brasil', 'Sao Paulo, Brazil'],
    never: ['Remote - US', 'Remote - Germany', 'Remote, Europe', 'Remote - EMEA', 'Lisbon, Portugal'] },
  { country: 'Nigeria', city: 'Lagos', remote: ['Remote', 'Remote, Africa', 'Remote - EMEA'], home: ['Abuja, Nigeria'],
    never: ['Remote - US', 'London, UK', 'Remote, Europe', 'Remote - LATAM', 'Remote - Kenya'] },
  { country: 'India', city: 'Bengaluru', remote: ['Remote', 'Remote, APAC', 'Remote - Asia', 'WFH', 'Remote-first', 'Telecommute', 'Flexible / Remote', 'Remote (IST)', 'Remote, IST working hours'], home: ['Bangalore', 'Hyderabad', 'Pune, IN', 'Bangalore / Singapore', 'Ahmedabad', 'Kochi, Kerala', 'Trivandrum', 'Jaipur, IN', 'BLR', 'Koramangala', 'Karnataka', 'Hybrid - BLR'],
    never: ['Kochi, Japan', 'Remote - US', 'Remote (EST hours)', 'Remote (EU timezones)', 'San Francisco, CA', 'Remote - EMEA', 'Singapore', 'Indianapolis, IN', 'Hyderabad, Pakistan'] },
  { country: 'Canada', city: 'Toronto', remote: ['Remote', 'Remote, North America'], home: ['Remote - Canada', 'Vancouver', 'Ottawa, Ontario', 'Remote - CA'],
    never: ['Vancouver, Washington, United States', 'Vancouver, WA', 'Melbourne, Victoria, Australia', 'Remote - CA; Remote - Chicago; Remote - Houston', 'London, UK'] },
  { country: 'UK', city: 'Leeds', remote: ['Remote', 'Remote - Europe'], home: ['Leeds, England', 'United Kingdom'], never: ['Remote - US', 'Berlin', 'London, Ontario', 'London, ON', 'Remote - New England'] },
];

for (const { country, city, remote, home, never } of PEOPLE) {
  test(`${country}: a remote job they may take gets through, and one they may not stays out`, () => {
    const wants = buildLocationFilter(listFor(country, city, true));
    for (const label of [...remote, ...home, city, 'Worldwide', 'Anywhere', 'Anywhere in the World', 'Fully Remote']) assert.equal(wants(label, '', 'Engineer', {}), true, label);
    for (const label of never) assert.equal(wants(label, '', 'Engineer', {}), false, label);
    const office = buildLocationFilter(listFor(country, city, false));
    for (const label of [...home, city]) assert.equal(office(label, '', 'Engineer', {}), true, `${label}, without Remote ticked`);
    for (const label of ['Remote', 'Worldwide', ...never]) assert.equal(office(label, '', 'Engineer', {}), false, `${label}, without Remote ticked`);
  });
}

test('"Global" is for everybody, except in the name of an office', () => {
  const wants = buildLocationFilter(listFor('India', 'Bengaluru', true));
  for (const label of ['Global', 'GLOBAL REMOTE', 'Global - Remote', 'Global – Remote', 'Global/Remote', 'Global  remote', 'Global\u00a0Remote', 'Global, Remote', 'Global; Remote', 'Global (Remote)', 'Remote (Global)', 'Remote, Global', 'Remote Global', 'Remote Global (excluding US)',
    'Remote | Global | EMEA', 'Global | Remote', 'Remote – Global, async', 'Remote: Global hiring', 'Global Remote', 'Global remotely', 'Global fully remote', 'Global full remote', 'Global 100% remote', 'Global & Remote', 'Global + Remote', 'Global y remoto', 'Global ou remoto', 'Global Anywhere', 'Anywhere Global',
    'Global: anywhere', 'Global Worldwide', 'Global WFH', 'Global work from home', 'Global, work from anywhere', 'Global Work From Anywhere', 'Global Home Office', 'Global - Home based', 'Global virtual', 'Global Virtual', 'Global distributed', 'Global Hybrid', 'Global Nomad', 'Global Team', 'Global team, remote',
    'Remote - Global Team', 'Remote, Global Team', 'Global workforce', 'Global roles', 'Global Opportunity', 'Global Talent Pool', 'Global Location', 'Global Locations', 'Global Offices', 'Global - Any location', 'Global except US', 'Global (excl. US)', 'Global excluding China', 'Global timezones', 'Global time zones',
    'Global, any time zone', 'Global (any timezone)', 'Global in any timezone', 'Global, but overlap with CET', 'Global with 4h CET overlap', 'Global within CET hours', 'Global EMEA', 'Global EMEA/APAC', 'Global / LATAM', 'Global or Berlin office', 'Global, remote office in Quito', 'Acme Global, Quito, Ecuador', 'Global Village, Quito']) assert.equal(wants(label, '', 'Engineer', {}), true, label);
  for (const label of ['Global Headquarters, Quito, Ecuador', 'Global-Headquarters, Quito', 'Global HQ', 'Global HQ (Quito)', 'Global Head Office, Quito', 'Quito Global Business Park, Ecuador', 'Global Delivery Center, Hanoi, Vietnam', 'Global Capability Centre, Manila', 'Global R&D Hub, Hanoi', 'Global Tech Campus, Quito',
    'Global Shared Services Centre, Manila', 'Global Office, Quito', 'GlobalLogic, Kyiv']) assert.equal(wants(label, '', 'Engineer', {}), false, label);
});

test('a plain "Remote" does not hide what the board or the address says', () => {
  const wants = buildLocationFilter(listFor('India', 'Bengaluru', true));
  assert.equal(wants('Remote', '', 'Engineer', { workplaceType: 'hybrid' }), false);
  assert.equal(wants('Remote', 'https://acme.wd1.myworkdayjobs.com/en-US/jobs/job/Austin-TX/Engineer_R1', 'Engineer', {}), false);
  assert.equal(wants('Remote', 'https://acme.wd1.myworkdayjobs.com/en-US/jobs/job/Remote-California/Engineer_R1', 'Engineer', {}), false);
  assert.equal(buildLocationFilter({ ...listFor('India', 'Bengaluru', true), block: ['Remote'] })('Remote', '', 'Engineer', {}), false);
});

test('a city under its older name is the city they picked', () => {
  const wants = buildLocationFilter({ allow: ['Thiruvananthapuram', 'Kochi', 'Mysuru'] });
  for (const label of ['Trivandrum', 'Cochin, Kerala', 'Mysore']) assert.equal(wants(label), true, label);
});

test('a label that names no place is as good as no location, and hides nothing the address says', () => {
  const wants = buildLocationFilter(listFor('India', 'Bengaluru', false));
  for (const label of ['', 'Hybrid', 'In-Office', 'On-site', 'Multiple Locations', '3 Locations', 'N/A']) assert.equal(wants(label, '', 'Engineer', {}), true, label);
  for (const label of ['Remote', 'Hybrid, Europe', 'Hybrid - London']) assert.equal(wants(label, '', 'Engineer', {}), false, label);
  assert.equal(wants('3 Locations', 'https://acme.wd1.myworkdayjobs.com/en-US/jobs/job/Austin-TX/Engineer_R1', 'Engineer', {}), false);
  assert.equal(buildLocationFilter({ ...listFor('India', 'Bengaluru', false), strict: true })('Hybrid', '', 'Engineer', {}), false);
  assert.equal(buildLocationFilter({ ...listFor('India', 'Bengaluru', false), block: ['Hybrid'] })('Hybrid', '', 'Engineer', {}), false);
});
