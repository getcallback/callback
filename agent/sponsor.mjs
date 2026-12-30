/** Where they can work, and whether an employer could sponsor a work visa, from public lists that the engine reads on this computer. */
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { localToday } from '../engine/lib/local-today.mjs';
import { getCallbackRoot } from '../engine/path-resolver.mjs';
import { canonicalCountryName, hasWholeWord, homeCountryCodes, isPlaceIn } from '../engine/providers/_country.mjs';
import { locationNameVariants } from '../engine/providers/_location-names.mjs';
import { namesIn } from '../engine/lib/h1b/api.mjs';
import { permitSentence } from '../web/src/lib/applications.mjs';
import { isDay, RIGHTS, rightWords } from '../web/src/lib/you/start.mjs';
import { codesOf, history, profileSections, readProfile, wherePerson } from './person.mjs';
import { marketOf } from './market.mjs';
import { loadResearch } from './research.mjs';
import { dayWords, daysFrom, isDayOff, plus } from './timeline.mjs';
import { theirWords } from './told.mjs';

const run = promisify(execFile);
const CODE_ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const H1B = 'engine/lib/h1b';

/**
 * The countries the engine has a list for. A place counts when it names the country, or is only a
 * city everyone places there: a Manchester or a "London, ON" could be anywhere, so nothing is said about it.
 */
const COUNTRIES = {
  UK: { name: 'United Kingdom', where: 'the UK', place: /\b(?:UK|United Kingdom|Great Britain|(?<!New )England|Scotland|(?<!South )Wales|Northern Ireland)\b|^(?:Greater )?London$/ },
  US: { name: 'United States', where: 'the US', place: /\b(?:USA?|United States)\b|\bU\.S\.|^(?:San Francisco(?: Bay Area)?|New York(?: City)?|NYC|Seattle|Palo Alto|Mountain View|Menlo Park|Sunnyvale|Los Angeles|Chicago)(?:, [A-Z]{2})?$/ },
};
const WANTED = ['best', 'stretch', 'applied'];
export const countryOf = (place) => {
  const found = Object.values(COUNTRIES).filter((country) => country.place.test(place));
  return found.length === 1 ? found[0] : null;
};
const bareNames = new Map(); // thousands of jobs are in the same few countries
function bareCountry(name) {
  if (!bareNames.has(name)) { const bare = String(name ?? '').trim().replace(/^the /i, ''); bareNames.set(name, (canonicalCountryName(bare) || bare).toLowerCase()); }
  return bareNames.get(name);
}
/** "UAE" and "the United Arab Emirates" are one country, and so are "England" and "UK". */
export const sameCountry = (a, b) => bareCountry(a) === bareCountry(b) || (countryOf(a) !== null && countryOf(a) === countryOf(b));
/** The country at the end of the place they live in, by its usual name. Null when it names none for sure, as "Berlin", "Atlanta, GA" and "Tbilisi, Georgia" do not: the last can be a state. */
export function countryNamed(place) {
  const parts = String(place).split(/[,;/|()]|\s-\s/).map((part) => part.trim().replace(/^the /i, '')).filter(Boolean);
  const name = parts.at(-1) ?? '';
  if (/^georgia$/i.test(name)) return null;
  return (homeCountryCodes([name]).size ? canonicalCountryName(name).replace(/ SAR .*$/, '') : parts.length > 1 && countryOf(name)?.name) || null;
}
/** The country in a box that asks for nothing else, by its usual name, so that their pay and their permits go by it. Null when I know none by that name. */
export function countryTyped(said) {
  const listed = said.replace(/^(?:the )?republic of (?!the )/i, '').replace(/^saint\b/i, 'St.').replace(/ and (?:the )?/gi, ' & ').replace(/'/g, '\u2019'); // as the list of countries writes it
  return countryNamed(said) ?? (canonicalCountryName(said) || canonicalCountryName(listed) || countryOf(said)?.name || null);
}
const named = (list) => (Array.isArray(list) ? list.map((name) => String(name).trim()).filter(Boolean) : []);
const inWords = (name) => countryOf(name)?.where ?? (/^(?:United|Netherlands|Philippines|UAE|EU\b|European)/.test(name) ? `the ${name}` : name);

/** What they told me about working in each country, as `can` and `needs` of RIGHTS. Any country that is not here is not known. */
export function visaAnswers({ authorized_in: can, needs_visa_in: needs } = {}) {
  const [cans, needed] = [named(can), named(needs)];
  const has = (list, name) => list.some((other) => sameCountry(other, name));
  return [...cans, ...needed.filter((name) => !has(cans, name))].map((name) => ({ name, where: inWords(name), can: has(cans, name), needs: has(needed, name) })).sort((a, b) => a.where.localeCompare(b.where));
}

/** What changes in the profile once they live in another country, as [section, name, value]. What I had for the old one alone goes: the last day of a permit, my guess that they need none, and how hiring works there. */
export function movedTo({ location = {}, language = {} }, country) {
  const { permit_ends: ends, permit_guessed: guessed, authorized_in: cans } = location;
  return [
    ['location', 'country', country],
    ...(ends != null ? [['location', 'permit_ends', null]] : []),
    ...(guessed ? [['location', 'permit_guessed', false], ['location', 'authorized_in', named(cans).filter((name) => !sameCountry(name, location.country ?? ''))]] : []),
    ...(language.modes_dir && language.modes_dir === marketOf({ location }) ? [['language', 'modes_dir', 'modes']] : []),
  ];
}

/** The profile's fields after one answer. `right`: an id of RIGHTS. `needs_sponsorship` is the engine's own, for its scoring: true while any country needs a sponsor. `open_permit_in`: where the permit is their own, and still ends one day. Without a permit, the last day of one is gone too. `permit_guessed`: what is there for where they live came from me, until they answer. */
export function answerVisa({ authorized_in: cans, needs_visa_in: needed, open_permit_in: opened, country: home, permit_ends: ends, permit_guessed: guessed } = {}, country, right) {
  const { can, needs } = RIGHTS.find(({ id }) => id === right);
  const after = (list, on) => [...named(list).filter((name) => !sameCountry(name, country)), ...(on ? [country] : [])];
  const sponsored = after(needed, needs);
  return { authorized_in: after(cans, can), needs_visa_in: sponsored, needs_sponsorship: sponsored.length > 0, ...((opened || right === 'open') && { open_permit_in: after(opened, right === 'open') }), ...(ends && sameCountry(country, home ?? '') && /^(?:free|need)$/.test(right) && { permit_ends: '' }), ...(guessed && sameCountry(country, home ?? '') && { permit_guessed: false }) };
}

/**
 * On an H-1B, by USCIS: they may start once the new employer has properly filed its petition, and "employment is prohibited" in
 * the days after a job has ended.
 */
const US_TIED = 'In the United States that means no paid work for a new employer before it has filed its petition, not as a contractor either, and no paid work at all between a job that has ended and that filing. State it as a fact, never as something that "may" be so.';

/** What a study of a job, or of a message, may say about visas. */
export function workRights(location) {
  const all = visaAnswers(location);
  const list = (can, needs) => all.filter((row) => row.can === can && row.needs === needs).map((row) => row.name).join(', ') || 'none named';
  return `Countries where they can work for any employer: ${list(true, false)}. Countries where their permit goes with their employer, so a new one has to sponsor them, or get approval, before they can start: ${list(true, true)}. Countries where they said they need a permit: ${list(false, true)}. For any other country, or when a post does not name one, nobody knows: never say that they need a visa or that they do not.${all.some(({ name, can, needs }) => can && needs && countryOf(name) === COUNTRIES.US) ? ` ${US_TIED}` : ''}${named(location?.open_permit_in).length ? ` Their permit is their own in ${named(location.open_permit_in).join(', ')}, and permits end: never say that they will not need a sponsor there later.` : ''}${permitEnds(location) ? ` The last day of their permit where they live, as they gave it: ${dayWords(permitEnds(location))} ${permitEnds(location).slice(0, 4)}.` : ''}`;
}

/** Whether they may already do this job where it is. A country where a new employer would have to sponsor them is not one of those. A job that names no country is done from where they live. */
export function workAuth({ countries: named = [], permission = null } = {}, { country: home, authorized_in: allowed, needs_visa_in: sponsored = [] } = {}) {
  const among = (list, name) => (list ?? []).some((mine) => sameCountry(mine, name));
  const countries = named.length || !among(sponsored, home) ? named : [home];
  if (!allowed?.length && !countries.some((name) => among(sponsored, name))) return 'unstated';
  if (!countries.length || countries.some((name) => among(allowed, name) && !among(sponsored, name))) return 'not_needed';
  return { offered: 'sponsors', refused: 'no_sponsorship' }[permission] ?? 'unstated';
}

/**
 * About working where this job is: `line` for the CV, and `note` for the person alone. Both are null when the job is where they live
 * and the post says nothing of it, and when they told me nothing. Where they live, a post that offers visas asks nothing of somebody
 * who needs none, so only one that refuses them gets the line. A sponsor they need is never on the CV: when to say it is theirs.
 * @param {{ countries?: string[], permission?: string | null }} [where] of the study of the job
 */
export function permitWords({ countries = [], permission = null } = {}, location = {}, today = localToday()) {
  const home = String(location.country ?? '').trim();
  const atHome = (name) => Boolean(home) && sameCountry(name, home);
  const here = Boolean(home) && (!countries.length || countries.some(atHome));
  if (!permission && (here || !home)) return { line: null, note: null };
  const rows = visaAnswers(location).filter(({ name }) => (here ? atHome(name) : countries.some((one) => sameCountry(one, name))) && !(location.permit_guessed && atHome(name)));
  const [ends, needed] = [permitEnds(location), rows.filter(({ needs }) => needs)];
  const free = rows.filter(({ name, needs }) => !needs && !(ends && ends < today && atHome(name)));
  // A permit of their own ends one day, so the line claims no more than what it allows now.
  const own = free.some(({ name }) => (ends && atHome(name)) || named(location.open_permit_in).some((one) => sameCountry(one, name)));
  const places = listed(free.map(({ where }) => where));
  // The words employers use: GOV.UK says "right to work", and forms in the US ask who is "authorized to work" and who needs "sponsorship".
  const says = free.every(({ name }) => countryOf(name) === COUNTRIES.US) ? `Authorized to work in ${places}${own ? '' : ' without sponsorship'}` : `Right to work in ${places}`;
  return {
    line: free.length && !(here && permission === 'offered') ? `${says}${own ? ' for any employer' : ''}` : null,
    note: needed.length ? `${needed.map(rightWords).join(' ')} I leave that off your CV and out of your letter. You decide when to tell them.` : null,
  };
}

const MOVES = /([^.!?;"\n]{0,40})\b(?:move|moving|relocate|relocating) to ([^.!?;,"\n]{2,40})/gi;
/** One place for the top of a CV: of several cities the one that the post names, or else the country they are in. "Recife and Natal, Brazil" takes the room of a line and tells an employer elsewhere no more than "Brazil". @param {string} home @param {string[]} cities @param {string} quote the place in the words of the post */
function onePlace(home, cities, quote) {
  const [, head, last] = String(home ?? '').match(/^(.+),\s*([^,]+)$/s) ?? [null, String(home ?? ''), ''];
  const named = (city, text) => locationNameVariants(city).some((name) => hasWholeWord(text, name));
  // "Newcastle, Tyne and Wear" is one city, and "Trinidad and Tobago" one country.
  const several = (!last ? [] : /[;|]/.test(head) ? head.split(/\s*[;|]\s*/) : head.split(',')[0].split(/\s*(?:[/&]|\band\b|\bor\b)\s*/i)).filter(Boolean);
  const here = several.length > 1 ? several : cities.filter((city) => named(city, head));
  const there = here.find((city) => named(city, quote));
  return here.length < 2 ? home : !there && last.length > 2 && canonicalCountryName(last) ? last : [there ?? here[0], last].filter(Boolean).join(', '); // "CA" alone says less than one of its cities
}
/** To another place, and not "into a lead role", "between teams" or "data to the cloud". */
const WOULD_MOVE = /\b(?:open|willing|ready|happy|prepared) (?:to|for) (?:relocat\w*|mov(?:e|ing)(?=\s*(?:$|[,)&/|]|(?:for|abroad|anywhere|if|and|or)\b)))/i;
/** Whether their CV says that they would move for a job. A form answers "Yes" with it, so a sentence with a no in it never counts. */
export const wouldMove = (cv) => String(cv).split(/[.;!?\n]/).some((said) => WOULD_MOVE.test(said) && !/\b(?:not|never|no longer)\b|n['’]t\b/i.test(said));
/** Where they live, for the top of a CV, with where they said they will move when this job is there: the city that the post names, or else the country. A wish to move is not said, and neither is a move they also said no to. That they would move, when their CV said so, is said for a job in another of their cities. */
export function placeFor(place, where, root) {
  const moves = [...theirWords(`${history(root)}\n${profileSections(undefined, root)}`).replaceAll('\u2019', "'").matchAll(MOVES)];
  const willMove = (name) => {
    const said = moves.filter(([, , to]) => hasWholeWord(to, name)).map(([, before]) => before);
    return said.some((words) => /\b(?:I|we)(?:'ll|'m|'re| will| am| are)(?: \w+)? $/i.test(words)) && !said.some((words) => /\b(?:not|never|no longer)\b|n't\b/i.test(words));
  };
  const { country, cities } = wherePerson(root);
  const home = onePlace(place, cities, where?.quote ?? '');
  const there = cities.filter((city) => locationNameVariants(city).some((name) => hasWholeWord(where?.quote ?? '', name)));
  const to = there.find(willMove)
    ?? where?.countries?.find((land) => !sameCountry(land, country) && (willMove(land) || cities.some((city) => isPlaceIn(city, codesOf(land)) && willMove(city))));
  if (to) return hasWholeWord(home, to) ? home : `${home} (moving to ${to})`;
  return there.length && !there.some((city) => locationNameVariants(city).some((name) => hasWholeWord(home, name))) && readProfile(root).location?.willing_to_relocate === true ? `${home} (open to relocate)` : home;
}

/** "As soon as I have the job and the visa": a permit that somebody waits for. */
const WAITS_FOR_IT = String.raw`\bI(?:'ll| will| would)? (?:have|get|got|hold|receive|wait for) (?:(?:the|a|an|my) )?(?:\w+ and (?:the |a |an |my )?)?(?:work |residence )?(?:visa|permit)\b(?! (?:card|payment))`;
/** Words about a permit or a sponsor of their own. "Our sponsors use my dashboard" and a payment with Visa are not about them. */
const ABOUT_PERMIT = new RegExp(String.raw`${WAITS_FOR_IT}|\b(?:(?:need|require|without|seek)\w*(?: \w+){0,2} (?:sponsor\w*|visas?)|visa (?:sponsor\w*|support|transfer|status)|sponsor(?:s|ing)? (?:me|my|(?:an? |the )?(?:\w+ )?(?:visa|permit))|sponsorship (?:is|would|will|for)|my (?:\w+ ){0,2}(?:visa|permit)|work(?:ing)? (?:visa|permit|authori[sz]ation)s?|residence permit|right to work|I(?: am|'m)(?: \w+){0,2} (?:authori[sz]ed|allowed|permitted|eligible|entitled) to work in|may work in|for any employer|blue card|blaue karte|(?:arbeits|aufenthalts|niederlassungs)erlaubnis|aufenthaltstitel|(?:arbeits)?visum|ich darf (?:\S+ ){1,10}arbeiten|berechtigt, (?:\S+ ){1,10}zu arbeiten|h-?1b|I(?: am|'m) an? (?:[\w-]+ ){0,2}(?:citizen|permanent resident))\b`, 'i');
/** What a text says about a permit or a sponsor of theirs, or null. */
export const permitTold = (text) => String(text).replaceAll('\u2019', "'").match(ABOUT_PERMIT)?.[0] ?? null;
/** Whether they ask for words about their permit on the page. "Leave the visa out" does not, and neither does an answer that only speaks of one. */
export const wantsPermit = (asked) => String(asked ?? '').replaceAll('\u2019', "'").split(/(?<=[.!?;])\s+|\n/).some((one) => (permitTold(one) || /\b(?:visa|permit)\b/i.test(one)) && /\b(?:say|add|put|mention|write|show|state|tell|include)\b/i.test(one)
  && !/\b(?:do not|don['’]t|never|not to) (?:say|add|put|mention|write|show|state|tell|include)\b|\b(?:remove|delete|without)\b|\b(?:leave|take|keep)\b.*\b(?:out|off|away)\b/i.test(one));

/** Their own permit, whatever the sentence opens with. */
const THEIR_PERMIT = new RegExp(String.raw`${WAITS_FOR_IT}|\bmy (?:[\w-]+ ){0,2}(?:visa|permit|h-?1b|opt|(?:green|blue) card)\b(?!-)|\b(?:sponsor(?:s|ing)?|fil(?:es?|ing) for) me\b`, 'i');
const ASKS_FOR_IT = /^\W*(?:(?:I|will|and|but) )*(?:needs?|needed|requires?|required|requiring|seeking|looking)\b/i;
/** What a CV says of a permit in few words, and a letter in whole sentences. */
const PERMIT_LINE = /\b(?:(?:authori[sz]ed|allowed|permitted|eligible|entitled) to work in|permanent resident|green card|(?:on|stem) opt\b(?!-)|visa holder)\b/i;
const OPENS_WITH_WORK = /^\W*(?:I(?: have| am|'ve|'m)? )?(?!(?:wait|hold|sponsor|authori[sz]|allow|permitt|entitl|grant|bas|locat|interest)(?:ed|ing)\b)(?:\w{3,}(?:ed|ing)|built|led|cut|ran|made|wrote|grew|won|took|brought|taught|kept|set|gave|sent|own|lead|run|build|maintain|manage|write|design|develop|handle|support|help|review|responsible for|in charge of)\b/i;
const MADE_FOR_PERMITS = /\b(?:visa|permit|sponsorship|authori[sz]ation|h-?1b|card)s?(?: \w+){0,2} (?:portal|app|system|checker|\w*bot|tool|service|page|platform|pipeline|api|tracker|builder|website|dashboard|model|software|database|form|step|team|case|application|petition|request)s?\b/i;
/** The sentence of a CV line that is about their own permit or sponsor, or null. "Built the visa sponsorship portal" is work, and stays. */
export const ownPermit = (line) => String(line ?? '').replaceAll('**', '').replaceAll('\u2019', "'").split(/(?<=[.!?;])\s+/).find((sentence) => THEIR_PERMIT.test(sentence)
  || ((PERMIT_LINE.test(sentence) || !/^(?:sponsorship for)?$/i.test(permitTold(sentence) ?? '')) && (ASKS_FOR_IT.test(sentence) || (!OPENS_WITH_WORK.test(sentence) && !MADE_FOR_PERMITS.test(sentence))))) ?? null;

/** The letter says the line of the CV once, at its end. `was`: the line it said before their answer changed. What they or the writer say about it in other words stays. */
export function letterWithPermit(letter, line, was = null) {
  // A German letter from before this version says it in English.
  if (was) return [permitSentence(was, letter), permitSentence(was)].reduce((text, said) => text.replace(said, line ? permitSentence(line, letter) : ''), letter).trim();
  return !line || permitTold(letter) ? letter : `${letter.trim()}\n\n${permitSentence(line, letter)}`;
}

const LAWYER = 'an immigration lawyer';
/** The US Department of Labor has seven working days for the form that comes before the petition for an H-1B. */
const LABOR_DAYS = 7;
/** Half a year ahead it starts to matter on Today. Before that it stays on the You page. */
const SHOWN_FROM = 183;
/** Counted as the offices of the United States work, holidays left out. */
function workingDaysBefore(day, count) {
  let at = day;
  for (let left = count; left > 0;) { at = plus(at, -1); if (!isDayOff(at, ['United States'])) left -= 1; }
  return at;
}

/** The last day of their permit, or null. A profile can be written by hand, and "11 Feb 2027" is no day I can count from. */
export const permitEnds = (location) => (isDay(String(location?.permit_ends)) ? String(location.permit_ends) : null);

/** Where they live, when they have a permit there or need one. */
export function permitAtHome(location = {}) {
  const home = visaAnswers(location).find(({ name }) => sameCountry(name, location.country ?? ''));
  return home && (home.needs || named(location.open_permit_in).some((name) => sameCountry(name, home.name))) ? home : null;
}
/** The same, while they have not said whether it ends on a set day. "" is their answer that it does not. */
export const permitToAsk = (location) => (permitEnds(location) || location?.permit_ends === '' ? null : permitAtHome(location));

/**
 * The last day of their permit where they live, for the few who gave me one, and what it asks of them. Only for the US do I know
 * how long a step before the filing takes, so only there do I name the last day an offer can still help, `offer`. `company`: where they have signed.
 */
export function permitDay(location, { today = localToday(), company = null } = {}) {
  const on = permitEnds(location);
  if (!on) return null;
  const row = visaAnswers(location).find(({ name }) => sameCountry(name, location.country ?? '')) ?? { where: inWords(location.country), needs: false };
  const left = daysFrom(today, on);
  const ask = `Ask ${LAWYER} or the office that gives the permit`;
  if (left < 0) return { on, title: `The last day you gave me for your permit in ${row.where}, ${dayWords(on)}, has passed.`, why: `${company && row.needs ? `If ${company} has filed for you, your new papers name another day. Tell me that one.` : 'If you have a new one, tell me the day.'} If not, talk to ${LAWYER} now.` };
  if (left > SHOWN_FROM) return null;
  const title = `The last day you gave me for your permit in ${row.where} is ${left > 1 ? `${dayWords(on)}, ${left} days from now` : left ? 'tomorrow' : 'today'}.`;
  const offer = workingDaysBefore(on, LABOR_DAYS);
  const why = company ? `${row.needs ? `Ask ${company} which day it files for you.` : `Tell ${company} about it.`} ${ask} what has to happen by then.`
    : !row.needs ? `${ask} what has to happen by then.`
    : countryOf(row.name) !== COUNTRIES.US ? `A new job there may need a new permit before that, and I do not know how long one takes. Ask each employer before the first interview. ${ask} what has to happen by then.`
    : `A new employer has to file for you by the last day of your permit. For an H-1B it first waits up to seven working days for the US Department of Labor, so ${offer < today ? 'a new offer now is likely to come too late' : `an offer after ${dayWords(offer)} is likely to come too late, and one or two weeks earlier is safer`}. ${LAWYER[0].toUpperCase()}${LAWYER.slice(1)} can tell you what else you can do.`;
  return { on, title, why, offer: !company && row.needs && countryOf(row.name) === COUNTRIES.US ? offer : null };
}

/** One for each working day, and at most the three I prepare each morning. No study gives a number. */
const [LEAST_A_WEEK, MOST_A_WEEK] = [5, 15];
/**
 * How many applications a week leave time for interviews before `offer`, the last day an offer can still help. Nobody knows how fast an employer is, so
 * the rule is plain and the words give it: the good jobs go out in the first half of the days. `aim`: what to do. `why`: how I count. `behind`: whether they sent fewer. Null with under two weeks left, when no number is honest.
 * @param {{ today: string, good: number, sent: number }} now `good`: the jobs that wait for them there. `sent`: their applications of the last seven days
 */
export function permitPace(offer, { today, good, sent }) {
  const left = offer ? daysFrom(today, offer) : 0;
  if (left < 14 || !good) return null;
  const half = Math.floor(left / 2);
  const [until, needed] = [dayWords(plus(today, half)), Math.ceil((good + sent) / (half / 7))];
  const jobs = `the ${good === 1 ? 'good job' : `${good} good jobs`} on your list`;
  const rest = `leaves half of the time until ${dayWords(offer)} for answers and interviews. This is my own way to count: I do not know how fast an employer answers. At companies that use one hiring system, about 3 in 100 people who applied by themselves got an interview, so ask somebody you know there first.`;
  if (good + sent < LEAST_A_WEEK) return { behind: true, aim: `Send ${jobs} in the next seven days.`, why: `That is few, so add a place or a kind of work under You, and I have more to look at. What you send by ${until} ${rest}` };
  const aim = Math.min(MOST_A_WEEK, Math.max(LEAST_A_WEEK, needed));
  return { behind: sent < aim, aim: `Aim for ${aim} applications a week until ${until}.`, why: `${sent ? `You sent ${sent} in the last seven days. ` : ''}${needed > MOST_A_WEEK ? `Take the best of ${jobs} first. This` : `That covers ${jobs}, and`} ${rest}` };
}

/** Where they live is the US, and their permit there goes with their employer. */
const tiedInUs = (location) => countryOf(location?.country) === COUNTRIES.US && visaAnswers(location).some(({ name, needs }) => needs && countryOf(name) === COUNTRIES.US);
/** What a petition costs, and that somebody pays it back. What the visa of a family costs is another matter. */
const PETITION = /\b(?:H-?1B|petition|visa|immigration)\b/i;
const PAID_BACK = /\b(?:re-?pay\w*|reimburs\w*|(?:pay|paid) back|refund\w*|deduct\w*|recoup\w*|recover\w*)\b/i;
const FAMILY = /\b(?:H-?4|dependents?|famil(?:y|ies)|spouse)\b/i;
/** Read on 28 December 2026. The second is Fact Sheet 62H. Its rule is 20 CFR 655.731(c)(9)(iii)(C) and (c)(10), which allows a fair sum for leaving early, by the law of each state, and never the costs of the petition. */
const PORTING = { name: 'USCIS, changing employers on an H-1B', url: 'https://www.uscis.gov/working-in-the-united-states/h-1b-specialty-occupations' };
const NEVER_PAYS = { name: 'US Department of Labor, what an H-1B worker never pays', url: 'https://www.dol.gov/agencies/whd/fact-sheets/62h-h1b-pay-deductions' };

/**
 * What a permit in the US asks of an offer there, for the page: whether the first day leaves time to file, and a clause that takes the costs of it back. Nothing for anybody else.
 * @param {{ clauses?: { quote: string }[], package?: { start_on: string | null, place?: { says: string } | null, check?: { days: number } | null } | null }} offer
 * @returns {{ what: string, why: string, link: { name: string, url: string } }[]}
 */
export function offerVisa(location, { clauses = [], package: parts }, today = localToday()) {
  const place = countryNamed(parts?.place?.says ?? '');
  if (!tiedInUs(location) || (place && !sameCountry(place, COUNTRIES.US.name))) return [];
  const [start, ends, check] = [parts?.start_on, permitEnds(location), parts?.check?.days ?? 0];
  const by = [start, ends].filter(Boolean).sort()[0];
  const sign = by && workingDaysBefore(by, LABOR_DAYS + check);
  const late = sign < today;
  return [
    by && { what: !late ? 'They have to file for you before the first day' : by === start ? 'The first day does not leave time to file for you' : 'Your permit leaves little time to file for you', link: PORTING,
      why: `For an H-1B, you may start only once they have filed their petition${ends ? `, and they have to file by the last day of your permit, ${dayWords(ends)}` : ''}. ${check ? `Their check can take ${check} working days, and then the` : 'The'} US Department of Labor has up to ${LABOR_DAYS} working days for a form that comes first. ${late ? `Counted back from ${dayWords(by)}, that is likely too late already.` : `Counted back from ${dayWords(by)}, you both sign by ${dayWords(sign)} at the latest, with the public holidays of the US left out.`} Ask them for the day they file${start ? ', and for a start after it' : ''}. ${LAWYER[0].toUpperCase()}${LAWYER.slice(1)} can check these days.` },
    clauses.some(({ quote }) => PETITION.test(quote) && PAID_BACK.test(quote) && !FAMILY.test(quote)) && { what: 'They want the costs of your visa back', link: NEVER_PAYS,
      why: `The US Department of Labor says that an H-1B worker can never be required to pay for the petition, its lawyer included. So ask them to take this out, and let ${LAWYER} read it before you send your reply. A sum for leaving early is another matter, and state law decides on it.` },
  ].filter(Boolean);
}

/** The same for the reply to that offer, which is written before the page counts the days. '' for anybody else. `text`: the offer and what they wrote before. */
export const askAboutFiling = (location, text) => [
  tiedInUs(location) && 'They may start only once this company has filed its petition for them. Before that the US Department of Labor has up to seven working days, and a check that the offer names comes on top. When the offer names no day for the filing and it or their messages speak of a visa, the reply asks for that day in writing, and for a start after it when the days are few. When neither speaks of a visa, `questions_for_them` asks instead.',
  tiedInUs(location) && /\bH-?1B\b/i.test(text) && 'What the petition for an H-1B costs, its lawyer included, is the company\u2019s to pay. When the offer wants any of it back, the reply asks to take that out, whoever ends the job, and never offers to pay it in some case. `lawyer_questions` asks about it.',
  tiedInUs(location) && 'The page counts these days and names those costs itself, so leave both out of `settle`.',
].filter(Boolean).join(' ');

/** How long they may stay once a job there has ended, where the page of the office says it. Each was read on 28 December 2026. `days`: the most it can be, where there is one number for everybody. */
const AFTER_A_JOB = {
  'united states': { days: 60, why: 'After a job on an E, H-1B, H-1B1, L-1, O-1 or TN permit ends, the United States gives you up to 60 days, usually counted from the last day you were paid for, and fewer when your papers end sooner. So give me the earlier of the two days.', link: 'Read it at USCIS', href: 'https://www.uscis.gov/working-in-the-united-states/information-for-employers-and-employees/options-for-nonimmigrant-workers-following-termination-of-employment' },
  netherlands: { days: 184, why: 'After a job ends, a highly skilled migrant or an EU Blue Card holder has up to three months to find a new one, counted from the day the contract ends, or up to six after two years with this permit. It is never longer than the permit itself, so give me the earlier of the two days.', link: 'Read it at the IND', href: 'https://ind.nl/en/residence-permits/work/highly-skilled-migrant' },
  ireland: { days: 184, why: 'After you are made redundant, you have up to six months to find a new job, when you tell the Department within four weeks. If your papers end sooner, give me that day.', link: 'Read it at the Department', href: 'https://enterprise.gov.ie/en/what-we-do/workplace-and-skills/employment-permits/redundancy/' },
  // The permit is their own there, and the end of the job shortens it all the same. `tell`: what the law asks of them then. Read on 29 December 2026.
  germany: { own: true, why: 'After a job ends, the office can shorten your permit. When you or your employer told it, at least six months have to stay from the end of the job, but never more than the permit had. Give me the day in your papers, or the one the office wrote to you.', link: 'Read section 18', href: 'https://www.gesetze-im-internet.de/aufenthg_2004/__18.html',
    tell: { what: 'Does the immigration office know that your job has ended?', why: 'With a permit for work, the law gives you two weeks to tell it, from the day you know. The office can then shorten your permit, but at least six months stay from the end of the job, or what was left when that is less.', link: 'Read section 82', href: 'https://www.gesetze-im-internet.de/aufenthg_2004/__82.html' } },
};
/** For somebody whose job has ended and whose permit went with it. Null where I have read no rule. */
export function afterAJob({ name, needs }) {
  const rule = AFTER_A_JOB[bareCountry(countryOf(name)?.name ?? name)];
  return rule && (needs || rule.own) ? rule : null;
}

/** Their job ended in this month, "2027-07", and the last day they gave me is from before that, or later than the rule allows. The country and its rule, or null. */
export function endsSooner(location, month, today = localToday()) {
  const [on, home] = [permitEnds(location), visaAnswers(location).find(({ name }) => sameCountry(name, location.country ?? ''))];
  const rule = on && month && home ? afterAJob(home) : null;
  if (!rule?.days) return null;
  const [first, last] = [`${month}-01`, plus(`${month}-01`, 30 + rule.days)]; // the CV names no day, so I count from the end of the month
  return first <= today && today <= last && (on < first || on > last) ? { ...rule, name: home.name, where: home.where, on } : null;
}

/** They say they will file only after that last day. In words for the person, or null. */
export const filesLate = (by, ends) => (by && ends && by > ends ? `They plan to file for your permit by ${dayWords(by)}, and its last day is ${dayWords(ends)}. That is ${daysFrom(ends, by)} ${daysFrom(ends, by) === 1 ? 'day' : 'days'} too late, so ask if they can file before it.` : null);

const placesOf = ({ cities, city, place }) => (cities?.length ? cities : [city ?? place]);
/** What a text says about a country, kept because thousands of jobs are in the same few places. */
const told = new Map();
function saysIn(text, name) {
  const key = `${name}|${text}`;
  if (!told.has(key)) {
    const [here, codes] = [countryOf(text), codesOf(name)];
    told.set(key, here ? sameCountry(here.name, name) : codes.size ? isPlaceIn(text, codes) : locationNameVariants(name).some((word) => hasWholeWord(text, word)) || null);
  }
  return told.get(key);
}
/** Is this place of a job in the country? Its listing (`listed_in`) and my study of it (`countries`) can say what a city alone does not. `false` when any of them names another country, `null` when none names one. */
function inCountry({ listed_in: listing = '', countries = [] }, place, name) {
  const city = saysIn(place, name);
  const listed = listing.split(/[;|/·]|\sor\s/i).find((part) => hasWholeWord(part, place));
  // A listing that leaves this place out only counts when the place itself does not say.
  const said = [city, listed ? saysIn(listed, name) : city ?? saysIn(listing, name), countries.length ? countries.every((country) => sameCountry(country, name)) : null];
  return said.includes(false) ? false : said.includes(true) || null;
}
/** Someone who lives in the country a job is in, or does it remotely, works under the rules of the country they live in. */
const fromHome = ({ read, ...job }, home) => home && (read?.workplace === 'remote' ? read.open_to_them !== 'no'
  : read?.open_to_them === 'yes' && (job.countries?.some((name) => sameCountry(name, home)) || placesOf(job).some((place) => inCountry(job, place, home) !== false)));
/** Is the work in this country? A job with two cities may never take them to the second. */
const isIn = (job, name, home, there) => (fromHome(job, home) ? sameCountry(name, home) : job.read?.workplace !== 'remote' && placesOf(job).every((place) => !/remote/i.test(place) && there(place)));

/** The country this job is in when its employer would have to sponsor them there, or null. `country` is null where there is no public list to look in. */
export function visaNeeded(job, location) {
  const row = visaAnswers(location).find(({ name, needs }) => needs && isIn(job, name, location.country, (place) => inCountry(job, place, name)));
  return row ? { country: Object.keys(COUNTRIES).find((code) => COUNTRIES[code] === countryOf(row.name)) ?? null, name: row.name, where: row.where, can: row.can } : null;
}

/** The country a job here would have them work in, when they have not said they can work there, or null. `can` and `needs` are false until they say so. */
export function visaFor(jobs, location) {
  const said = visaAnswers(location);
  for (const [code, country] of Object.entries(COUNTRIES)) {
    const answer = said.find(({ name }) => countryOf(name) === country);
    if (answer && !answer.needs) continue;
    if (jobs.some((job) => WANTED.includes(job.view) && isIn(job, country.name, location?.country, (place) => countryOf(place) === country))) return { country: code, name: country.name, where: country.where, can: Boolean(answer?.can), needs: Boolean(answer) };
  }
  return null;
}

/** A list has legal names, so a missing name proves nothing, and being on it promises nothing. Every sentence says so. */
const ASK = 'Ask the recruiter before the first interview.';
const SAME = 'Check that this is the company that would hire you.';
const listed = (names) => new Intl.ListFormat('en', { type: 'conjunction' }).format(names);
/** The name without "Ltd" and the like, which people leave out. */
const bare = (name) => name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim().replace(/(?: (?:ltd|limited|plc|llp|llc|inc|incorporated|corp|corporation|co|pbc|uk|usa?))+$/, '').replaceAll(' ', '');
/** "Faculty" also fits Faculty Services Limited, which is another company. Only the same words are certain. */
const same = (name, query) => namesIn(name).some((part) => bare(part) === bare(query));
export function ukWords({ query, verdict, skilledWorker, organisations, candidates = [] }) {
  if (verdict === 'licensed') {
    const { name } = organisations[0];
    const sure = same(name, query);
    // Each route has its own rating, and only the one for a Skilled Worker counts here.
    const ratings = organisations[0].rows.filter(({ route }) => route === 'Skilled Worker').map(({ rating }) => rating);
    if (ratings.includes('B') && !ratings.includes('A')) return { good: false, sure, says: `${name} has a B rating on the government’s list, so it cannot sponsor anyone new for a Skilled Worker visa until it has its A rating back.`, next: `${sure ? '' : `${SAME} `}${ASK}` };
    if (skilledWorker) return { good: sure, sure, says: `${name} is on the government’s list of employers that may sponsor a Skilled Worker visa.`, next: `${sure ? 'That does not mean it will for this job.' : SAME} ${ASK}` };
    return { good: false, sure, says: `${name} may sponsor some visas, but not the Skilled Worker visa most engineering jobs need.`, next: `${sure ? '' : `${SAME} `}${ASK}` };
  }
  const names = [...new Set((organisations.length ? organisations : candidates).map(({ name }) => name))];
  if (verdict === 'ambiguous') return { good: false, sure: false, says: `The government’s list has ${names.length ? `${names.length === 1 ? 'a name' : 'names'} like ${query}: ${listed(names.slice(0, 3))}${names.length > 3 ? ', among others' : ''}` : `names like ${query}`}. I cannot tell if ${names.length === 1 ? 'it' : 'any'} is the same company.`, next: 'Ask the recruiter for the legal name of the company that would hire you.' };
  return { good: false, sure: false, says: `I did not find the name ${query} on the government’s list of employers that may sponsor a visa. The list has legal names, so it may be there under another one.`, next: ASK };
}
/** A labor condition application is a step before the petition for a visa, and no visa. The same form serves H-1B1 and E-3. */
const LCA = 'An employer files one before it can ask for an H-1B visa.';
export function usWords({ found, displayName, friendlinessTier, totals }, query) {
  if (!found || !totals.n_lca) return { good: false, sure: false, says: `I found no labor condition applications under the name ${query}. It may file under another name, or be too young to have any.`, next: `${LCA} ${ASK}` };
  const sure = same(displayName, query);
  const years = totals.first_year === totals.last_year ? `in ${totals.last_year}` : `between ${totals.first_year} and ${totals.last_year}`;
  const says = `${displayName} filed ${totals.n_lca.toLocaleString('en-US')} labor condition ${totals.n_lca === 1 ? 'application' : 'applications'} with the US Department of Labor ${years}`;
  if (friendlinessTier === 'staffing-shop') return { good: false, sure, says: `${says}, often for people it places at other companies.`, next: `${sure ? '' : `${SAME} `}Ask who you would really work for.` };
  return { good: sure && ['strong', 'moderate'].includes(friendlinessTier), sure, says: `${says}.`, next: `${sure ? `${LCA} It does not mean it will for this job.` : SAME} ${ASK}` };
}

/** The legal names a company gives in its posts and on its site, when they are not the name it goes by. */
export const legalNames = (company, reads, root) => [...new Set([...reads.map((read) => read?.legal_name), ...(loadResearch(company, root)?.legal_name ?? []).map(({ fact }) => fact)])].filter((name) => name && bare(name) !== bare(company));

/** The American list is new once a quarter. */
const LIST_IS_OLD_AFTER = 100 * 86_400_000;
/** Once a day, so that a list I cannot get does not hold up every job. Where I cannot note the day, a new list would not stay either. */
function mayAskAgain(root) {
  const note = path.join(root, 'data', 'h1b', 'asked-again');
  try {
    if (existsSync(note) && readFileSync(note, 'utf8') === localToday()) return false;
    mkdirSync(path.dirname(note), { recursive: true });
    writeFileSync(note, localToday());
    return true;
  } catch { return false; }
}

/**
 * What the public list says about a company, or null when I could not get the list. The list comes to this computer the first
 * time it is needed, and again when it is old, and is searched here, so nobody learns which company it was about.
 */
export async function checkSponsor(company, country, names = [], root = getCallbackRoot(), runScript = run) {
  const script = (file, args) => runScript(process.execPath, [path.join(CODE_ROOT, file), ...args], { env: { ...process.env, CALLBACK_ROOT: root }, maxBuffer: 32e6, timeout: 360_000 }).then(({ stdout }) => stdout, () => null);
  const look = async (name) => {
    if (country === 'UK') return JSON.parse(await script('engine/sponsor-check.mjs', ['--company', name])); // gets a new list by itself when its own is a week old
    const us = async () => { const found = JSON.parse(await script(`${H1B}/check.mjs`, [name])); return found?.error ? null : found; };
    const here = await us();
    if (here && !(Date.now() - Date.parse(here.installedAt) > LIST_IS_OLD_AFTER && mayAskAgain(root))) return here;
    return await script(`${H1B}/install.mjs`, here ? ['--force'] : []) === null ? here : await us() ?? here;
  };
  let words = null;
  for (const name of [...names, company]) {
    const found = await look(name);
    if (!found) return null;
    words = { ...(country === 'UK' ? ukWords(found) : usWords(found, name)), at: found.register?.fetchedAt ?? found.installedAt ?? null };
    if (words.sure) return name === company ? words : { ...words, says: `${words.says} That is the legal name I found for ${company}.` };
  }
  return words;
}

/** What the public list says about the employer of one job, for someone it would have to sponsor. Null when it would not, where there is no list, or when I could not get it. */
export async function sponsorOf(job, location, root = getCallbackRoot(), check = checkSponsor) {
  const country = visaNeeded(job, location)?.country;
  return country ? check(job.company, country, legalNames(job.company, [job.read], root), root) : null;
}
