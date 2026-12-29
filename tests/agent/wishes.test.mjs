import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { placesAbroad, readerPrompt } from '../../agent/read-jobs.mjs';
import { followPlaces, followRoles, keepKinds, lookingFor, missedTitle, outOfPlace, placesPicked } from '../../agent/wishes.mjs';
import { loadYaml } from '../../engine/lib/yaml-document.mjs';
import { buildTitleFilter } from '../../engine/title-keywords.mjs';
import { changeNote, readNotes } from '../../web/src/lib/you/notes.mjs';
import { changeSearch, readSearch } from '../../web/src/lib/you/search.mjs';
import { answersFor, localTitles, readForm, TRACKS } from '../../web/src/lib/you/start.mjs';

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

test('a kind of work taken away takes its titles in the language of the country along', () => {
  const { portals: { positive: words } } = answersFor(readForm({ name: 'Tara Quill', email: 'tara@example.com', country: 'Germany', remote: true, tracks: ['backend', 'data'], years: 5 }).want);
  const left = keeps(followRoles(`title_filter:\n  positive: ${JSON.stringify(words)}\n  negative: []\n`, ['Backend Engineer', 'Software Engineer', 'Data Engineer', 'Data Scientist', 'Data Analyst'], ['Data Engineer', 'Data Scientist', 'Data Analyst']));
  assert.deepEqual(['Softwareentwickler', 'Anwendungsentwickler', 'Datenanalyst'].map(left), [false, false, true]);
});

test('a title of a kind of work brings every word for it, also after it was gone for a while', () => {
  const words = (kind) => TRACKS.find(({ id }) => id === kind).titles;
  const [backend, data] = [['Backend Engineer', 'Software Engineer'], ['Data Engineer', 'Data Scientist', 'Data Analyst']];
  const followIn = (location) => (titles, ...steps) => readSearch(loadYaml(steps.slice(1).reduce((source, after, i) => followRoles(source, steps[i], after, location), `title_filter:\n  positive: ${JSON.stringify(titles)}\n  negative: []\n`))).titles;
  const follow = followIn();
  assert.deepEqual(follow(words('data'), data, backend, data), words('data'));
  assert.deepEqual(follow(words('backend'), backend, [...backend, 'Senior Data Analyst']), [...words('backend'), ...words('data')]);
  const german = (track) => [...words(track), ...localTitles([{ id: track }], ['Germany'])];
  const inBerlin = followIn({ country: 'Germany', work_in: ['Germany'] });
  assert.deepEqual(inBerlin(german('data'), data, backend, data), german('data'), 'with the titles in German');
  assert.ok(inBerlin(german('backend'), backend, [...backend, 'Data Analyst']).includes('Datenanalyst'));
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
  assert.deepEqual(after('Remote from the United States'), after('Remote from United States'));
  assert.deepEqual(after('berlin, kuala lumpur or remote').sort(), ['Berlin', 'Global', 'India', 'Kuala Lumpur', 'Worldwide'], 'without a capital letter');
  assert.deepEqual(after('berlin or munich.').sort(), ['Berlin', 'India', 'Munich'], 'and with a full stop at the end');
  assert.deepEqual(after('hybrid is fine'), ['India']);
  assert.deepEqual(after('PAN India. My home town is Nashik'), ['India', 'Nashik'], 'no Panama and no Malaysia');
  assert.deepEqual(after('Remote (EST hours)'), ['India', 'Worldwide', 'Global']);
});

test('a place abroad named later is one the posts are read for, and no longer once it is taken away', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'callback-picked-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const folder of ['config', 'data']) mkdirSync(path.join(root, folder));
  const write = (location) => writeFileSync(path.join(root, 'config', 'profile.yml'), JSON.stringify({ candidate: { location: 'Lagos, Nigeria' }, location })); // JSON is YAML
  /** Their places from the first words to the last, one change after another. */
  const say = (location, ...words) => words.slice(1).reduce((now, after, i) => { write(now); const next = { ...now, ...placesPicked(words[i], after, root) }; write(next); return next; }, location);
  const prompt = () => readerPrompt('Nigeria', placesAbroad(root));
  const [home, abroad] = ['Remote from Nigeria, or an office in Lagos', 'Remote from Nigeria, or an office in Lagos or Berlin'];
  const lagos = { country: 'Nigeria', city: 'Lagos', work_in: ['Nigeria'] };

  assert.deepEqual(say(lagos, home, abroad), { ...lagos, city: 'Lagos and Berlin', work_in: ['Nigeria', 'Germany'] });
  assert.match(prompt(), /places they picked: Lagos, Berlin\./);
  const posts = ['A', 'B', 'C'].map((company) => ['2026-12-20', 'Senior Datenanalyst', company, 'skipped_title', 'Berlin'].join('\t'));
  writeFileSync(path.join(root, 'data', 'scan-history.tsv'), ['first_seen\ttitle\tcompany\tstatus\tlocation', ...posts].join('\n'));
  const portals = { title_filter: { positive: ['Data Engineer'] }, location_filter: { allow: ['Nigeria', 'Berlin'] } };
  assert.equal(missedTitle(portals, root, '2026-12-14').word, 'Datenanalyst', 'and the usual titles there can be offered');
  write({ ...lagos, work_in: ['Spain'] });
  writeFileSync(path.join(root, 'data', 'scan-history.tsv'), ['first_seen\ttitle\tcompany\tstatus\tlocation', ...posts].join('\n').replaceAll('Senior Datenanalyst', 'Ingeniera de Datos'));
  assert.deepEqual(missedTitle(portals, root, '2026-12-14'), { word: 'Ingenier + Datos', name: 'Ingeniera de Datos', posts: 3 }, 'by a title from a post, and never by half a word');
  assert.deepEqual(say(lagos, home, abroad, home), { ...lagos, taken_out: ['Berlin'] });
  assert.doesNotMatch(prompt(), /places they picked/);
  assert.deepEqual(say(lagos, home, abroad, home, abroad).taken_out, [], 'named again');

  const both = { ...lagos, city: 'Lagos and Lüneburg and Berlin', work_in: ['Nigeria', 'Germany'] };
  assert.deepEqual(say(both, 'Lagos, Lüneburg or Berlin', 'Lagos or Lüneburg'), { ...both, city: 'Lagos and Lüneburg', taken_out: ['Berlin'] }, 'Lüneburg could be in Germany, so Germany stays');
  assert.deepEqual(say(both, 'Lagos, Lüneburg or Berlin', 'Only Lagos'), { ...lagos, taken_out: ['Lüneburg', 'Berlin'] });
  assert.deepEqual(say(lagos, 'Lagos', 'Lagos or Lüneburg'), { ...lagos, city: 'Lagos and Lüneburg' }, 'kept, and no country guessed');
  assert.match(prompt(), /places they picked: Lagos, Lüneburg\./, 'and it still counts as abroad');
  assert.equal(say({ country: 'India', city: 'Bengaluru' }, 'Bengaluru', 'Remote from India, Bangalore or worldwide').city, 'Bengaluru');
  // Each of these shares its code with islands of its own.
  const moves = { country: 'Nigeria', city: 'Lagos' };
  assert.deepEqual(say(moves, home, 'The US or Amsterdam').work_in, ['United States', 'Netherlands']);
  assert.deepEqual(say(moves, home, 'The US or Amsterdam', 'The Netherlands').work_in, ['Netherlands']);
  assert.equal(lookingFor(portals, root).country, 'Netherlands', 'so the employers I suggest are there');
});

test('a job is in a place they do not want only when their words and the place leave no doubt', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'callback-place-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, 'config'));
  const against = (words, city, location, { workplace = 'hybrid', office_days = 2 } = {}) => {
    writeFileSync(path.join(root, 'config', 'profile.yml'), JSON.stringify({ compensation: { location_flexibility: words }, location: { country: 'India', city: 'Bengaluru', ...location } }));
    return outOfPlace(root)({ city, read: { workplace, office_days } });
  };
  for (const words of ['Only remote. No office any more.', 'only remote from now on', 'Remote from India']) assert.equal(against(words, 'Bengaluru'), 'It is in Bengaluru, and you want only remote now.', words);
  assert.equal(against('Only remote', null, {}, { workplace: 'office', office_days: null }), 'It is in an office, and you want only remote now.');
  for (const work of [{ workplace: 'remote', office_days: null }, { workplace: 'unstated', office_days: null }, { office_days: 0 }]) assert.equal(against('Only remote', 'Bengaluru', {}, work), null);
  for (const words of ['', 'Mostly remote', 'Remote preferred', 'Not only remote', 'Only remote, except Bengaluru', 'Remote, no office more than 2 days a week', 'Remote from India, or anywhere in India', 'Remote or Pune']) assert.equal(against(words, 'Bengaluru'), null, words);

  const moved = { city: 'Pune', taken_out: ['Bangalore', 'Berlin'] };
  const pune = 'Remote from India, or an office in Pune';
  assert.deepEqual(['Bengaluru', 'Berlin'].map((city) => against(pune, city, moved)), ['Bengaluru', 'Berlin'].map((city) => `It is in ${city}, and you do not want to work there now.`));
  assert.deepEqual(['Pune', 'Pune or Bengaluru', 'Hyderabad', null].map((city) => against(pune, city, moved)), [null, null, null, null], 'a place they never named is for the marks');
  for (const words of ['Pune, or anywhere in India', 'Pune, or an office in Germany', 'Pune, and open to more']) assert.equal(against(words, 'Berlin', moved), null, words);
  assert.equal(against('Hybrid is fine', 'Berlin', { ...moved, city: '' }), null);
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
  assert.deepEqual(localTitles(TRACKS).filter((title) => !buildTitleFilter({ negative: loadYaml(first).title_filter.negative })(title)), [], 'the first list leaves out no title I look for in another language');
});
