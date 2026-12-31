import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { placesAbroad, readerPrompt } from '../../agent/read-jobs.mjs';
import { followPlaces, followRoles, keepKinds, lookingFor, missedTitle, noLongerNew, outOfPlace, placesPicked, skipBesideTheirs } from '../../agent/wishes.mjs';
import { areasOf } from '../../engine/lib/location-normalize.mjs';
import { loadYaml } from '../../engine/lib/yaml-document.mjs';
import { buildPortals, normalizeAnswers } from '../../engine/onboard-write.mjs';
import { buildTitleFilter } from '../../engine/title-keywords.mjs';
import { changeNote, readNotes } from '../../web/src/lib/you/notes.mjs';
import { changeSearch, readSearch } from '../../web/src/lib/you/search.mjs';
import { answersFor, localTitles, readForm, TRACKS } from '../../web/src/lib/you/start.mjs';
import { cpuMs } from '../helpers/cpu-ms.mjs';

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
  assert.deepEqual(follow([...words('platform'), ...words('data')], ['Platform Engineer', 'Site Reliability Engineer', ...data], data), words('data'), 'and a word that has to stand alone goes with the others');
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
  assert.ok(placesOf(followPlaces(mine, '', 'Remote, or My Tho', 'India')).includes('My Tho'), 'a city that begins like a word of the sentence');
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
  const posts = ['A', 'B', 'C'].map((company) => ['https://x.example', '2026-12-20', 'x', 'Senior Datenanalyst', company, 'skipped_title', 'Berlin'].join('\t'));
  writeFileSync(path.join(root, 'data', 'scan-history.tsv'), ['url\tfirst_seen\tportal\ttitle\tcompany\tstatus\tlocation', ...posts].join('\n'));
  const portals = { title_filter: { positive: ['Data Engineer'] }, location_filter: { allow: ['Nigeria', 'Berlin'] } };
  assert.equal(missedTitle(portals, root, '2026-12-14').word, 'Datenanalyst', 'and the usual titles there can be offered');
  write({ ...lagos, work_in: ['Spain'] });
  writeFileSync(path.join(root, 'data', 'scan-history.tsv'), ['url\tfirst_seen\tportal\ttitle\tcompany\tstatus\tlocation', ...posts].join('\n').replaceAll('Senior Datenanalyst', 'Ingeniera de Datos'));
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
  assert.deepEqual(['Pune', 'Pune or Bengaluru', 'Hinjewadi', 'Lonavala', null].map((city) => against(pune, city, moved)), [null, null, null, null, null], 'a part of their city is in it, and a town I do not know is for the marks');
  assert.equal(against(pune, 'Hyderabad', moved), 'It is in Hyderabad, and you asked for Pune.');
  assert.equal(against(pune, 'Hyderabad', moved, { workplace: 'unstated', office_days: null }), 'It is in Hyderabad, and you asked for Pune.');
  assert.deepEqual([against(pune, 'Hyderabad', moved, { workplace: 'remote', office_days: null }), against(pune, 'Hyderabad', { ...moved, willing_to_relocate: true }), against('Pune, and open to more', 'Hyderabad', moved), against('', 'Hyderabad', moved)], [null, null, null, null]);
  for (const words of ['Pune, or anywhere in India', 'Pune, or an office in Germany', 'Pune, and open to more']) assert.equal(against(words, 'Berlin', moved), null, words);
  const near = [['Pretoria', 'Centurion'], ['Mannheim', 'Ludwigshafen'], ['Ludwigshafen', 'Mannheim'], ['Rotterdam', 'Delft'], ['San Francisco', 'Palo Alto'], ['Palo Alto, CA', 'San Francisco, CA'], ['Cologne', 'Bonn'], ['Tokyo', 'Yokohama']];
  assert.deepEqual(near.filter(([city, there]) => against(`An office in ${city}`, there, { city })), [], 'the next town is no other place');
  assert.deepEqual([['Pretoria', 'Cape Town'], ['Mannheim', 'Stuttgart'], ['San Francisco', 'Los Angeles, CA']].filter(([city, there]) => !against(`An office in ${city}`, there, { city })), []);
  assert.equal(against('Hybrid is fine', 'Berlin', { ...moved, city: '' }), null);
});

test('the place of thousands of jobs is looked up in a moment', () => {
  areasOf('Delhi');
  const start = cpuMs();
  for (let i = 0; i < 5000; i++) assert.ok(areasOf(['Noida', 'Unterföhring', 'Bellevue, WA', 'Pune or Hinjewadi'][i % 4]).size);
  assert.ok(cpuMs() - start < 1500, 'a page waits for all of them after each change'); // it takes about 30 ms, and took 4 s without the index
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
  assert.equal(keepKinds(mine, 'Payroll and hiring'), mine);
  const both = keeps(keepKinds(mine, 'Python and Go'));
  assert.deepEqual(['Backend Engineer (Java / Python)', 'Backend Engineer, PHP or Go', 'Backend Engineer, JavaScript', 'Java Backend Engineer', 'Backend Engineer, Ruby'].map(both), [true, true, true, false, false], 'beside a language of theirs, another one is no reason to skip it');
  assert.deepEqual(localTitles(TRACKS.filter(({ id }) => !['embedded', 'leading'].includes(id))).filter((title) => !buildTitleFilter({ negative: loadYaml(first).title_filter.negative })(title)), [], 'the first list leaves out no title I look for in another language');
});

test('a kind of work that the first list skips is looked for in full once they add it', () => {
  const first = readFileSync(new URL('../../templates/portals.example.yml', import.meta.url), 'utf8');
  const shows = keeps(followRoles(changeSearch(first, { titles: ['Backend Engineer'] }, { byHand: false }), ['Backend Engineer'], ['Backend Engineer', 'Embedded Software Engineer', 'Security Engineer'], { country: 'Germany' }));
  assert.deepEqual(['Firmware Engineer', 'Embedded-Entwicklerin', 'Penetration Tester', 'Android Engineer'].map(shows), [true, true, true, false]);
});

test('a level that was too high for a first job is not skipped once they have worked', () => {
  const answers = answersFor(readForm({ name: 'Tara Quill', email: 'tara@example.com', country: 'Ireland', cities: ['Dublin'], tracks: ['data'], years: 0 }).want);
  const first = buildPortals(readFileSync(new URL('../../templates/portals.example.yml', import.meta.url), 'utf8'), normalizeAnswers({ ...answers, spend_tier: 'standard' }));
  assert.deepEqual([first, noLongerNew(first, { years: 1 }), noLongerNew(first, { years: 3 })].map((text) => keeps(text)('Senior Data Engineer')), [false, false, true]);
  const byHand = first.replace('"word:Senior unless Junior | Jr', '"word:Senior unless Jr');
  assert.equal(keeps(noLongerNew(byHand, { years: 3 }))('Senior Data Engineer'), false, 'a line of their own stays');
  assert.deepEqual([3, 8, 12].map((years) => ['Lead Data Engineer - Vice President', 'VP, Data Engineer', 'Vice President, Data Engineering'].map(keeps(noLongerNew(first, { years })))), [[false, false, false], [true, true, false], [true, true, true]], 'and a line that has other exceptions today gets those');
});

test('a title I have no list for is looked for in every order of its words', () => {
  const search = followRoles('title_filter:\n  positive: ["Backend"]\n  negative: []\n', ['Backend Engineer'], ['Backend Engineer', 'Game Developer'], { country: 'Canada' });
  assert.deepEqual(['Engineer, Game Systems', 'Game Programmer', 'Engineer, Payments'].map(keeps(search)), [true, true, false]);
  assert.deepEqual(readSearch(loadYaml(followRoles(search, ['Backend Engineer', 'Game Developer'], ['Backend Engineer']))).titles, ['Backend'], 'and goes with it');
});

test('an earlier version skipped a title for the language beside theirs: only the lines it wrote are mended, and what they put back stays', () => {
  const old = '# mine\ntitle_filter:\n  positive:\n    - "PHP"\n    - "Backend"\n  negative:\n    # not these\n    - "Junior"\n    - ".NET"\n    - "Java "\n    - PHP # by hand\n    - "Ruby"  # by hand\n\n  # more\n  other:\n    - "PHP"\njob_boards:\n  - name: X\n    title_filter:\n      negative:\n        - "PHP"\n';
  const now = skipBesideTheirs(old, 'Python and Go');
  assert.equal(now, old.replace('"Junior"\n    - ".NET"\n    - "Java "', '"Junior"\n    - ".NET unless Python | word:Go"\n    - "word:Java unless Python | word:Go"'));
  assert.deepEqual(['Backend Engineer (Java / Python)', 'Java Backend Engineer'].map(keeps(now)), [true, false]);
  assert.equal(skipBesideTheirs(old.replaceAll('\n', '\r\n'), 'Python and Go'), now.replaceAll('\n', '\r\n'));
  const back = now.replace('".NET unless Python | word:Go"', '".NET"');
  assert.equal(skipBesideTheirs(back, 'Python and Go'), back);
  assert.equal(skipBesideTheirs(old, 'Payroll and hiring'), old);
});

test('what the search passed over is read once until the file changes', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'callback-once-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const folder of ['config', 'data']) mkdirSync(path.join(root, folder));
  writeFileSync(path.join(root, 'config', 'profile.yml'), JSON.stringify({ candidate: { years_of_experience: 6 }, location: { country: 'India', city: 'Bengaluru' } }));
  const history = path.join(root, 'data', 'scan-history.tsv');
  const found = (status, at) => {
    writeFileSync(history, ['A', 'B', 'C'].map((company) => ['https://x.example', '2026-12-20', 'x', 'Staff Engineer', company, status, 'Bengaluru'].join('\t')).join('\n'));
    utimesSync(history, at, at);
    return missedTitle({ title_filter: { positive: ['Backend', 'Software Engineer'] }, location_filter: { allow: ['Bengaluru'] } }, root, '2026-12-14')?.name ?? null;
  };
  assert.deepEqual([found('skipped_title', 1_000), found('skipped_other', 1_000), found('skipped_other', 2_000)], ['Staff Engineer', 'Staff Engineer', null]);
  assert.equal(found('skipped_location', 3_000), null, 'left out for its place, and not for its title');
});

test('a title that names no kind of work is offered to those it fits, and goes with the last kind of engineering', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'callback-general-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const folder of ['config', 'data']) mkdirSync(path.join(root, folder));
  writeFileSync(path.join(root, 'cv.md'), '# Asha Rao\n\n- Python services for a made-up bank');
  const portals = { title_filter: { positive: ['Backend', 'Software Engineer'] }, location_filter: { allow: ['India', 'Bengaluru'] } };
  const missed = (title, years) => {
    writeFileSync(path.join(root, 'config', 'profile.yml'), JSON.stringify({ candidate: { years_of_experience: years }, location: { country: 'India', city: 'Bengaluru' } }));
    writeFileSync(path.join(root, 'data', 'scan-history.tsv'), ['url\tfirst_seen\tportal\ttitle\tcompany\tstatus\tlocation', ...['A', 'B', 'C'].map((company) => ['https://x.example', '2026-12-20', 'x', title, company, 'skipped_title', 'Bengaluru'].join('\t'))].join('\n'));
    return missedTitle(portals, root, '2026-12-14')?.name ?? null;
  };
  assert.equal(missed('Staff Engineer, Payments', 6), 'Staff Engineer');
  assert.equal(missed('Staff Engineer, Payments', 0), null, 'not to someone new');
  assert.equal(missed('Technical Lead - Python', 0), 'Python', 'their CV names it');
  assert.equal(missed('Technical Lead - Kotlin', 0), null, 'and does not name this one');

  const source = 'title_filter:\n  positive: ["Backend", "Senior Engineer", "MTS"]\n  negative: []\n';
  const after = (roles) => readSearch(loadYaml(followRoles(source, ['Backend Engineer'], roles))).titles;
  assert.deepEqual(after(['Data Engineer', 'Platform Engineer']).filter((word) => /Senior|MTS/.test(word)), ['Senior Engineer', 'MTS']);
  assert.deepEqual(after(['Product Manager']), ['Product Manager', 'Product Owner']);
});

test('the other names of a title they typed are offered to a search from before I knew them, and come and go with the title', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'callback-called-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const folder of ['config', 'data']) mkdirSync(path.join(root, folder));
  const missed = (role, title) => {
    writeFileSync(path.join(root, 'config', 'profile.yml'), JSON.stringify({ candidate: { years_of_experience: 6 }, target_roles: { primary: [role] }, location: { country: 'India', city: 'Bengaluru' } }));
    writeFileSync(path.join(root, 'data', 'scan-history.tsv'), ['url\tfirst_seen\tportal\ttitle\tcompany\tstatus\tlocation', ...['A', 'B', 'C'].map((company) => ['https://x.example', '2026-12-20', 'x', title, company, 'skipped_title', 'Bengaluru'].join('\t'))].join('\n'));
    return missedTitle({ title_filter: { positive: [role] }, location_filter: { allow: ['Bengaluru'] } }, root, '2026-12-14')?.name ?? null;
  };
  assert.deepEqual([missed('Software Architect', 'Technical Architect'), missed('Systems Administrator', 'Linux System Administrator'), missed('Systems Administrator', 'School Administrator')], ['Technical Architect', 'Linux System Administrator', null]);

  const source = 'title_filter:\n  positive: ["Backend"]\n  negative: ["Junior"]\n';
  const both = followRoles(source, ['Backend Engineer'], ['Backend Engineer', 'Technical Lead']);
  assert.deepEqual(readSearch(loadYaml(both)).titles, ['Backend', 'Tech Lead', 'Technical Lead']);
  assert.deepEqual(readSearch(loadYaml(followRoles(both, ['Backend Engineer', 'Technical Lead'], ['Backend Engineer']))).titles, ['Backend']);
});

test('a language counts however a CV writes it, and C# and .NET are one job', () => {
  const first = readFileSync(new URL('../../templates/portals.example.yml', import.meta.url), 'utf8');
  const { want } = readForm({ name: 'Tara Quill', email: 'tara@example.com', country: 'India', cities: ['Pune'], tracks: ['backend'], years: 5 });
  const search = (cv) => keepKinds(buildPortals(first, normalizeAnswers({ ...answersFor(want), spend_tier: 'standard' })), cv);
  const cases = { 'JAVA, SQL': 'Senior Java Developer', 'python, sql': 'Python Developer', 'Javascript': 'JavaScript Developer', 'NodeJS': 'Node.js Developer', 'Node JS': 'Senior Node Developer', 'ReactJS': 'Développeur Python / React', 'React.js': 'ReactJS Developer', 'AngularJS': 'Angular Developer', 'GoLang': 'Golang Developer',
    'C#, SQL Server': 'Senior .NET Developer', 'ASP.NET Core': 'C# Developer', 'Dot Net': '.NET Engineer', 'Cobol, JCL': 'COBOL Developer', 'Spring Boot, Kafka': 'Senior Java Developer', 'Django REST': 'Python Developer', 'Laravel': 'PHP Developer', 'NestJS': 'Node.js Developer', 'SAP ABAP': 'SAP ABAP Developer', 'Apex, LWC': 'Salesforce Developer' };
  assert.deepEqual(Object.entries(cases).filter(([cv, title]) => !keeps(search(cv))(title)), []);
  const words = 'I go to work, react to incidents, take swift action and leave no rust. See example.net and index.php';
  assert.deepEqual(['Golang Developer', 'React Developer', 'Swift Developer', 'Rust Developer', '.NET Developer', 'PHP Developer', 'Senior Java Developer'].filter(keeps(search(words))), [], 'and a word is no language');
  assert.equal(keeps(search('ReactJS'))('Mechanical Engineer, Reactor Design'), false);

  const until19 = '    - "Junior"\n    - ".NET unless Python | C# | TypeScript"\n';
  const now = skipBesideTheirs(until19, 'C#');
  assert.equal(now, '    - "Junior"\n    - ".NET unless Python | C# | .NET | TypeScript"\n');
  assert.equal(skipBesideTheirs(now, 'C#'), now);
});

test('a language on the CV finds titles only for work that is posted by it', () => {
  const first = readFileSync(new URL('../../templates/portals.example.yml', import.meta.url), 'utf8');
  const shows = (track, cv) => {
    const { want } = readForm({ name: 'Tara Quill', email: 'tara@example.com', country: 'India', cities: ['Pune'], tracks: [track], years: 5 });
    return keeps(keepKinds(buildPortals(first, normalizeAnswers({ ...answersFor(want), spend_tier: 'standard' })), cv));
  };
  const tester = shows('testing', 'Playwright with TypeScript, Rest Assured with Java');
  assert.deepEqual(['Senior Java Developer', 'Spring Boot Developer', 'TypeScript Engineer'].filter(tester), []);
  const theirs = ['SDET - Java', 'Automation Testing - Java', 'Senior Java Automation Engineer', 'Senior Staff SQA Engineer', 'Member of Technical Staff 2 - Systems QA', 'MTS-Cloud Test', 'Staff Engineer - Performance Testing'];
  assert.deepEqual(theirs.filter((title) => !tester(title)), [], 'and a testing job is found by its own words');
  assert.deepEqual(['Senior Java Developer', 'Data Engineer - Python'].map(shows('data', 'Java, Python, SQL')), [false, true]);
  for (const track of ['ai', 'data']) assert.deepEqual(['Python Developer', 'Senior Python Engineer', 'Python Backend Engineer', 'Golang Developer', 'Senior Java Developer'].map(shows(track, 'Python, Go, Java')), [true, true, true, false, false], track);
  assert.deepEqual([shows('backend', 'Java')('Senior Java Developer'), shows('mobile', 'Kotlin, Java')('Kotlin Developer'), shows('embedded', 'C++')('C++ Developer'), shows('data', 'Scala')('Scala Developer')], [true, true, true, true]);
});

test('somebody who moves to leading engineers is not looked for as an engineer any more, and one who only leads gets no language', () => {
  const first = readFileSync(new URL('../../templates/portals.example.yml', import.meta.url), 'utf8');
  const somebody = { name: 'Tara Quill', email: 'tara@example.com', country: 'India', cities: ['Pune'] };
  const lead = answersFor(readForm({ ...somebody, titles: ['Software Engineering Manager'], years: 12 }).want).portals;
  const source = buildPortals(first, normalizeAnswers({ ...answersFor(readForm({ ...somebody, tracks: ['backend'], years: 12 }).want), spend_tier: 'standard' }));
  const { title_filter: filter } = loadYaml(followRoles(source, ['Backend Engineer', 'Software Engineer'], ['Engineering Manager']));
  const shows = buildTitleFilter(filter);
  assert.deepEqual(['Engineering Manager, Payments', 'Manager, Software Engineering', 'Senior Software Engineer', 'Senior Engineer', 'Product Manager'].map(shows), [true, true, false, false, false]);
  assert.ok(!lead.positive.some((word) => /^(?:Backend|Software Engineer|Senior Engineer)$/.test(word)));
  const only = buildPortals(first, normalizeAnswers({ ...answersFor(readForm({ ...somebody, tracks: ['leading'], years: 12 }).want), spend_tier: 'standard' }));
  assert.ok(!buildTitleFilter(loadYaml(keepKinds(only, 'Java, Python')).title_filter)('Senior Java Developer'));
});
