/** What they want on the You page, as the words the search uses. What they said there is looked for, and what they took away there is not, unless they added it to the search by hand. The places also go to their profile, for whoever reads the posts. */
import path from 'node:path';
import { loadYaml } from '../engine/lib/yaml-document.mjs';
import { knownCity, namesPlaceOutsideHome } from '../engine/providers/_country.mjs';
import { buildTitleFilter } from '../engine/title-keywords.mjs';
import { changeSearch, readSearch } from '../web/src/lib/you/search.mjs';
import { localTitles, TRACKS } from '../web/src/lib/you/start.mjs';
import { citiesIn } from './employers.mjs';
import { readText } from './kits.mjs';
import { codesOf, readProfile, wherePerson } from './person.mjs';

/** What they look for now, as `bestEmployers` asks for it. @param {Record<string, any>} portals */
export function lookingFor(portals, root) {
  const { titles, places } = readSearch(portals);
  const [{ country, cities }, lands] = [wherePerson(root), [readProfile(root).location?.work_in ?? []].flat()];
  return { cities, country: lands.length && !lands.includes(country) ? lands[0] : country, remote: places.some((place) => /^(?:remote|worldwide|global|anywhere)$/i.test(place)), tracks: TRACKS.filter((track) => track.titles.some((word) => has(titles, word))).map(({ id }) => id) };
}

/** Fewer posts than this in two weeks are not worth one more word in the search. */
const OFTEN = 3;
/** The countries they would work in, for the titles in the languages there. @param {Record<string, any>} [location] as in their profile */
const landsOf = ({ country, work_in: more } = {}) => [country ?? [], more ?? []].flat();
/** The word for their own kind of work that their search does not have, and that most posts in their places had since that day. Counted from what my search passed over, each job once. `name` is how to say it. */
export function missedTitle(portals, root, since) {
  const { titles, places } = readSearch(portals);
  const mine = lookingFor(portals, root).tracks;
  const words = TRACKS.filter(({ id }) => mine.includes(id)).flatMap((track) => wordsOf(track, landsOf(readProfile(root).location))).filter((word) => !has(titles, word));
  const [head, ...rows] = words.length ? readText(path.join(root, 'data', 'scan-history.tsv')).split('\n').map((line) => line.split('\t')) : [[]];
  const [day, title, company, status, location] = ['first_seen', 'title', 'company', 'status', 'location'].map((name) => head.indexOf(name));
  const passed = new Map(rows.filter((row) => row[status] === 'skipped_title' && row[day] >= since && places.some((place) => says(row[location] ?? '', place))).map((row) => [lower(`${row[company]} ${row[title]}`), row[title]]));
  return words.map((word) => {
    const found = [...passed.values()].filter(buildTitleFilter({ positive: [word], negative: portals.title_filter?.negative ?? [] })).sort((a, b) => a.length - b.length);
    return { word, name: word.includes(' + ') ? found[0] : word, posts: found.length }; // "Ingenier + Datos" is no title, and "Ingeniera de Datos" is
  }).filter(({ posts }) => posts >= OFTEN).sort((a, b) => b.posts - a.posts)[0] ?? null;
}

/** Every word for a kind of work, also in the languages of these countries. @param {string[]} [lands] every language without it */
const wordsOf = (track, lands) => [...track.titles, ...localTitles([track], lands)];
const lower = (text) => text.toLowerCase();
const has = (list, entry) => list.some((other) => lower(other) === lower(entry));
const SHORT = [[/machine learning/i, 'ML'], [/site reliability engineer/i, 'SRE']];
const joined = (text) => lower(text).replace(/[\s-]/g, '');
/** Whether a search word finds a job title, written in full or short, and as one word or two: "Back End" finds "Backend Engineer". */
const finds = (word, title) => [title, SHORT.reduce((text, [long, short]) => text.replace(long, short), title)].some(buildTitleFilter({ positive: [word] }))
  || (joined(word).length > 5 && joined(title).includes(joined(word)));

const NOT_A_KIND = /junior|intern|praktik|student|studium|arbeit|premaster|ausbildung|thesis|care agent|betreuung/i;
/** The first portals.yml skips "Ruby", "iOS" and other kinds of engineering. One their CV names is work they do, so it stays in: "Backend Engineer, Ruby". */
export function keepKinds(source, cv) {
  const text = `${cv.replace(/[^\p{L}\p{N}.+#]+/gu, ' ')} `;
  const doc = loadYaml(source);
  const out = doc.title_filter?.negative ?? [];
  const block = out.filter((word) => NOT_A_KIND.test(word) || buildTitleFilter({ negative: [word] })(text));
  return block.length < out.length ? changeSearch(source, { titles: readSearch(doc).titles, block }, { byHand: false }) : source;
}

/** "Backend Engineer" is also posted as "Back-end Developer". Work I have no list for is looked for as they wrote it. */
function wordsFor(role) {
  const known = /engineer|developer|scientist/i.test(role) ? TRACKS.flatMap(({ titles }) => titles).filter((word) => finds(word, role)) : [];
  return known.length ? known : [role];
}

/** "Staff Backend Engineer" is backend work at a level, and one company posts it as Staff Software Engineer. So a title with a level keeps every word for its kind of work. */
const LEVEL = /\b(?:junior|jr|mid[- ]level|senior|sr|staff|principal|distinguished|lead)\b\.?\s*/gi;
const noLevel = (role) => role.replace(LEVEL, '').trim();
const atLevel = (roles) => TRACKS.filter((track) => roles.some((role) => !has(track.roles, role) && has(track.roles, noLevel(role))));

/**
 * portals.yml after they change the job titles they look for.
 * shortcut: a word I once suggested for work outside TRACKS stays when that work goes, unless it holds the title itself. Keep which title each word came from if that bothers anyone.
 * @param {string} source @param {string[]} before @param {string[]} after @param {Record<string, any>} [location] as in their profile
 */
export function followRoles(source, before, after, location) {
  const doc = loadYaml(source);
  const mine = doc.added_by_hand?.titles ?? [];
  const kept = atLevel(after);
  const over = TRACKS.filter((track) => track.roles.some((role) => has(before, role)) && !track.roles.some((role) => has(after, role)) && !kept.includes(track)).flatMap((track) => wordsOf(track));
  const gone = before.filter((role) => !has(after, role) && !kept.some(({ roles }) => has(roles, role)));
  const stay = readSearch(doc).titles.filter((word) => mine.includes(word) || after.some((role) => finds(word, role)) || !(over.includes(word) || gone.some((role) => finds(word, role) || finds(role, word))));
  // A title I know brings every word for its kind of work, as on the start page. The same title at another level is not a new one.
  const known = TRACKS.filter(({ roles }) => after.some((role) => has(roles, noLevel(role)) && !has(before.map(noLevel), noLevel(role)))).flatMap((track) => wordsOf(track, landsOf(location)));
  const more = [...known, ...after.filter((role) => ![...stay, ...known].some((word) => finds(word, role))).flatMap(wordsFor)];
  // A word the search leaves out would hide the very job they ask for: "Android" for an Android engineer.
  const out = doc.title_filter?.negative ?? [];
  const block = out.filter((word) => after.every(buildTitleFilter({ negative: [word] })));
  return changeSearch(source, { titles: [...new Set([...stay, ...more])], ...(block.length < out.length && { block }) }, { byHand: false });
}

const NOT = /\b(?:not|never|no|except|excluding|without|avoid)\b(?! more than)[^,.;]*/gi;
const REMOTE = /\bremote|\bwfh\b|\bfrom home\b/i;
const ANYWHERE = ['Worldwide', 'Global']; // how posts say it
const NAME = /\p{Lu}[\p{L}'-]*(?: (?:(?:de|da|do|del|la|am) )?\p{Lu}[\p{L}'-]*)*/gu;
// "PAN India" is all of India and no Panama, "EST" a clock and no Estonia, and "My" no Malaysia.
const NO_PLACE = /^(?:also|an?|any|anywhere|at|close|from|full|flexible|happy|home|hours?|hybrid|i|in|metros?|my|near|no|office|on|on-?site|only|open|or|pan|prefer\w*|remote\w*|the|tier|time|wfh|will\w*|within|work\w*|world|yes|e[sd]t|p[sd]t|c[es]t|ist|gmt|utc|(?:mon|tues|wednes|thurs|fri|satur|sun)days?)\b\s*/i;
const codes = Array.from({ length: 676 }, (_, i) => String.fromCharCode(65 + Math.floor(i / 26), 65 + (i % 26)));
const names = new Intl.DisplayNames('en', { type: 'region', fallback: 'none' });
const STATES = /\b(?:New (?:Jersey|Mexico)|Georgia)\b/gi; // in the US, and each reads like a country
const COUNTRIES = [...new Set(codes.map((code) => names.of(code)).filter((name) => name && name !== 'Georgia'))];
const says = (text, place) => new RegExp(`(?<!\\p{L})${place.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?!\\p{L})`, 'iu').test(text);

/** The well-known cities they typed without a capital letter: "berlin or remote". */
function smallLetters(text) {
  const words = text.match(/[\p{L}'-]+/gu) ?? [];
  const runs = words.flatMap((_, i) => [3, 2, 1].map((n) => words.slice(i, i + n).join(' ')));
  return runs.filter((run) => run === run.toLowerCase() && knownCity(run) && !citiesIn(run).length).map((run) => run.replace(/(?<!\p{L})\p{L}/gu, (letter) => letter.toUpperCase()));
}

/** The places a sentence of theirs names. It has no fixed shape, so this goes by capital letters, and by the cities and countries I know. */
function placesIn(text) {
  const countries = COUNTRIES.filter((country) => says(text.replace(STATES, ' '), country));
  const written = (text.match(NAME) ?? []).map((name) => {
    let rest = countries.reduce((words, country) => words.replace(country, ''), name).trim();
    while (NO_PLACE.test(rest)) rest = rest.replace(NO_PLACE, '');
    return rest;
  });
  return [...countries, ...citiesIn(text), ...written, ...smallLetters(text)].filter((name, i, all) => name.length > 1 && !has(all.slice(0, i), name));
}

/** What a change to where they will work says: the places named now, and whether one was named before and is not any more. @param {string} before @param {string} after */
function placeChange(before, after) {
  const [was, is] = [before, after].map((text) => text.replace(NOT, ' '));
  const named = placesIn(is);
  return { was, is, named, dropped: (place) => says(was, place) && !says(is, place) && !named.includes(place) };
}

/**
 * portals.yml after they change where they will work. A list left empty would let every place through, so then it stays as it was.
 * @param {string} source @param {string} before @param {string} after what they said, in their own words @param {string} [home] the country they live in
 */
export function followPlaces(source, before, after, home) {
  const doc = loadYaml(source);
  const mine = doc.added_by_hand?.places ?? [];
  const now = readSearch(doc).places;
  if (!now.length) return source; // the search takes any place
  const { was, is, named, dropped } = placeChange(before, after);
  // A post in their own country often names only a city, so the country goes only when they name another one.
  const gone = (place) => (place === home ? !says(is, home) && named.some((name) => COUNTRIES.includes(name))
    : ANYWHERE.includes(place) ? REMOTE.test(was) && !REMOTE.test(is) : dropped(place));
  const stay = now.filter((place) => mine.includes(place) || !gone(place));
  const more = [...named.filter((name) => !says(was, name)), ...(REMOTE.test(is) && !REMOTE.test(was) ? ANYWHERE : [])].filter((name) => !stay.some((place) => says(place, name)));
  const places = [...stay, ...more];
  return places.length ? changeSearch(source, { places }, { byHand: false }) : source;
}

/** Do I know where this place is? */
const isKnown = (place) => namesPlaceOutsideHome(place, new Set(['none']));
/** Is a place in the country they live in? One I do not know is not, unless they live there. @param {string} place @param {Record<string, any>} profile */
export function isAtHome(place, { candidate, location }) {
  const home = codesOf(String(location?.country ?? ''));
  return isKnown(place) ? !namesPlaceOutsideHome(place, home) : (home.has('IN') && citiesIn(place).length > 0) || says(String(candidate?.location ?? ''), place);
}
/** The country a place is in, or '' when I cannot tell. @param {string} place */
function landOf(place) {
  if (!isKnown(place)) return '';
  const lands = COUNTRIES.filter((land) => { const codes = codesOf(land); return codes.size && !namesPlaceOutsideHome(place, codes); });
  // The Caribbean Netherlands and the U.S. Virgin Islands have the code of the larger country beside their own.
  const plain = lands.filter((land) => !lands.some((other) => other !== land && codesOf(land).isSupersetOf(codesOf(other))));
  return plain.length === 1 ? plain[0] : '';
}

/**
 * The same change for `location` in their profile: `city` is the places they picked, which the posts are read by, and `work_in` the countries, for the titles there.
 * A city whose country I cannot tell is kept, and a country stays while such a city could be in it. `taken_out`: the places they picked before and do not name any more.
 * @param {string} before @param {string} after what they said, in their own words
 */
export function placesPicked(before, after, root) {
  const profile = readProfile(root);
  const { country, cities } = wherePerson(root);
  const { is, named, dropped } = placeChange(before, after);
  const same = (land) => (other) => [...codesOf(land)].some((code) => codesOf(other).has(code));
  const left = cities.filter((city) => !dropped(city));
  const more = named.filter((name) => says(is, name) && !same(country)(name) && !ANYWHERE.includes(name) && ![name, ...citiesIn(name)].some((city) => has(left, city)));
  const places = [...left, ...more];
  const lands = new Map(places.map((place) => [place, landOf(place)]));
  const unclear = places.some((place) => !lands.get(place) && !isAtHome(place, profile));
  const stay = [profile.location?.work_in ?? []].flat().filter((land) => unclear || [country, ...lands.values()].some(same(land)));
  const found = [...lands.values()].filter((land) => land && ![country, ...stay].some(same(land)));
  const earlier = [profile.location?.taken_out ?? []].flat();
  const taken_out = [...new Set([...earlier, ...cities.filter(dropped)])].filter((place) => !has(places, place));
  return { city: places.join(' and '), work_in: [...stay, ...new Set(found)], ...((earlier.length || taken_out.length) && { taken_out }) };
}

const NO_OFFICE = /\b(?:no|not|never|without)(?: (?:an|any|in|more|the))* (?:hybrid|offices?|on-?site)\b(?: (?:days?|jobs?|work))?(?: (?:any ?more|at all))?/gi;
const REMOTE_FROM = new RegExp(`\\b[Rr]emote(?:ly)?,? (?:from|in|within) (?:the )?${NAME.source}`, 'gu');
/** "Only remote" and nothing else: any other word, such as "prefer" or a city, leaves a doubt. */
const ONLY_REMOTE = /\b(?:from|fully|home|i|jobs?|just|now|on|only|please|remote(?:ly)?|want|wfh|work(?:ing)?)\b|[^\p{L}]/giu;
const ANY_PLACE = /\b(?:all|any\w*|every\w*|mov(?:e|ing)|open|relocat\w*|whole)\b/i;

/** Why a job is in a place they do not want any more, or null. With a doubt about their words or about the place it is null, and then only the marks speak. */
export function outOfPlace(root) {
  const { compensation, location } = readProfile(root);
  const { cities } = wherePerson(root);
  const words = String(compensation?.location_flexibility ?? '');
  const office = words.replace(NO_OFFICE, ' ').replace(REMOTE_FROM, ' ');
  const remote = REMOTE.test(words) && !office.split(ONLY_REMOTE).join('');
  const clear = cities.length > 0 && !ANY_PLACE.test(office) && !placesIn(office).some((place) => codesOf(place).size);
  const gone = clear ? [location?.taken_out ?? []].flat() : [];
  return ({ city, read }) => {
    if (!/^(?:hybrid|office)$/.test(read?.workplace) || read.office_days === 0) return null;
    if (remote) return `It is in ${city || 'an office'}, and you want only remote now.`;
    const isIn = (place) => says(city, place) || citiesIn(place).some((name) => citiesIn(city).includes(name));
    return city && gone.some(isIn) && !cities.some(isIn) ? `It is in ${city}, and you do not want to work there now.` : null;
  };
}
