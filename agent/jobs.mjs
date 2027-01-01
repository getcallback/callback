/** Every job as the app shows it: the waiting list, what the agent read, and the tracker, joined into one record per opening. The files stay the source of truth, and this only reads them. */
import { statSync } from 'node:fs';
import path from 'node:path';
import { loadTrackerRows } from '../engine/company-history.mjs';
import { getCallbackRoot, getProfilePath, resolveTrackerPath } from '../engine/path-resolver.mjs';
import { extractCellUrl, parseScore, soleMarkdownLink } from '../engine/tracker-parse.mjs';
import { findBlacklistEntry, parseBlacklist } from '../engine/scan.mjs';
import { canonicalCountryName } from '../engine/providers/_country.mjs';
import { locationNameVariants } from '../engine/providers/_location-names.mjs';
import { normalizeCompany } from '../engine/tracker-utils.mjs';
import { CITY, companyKey, companyRatings, loadNameBook } from './companies.mjs';
import { endsSoon, forContracts } from './contract.mjs';
import { corrector } from './corrections.mjs';
import { ruler } from './habits.mjs';
import { jobId, loadPost, loadReads, seePost } from './job-reads.mjs';
import { neverAnswered, readJson, readText, seeKit, studyDoubt } from './kits.mjs';
import { knownByJob, workedAt } from './network.mjs';
import { belowMinimum, OTHER_WORK, profileSections, readProfile, wherePerson } from './person.mjs';
import { isAboveSenior, quality } from './quality.mjs';
import { employerKey, hostOf, numberInUrl, openings, plainTitle, titleKey } from '../engine/lib/same-job.mjs';
import { DEALBREAKER_CAP, fitScore, fitWords, heldBy, mostAgainst, NEAR_MISS, scoreChange, WORTH_APPLYING } from './score.mjs';
import { visaNeeded } from './sponsor.mjs';
import { possible } from './too-new.mjs';
import { ageOf, closingWords, hasClosed, judge, loadKnown, openedOn, ownPage, pastClosing, saidOf, signsOf } from './trust.mjs';
import { named, stillHolds } from './why-here.mjs';
import { outOfPlace } from './wishes.mjs';
import { readable } from '../web/src/lib/money.mjs';

/** Above this many years asked for, a job is a stretch for most people two levels below it. */
export const STRETCH_YEARS_OVER = 1.5;
/** A job asking for more years loses points for it, so the stretch list starts lower. */
const GOOD_STRETCH = 3.5;

/** Links the user passed on: rows of the waiting list ticked off without a report number. */
export function passedIds(pipeline) {
  const ids = new Set();
  for (const line of pipeline.split('\n')) {
    const url = line.match(/^- \[x\] (https?:\/\/\S+|local:jds\/\S+)/)?.[1];
    if (url) ids.add(jobId(url));
  }
  return ids;
}

/** Whether they avoid a job's company, under any of its names or by its website: the list the engine skips when it looks for jobs. */
export function avoider(blacklist, keyOf = normalizeCompany) {
  const rows = parseBlacklist(blacklist);
  const names = new Set([...rows].filter(([, { scope }]) => scope !== 'domain').flatMap(([key, { company }]) => [key, keyOf(company)])); // "infosys.com" has a key of its own for Infosys
  return (company, url) => names.has(keyOf(company)) || Boolean(findBlacklistEntry(rows, company, url));
}

/** Tracker rows by link, and by company and title for a job whose tracked link is on no list. */
function trackerByJob(rows, openingKey, listed, changed) {
  const byJob = new Map();
  for (const row of rows) {
    const url = extractCellUrl(row.url) || '';
    const report = soleMarkdownLink(row.report)?.text ?? row.report?.match(/\[(\d+)\]/)?.[1];
    const entry = { n: String(row.num), report: report ? String(Number.parseInt(report, 10)) : null, status: row.status, score: parseScore(row.score), date: row.date, changed: changed.get(String(row.num)) ?? row.date, url };
    const key = openingKey({ company: row.company, title: row.role });
    if (key && (!url || !listed.has(jobId(url)))) byJob.set(key, entry);
    if (url) byJob.set(jobId(url), entry);
  }
  return byJob;
}

/** The day each row last changed its status. */
export const lastChanges = (root) => new Map(readText(path.join(root, 'data', 'status-log.tsv')).split('\n').map((line) => line.split('\t')).filter(([row, day]) => /^\d+$/.test(row) && day).map(([row, day]) => [row, day.trim()]));

/** A post put up after the last one ended is a new opening, though the company and title are the same. */
export const ENDED = /^(rejected|discarded|skip|hired)$/i;
const UNDER_WAY = /^(applied|responded|assessment|interview|offer|hired)$/i;
const sameOpening = (row, post) => (row && !(row.url && ENDED.test(row.status) && String(post.posted ?? '') > row.changed) ? row : null);

/** "Neon (listed as Databricks)" is a note about the listing, not part of the name. */
const LEGAL_FORM = /[\s,]+(?:incorporated|inc|corporation|limited|ltd|llc|llp|plc|gmbh|(?:pvt|private|pte|pty)\.?(?:\s+(?:ltd|limited))?|b\.?v)\.?$/i;
/** The name people use: without a note on the listing, the legal form or a last full stop, which would end a sentence twice. */
export const plainName = (company) => String(company).replace(/\s*\((?:also )?(?:listed|hiring|recruiting|for|via)\b[^)]*\)/gi, '').replace(LEGAL_FORM, '').trim().replace(/\.$/, '') || company;

/** Posts use a city's old name as often as its new one. */
export const cityName = (city) => city?.replace(/\s*\([^()]*\)/g, '').trim().replace(/\bBangalore\b/gi, 'Bengaluru').replace(/\bGurgaon\b/gi, 'Gurugram') || null;
/** The cities the list can be narrowed to, each under every name a post may use for it. */
export const placeFilters = (root) => wherePerson(root).cities.map(cityName).map((name) => ({ name, words: locationNameVariants(name).map((word) => word.toLowerCase()) }));
const anyOf = new Intl.ListFormat('en-GB', { type: 'disjunction' });
const parts = (city) => (city ? city.split(/\s*(?:[/;]|\bor\b)\s*/i).filter(Boolean) : []);
/** A comma parts two cities, and not a city from its state: `known` holds the names other jobs use for a city. */
const citiesOf = (city, known) => parts(city).flatMap((part) => part.split(/\s*,\s*/).reduce((cities, name) => {
  if (!cities.length || known.has(name.toLowerCase()) || CITY.test(name)) return [...cities, name];
  return [...cities.slice(0, -1), `${cities.at(-1)}, ${name}`];
}, []));

const NO_PLACE = 'Place not given';
export function placeOf(read, given, home) {
  const listed = given?.split(/\s*,\s*/).filter((part) => !/^(unavailable|null|[A-Z]{2})$/i.test(part)).join(', '); // iCIMS writes "Gurgaon, UNAVAILABLE, IN, India"
  if (!read) return listed || NO_PLACE;
  const city = cityName(read.city);
  const days = read.office_days ? `${read.office_days} ${read.office_days === 1 ? 'day' : 'days'} in the office` : null;
  if (read.workplace === 'remote') return city && !/remote/i.test(city) && canonicalCountryName(city) !== canonicalCountryName(home) ? `Remote, ${city}` : 'Remote';
  if (read.workplace === 'hybrid') return [city, days ?? 'hybrid'].filter(Boolean).join(', ');
  if (read.workplace === 'office') return [city, days ?? 'in the office'].filter(Boolean).join(', ');
  return city || listed || NO_PLACE;
}

/** What the post says about a work permit. An older reading put help with moving house there too. */
export const aboutPermit = (permit) => (/relocat/i.test(permit) && !/visa|permit|sponsor|immigration|authori[sz]|legal|citizen|right to work/i.test(permit) ? null : permit);

const TRUST_ORDER = { verified: 0, check: 1, fake: 2, closed: 3 };

/** The copy to show: the employer's own link, then the one that can be trusted most, then the newest. */
function bestCopy(copies) {
  const order = (a, b) => b.own - a.own || TRUST_ORDER[a.trust.verdict] - TRUST_ORDER[b.trust.verdict] || Boolean(b.tracked) - Boolean(a.tracked) || String(b.posted ?? '').localeCompare(String(a.posted ?? ''));
  const [first, ...others] = [...copies].sort(order);
  // The employer closed it. A copy put up on another site after that is a new opening.
  const again = first.trust.verdict === 'closed' ? others.find((copy) => copy.trust.verdict !== 'closed' && String(copy.posted ?? '') > first.foundAt.slice(0, 10)) : null;
  return again ?? first;
}

/** Every listing of one opening, as one job, with what the tracker knows from any of them. */
function asOneJob(copies, cityNames, outOf) {
  const kept = bestCopy(copies);
  const own = kept.posted && kept.ageDays !== null ? kept : copies.find((copy) => copy.ageDays !== null) ?? kept;
  // Tracked twice: an application on its way counts most, then the newest word on it.
  const rows = [kept, ...copies].map((copy) => copy.tracked).filter(Boolean).sort((x, y) => UNDER_WAY.test(y.status) - UNDER_WAY.test(x.status) || y.date.localeCompare(x.date));
  const tracked = sameOpening(rows[0], kept);
  const trust = verdictWith(kept, copies);
  const found = tracked?.score ?? kept.score;
  const score = found !== null && trust.verdict === 'fake' ? Math.min(found, DEALBREAKER_CAP) : found; // however well it fits
  const cities = [...new Set(copies.flatMap((copy) => citiesOf(copy.city, cityNames)))];
  const seats = new Set(copies.filter((copy) => copy.trust.verdict !== 'closed' && hostOf(copy.url) === hostOf(kept.url)).map((copy) => numberInUrl(copy.url) || copy.id));
  return {
    ...kept, tracked, score, words: score === null ? null : fitWords(score), ids: [...new Set([kept.id, ...copies.flatMap((copy) => copy.ids)])], copies: copies.length, listings: [...new Set(copies.map((copy) => copy.listing))], seats: Math.max(1, seats.size),
    cities, listed_in: [...new Set(copies.map((copy) => copy.listed_in).filter(Boolean))].join('; '),
    place: cities.length > 1 && !/^remote$/i.test(kept.place) ? `${/^remote/i.test(kept.place) ? 'Remote, ' : ''}${anyOf.format(cities.slice(0, 3))}` : kept.place,
    posted: own.ageDays === null ? null : own.posted, ageDays: own.ageDays, trust,
    passed: tracked ? /^skip$/i.test(tracked.status) : copies.some((copy) => copy.passed), ruled: copies.map((copy) => copy.ruled).find(Boolean) ?? null, let_go: false,
    elsewhere: copies.every(outOf) ? outOf(kept) : null, // one listing of it in a place they want is enough
  };
}

/** The verdict on the copy shown, with what the other copies warn about. A recruiter's or a CV collector's copy says nothing about the employer's own. */
function verdictWith(kept, copies) {
  const known = new Set(kept.signs.map(({ kind }) => kind));
  const elsewhere = [...new Map(copies.filter((copy) => copy !== kept).flatMap((copy) => copy.signs).filter(({ kind }) => !known.has(kind) && !/^(?:recruiter|pool)$/.test(kind)).map((sign) => [sign.kind, sign])).values()];
  return elsewhere.length && !kept.said && kept.state !== 'closed' ? kept.judged(elsewhere) : kept.trust;
}

/** By the score they see. A job at their own level, what speaks against a job, what speaks for it and its age only decide between equals, in that order. */
export const bestFirst = (a, b) => (b.score ?? 0) - (a.score ?? 0) || b.quality.level - a.quality.level || b.quality.order - a.quality.order || b.quality.up - a.quality.up || (a.ageDays ?? 999) - (b.ageDays ?? 999);

/** What no comparison can change: a job I am not sure of, or one that ends within a year, comes after the others, and one under the line after all of those. */
export const groupOf = ({ score, trust, read }) => (score < WORTH_APPLYING ? 2 : trust.verdict !== 'verified' || read?.dealbreakers?.length || read?.ends ? 1 : 0);
/** Those I have compared with each other stay in the order of that. One that came later goes where its group puts it, and in its group where its score does: never in front of a compared one with a better score. */
export function byRank(jobs) {
  const ranked = jobs.filter(({ rank }) => rank).sort((a, b) => groupOf(a) - groupOf(b) || a.rank - b.rank);
  const others = jobs.filter(({ rank }) => !rank).sort((a, b) => groupOf(a) - groupOf(b))
    .flatMap((job) => [...ranked.splice(0, ranked.findLastIndex((one) => (groupOf(one) - groupOf(job) || bestFirst(one, job)) < 0) + 1), job]);
  return [...others, ...ranked];
}
/** The last comparison of the best jobs (shortlist.mjs). It only helps, so a file that is missing, broken or closed to me gives none, and then the rule alone decides. */
export function lastOrder(root) {
  try {
    return readJson(path.join(root, 'data', 'shortlist.json'));
  } catch {
    return null;
  }
}
/** The place of each of them and why it has it, by its id. */
function ranks(root) {
  const { at, jobs } = lastOrder(root) ?? {};
  return new Map(Array.isArray(jobs) ? jobs.map((job, i) => [job?.id, { ...job, at, rank: i + 1 }]) : []);
}
/** A study can move the score of a job a little, and it keeps its place. More than this, or over the line, and it is another job than the one I compared. */
const A_LITTLE = 0.2;
const isAsCompared = (one, score) => one && (one.score < WORTH_APPLYING) === (score < WORTH_APPLYING) && Math.round((one.score - score) * 10) / 10 <= A_LITTLE;

/** Where they tick off a job. It changes most often, and only two things about that one job come from it. */
const tickedIn = (root) => path.join(root, 'data', 'pipeline.md');
/** Every other file and folder the list is made from. A file in one of the folders is always put in place whole, which changes the time of the folder. */
const MADE_FROM = ['data/job-reads.jsonl', 'data/job-posts', 'data/status-log.tsv', 'data/applications', 'data/research', 'data/blacklist.md', 'data/corrections.json', 'data/companies.json', 'data/might-be-hiring.jsonl', 'data/board-owners.json', 'data/Connections.csv', 'data/contacts.tsv', 'data/circle.json', 'data/shortlist.json', 'cv.md', 'data/cv-approved.json', 'portals.yml', 'modes/_profile.md'];
const markOf = (file) => {
  const stat = statSync(file, { throwIfNoEntry: false, bigint: true }); // a file number on Windows is too long for a plain number, and two neighbours would look the same
  return `${file} ${stat && `${stat.mtimeNs} ${stat.size} ${stat.ino}`}`;
};
const stampOf = (root) => [...MADE_FROM.map((file) => path.join(root, file)), resolveTrackerPath(root), getProfilePath(root)].map(markOf).join('\n');

/** The lists made since one of those files last changed. */
let made = { stamp: '', lists: new Map() };

/** Which pays are under what they would take, for as long as that stays the same. */
let lowest = { theirs: '', tooLow: null };

/**
 * The same list comes back until a file it is made from changes, or the time is in another quarter of an hour, so an age is never old. It is shared: whoever wants a job to be different takes a copy.
 * @param {{ years?: number | null, now?: Date }} person `years`: null when I do not know them, and then no job is a stretch.
 */
export function loadJobs(root = getCallbackRoot(), { years = null, now = new Date() } = {}) {
  const [stamp, ticked] = [stampOf(root), markOf(tickedIn(root))]; // taken first, so a file that changes while I read it is read again
  if (made.stamp !== stamp) made = { stamp, lists: new Map() };
  const { lists } = made;
  const key = `${years} ${Math.floor(now / 900_000)}`;
  if (!lists.has(key)) {
    if (lists.size > 2) lists.delete(lists.keys().next().value);
    lists.set(key, { all: makeJobs(root, { years, now, key }), ticked: null, list: [] });
  }
  const one = lists.get(key);
  if (one.ticked !== ticked) Object.assign(one, { ticked, list: withTicks(one, passedIds(readText(tickedIn(root)))) });
  return one.list;
}

/** The list with the jobs they passed on themselves. A job for which that is as before stays the very same one, so nobody has to look at it again. */
const withTicks = ({ all, list }, ticked) => Object.freeze(all.map((job, i) => {
  const let_go = job.ids.some((id) => ticked.has(id));
  const passed = job.passed || (let_go && !job.tracked); // a job put up again after its application ended has no row that says it
  return list[i]?.passed === passed && list[i].let_go === let_go ? list[i] : Object.freeze({ ...job, passed, let_go, ask_first_person: job.ask_first_person && !passed });
}));

/** What I made of each post, for each of the lists above. */
const posts = new Map();
/** The files where one application changes at a time. What I made of a post holds the row of its application, and that is compared. */
const ONE_ROW = ['data/status-log.tsv', 'data/applications'];
/** What I made of the posts last time, for as long as no other file changed and the tracker names the same companies. */
function postsMade(root, key, names) {
  const from = [...MADE_FROM.filter((file) => !ONE_ROW.includes(file)).map((file) => markOf(path.join(root, file))), markOf(getProfilePath(root)), ...names].join('\n');
  if (posts.get(key)?.from !== from) {
    if (!posts.has(key) && posts.size > 2) posts.delete(posts.keys().next().value);
    posts.set(key, { from, made: new Map() });
  }
  return posts.get(key).made;
}

function makeJobs(root, { years, now, key }) {
  const rows = loadTrackerRows(root).rows;
  const postsNow = postsMade(root, key, rows.map((row) => row.company)); // before I read those files, so one that changes meanwhile is read again
  const entries = [...loadReads(root).values()].filter((entry) => entry.state !== 'dropped');
  const said = (entry) => plainName(entry.read?.company || entry.company);
  const keyOf = loadNameBook(root, [...entries.map(said), ...rows.map((row) => row.company)]);
  // One company, one name on every screen. A unit in brackets keeps its own.
  const written = (name) => (/\p{Lu}/u.test(name) ? 2 : 0) + (/\s/.test(name) ? 1 : 0); // "Marrina Decisions" before "marrinadecisions"
  const plain = new Map(entries.map(said).filter((name) => companyKey(name) === keyOf(name) && !name.includes('(')).sort((a, b) => written(a) - written(b)).map((name) => [keyOf(name), name]));
  const nameOf = (entry) => { const name = said(entry); return name.includes('(') ? name : plain.get(keyOf(name)) ?? name; };
  const employer = employerKey(keyOf);
  const openingKey = ({ company, title }) => employer(company) && `${employer(company)}|${titleKey(title)}`; // empty without an employer: a title alone is no proof
  const avoids = avoider(readText(path.join(root, 'data', 'blacklist.md')), keyOf);
  const rules = ruler(root);
  const outOf = outOfPlace(root);
  const { country } = wherePerson(root);
  const cityNames = new Set(entries.flatMap(({ read }) => parts(cityName(read?.city))).map((name) => name.split(',')[0].trim().toLowerCase()));
  const tracker = trackerByJob(rows, openingKey, new Set(entries.flatMap((entry) => [entry.id, ...(entry.listed ? [jobId(entry.listed)] : [])])), lastChanges(root));
  const known = loadKnown(root);
  const today = now.toLocaleDateString('en-CA');
  const { compensation, location } = readProfile(root);
  const them = forContracts(root);
  const theirs = JSON.stringify(compensation);
  if (lowest.theirs !== theirs) lowest = { theirs, tooLow: belowMinimum({ ...compensation, minimum: compensation?.minimum || compensation?.target_range }) };
  const rowOf = (entry, { ids, keys }) => ids.map((id) => tracker.get(id)).find(Boolean) ?? sameOpening(keys.map((name) => tracker.get(name)).find(Boolean), entry);
  const listings = entries.map((entry) => {
    const last = postsNow.get(entry);
    if (last && last.row === JSON.stringify(rowOf(entry, last))) return last.listing;
    // Older readings asked about India. The lowest pay they would take, and whether a contract is fine, can change after I read a post.
    const read = entry.read ? { ...entry.read, ...(entry.read.missing && { missing: possible(entry.read.missing) }), ends: endsSoon(entry.read, { title: entry.title, at: entry.read_at ?? entry.at, them }), open_to_them: entry.read.open_to_them ?? entry.read.open_to_india, permit: aboutPermit(entry.read.permit), pay_below_floor: lowest.tooLow(entry.read.pay, entry.read.pays_by_day) } : null;
    const word = saidOf(entry);
    const company = nameOf(entry);
    const avoided = avoids(entry.read?.company || entry.company, entry.url) || avoids(company, entry.url); // or by the shorter name they see
    const page = ownPage(entry.url, company, { ...known, post: () => loadPost(entry.id, root) });
    const signs = signsOf(entry);
    const judged = (elsewhere) => { const trust = judge(entry, { company, page, signs, elsewhere, now }); return word === 'open' ? trust : pastClosing(trust, read?.closes_on, today); };
    const { title, called } = plainTitle(read?.title || entry.title);
    const ids = [...new Set([entry.id, jobId(entry.url), ...(entry.listed ? [jobId(entry.listed)] : [])])]; // and the link it was found by
    const listed = plainTitle(entry.title).title || title; // the employer's words, before the reader tidied them
    const keys = [listed, title].map((name) => openingKey({ company, title: name }));
    const tracked = rowOf(entry, { ids, keys });
    const stretch = years !== null && (read?.min_years ?? 0) > years + STRETCH_YEARS_OVER;
    // An older reading has a score from before one low mark held it back, and a reader does not know which jobs are a stretch.
    const by_post = (read?.fit?.work && (read.pay_below_floor !== Boolean(entry.read.pay_below_floor) || read.ends !== (entry.read.ends ?? null) || heldBy(read).length) ? fitScore(read, { stretch }) : entry.score) ?? null;
    const score = tracked?.score ?? by_post;
    const ruled = tracked ? null : rules({ company, title, city: cityName(read?.city), read });
    const listing = {
      id: entry.id, ids, url: entry.url, listing: entry.listed ?? entry.url, added: Boolean(entry.added), own: page.own, company, title, listed, called: read?.title_in_post ?? called, cut: Boolean(entry.cut),
      place: placeOf(read, entry.place, country), listed_in: entry.place ?? '', city: cityName(read?.city), posted: entry.posted, ageDays: ageOf(entry, page, now), opened: openedOn(entry),
      foundAt: entry.at, state: word === 'open' && entry.state === 'closed' ? (read ? 'read' : 'unread') : entry.state, score, by_post, words: score === null ? null : fitWords(score), signs, said: word, judged, trust: judged(), read, closing: closingWords(read?.closes_on, today),
      stretch,
      passed: (avoided || Boolean(ruled)) && !tracked, avoided, ruled, tracked, copies: 1, seats: 1,
    };
    postsNow.set(entry, { ids, keys, row: JSON.stringify(tracked), listing });
    return listing;
  });
  const wanted = companyRatings(root, keyOf);
  const jobs = openings(listings, { keyOf, post: (id) => seePost(id, root) })
    .map((copies) => asOneJob(copies, cityNames, outOf))
    .map(({ listed, judged, by_post, ...job }) => ({ ...job, ...afterStudy(job, by_post, root, years) }))
    .map(corrector(root));
  const people = knownByJob(jobs, root);
  const worked = workedAt(root);
  const above = isAboveSenior(profileSections(['Your Target Roles'], root));
  const places = ranks(root);
  const isNamed = places.size ? named(root) : null;
  const reads = places.size && new Map(entries.map(({ id, read_at, at }) => [id, read_at ?? at]));
  const placeIn = (job) => {
    const one = job.ids.map((id) => places.get(id)).find((place) => isAsCompared(place, job.score));
    // What was said of a job is about the reading that was compared.
    const isNewer = one && reads.get(one.id) > one.at;
    return { rank: one?.rank ?? null, why_here: typeof one?.why_here === 'string' && !isNewer && stillHolds(one.why_here, job, isNamed(job)) ? one.why_here : null };
  };
  const list = jobs.map((job) => ({ ...job, known: people.get(job.id) ?? [], worked: job.avoided ? null : worked(job.company), visa: job.read && visaNeeded(job, location), elsewhere: job.elsewhere && outOf(job) }))
    .map((job) => ({ ...job, quality: quality(job, wanted.get(keyOf(job.company)) ?? null, above) }))
    .map((job) => ({ ...job, ...placeIn(job), would_lift: wouldLift(job), ask_first_person: asksFirst(job, today) }))
    .sort(bestFirst);
  // The one order, for every screen and for what I write next. In its group, a good job that closes soon cannot wait for the others.
  const waits = (job) => job.score < WORTH_APPLYING || !job.closing;
  return [0, 1, 2].flatMap((group) => [false, true].flatMap((late) => byRank(list.filter((job) => groupOf(job) === group && waits(job) === late))));
}

const isNear = ({ score, quality: { aside }, trust, tracked }) => score >= NEAR_MISS && score < WORTH_APPLYING && !aside && !/^(?:closed|fake)$/.test(trust.verdict) && (!tracked || /^(?:evaluated|speculative)$/i.test(tracked.status));
/** Nobody is asked for a word about a job whose last day has passed, unless they told me that it is still open. */
const asksFirst = (job, today) => (job.known.length > 0 || job.worked !== null) && isNear(job) && (job.said === 'open' || !hasClosed(job.read?.closes_on, today));
/** What the post demands and I found no proof for, when that one thing alone would make a near miss worth applying to. Years and a degree are not something I can have overlooked. */
function wouldLift(job) {
  const { read, musts, stretch } = job;
  if (!read?.fit?.work || !isNear(job)) return null;
  const lacks = musts?.lacks ?? read.missing ?? [];
  const [what] = lacks.filter((one) => !/\b(?:years?|yrs?|degrees?|diploma|bachelor|master['’]?s|doctorate|ph\.?\s?d|mba|[bm]\.?\s?(?:tech|sc)|[bm]ca)\b/i.test(one));
  const { skills } = read.fit;
  return what && fitScore({ ...read, fit: { ...read.fit, skills: skills + (5 - skills) / lacks.length } }, { stretch }) >= WORTH_APPLYING ? { part: 'skills', what } : null;
}

/** From here down, what I found about the employer is a warning, and is said however little it takes from the score. */
const POOR_EMPLOYER = 2.5;
/** The post does not say what it pays, and the most that I found for this work there is under the least they would take. Their figure stays out of the sentence. */
export const LOW_FOUND = 'The pay I found elsewhere is lower than you want, so ask what they pay in the first call.';
/** "You would build a platform, and you said you want that": a part that went well and holds nothing against the job, though it is not a full five. */
const isPraise = (rating, why) => rating >= 4 && /\byour?\b/i.test(why ?? '') && !/\b(?:but|no|not|only|less|little|few(?:er)?|without|though|although|however|lacks?|missing|nothing|unclear)\b/i.test(why);
/** An employer that lets people go, or does not pay them. Whoever leaves a job wants to know that first, however well the work fits. */
const SHRINKS = /\b(?:lay-?offs?|la(?:id|ying) off|job cuts?|cut(?:ting)? (?:about |around |over |nearly |more than )?\d[\d,.]*%? (?:of (?:its|the) )?(?:jobs|staff|people|workforce)|insolven\w+|bankrupt\w*|unpaid (?:salar\w+|wages)|salar\w+ (?:are|were|is|was) (?:paid )?late)\b/i;
/**
 * What may be against a job, the most serious first and two things at most: where the score is held back, or an employer in trouble, or more years than they have. In a good job a skill that the post only likes to see comes after those.
 * @param {{ top_worry?: string, min_years?: number | null }} read what the post alone said @param {number | null} [years] @param {boolean} [low] the pay I found is under the least they would take
 */
export function catchOf(study, read, years = null, low = false) {
  const fit = study.fit?.work ? Object.fromEntries(Object.entries(study.fit).map(([part, rating]) => [part, isPraise(rating, study.fit_why?.[part]) ? 5 : rating])) : study.fit;
  const most = mostAgainst({ ...study, fit }) ?? (mostAgainst(study) && study.risks?.find((risk) => !SHRINKS.test(risk))) ?? read.top_worry;
  const poor = study.fit?.company && study.fit.company <= POOR_EMPLOYER && study.fit_why?.company;
  const shrinks = !SHRINKS.test(`${poor || ''} ${most ?? ''}`) && study.risks?.find((risk) => SHRINKS.test(risk));
  const short = years !== null && read.min_years > years && !/\d\+? years/.test(most ?? '') && `They ask for ${read.max_years > read.min_years ? `${read.min_years} to ${read.max_years} years` : `${read.min_years} years or more`}, and you have ${years}.`;
  const says = study.score >= WORTH_APPLYING ? [poor, shrinks, low && LOW_FOUND, short, most] : [most, poor, shrinks, low && LOW_FOUND, short];
  return [...new Set(says.filter(Boolean))].slice(0, 2).join(' ');
}

/** What a study says of a job, in place of what the post alone made me think. The post's own words, such as its pay and its summary, stay. */
const asStudied = (read, study, years) => ({
  ...read, fit: study.fit, dealbreakers: study.dealbreakers, top_reason: study.strengths?.[0] ?? read.top_reason, top_worry: catchOf(study, read, years, !study.pay?.stated && !read.pay && !OTHER_WORK.test(study.pay?.found ?? '') && lowest.tooLow(study.pay?.found)),
  must_have: study.needs.filter(({ match }) => match === 'strong').map(({ need }) => need), missing: possible(study.gaps.map(({ gap }) => gap)), ask_first: study.ask_first, fit_why: study.fit_why, close_to: study.close_to ?? null,
});

/** How much of what the post demands they can prove, counted in the study. `partly`: something close. `lacks`: what is not proven, the most important first. */
function countMusts({ needs = [] }) {
  const musts = needs.filter(({ need, importance }) => importance === 'must' && possible([need]).length);
  const which = (...matches) => musts.filter(({ match }) => matches.includes(match));
  return musts.length ? { proven: which('strong').length, partly: which('partial').length, of: musts.length, lacks: which('partial', 'none').map(({ need }) => need) } : null;
}

/** "₹32 to 45 lakh for this job on Glassdoor, which may be an estimate": it stands behind "My estimate", so a doubt after the figure is said twice. */
export const shortPay = (found) => found.replace(/[,;] (?:which|but|though|and it|not|(?:the |its )?fixed (?:part|pay)|(?:the )?bonus|this|that)\b[^₹$€£\d]*$/i, '');

/**
 * A job has one verdict, the newest. A study reads far more than the post, so once there is one, its reasons, its catch and its questions stand beside its score. When it doubts the employer or finds the job gone, that counts here too.
 * It may also find where the job is, what it pays when the post does not say (`estimate`), and another score, which `rescored` explains.
 */
function afterStudy({ read, place, trust, tracked, said }, by_post, root, years) {
  const kit = tracked?.report ? seeKit(tracked.report, root) : null;
  const study = kit?.evaluation;
  const doubt = !said && kit && /^(?:verified|check)$/.test(trust.verdict) ? studyDoubt(kit) : null;
  return {
    trust: doubt ? { verdict: 'check', reasons: [doubt.what.replace(/\.$/, ''), ...(trust.verdict === 'check' ? trust.reasons : [])] } : trust,
    estimate: readable(shortPay(study?.pay?.found ?? study?.pay?.more ?? '')) || null,
    musts: study ? countMusts(study) : null,
    place: place === NO_PLACE && study?.where?.countries.length ? anyOf.format(study.where.countries.slice(0, 3)) : place,
    countries: study?.where?.countries ?? [],
    rescored: study?.before ? scoreChange(study.before, study, { studied: true }) : scoreChange({ ...read, score: by_post }, study),
    read: read && study?.needs ? asStudied(read, study, years) : read,
    tracked: kit && neverAnswered(tracked.status, kit) ? { ...tracked, no_answer: true } : tracked,
  };
}

/** Which list a job belongs on. Every job is on exactly one. */
export function viewOf(job) {
  if (job.tracked && !/^(evaluated|speculative|skip)$/i.test(job.tracked.status)) return 'applied';
  if (job.passed) return 'passed';
  if (job.trust.verdict === 'closed') return 'closed';
  if (job.trust.verdict === 'fake') return 'fake';
  if (job.state !== 'read' && !job.tracked) return 'unread';
  if (job.stretch) return job.score >= GOOD_STRETCH ? 'stretch' : 'weak';
  return job.score >= WORTH_APPLYING && !job.quality?.aside ? 'best' : 'weak';
}
