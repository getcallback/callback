import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { followPlaces, followRoles, keepKinds } from '../../agent/wishes.mjs';
import { loadYaml } from '../../engine/lib/yaml-document.mjs';
import { buildTitleFilter } from '../../engine/title-keywords.mjs';
import { changeNote, readNotes } from '../../web/src/lib/you/notes.mjs';
import { changeSearch, readSearch } from '../../web/src/lib/you/search.mjs';
import { answersFor, readForm, TRACKS } from '../../web/src/lib/you/start.mjs';

// What the first meeting writes for somebody who picked AI and research, remote or in Bengaluru.
const { target_roles: roles, portals: { positive, countries, cities, remote_regions }, compensation: { location_flexibility: places } } = answersFor(readForm({ name: 'Tara Quill', email: 'tara@example.com', country: 'India', cities: ['Bengaluru'], remote: true, tracks: ['ai', 'research'], years: 5 }).want);
const PROFILE = `target_roles:\n  primary: ${JSON.stringify(roles)}\ncompensation:\n  location_flexibility: ${JSON.stringify(places)}\n`;
const PORTALS = `# mine\nlocation_filter:\n  always_allow: ["India"]\n  allow: ${JSON.stringify([...countries, ...cities, ...remote_regions])}\ntitle_filter:\n  positive: ${JSON.stringify(positive)}\n  negative: ["Android", "Junior"]\n`;

/** What the You page saves: the fact in profile.yml, and the search in portals.yml. */
function save(key, value, portals = PORTALS) {
  const now = readNotes(PROFILE, '');
  const { files } = changeNote({ profile: PROFILE, notes: '', brief: '' }, key, value);
  return { fact: readNotes(files.profile, '')[key], text: key === 'roles' ? followRoles(portals, now.roles, value) : followPlaces(portals, now.places, value, 'India') };
}
const keeps = (text) => buildTitleFilter(loadYaml(text).title_filter);
const placesOf = (text) => readSearch(loadYaml(text)).places;

test('a job title added on You is looked for, and one taken away is not', () => {
  const more = save('roles', [...roles, 'Backend Engineer', 'Android Engineer', 'Pharmacist']);
  assert.deepEqual(more.fact.slice(-3), ['Backend Engineer', 'Android Engineer', 'Pharmacist']);
  assert.deepEqual(['Back-end Developer', 'Senior Android Engineer', 'Clinical Pharmacist', 'AI Engineer', 'Junior ML Engineer'].map(keeps(more.text)), [true, true, true, true, false]);
  assert.match(more.text, /^# mine/);

  const less = save('roles', ['AI Engineer', 'Applied Scientist']);
  assert.deepEqual(less.fact, ['AI Engineer', 'Applied Scientist']);
  assert.deepEqual(['ML Engineer', 'Machine Learning Engineer', 'Research Engineer', 'AI Engineer', 'LLM Engineer'].map(keeps(less.text)), [false, false, false, true, true]);
  assert.equal(keeps(save('roles', ['Applied Scientist']).text)('LLM Engineer'), false, 'the last title of a kind of work takes the rest of its words along');
});

test('a level in front of a title keeps every word for that kind of work', () => {
  const portals = `title_filter:\n  positive: ["Backend", "Software Engineer", "Platform Engineer", "Infrastructure", "SRE", "Data Engineer"]\n  negative: []\n`;
  const words = (after) => readSearch(loadYaml(followRoles(portals, ['Backend Engineer', 'Software Engineer', 'Platform Engineer', 'Data Engineer'], after))).titles;
  assert.deepEqual(words(['Staff Backend Engineer', 'Principal Platform Engineer']), ['Backend', 'Software Engineer', 'Platform Engineer', 'Infrastructure', 'SRE'], 'one company posts it as Staff Software Engineer');
  assert.deepEqual(words(['Backend Engineer']), ['Backend'], 'a title they took away without naming a level is still taken away');
});

test('a title of a kind of work brings every word for it, also after it was gone for a while', () => {
  const words = (kind) => TRACKS.find(({ id }) => id === kind).titles;
  const [backend, data] = [['Backend Engineer', 'Software Engineer'], ['Data Engineer', 'Data Scientist', 'Data Analyst']];
  const follow = (titles, ...steps) => readSearch(loadYaml(steps.slice(1).reduce((source, after, i) => followRoles(source, steps[i], after), `title_filter:\n  positive: ${JSON.stringify(titles)}\n  negative: []\n`))).titles;
  assert.deepEqual(follow(words('data'), data, backend, data), words('data'));
  assert.deepEqual(follow(words('backend'), backend, [...backend, 'Senior Data Analyst']), [...words('backend'), ...words('data')]);
  assert.deepEqual(follow(['Backend'], backend, [...backend, 'Staff Backend Engineer']), ['Backend', 'Software Engineer'], 'another level is no new kind of work');
});

test('the same titles saved again change nothing, and every one of them is looked for', () => {
  assert.deepEqual(loadYaml(save('roles', roles).text), loadYaml(PORTALS));
  const narrow = changeSearch(PORTALS, { titles: ['LLM'] });
  assert.deepEqual(roles.map(keeps(save('roles', roles, narrow).text)), roles.map(() => true));
});

test('what they added to the search by hand stays when the title or the place goes', () => {
  const mine = changeSearch(PORTALS, { titles: [...positive, 'Backend'], places: [...placesOf(PORTALS), 'Pune'] });
  assert.equal(keeps(save('roles', ['AI Engineer'], mine).text)('Backend Engineer'), true);
  assert.deepEqual(placesOf(followPlaces(mine, 'Remote from India, or Bengaluru or Pune', 'Only Goa', 'India')), ['India', 'Pune', 'Goa']);
});

test('the places they name are looked in, and the ones they no longer name are not', () => {
  const after = (words) => { const { fact, text } = save('places', words); assert.equal(fact, words); return placesOf(text); };
  assert.deepEqual(after('Remote from India, or an office in Bengaluru or Hyderabad'), ['India', 'Bengaluru', 'Worldwide', 'Global', 'Hyderabad']);
  assert.deepEqual(after('An office in Pune, no more than 2 days a week'), ['India', 'Pune']);
  assert.deepEqual(after('remote or pune, but not Mumbai'), ['India', 'Worldwide', 'Global', 'Pune']);
  assert.deepEqual(after('Open to Rio de Janeiro or New Jersey. Monday to Friday'), ['India', 'Rio de Janeiro', 'New Jersey']);
  assert.deepEqual(after('Remote from Germany'), ['Worldwide', 'Global', 'Germany'], 'their own country goes only for another');
  assert.deepEqual(after('hybrid is fine'), ['India']);
});

test('a search with no list of places takes any place, and still does', () => {
  const open = PORTALS.replace(/location_filter:\n.*\n.*\n/, '');
  assert.equal(followPlaces(open, '', 'Only Goa', 'India'), open);
});

test('a kind of engineering the CV names is not skipped, and the other kinds and the student posts still are', () => {
  const first = readFileSync(new URL('../../templates/portals.example.yml', import.meta.url), 'utf8');
  const mine = changeSearch(first, { titles: ['Backend Engineer'] }, { byHand: false });
  const kept = keeps(keepKinds(mine, 'Senior engineer, once a junior and an intern.\n- Moved 40 services from Java, Ruby/Rails to .NET, out of curiosity'));
  assert.deepEqual(['Backend Engineer, Ruby', '.NET Backend Engineer', 'Java Backend Engineer'].map(kept), [true, true, true]);
  assert.deepEqual(['Backend Engineer, iOS', 'PHP Backend Engineer', 'Junior Backend Engineer', 'Backend Engineer Intern'].map(kept), [false, false, false, false]);
  assert.equal(keepKinds(mine, 'Python and Go'), mine);
});
