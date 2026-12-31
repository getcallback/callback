/** What they want on the You page, as the words the search uses. What they said there is looked for, and what they took away there is not, unless they added it to the search by hand. The places also go to their profile, for whoever reads the posts. */
import path from 'node:path';
import { areasOf } from '../engine/lib/location-normalize.mjs';
import { forEachScanHistoryLine, scanHistoryCell } from '../engine/lib/scan-history-columns.mjs';
import { loadYaml } from '../engine/lib/yaml-document.mjs';
import { knownCity, namesPlaceOutsideHome } from '../engine/providers/_country.mjs';
import { buildTitleFilter } from '../engine/title-keywords.mjs';
import { changeSearch, readSearch, shown } from '../web/src/lib/you/search.mjs';
import { generalTitles, inReach, isEarly, isNew, JUNIOR, localTitles, looser, newerTitles, otherTrades, tooHigh, tradeOf, TRACKS, withBoth } from '../web/src/lib/you/start.mjs';
import { citiesIn } from './employers.mjs';
import { readShared, readText } from './kits.mjs';
import { codesOf, experienceOf, readProfile, wherePerson } from './person.mjs';

/** What they look for now, as `bestEmployers` asks for it. @param {Record<string, any>} portals */
export function lookingFor(portals, root) {
  const { titles, places } = readSearch(portals);
  const [{ country, cities }, lands] = [wherePerson(root), [readProfile(root).location?.work_in ?? []].flat()];
  return { cities, country: lands.length && !lands.includes(country) ? lands[0] : country, remote: places.some((place) => /^(?:remote|worldwide|global|anywhere)$/i.test(place)), tracks: lookedFor(titles).map(({ id }) => id) };
}
/** The kinds of work these search words are for. A name that two kinds share counts for the one that has a name of its own there too. @param {string[]} titles */
function lookedFor(titles) {
  const theirs = (track) => track.titles.filter((word) => has(titles, word));
  const sure = TRACKS.filter((track) => theirs(track).some((word) => !TRACKS.some((other) => other !== track && has(other.titles, word))));
  return TRACKS.filter((track) => sure.includes(track) || theirs(track).some((word) => !sure.some((other) => has(other.titles, word))));
}

/** Fewer posts than this in two weeks are not worth one more word in the search. */
const OFTEN = 3;
/** The countries they would work in, for the titles in the languages there. @param {Record<string, any>} [location] as in their profile */
const landsOf = ({ country, work_in: more } = {}) => [country ?? [], more ?? []].flat();
/** The words for their own kinds of work that their search does not have. */
function notLookedFor(portals, root) {
  const { titles } = readSearch(portals);
  const [{ tracks }, profile] = [lookingFor(portals, root), readProfile(root)];
  const [mine, fits] = [TRACKS.filter(({ id }) => tracks.includes(id)), inReach(experienceOf(profile))];
  const missing = (words) => words.filter((word) => fits(word) && !has(titles, shown(word)));
  return {
    kinds: missing(mine.flatMap((track) => wordsOf(track, landsOf(profile.location)))), general: missing(generalTitles(mine, experienceOf(profile))), called: missing([profile.target_roles?.primary ?? []].flat().flatMap((role) => wordsFor(String(role)))), languages: missing(languageTitles(readText(path.join(root, 'cv.md')) ?? '', mine)),
    // What only a set-up of today asks for: both ends of the web are one job too, and first jobs have their own words in each language.
    together: missing([...withBoth(mine).filter((track) => !mine.includes(track)).flatMap((track) => wordsOf(track, landsOf(profile.location))), ...(!mine.length ? [] : isNew(experienceOf(profile)) ? localTitles([{ id: 'first' }], landsOf(profile.location)) : isEarly(experienceOf(profile)) ? JUNIOR : [])]),
    // Any other word that a search does not have, they may have taken out themselves.
    newer: newerTitles(mine, landsOf(profile.location)),
  };
}
/** The word to look for when no word of theirs finds this title: one for their own kinds of work, or else the title without its level and what stands behind it. Null when that is one word alone, because "Engineer" finds almost anything. */
export function wordFor(title, portals, root) {
  const { kinds, called, together, languages } = notLookedFor(portals, root);
  const finds = (word) => buildTitleFilter({ positive: [word] })(title);
  const [whole] = title.split(/\s*[,(|–—:]|\s-\s/);
  return [...kinds, ...called, ...together, ...languages].find((word) => !word.includes(' + ') && finds(word))
    ?? [noLevel(whole).replace(/\s+(?:I{1,3}|IV|V|\d)$/, ''), whole.trim()].find((words) => /\s/.test(words) && finds(words)) ?? null;
}
/** What a search from version 1.8 or before does not look for and one of today does. `such`: two of them, as an employer would write them. @returns {{ words: string[], such: string[] }} */
export function newNames(portals, root) {
  const { kinds, general, languages, together, newer } = notLookedFor(portals, root);
  const titles = [...together, ...kinds.filter((word) => newer.includes(word)), ...general];
  if (!titles.length) return { words: [], such: [] }; // a language alone is one they may have taken out
  const say = (words) => words.filter((word) => !word.includes(' + ')).map(shown).filter((word) => word.length > 3);
  return { words: [...new Set([...titles, ...languages])], such: [...new Set([say(titles)[0], say(languages)[0], ...say([...titles, ...languages])])].filter(Boolean).slice(0, 2) };
}
/** The words that a search skips from now on when these names came to it: a "Senior Engineer" can also be one of another trade. @param {string[]} names */
export function newSkips(portals, names, root) {
  const { tracks } = lookingFor(portals, root);
  const before = portals.title_filter?.negative ?? [];
  const general = names.some((name) => generalTitles(TRACKS, { years: null }).includes(name));
  return general ? otherTrades(TRACKS.filter(({ id }) => tracks.includes(id)), experienceOf(readProfile(root)), [...readSearch(portals).titles, ...names]).filter((word) => !has(before, word)) : [];
}
/** The words to skip that would hide a job of one of these names, such as "Junior". @param {string[]} names */
export const skippedOver = (portals, names) => (portals.title_filter?.negative ?? []).filter((word) => !names.every(buildTitleFilter({ negative: [word] })));
/** What my search passed over for its title or its place since that day, read once until the next search: the file holds every post I ever met. Read on an earlier day, it holds more. */
export const passedOver = (root, since) => readShared(path.join(root, 'data', 'scan-history.tsv'), (file) => {
  const posts = [];
  forEachScanHistoryLine(file, (line) => {
    const cell = (name) => scanHistoryCell(line, name);
    const why = cell('status');
    if (cell('first_seen') >= since && /^skipped_(?:title|location)$/.test(why)) posts.push({ why, day: cell('first_seen'), title: cell('title'), company: cell('company'), place: cell('location'), ...(why === 'skipped_location' && { url: cell('url'), workMode: cell('work_mode') }) });
  });
  return posts;
});
let counted = {}; // the last answer, for as long as it would be the same: Today asks at every look
/** The word for their own kind of work that their search does not have, and that most posts in their places had since that day. Counted from what my search passed over, each job once. `name` is how to say it. `not`: the ones they do not want. */
export function missedTitle(portals, root, since, not = []) {
  const { places } = readSearch(portals);
  const { newer, ...missing } = notLookedFor(portals, root);
  const words = Object.values(missing).flat().filter((word) => !not.includes(word));
  if (!words.length) return null;
  const [posts, negative] = [passedOver(root, since), portals.title_filter?.negative ?? []];
  const asked = JSON.stringify([words, places, negative, since]);
  if (counted.posts === posts && counted.asked === asked) return counted.answer;
  const passed = new Map(posts.filter(({ why, day, place: where }) => why === 'skipped_title' && day >= since && places.some((place) => says(where, place))).map(({ company, title }) => [lower(`${company} ${title}`), title]));
  const answer = words.map((word) => {
    const found = [...passed.values()].filter(buildTitleFilter({ positive: [word], negative })).sort((a, b) => a.length - b.length);
    return { word, name: word.includes(' + ') ? found[0] : shown(word), posts: found.length }; // "Ingenier + Datos" is no title, and "Ingeniera de Datos" is
  }).filter(({ posts: many }) => many >= OFTEN).sort((a, b) => b.posts - a.posts)[0] ?? null;
  counted = { posts, asked, answer };
  return answer;
}

/** Every word for a kind of work, also in the languages of these countries. @param {string[]} [lands] every language without it */
const wordsOf = (track, lands) => [...track.titles, ...localTitles([track], lands)];
const lower = (text) => text.toLowerCase();
const has = (list, entry) => { const word = lower(entry); return list.some((other) => lower(other) === word); };
const SHORT = [[/machine learning/i, 'ML'], [/site reliability engineer/i, 'SRE']];
const joined = (text) => lower(text).replace(/[\s-]/g, '');
/** Whether a search word finds a job title, written in full or short, and as one word or two: "Back End" finds "Backend Engineer". */
const finds = (word, title) => [title, SHORT.reduce((text, [long, short]) => text.replace(long, short), title)].some(buildTitleFilter({ positive: [word] }))
  || (joined(word).length > 5 && joined(title).includes(joined(word)));

/** A language or a framework their CV names is in many titles that name no kind of work: "Python Developer", "Technical Lead - Java". `word:` where another word holds it, as in "Zero Trust". */
const LANGUAGES = [['Python', 'Python', 'Django'], ['Java', 'word:Java', 'Spring Boot'], ['Go', 'Golang', 'word:Go Engineer', 'word:Go Developer'], ['Golang', 'Golang', 'word:Go Engineer', 'word:Go Developer'], ['TypeScript', 'TypeScript', 'JavaScript'], ['JavaScript'], ['Node.js', 'word:Node', 'NodeJS'], ['React', 'word:React', 'ReactJS', 'Next.js', 'NextJS'], ['Angular'], ['Vue', 'word:Vue', 'Vue.js'], ['C#', 'C#', '.NET', 'Dotnet'], ['C++'], ['.NET', 'C#', '.NET', 'Dotnet'], ['Rust', 'word:Rust'], ['Scala', 'word:Scala'], ['Kotlin'], ['Swift', 'Swift Developer', 'Swift Engineer'], ['Ruby', 'word:Ruby', 'word:Rails'], ['PHP', 'PHP', 'Laravel'], ['Elixir'], ['COBOL'], ['ABAP'], ['Apex', 'Salesforce + Developer', 'Salesforce + Engineer']];
/** Names that are also words count only as they are written: "Go", and not "go". A CV writes any other as it likes: "JAVA", "python", "Javascript". */
const A_WORD = /^(?:Go|React|Angular|Vue|Rust|Scala|Swift|Ruby|Apex)$/;
/** The same name written in another way. C# and .NET are one job. */
const ALSO_WRITTEN = { Python: 'django|fastapi|flask', Java: 'spring ?boot', PHP: 'laravel|symfony', 'Node.js': 'node ?js|nest\\.?js|express\\.?js', React: 'react[. ]?js', Angular: 'angular[. ]?js', Vue: 'vue[. ]?js', 'C#': '(?:asp)?\\.net|dot ?net', '.NET': 'asp\\.net|dot ?net|c#' };
const isOn = (cv, name, flags) => new RegExp(`(?<![\\p{L}\\p{N}.])(?:${name})(?![\\p{L}\\p{N}+#]|[- ]to[- ])`, flags).test(cv);
const languagesOn = (cv) => LANGUAGES.filter(([name]) => isOn(cv, name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), A_WORD.test(name) ? 'u' : 'iu') || (name in ALSO_WRITTEN && isOn(cv, ALSO_WRITTEN[name], 'iu')));
/** The kinds of work that are posted by a language too, and by which. All other work has a name of its own: a "Java Developer" is no tester, whatever a tester writes tests in. */
const POSTED_BY = { backend: /./, frontend: /./, fullstack: /./, mobile: /^(?:Kotlin|Swift)$/, embedded: /^C\+\+$/, ai: /^Python$/, data: /^(?:Scala|Python)$/ };
const languageTitles = (cv, tracks) => [...new Set(languagesOn(cv).filter(([name]) => tracks.some(({ id }) => POSTED_BY[id]?.test(name))).flatMap(([name, ...titles]) => (titles.length ? titles : [name])))];
/** The languages among the words that a search skips. A title that also names one of theirs is theirs: "Backend Engineer (Java / Python)". */
const NOT_ALONE = /^(?:\.NET|Java ?|iOS|Android|PHP|Ruby)$/;

/** Such a word as the search skips it for someone with this CV. */
function besideTheirs(cv) {
  const theirs = languagesOn(cv).map(([name]) => (/^(?:Go|Node\.js|Scala|Rust|Vue|Ruby|Java)$/.test(name) ? `word:${name.replace('.js', '')}` : name)).join(' | ');
  return (word) => (theirs && NOT_ALONE.test(word) ? `${word.replace('Java ', 'word:Java')} unless ${theirs}` : word);
}
/**
 * Versions before 1.9 skipped "Backend Engineer (Java / Python)" also for someone who writes Python. Only a line that stands as they wrote it is changed: any other is by hand.
 * shortcut: nothing remembers that this was done. A list with one "unless" is one I have been through, so what they put back there stays. Keep a mark if someone puts back every line.
 */
export function skipBesideTheirs(source, cv) {
  const [beside, theirList] = [besideTheirs(cv), /^(title_filter:.*\r?\n(?:(?:[ #].*)?\r?\n)*? {2}negative:.*\r?\n)((?:(?: {3,}.*| *#.*| *)\r?\n)+)/m];
  // Version 1.9 did not know that C# and .NET are one job.
  const net = source.replace(/^( {4}- "\.NET unless (?:[^"\n]*\| )?C#)(?=[ "])(?![^"\n]*\.NET)/m, '$1 | .NET');
  return net.replace(theirList, (all, head, list) => (/^ *- .* unless /m.test(list) ? all : head + list.replace(/^( {4}- )"([^"]+)"(?=\r?$)/gm, (line, dash, word) => (NOT_ALONE.test(word) ? `${dash}${JSON.stringify(beside(word))}` : line))));
}

/** What I skipped while they were new to the work is not skipped any more, or is skipped with the exceptions of today. Only a line as I wrote it changes. @param {string} source @param {{ years: number | null, doctorate?: number | null }} them */
export function noLongerNew(source, them) {
  const [now, first] = [tooHigh(them), (word) => word.split(' unless ')[0]];
  const gone = new Map(tooHigh({ years: 0 }).filter((word) => !now.includes(word)).map((word) => [`- ${JSON.stringify(word)}`, now.find((one) => first(one) === first(word))]));
  return source.split('\n').flatMap((line) => (!gone.has(line.trim()) ? [line] : gone.get(line.trim()) ? [line.replace(/- .*/, () => `- ${JSON.stringify(gone.get(line.trim()))}`)] : [])).join('\n');
}

/** The words of the first list that are kinds of engineering. All others are about who a job is for, and stay whatever a CV says. */
const A_KIND = /^(?:\.net|java ?|ios|android|php|ruby|embedded|firmware|fpga|asic|blockchain|web3|crypto|salesforce admin|sap ?|oracle ebs|mainframe|cobol|hvac|penetration test|.* engineer)$/i;
/** The first portals.yml skips "Ruby", "iOS" and other kinds of engineering. One their CV names is work they do, so it stays in: "Backend Engineer, Ruby". Where their work is posted by its language, one it names is looked for by its own name too. */
export function keepKinds(source, cv) {
  const text = `${cv.replace(/[^\p{L}\p{N}.+#]+/gu, ' ')} `;
  const doc = loadYaml(source);
  const out = doc.title_filter?.negative ?? [];
  const block = out.filter((word) => { const kind = tradeOf(word) ?? word.split(' unless ')[0]; return !A_KIND.test(kind) || buildTitleFilter({ negative: [kind] })(text); }).map(besideTheirs(cv));
  const { titles } = readSearch(doc);
  const more = languageTitles(cv, lookedFor(titles)).filter((word) => !has(titles, shown(word)));
  return block.join() !== out.join() || more.length ? changeSearch(source, { titles: [...titles, ...more], block }, { byHand: false }) : source;
}

/** Somebody who only leads engineers is not looking for a job as one: "Python Developer" is not theirs. */
const isHandsOn = ({ id }) => id !== 'leading';
/** The words I know that find this title. A "Software Engineering Manager" is found as one who leads, and never as a software engineer. */
function knownFor(role) {
  const [hands, leads] = [true, false].map((asked) => TRACKS.filter((track) => isHandsOn(track) === asked).flatMap(({ titles }) => titles).filter((word) => finds(word, role)));
  return leads.length ? { leads } : { hands };
}

/** "Backend Engineer" is also posted as "Back-end Developer". Work I have no list for is looked for by its own words. */
function wordsFor(role) {
  const known = /engineer|developer|scientist|manager/i.test(role) ? Object.values(knownFor(role)).flat() : [];
  return known.length ? known.filter((word) => !(word.includes(' + ') && known.includes(word.replaceAll(' + ', ' ')))) : looser(role); // "Software + Engineer" adds nothing to "Software Engineer"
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
  const [stays, goes] = [true, false].map((asked) => TRACKS.filter((track) => (kept.includes(track) || track.roles.some((role) => has(after, role))) === asked && (asked || track.roles.some((role) => has(before, role)))).flatMap((track) => wordsOf(track)));
  const over = goes.filter((word) => !stays.includes(word)); // two kinds of work share some names
  // "Senior Engineer" can be any engineer, so it goes only with the last kind of engineering.
  if (over.length && !after.some((role) => TRACKS.some((track) => isHandsOn(track) && has(track.roles, noLevel(role))) || knownFor(role).hands?.length)) over.push(...generalTitles(TRACKS, { years: null }));
  const gone = before.filter((role) => !has(after, role) && !kept.some(({ roles }) => has(roles, role)));
  const stay = readSearch(doc).titles.filter((word) => mine.includes(word) || after.some((role) => finds(word, role)) || !(over.some((other) => shown(other) === word) || gone.some((role) => finds(word, role) || finds(role, word) || looser(role).map(shown).includes(word))));
  // A title I know brings every word for its kind of work, as on the start page. The same title at another level is not a new one.
  const known = TRACKS.filter(({ roles }) => after.some((role) => has(roles, noLevel(role)) && !has(before.map(noLevel), noLevel(role)))).flatMap((track) => wordsOf(track, landsOf(location))).filter(inReach({ years: 0 })); // their years are not known here, and `newNames` offers the rest
  const more = [...known, ...after.filter((role) => ![...stay, ...known].some((word) => finds(word, role))).flatMap(wordsFor)];
  // A word the search leaves out would hide the very job they ask for: "Android" for an Android engineer, and "Firmware" for an embedded one.
  const out = doc.title_filter?.negative ?? [];
  const block = out.filter((word) => [...after, ...more].every(buildTitleFilter({ negative: [word] })));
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
const plain = (text) => String(text).toLowerCase().toUpperCase(); // both, so that every two letters the pattern takes for the same are the same
// Making a pattern takes most of a millisecond, and a sentence is asked about 250 countries, so most are ruled out without one.
const says = (text, place) => plain(text).includes(plain(place)) && new RegExp(`(?<!\\p{L})${place.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?!\\p{L})`, 'iu').test(text);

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
    while (!knownCity(rest) && NO_PLACE.test(rest)) rest = rest.replace(NO_PLACE, ''); // My Tho is a city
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

const anyOf = new Intl.ListFormat('en', { type: 'disjunction' });

/** Why a job is in a place they do not want, or null. With a doubt about their words or about the place it is null, and then only the marks speak. */
export function outOfPlace(root) {
  const { compensation, location } = readProfile(root);
  const { cities } = wherePerson(root);
  const words = String(compensation?.location_flexibility ?? '');
  const offices = words.replace(NO_OFFICE, ' ').replace(REMOTE_FROM, ' ');
  const remote = REMOTE.test(words) && !offices.split(ONLY_REMOTE).join('');
  const clear = cities.length > 0 && !ANY_PLACE.test(offices) && !placesIn(offices).some((place) => codesOf(place).size);
  const gone = clear ? [location?.taken_out ?? []].flat() : [];
  // Another city in reach of theirs is not out of place, and I know that only of the cities I know. A profile with cities and no words can mean where they live.
  const near = clear && words.trim() && !location?.willing_to_relocate ? cities.map(areasOf) : [];
  const far = new Map(); // thousands of jobs are in a few dozen cities
  const isFar = (city) => {
    if (!near.length) return false;
    if (!far.has(city)) { const there = areasOf(city); far.set(city, near.every((areas) => areas.size && areas.isDisjointFrom(there)) && there.size > 0); }
    return far.get(city);
  };
  return ({ city, read, title = '', listed_in: listed = '' }) => {
    const office = /^(?:hybrid|office)$/.test(read?.workplace) && read.office_days !== 0;
    if (office && remote) return `It is in ${city || 'an office'}, and you want only remote now.`;
    const isIn = (place) => says(city, place) || citiesIn(place).some((name) => citiesIn(city).includes(name));
    if (!city || cities.some(isIn)) return null;
    if (office && gone.some(isIn)) return `It is in ${city}, and you do not want to work there now.`;
    // A post that says nothing about working from home means the place it gives.
    return (office || (read?.workplace === 'unstated' && !REMOTE.test(`${title} ${listed}`))) && isFar(city) ? `It is in ${city}, and you asked for ${anyOf.format(cities)}.` : null;
  };
}
