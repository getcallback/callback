#!/usr/bin/env node
/**
 * Read every waiting job in data/pipeline.md: sort by title (Haiku), fetch the post, check it is
 * real, then have Sonnet read it against the user's own rules. Results go to data/job-reads.jsonl.
 *
 *   node agent/read-jobs.mjs [--best N | --limit N] [--parallel N]
 *
 * --best chooses the N best titles, and --limit takes the first N as they stand on the list.
 * Safe to stop and run again: finished jobs are skipped.
 */
import { execFile } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { atsVendorOf } from '../engine/ats-vendor.mjs';
import { jdHtmlToText, leftPosting, SHORT_POST } from '../engine/browser-extract.mjs';
import { loadTrackerRows } from '../engine/company-history.mjs';
import { boardOfPosting, titleTokens } from '../engine/confirm-at-employer.mjs';
import { getCallbackRoot } from '../engine/path-resolver.mjs';
import { extractCellUrl } from '../engine/tracker-parse.mjs';
import { normalizeCompany } from '../engine/tracker-utils.mjs';
import { companyKey, detectReposts, parseScanHistory } from '../engine/detect-reposts.mjs';
import { isRefusal } from '../engine/lib/refusal.mjs';
import { flagValue, hasFlag, validateFlags } from '../engine/lib/cli-flags.mjs';
import { checkLivenessViaApi, resolveAtsApi } from '../engine/liveness-api.mjs';
import { classifyLiveness, isClosureEvidence } from '../engine/liveness-core.mjs';
import { isMainModule } from '../engine/lib/is-main-module.mjs';
import { localToday } from '../engine/lib/local-today.mjs';
import { buildLocationFilter } from '../engine/scan.mjs';
import { extractSkills } from '../engine/skill-extract.mjs';
import { DEFAULT_USER_AGENT } from '../engine/user-agent.mjs';
import { ownersOf, searchSettings } from './boards.mjs';
import { askClaude, claudeIsAway, inParallel } from './claude.mjs';
import { boardReader, employerFinder } from './confirm.mjs';
import { endsSoon, forContracts, runsFor, unsaidEmployer } from './contract.mjs';
import { passedBecause, whatHappened } from './corrections.mjs';
import { jobsOf } from './cv-text.mjs';
import { inventedNumber, inventedQuote, yearsIn } from './grounding.mjs';
import { jobId, loadPost, loadReads, savePost, saveRead } from './job-reads.mjs';
import { loadNameBook } from './companies.mjs';
import { avoider, ENDED, loadJobs, viewOf } from './jobs.mjs';
import { readJson, readText, writeWhole } from './kits.mjs';
import { secondLook } from './left-out.mjs';
import { marketRules } from './market.mjs';
import { findOwners } from './owners.mjs';
import { contactFrom, isDay, isNew, yearsWords } from '../web/src/lib/you/start.mjs';
import { inDigits, paysByDay } from '../web/src/lib/money.mjs';
import { codesOf, experienceOf, hidePrivatePay, history, noticeWords, PROFILE_SECTIONS, profileSections, readProfile, underMinimum, wherePerson, WHY_THEY_LEAVE, yearsOfExperience } from './person.mjs';
import { knownOf, theirWords } from './told.mjs';
import { isOnline } from './online.mjs';
import { closedToRobots, KEEP_OUT, refusesSoftware } from '../engine/lib/refused.mjs';
import { shape } from './schema.mjs';
import { fitScore } from './score.mjs';
import { postSigns, saysPosted } from './signs.mjs';
import { boardFacts } from './sources.mjs';
import { workRights } from './sponsor.mjs';
import { nobodyHas, noteOn } from './too-new.mjs';
import { isJobBoard, judge, loadKnown, ownPage } from './trust.mjs';
import { isAtHome } from './wishes.mjs';
import { sayWhy } from './work.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CODE_ROOT = path.dirname(HERE);
const TITLES_AT_ONCE = 40;
/** The most posts one look reads, the best of what it found: each one is a call to Claude, and a search can find thousands. */
export const A_LOOK = 40;
/** As many titles as one call can weigh. The ones near them go first, and of those the newest: a search can find more than this in the rest of the country in a week. */
const TITLES_IN_ALL = 3_000;
const POST_CAP = 24_000;
/** After this many readings in a row that failed, the rest would fail too. */
const IN_A_ROW = 5;
export const KEEPS_FAILING = 'I stopped, because Claude kept failing. What I finished is saved, so try again later.';
/** This failure is about Claude or this computer, whatever the post. */
const beyondThePost = (err) => claudeIsAway(err) || err.syscall;

const nullable = (type) => ({ type: [type, 'null'] });
const quoted = { type: 'object', additionalProperties: false, required: ['what', 'quote'], properties: { what: { type: 'string' }, quote: nullable('string') } };
const rating = { type: 'number', minimum: 1, maximum: 5 };
const orNone = (properties, description) => ({ anyOf: [{ type: 'null' }, shape(properties)], description });
const quote = { type: 'string', description: 'The words of the post that show it, copied exactly' };

const READ_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['one_job', 'company', 'title', 'title_in_post', 'summary', 'employer_named', 'employer_type', 'legal_name', 'open_to_them', 'permit', 'permit_says', 'workplace', 'office_days', 'city', 'min_years', 'pay',
    'closes_on', 'contract', 'hours', 'first_must', 'must_have', 'missing', 'dealbreakers', 'no_real_opening', 'asks_for_money', 'off_platform_contact', 'aimed_at_ai', 'scam_sign', 'other_employer', 'ask_first', 'fit', 'top_reason', 'top_worry'],
  properties: {
    one_job: { type: 'boolean', description: 'True when this is the post of one job and says what the work is. False for a list of jobs, a company page, a careers home page, an application form with no description, a bare title, a cookie notice, an article or a sign-in page' },
    company: { type: 'string' }, title: { type: 'string', description: 'The job title as the employer writes it, with nothing added' },
    title_in_post: { type: ['string', 'null'], description: 'The title inside the post, only when it names a different job or level from the listing. Otherwise null' }, summary: { type: 'string' },
    employer_named: { type: 'boolean' },
    employer_type: { enum: ['ai_lab', 'startup', 'product_company', 'health_or_biotech', 'services_or_consulting', 'staffing_firm', 'other', 'unclear'] },
    legal_name: { type: ['string', 'null'], description: 'The full legal name of the employer, when the post gives one that is more than `company` with "Inc" or "Ltd" behind it, copied exactly. Null otherwise' },
    open_to_them: { enum: ['yes', 'no', 'unclear'], description: 'Whether someone living where the engineer lives can hold this job' },
    permit: { type: ['string', 'null'], description: 'The sentence of the post about who may legally do this job, copied exactly: visa sponsorship offered or refused, the right to work people must already have, or a limit to citizens, permanent residents, or people whom an export or clearance rule allows. The one that limits most goes first. When a new visa and the transfer of one are treated differently in sentences that stand together, copy both. Help with moving house is not one. Null when it says nothing of the kind' },
    permit_says: { enum: ['helps', 'refuses', 'asks', null], description: 'helps: `permit` offers sponsorship, even if only for some roles. refuses: it will not sponsor, or takes only citizens, permanent residents or people whom an export or clearance rule allows. asks: it only says that people need the right to work there, or that an export rule may apply. Null when `permit` is null' },
    workplace: { enum: ['remote', 'hybrid', 'office', 'unstated'] },
    office_days: nullable('number'), city: nullable('string'), min_years: nullable('number'), pay: nullable('string'),
    closes_on: { type: ['string', 'null'], description: 'YYYY-MM-DD' },
    contract: orNone({ kind: { enum: ['permanent', 'fixed_term', 'contract', 'internship', 'part_time'] }, quote, months: { type: ['integer', 'null'], description: 'How long it runs, in whole months, when `quote` says so in any way' } }, 'What kind of contract it is, when the post says so. Null when it does not'),
    hours: orNone({ kind: { enum: ['shifts', 'on_call', 'weekends', 'other_time_zone'] }, quote }, 'Work outside the ordinary working day where they live, when the post asks for it: the kind that asks most of them. Null when it does not'),
    first_must: orNone({ skill: { type: 'string' }, shown: { type: 'boolean', description: 'Whether what is written about the engineer shows work with it, or with a close equivalent' } }, 'The skill or tool that the post names first as a must, years aside. Null when it demands none'),
    must_have: { type: 'array', maxItems: 8, items: { type: 'string' }, description: 'What the post demands and the engineer has' },
    missing: { type: 'array', maxItems: 6, items: { type: 'string' }, description: 'What the post demands and the engineer has not shown' },
    dealbreakers: { type: 'array', items: quoted },
    no_real_opening: nullable('string'), asks_for_money: nullable('string'), off_platform_contact: nullable('string'),
    aimed_at_ai: nullable('string'),
    scam_sign: nullable('string'),
    other_employer: { type: ['string', 'null'], description: 'The exact words that describe a different company as the employer, when the post was copied from somebody else and their name was left in. Null for a parent company, a brand of the same group, a client, a partner or a product' },
    ask_first: { type: 'array', maxItems: 3, items: { type: 'string' } },
    fit: { type: 'object', additionalProperties: false, required: ['work', 'skills', 'level', 'place', 'company'], properties: { work: rating, skills: rating, level: rating, place: rating, company: { ...rating, type: ['number', 'null'] } } },
    top_reason: { type: 'string' }, top_worry: { type: 'string' },
  },
};

const SORT_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['drop'],
  properties: { drop: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['n', 'why'], properties: { n: { type: 'integer' }, why: { type: 'string' } } } } },
};

/** "Your last job ended in 2026, only recently" is nothing against a job, and hurts whoever has just lost theirs. Two years without work is what an employer asks about first. */
function shortAway(worry) {
  const [, year] = worry?.match(/\b(?:job|work|role)\b[^.]*\bended (?:in|on|around)\b[^.]*?\b((?:19|20)\d\d)\b/i) ?? [];
  return Number(year) > new Date().getFullYear() - 2 ? `\`top_worry\` says that their work ended in ${year}. That is no long time away, so it is nothing against this job. Give the main thing against it, or the main thing to ask about.` : null;
}

/** What is wrong with a reading, in words the model can act on, or null. `job`: what the listing says beside the post. */
export function checkRead(read, post, notes, { title = '', company = '', place = '', posted = null } = {}) {
  const { summary, top_reason, top_worry } = read;
  return inventedQuote([read.no_real_opening, read.asks_for_money, read.off_platform_contact, read.aimed_at_ai, read.scam_sign, read.other_employer, read.permit, ...read.dealbreakers.map((d) => d.quote)], post)
    ?? inventedQuote([read.contract?.quote, read.hours?.quote], `${title}\n${post}`)
    ?? shortAway(top_worry) ?? inventedNumber({ summary, top_reason, top_worry }, `${post} ${notes} ${title} ${company} ${place}`, [posted]) ?? inventedNumber({ pay: read.pay ?? '' }, post);
}

/** What they said about the job they want: the parts of their profile that decide fit, and their notice. */
const wishesOf = (root, titles = PROFILE_SECTIONS) => {
  const profile = readFileSync(path.join(root, 'modes', '_profile.md'), 'utf8'); // without it nobody may judge a job for them
  return `${profile.split(/^(?=## )/m).filter((s) => titles.includes(s.match(/^## (.+)/)?.[1].trim())).join('\n')}\n${noticeWords(readProfile(root))}`;
};
/** The same with what they did since: the jobs they passed on, and the ones that led to a talk. For whoever compares jobs. Why they want to leave is not in it, because a sentence on a card could repeat it. */
export const saidOfJobs = (root = getCallbackRoot()) => hidePrivatePay([wishesOf(root, PROFILE_SECTIONS.filter((title) => title !== WHY_THEY_LEAVE)), passedBecause(root), whatHappened(root)].filter(Boolean).join('\n\n'), root);

export function profileNotes(root = getCallbackRoot()) {
  const brief = readFileSync(path.join(root, 'modes', '_brief.md'), 'utf8');
  // They never need it: whether a job pays too little is worked out here, from the post.
  return hidePrivatePay([brief, wishesOf(root), passedBecause(root), whatHappened(root), `## Work visas\n\n${workRights(readProfile().location)}`, `## Their CV\n\n${knownOf(root)}`].filter(Boolean).join('\n\n'), root);
}

export function waitingJobs(pipeline) {
  const seen = new Set();
  const jobs = [];
  for (const line of pipeline.split('\n')) {
    if (!line.startsWith('- [ ] ')) continue;
    const [url, company = '', title = '', ...rest] = line.slice(6).split('|').map((cell) => cell.trim());
    const id = jobId(url);
    if (!/^https?:\/\//.test(url) || seen.has(id)) continue;
    seen.add(id);
    const posted = rest.find((cell) => cell.startsWith('posted:'))?.slice(7).trim() ?? null;
    const place = rest[0] && !/^(posted|trust|note|rank|sal|yrs|closes):/.test(rest[0]) ? rest[0] : '';
    jobs.push({ id, url, company, title, place, posted });
  }
  return jobs;
}

/** The waiting list without the companies they avoid: they can say so after I found the post, and the post can write the name in another way. */
function toWeigh(root) {
  const waiting = waitingJobs(readText(path.join(root, 'data', 'pipeline.md')));
  const avoids = avoider(readText(path.join(root, 'data', 'blacklist.md')), loadNameBook(root, waiting.map(({ company }) => company)));
  // One on a site that keeps software out, from before that was known, would take the place of one I can read.
  return waiting.filter(({ company, url }) => !refusesSoftware(url) && !avoids(company, url));
}

/** The posts I found and no look has read yet. */
export function unreadJobs(root) {
  const reads = loadReads(root);
  return toWeigh(root).filter(({ id }) => !reads.has(id));
}
export const leftToRead = (root) => unreadJobs(root).length;

/** Jobs already in the tracker that never went through the waiting list. One that has ended is not worth a reading. */
export function trackedJobs(rows) {
  return rows.filter(({ status }) => !ENDED.test(status)).map((row) => ({ url: extractCellUrl(row.url), company: row.company, title: row.role, posted: row.notes?.match(/posted: (\d{4}-\d{2}-\d{2})/)?.[1] ?? null }))
    .filter((job) => job.url).map((job) => ({ id: jobId(job.url), place: '', ...job }));
}

/** A page that would not open, or a reading that failed, gets another chance on a later run. */
const TRIES = 3;
export const worthAnotherTry = (read) => read.state === 'unread' && (read.tries ?? 1) < TRIES;

const run = (script, args) => new Promise((resolve) => {
  execFile(process.execPath, [...KEEP_OUT, path.join(CODE_ROOT, script), ...args], { cwd: getCallbackRoot(), maxBuffer: 8e6, timeout: 60_000 },
    (err, stdout, stderr) => resolve({ code: err ? err.code ?? 1 : 0, stdout: String(stdout), stderr: String(stderr) }));
});

/** Oracle's hiring pages draw the post after they load, from a public address on the same site. This reads that address. */
export async function oraclePost(url, get = fetch) {
  const api = resolveAtsApi(url);
  if (api?.ats !== 'oraclecloud') return null;
  try {
    const res = await get(api.apiUrl, { headers: { 'user-agent': DEFAULT_USER_AGENT }, redirect: 'error', signal: AbortSignal.timeout(30_000) });
    if (isRefusal(res)) return { refused: true };
    const { items } = res.ok ? await res.json() : {};
    if (items?.length === 0) return { closed: "The employer's own hiring system no longer has it" };
    const [post] = items ?? [];
    const body = ['ExternalDescriptionStr', 'ExternalResponsibilitiesStr', 'ExternalQualificationsStr', 'CorporateDescriptionStr'].map((part) => jdHtmlToText(post?.[part])).filter(Boolean);
    return body.length ? { text: [post.Title, post.PrimaryLocation, ...body].filter(Boolean).join('\n\n'), posted: post.ExternalPostedStartDate?.slice(0, 10) } : null;
  } catch {
    return null; // the browser gets its turn
  }
}

/** The day the employer first put a post up, from its own hiring system. The list I found it on may give the day it was copied. */
export async function firstPosted(url, { facts = boardFacts, list = boardReader() } = {}) {
  const said = (await facts(url))?.posted;
  if (said) return said;
  // Some systems, such as Keka, give the date only on the list of all their jobs. Workday's list
  // has thousands, takes minutes, and says no more than the post does.
  const jobs = isJobBoard(url) || atsVendorOf(url) === 'workday' ? null : await list(boardOfPosting(url) || url, '');
  const postedAt = jobs?.find?.((job) => jobId(job.url) === jobId(url))?.postedAt;
  return postedAt ? new Date(postedAt).toISOString().slice(0, 10) : null;
}

/** The day a hiring system prints above its own post. The list of all their jobs has the same day, and can take half a minute to come. */
const dayAbove = (text) => text.slice(0, 600).match(/^Posted: (\d{4}-\d{2}-\d{2})$/m)?.[1];

/** An employer's feed can still hand out a post whose own words say it is over. */
export const saysClosed = (url, bodyText, title) => isClosureEvidence(classifyLiveness({ status: 200, requestedUrl: url, finalUrl: url, bodyText, expectedTitle: title }));

const MOVED = 'Its link now opens another page of theirs, so it has closed or moved';
const TOO_SHORT = 60;
// Japanese, Chinese and Thai put no spaces between words, so the platform's own word lists count them.
const WORDS = new Intl.Segmenter(undefined, { granularity: 'word' });
const wordsOf = (text) => [...WORDS.segment(text)].filter(({ isWordLike }) => isWordLike).map(({ segment }) => segment);
const NO_SPACES = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u;
/** How much of a title's own words a page repeats, from 0 to 1. Both are read without accents, as `titleTokens` does. */
const repeats = (title, text) => {
  const words = (NO_SPACES.test(title) ? wordsOf(title).flatMap(titleTokens) : titleTokens(title)).filter((word) => word.length > (NO_SPACES.test(word) ? 1 : 2));
  const page = text.normalize('NFKD').replace(/\p{Mn}/gu, '').toLowerCase();
  return words.length ? words.filter((word) => page.includes(word)).length / words.length : 1;
};
/** A page that never mentions the job, or has only its title and a button, describes no job: a form, a cookie notice, a list. */
export const describes = (text, title) => wordsOf(text).length >= TOO_SHORT && repeats(title, text) >= 0.25;

/** Whether a link to one job ended on another page: the list above it, or one that has lost the job's number and title. */
export function leftFor(from, to, text, title) {
  if (!URL.canParse(to ?? '')) return false;
  const [asked, landed] = [from, to].map((url) => new URL(url));
  const above = asked.hostname === landed.hostname && asked.pathname !== landed.pathname && asked.pathname.startsWith(landed.pathname.replace(/\/*$/, '/'));
  return above || (leftPosting(from, to) && repeats(title, text) < 0.5);
}

/** On some sites these links open the careers home page, and the job is at the same address under /us/en. On others they are the real ones. */
const GLOBAL_COPY = '/global/en/job/';

/**
 * What a job's link gives today: `text`, or why there is none. `url` is the address that works when the link itself no longer does.
 * @returns {Promise<{ text?: string, posted?: string | null, url?: string, closed?: string, refused?: boolean, empty?: boolean }>}
 */
export async function fetchPost(url, title = '', look = openPost) {
  if (refusesSoftware(url)) return { refused: true };
  const post = await look(url);
  if (post.seen) return seenOnly(url, post, title);
  if (!post.text) return post;
  if (leftFor(url, post.at, post.text, title)) {
    const there = url.replace(GLOBAL_COPY, '/us/en/job/');
    if (there === url) return { closed: MOVED };
    const copy = await fetchPost(there, title, look);
    return copy.text ? { ...copy, url: there } : copy;
  }
  if (saysClosed(url, post.text, title)) return { closed: "The post says it has closed" };
  return describes(post.text, title) ? { text: post.text, posted: post.posted ?? dayAbove(post.text) ?? await firstPosted(post.at ?? url) } : { empty: true };
}

const GONE = /not found|(?:can ?not|can.t|could ?n.t) find|no longer|does ?n.t exist|\b404\b/i;
/** The reader found no post, only a page: one that says the job is gone, or a post it missed. A page this long arrives with its middle cut out ("…"), so that is no post. */
async function seenOnly(url, { seen, at }, title) {
  if (leftFor(url, at, seen, title) && GONE.test(seen)) return { closed: MOVED };
  return describes(seen, title) && !seen.includes('\n…\n') ? { text: seen, posted: await firstPosted(at ?? url) } : {};
}

/** The employer's API first, a hidden browser second, also when the first gives too little to be a post. A site that says no is not asked a second way. */
export async function openPost(url, start = run, closed = closedToRobots) {
  if (await closed(url)) return { refused: true };
  let given = await oraclePost(url);
  if (given && !(given.text?.length < SHORT_POST)) return given;
  const list = resolveAtsApi(url);
  // These sites keep the page of a closed job up, text and button too: only their own list of jobs tells.
  if (list?.interpret && !(await closed(list.apiUrl))) {
    const open = await checkLivenessViaApi(url);
    if (open?.result === 'expired') return { closed: 'The site it is on no longer lists it' };
    if (open?.code === 'access_blocked') return { refused: true };
  }
  const api = await start('engine/fetch-jd.mjs', [url]);
  if (api.code === 0 && api.stdout.trim()) {
    given = { text: api.stdout };
    if (api.stdout.length >= SHORT_POST) return given;
  }
  if (api.code === 3) return { closed: 'The employer says it is closed' };
  if (api.code === 5) return { refused: true };
  const page = await start('engine/browser-extract.mjs', [url, '--max-chars', String(POST_CAP)]);
  try {
    const { text, closed, code, url: at, body_text: seen } = JSON.parse(page.stdout || page.stderr);
    if (code === 'access_blocked' || code === 'bot_challenge') return given ?? { refused: true };
    if (closed || code === 'unavailable') return { closed: 'The page says it is closed' };
    if (text || (seen && !given)) return { ...(text ? { text } : { seen }), at };
  } catch {
    // no readable page: reported below
  }
  return given ?? {};
}

const words = (title) => String(title).toLowerCase().replace(/[^\p{L}\p{N}+#]+/gu, ' ').trim(); // C++ and C# are two jobs

const LEGAL = /[\s,]+(?:inc|corp|corporation|llc|ltd|limited|gmbh|ag|se|pvt|private limited|pvt\.? ltd)\.?$/i;

/** One line for each opening, however many cities or boards it is on. A copy near them stays (`isNear`), and of those the newest. */
export function oneEach(jobs, isNear = () => false) {
  const best = new Map();
  for (const job of jobs) {
    const key = `${normalizeCompany(job.company.replace(LEGAL, ''))}|${words(job.title)}`;
    const last = best.get(key);
    const nearer = last && isNear(job) - isNear(last);
    if (!last || nearer > 0 || (nearer === 0 && String(job.posted ?? '') > String(last.posted ?? ''))) best.set(key, job);
  }
  return [...best.values()];
}

/** One title that Claude will not look at is no reason to read none of them. */
const ifRefused = (instead) => (err) => { if (err.refused) return instead; throw err; };

/** Whether a job is as near as it can be: from home when they want that, or in a city they named. When they live in one of those, only that one, because for any other they would move. */
export function nearThem({ cities = [], place = '', cv = '' }) {
  const [home] = contactFrom(cv).location.split(',');
  const atHome = buildLocationFilter({ allow: [home] });
  const lives = home ? cities.filter((city) => atHome(city)) : [];
  const near = [...(lives.length ? lives : cities), ...(/(?<!\b(?:no|not|never) )\bremote\b/i.test(place) ? ['Remote', 'Worldwide', 'Anywhere'] : [])];
  const isThere = buildLocationFilter({ allow: near });
  return (job) => Boolean(near.length && job.place) && isThere(job.place);
}

/** The openings worth reading, best first, and of those the ones near them before any other. `cv`: their history, for the tools in it and where they live. `wanted`: the companies they named or described. `avoid`: what they ruled out, so that none of it takes a place. `before`: what happened with jobs they applied to. When Claude refuses the list for one odd title, the first ones on it. `spare`: so many more, behind the others, for the places of those that turn out to be none. */
export async function choose(all, { work, place, cities, cv = '', wanted = '', avoid = '', before = '', working = true, ...them }, { ask = askClaude, limit = A_LOOK, spare = 0 } = {}) {
  const most = limit + spare;
  const isNear = nearThem({ cities, place, cv });
  const nearFirst = (list) => [...list.filter(isNear), ...list.filter((job) => !isNear(job))];
  const jobs = nearFirst(all).slice(0, TITLES_IN_ALL);
  const tools = [...extractSkills(cv)].slice(0, 25).join(', ');
  const last = isNew(them) ? '' : jobsOf(cv)[0]?.role;
  const { best } = await ask({
    task: 'first_pick', system: readFileSync(path.join(HERE, 'prompts', 'first-pick.md'), 'utf8'),
    schema: { type: 'object', additionalProperties: false, required: ['best'], properties: { best: { type: 'array', maxItems: most, items: { type: 'integer' } } } },
    // The list can have thousands of lines, so it comes first and the question last.
    prompt: `<openings>\n${jobs.map((job, i) => `${i + 1}. ${job.title} | ${job.company || 'company not given'} | ${job.place || 'place not given'} | ${job.posted ? `${Math.max(0, Math.floor((Date.now() - Date.parse(job.posted)) / 864e5))} days ago` : 'no date'}`).join('\n')}\n</openings>\n\nThey want: ${work}${tools && `\nTools on their CV: ${tools}`}\nWhere: ${place}\nExperience: ${isNew(them) ? `a new graduate${working ? '' : ' without a job yet, so internships count too, after the jobs that stay'}` : yearsWords(them)}${last ? `\nTheir last title: ${last}` : ''}${wanted ? `\n\n<companies_they_want>\n${wanted}\n</companies_they_want>` : ''}${avoid ? `\n\n<they_said_no_to>\n${avoid}\n</they_said_no_to>` : ''}${before ? `\n\n<what_happened_before>\n${before}\n</what_happened_before>` : ''}\n\nReturn up to ${most} numbers, best first.`,
    check: ({ best: made }) => (made.some((n) => n < 1 || n > jobs.length) ? `use only the numbers 1 to ${jobs.length}.` : new Set(made).size < made.length ? 'a number is there twice.' : null),
  }).catch(ifRefused({ best: jobs.slice(0, most).map((_, i) => i + 1) }));
  const chosen = best.map((n) => jobs[n - 1]);
  return [...nearFirst(chosen.slice(0, limit)), ...chosen.slice(limit)];
}

/** The posts that something they said since I read them can change, found with one question. Without an answer it can be any of them. @param {{ id: string }[]} jobs @param {string[]} said */
export async function changedBy(jobs, said, root, { ask = askClaude } = {}) {
  if (!jobs.length || !said.length) return [];
  const posts = jobs.map((job, i) => `<post>\n${i + 1}. ${job.title} | ${job.company} | ${job.place || 'place not given'}\n\n${loadPost(job.id, root)?.slice(0, POST_CAP) ?? ''}\n</post>`);
  const { again } = await ask({
    task: 'first_pick', system: readFileSync(path.join(HERE, 'prompts', 'read-again.md'), 'utf8'), prompt: `${posts.join('\n\n')}\n\n<new>\n${said.join('\n')}\n</new>`,
    schema: { type: 'object', additionalProperties: false, required: ['again'], properties: { again: { type: 'array', items: { type: 'integer' } } } },
    check: ({ again: made }) => (made.some((n) => n < 1 || n > jobs.length) ? `use only the numbers 1 to ${jobs.length}.` : null),
  }).catch((err) => { if (claudeIsAway(err)) throw err; return { again: jobs.map((_, i) => i + 1) }; });
  return jobs.filter((_, i) => again.includes(i + 1));
}

/** What stands under these headings in their profile, without its tables and my questions. */
const inTheirWords = (titles) => titles.flatMap((title) => { const said = theirWords(profileSections([title])).split('\n').filter((line) => /[\p{L}\d]/u.test(line) && !/^\s*[|#]/.test(line)).join(' '); return said ? `${title === 'Your Target Roles' ? 'In their own words' : title}: ${said}` : []; }).join('\n');

/** What one look reads: jobs already in the tracker, for at most half of it while new ones wait, then the best titles, and behind them `spare` more. The rest is for the next look. */
export async function bestToRead({ tracked = [], waiting }, limit, options) {
  if (tracked.length + waiting.length <= limit) return [...tracked, ...waiting];
  const own = tracked.slice(0, Math.max(Math.floor(limit / 2), limit - waiting.length));
  if (own.length === limit) return own;
  const { target_roles: roles, compensation } = readProfile();
  const where = { place: compensation?.location_flexibility ?? wherePerson().country, cities: wherePerson().cities, cv: history() };
  const newest = oneEach(waiting, nearThem(where)).sort((a, b) => String(b.posted ?? '').localeCompare(String(a.posted ?? '')));
  const avoid = hidePrivatePay([profileSections(['Dealbreakers (hard no)']).trim(), passedBecause()].filter(Boolean).join('\n\n'));
  return [...own, ...await choose(newest, { work: hidePrivatePay([(roles?.primary ?? []).join(', '), inTheirWords(['Your Target Roles', 'Work They Want Less Of', 'Your Natural Level & Company-Stage Calibration', 'Level They Want', 'Company Size They Want', 'What They Would Trade'])].filter(Boolean).join('\n')), wanted: hidePrivatePay(inTheirWords(['Companies They Want'])), ...where, avoid, before: whatHappened(), ...experienceOf() }, { ...options, limit: limit - own.length })];
}

/** The titles that are not for them, by job. */
export async function sortTitles(jobs, notes, { ask = askClaude } = {}) {
  const system = `${forCountry('sort-titles.md', wherePerson().country, placesAbroad())}\n${engineer(notes)}`;
  const batches = [];
  for (let i = 0; i < jobs.length; i += TITLES_AT_ONCE) batches.push(jobs.slice(i, i + TITLES_AT_ONCE));
  const dropped = new Map();
  await inParallel(batches, 4, async (batch) => {
    const { drop } = await ask({
      task: 'sort_titles', system, schema: SORT_SCHEMA,
      prompt: `Which of these should be dropped?\n\n${batch.map((j, i) => `${i + 1}. ${j.title} | ${j.company || 'company not given'} | ${j.place || 'place not given'}`).join('\n')}`,
      check: (data) => (data.drop.some((d) => d.n < 1 || d.n > batch.length) ? `use only the numbers 1 to ${batch.length}.` : null),
    }).catch(ifRefused({ drop: [] }));
    for (const { n, why } of drop) dropped.set(batch[n - 1].id, why);
  });
  return dropped;
}

function repostCounts(root) {
  const counts = new Map();
  let history;
  try {
    history = readFileSync(path.join(root, 'data', 'scan-history.tsv'), 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return counts;
    throw err;
  }
  // An agency lists the jobs of many employers under its own name, so one title there is many jobs.
  const { tracked_companies: companies, job_boards: boards } = searchSettings(root);
  const agencies = new Set([...(companies ?? []), ...(boards ?? [])].filter((entry) => entry?.aggregator === true).map(({ name }) => companyKey({ company: name })));
  for (const { appearances } of detectReposts(parseScanHistory(history).filter((row) => !agencies.has(companyKey(row))))) {
    for (const { url } of appearances) counts.set(jobId(url), appearances.length);
  }
  return counts;
}

/** The most `skills` can be when the first thing the post demands is not in what I know of them, as in a study. */
const WITHOUT_FIRST_MUST = 3;

/** Have Claude read one post. The place rule and the score are worked out here, not by Claude. */
export async function readPost(job, text, { country = wherePerson().country, system = readerPrompt(country, placesAbroad()), notes, them = forContracts(), ask = askClaude }) {
  const clean = text.slice(0, POST_CAP);
  const read = await ask({
    task: 'read_job', system: `${system}\n${engineer(notes)}`, schema: READ_SCHEMA, check: (data, attempt = 0) => checkRead(data, clean, notes, job) ?? (attempt ? null : unsaidEmployer(data, clean)), // the last one is asked once: a worry can have a better reason
    prompt: `Company: ${job.company || 'not given'}\nTitle: ${job.title || 'not given'}\nPlace on the listing: ${job.place || 'not given'}\nPosted: ${job.posted ?? 'not given'}\nToday: ${localToday()}${noteOn(clean)}\n\n<post>\n${clean}\n</post>`,
  });
  // The only years it asks for can be ones that nobody has, and then it asks for none.
  const tooMany = nobodyHas(clean);
  if (tooMany.some(({ years }) => years === read.min_years) && !yearsIn(tooMany.reduce((rest, { words }) => rest.replaceAll(words, ' '), inDigits(clean))).includes(read.min_years)) read.min_years = null;
  const upTo = read.min_years && inDigits(clean).match(new RegExp(`(?<![\\d.])${String(read.min_years).replace('.', '\\.')}\\s*(?:-|–|—|to)\\s*(\\d{1,2})\\s*(?:years?|yrs?)\\b`, 'i'))?.[1];
  if (Number(upTo) > read.min_years) read.max_years = Number(upTo);
  if (read.pay && paysByDay(`${job.title}\n${clean}`)) read.pays_by_day = true;
  read.pay_below_floor = underMinimum(read.pay, undefined, undefined, read.pays_by_day);
  if (read.legal_name && inventedQuote([read.legal_name], clean)) read.legal_name = null; // the name on the listing, or one it knew: not worth a second reading
  if (read.closes_on && !isDay(read.closes_on)) read.closes_on = null;
  if (read.contract && !runsFor(read.contract)) read.contract.months = null;
  read.ends = endsSoon(read, { title: job.title, them });
  if (read.first_must?.shown === false) read.fit.skills = Math.min(read.fit.skills, WITHOUT_FIRST_MUST);
  if (read.open_to_them === 'no' && !read.dealbreakers.length) read.dealbreakers.push({ what: `It is not open to people ${country ? `in ${country}` : 'where you live'}`, quote: null });
  return { read, score: fitScore(read) };
}

const engineer = (notes) => `<engineer>\n${notes}\n</engineer>`;
/** The places they picked to work in when one is not in their own country, otherwise none. A place I do not know counts as abroad: a few titles too many is better than losing the very job they asked for. */
export function placesAbroad(root) {
  const { country, cities } = wherePerson(root);
  const profile = readProfile(root);
  return codesOf(country).size && !cities.every((place) => isAtHome(place, profile)) ? cities : [];
}
/** A prompt for where they live. A line that starts with {abroad} is only for someone who also picked a place in another country. */
function forCountry(prompt, country, places) {
  const text = readFileSync(path.join(HERE, 'prompts', prompt), 'utf8').replaceAll('{country}', country || 'their own country');
  return places.length ? text.replaceAll('{abroad}', '').replaceAll('{places}', places.join(', ')) : text.replace(/^\{abroad\}.*\n/gm, '');
}
export const readerPrompt = (country, places = []) => `${forCountry('read-job.md', country, places)}\n\n${marketRules('read')}`;

const REFUSED = "This site does not let me read it. Paste the text of the post and I will read that";

/** Longer than I read, or cut before it came to me: the engine writes a notice where it cuts a post (TRUNCATION_NOTICE in engine/lib/jd-page-fetch.mjs). */
const isCut = (text) => text.length > POST_CAP || text.includes('[Job description truncated here');

/** What the code finds in a post without Claude: the words that speak against it, the date it gives itself, and whether I read only its first part. */
export const factsIn = (text, job) => ({ signs: postSigns(text, job), says_posted: saysPosted(text), cut: isCut(text) });

/** With fewer years than this somebody is new to the work, and no employer answers them who asks for so many more. */
export const FEW_YEARS = 3;
const TOO_FAR = 3;
const FOR_BEGINNERS = /\b(?:junior|jr|freshers?|graduates?|trainees?|interns?|internship|apprentice|entry[- ]level|campus)\b/i;
const OPEN_TO_THEM = /\b(?:freshers?|entry[- ]level|(?:recent|new|fresh) graduates?|no (?:prior |previous |work )?experience)\b|\b(?:up to|(?:less|fewer|no more|not more) than|under|below|max(?:imum)?(?: of)?) \d+ (?:years?|yrs?)\b/i;
/** "3+ years", "2-4 yrs" and "5 to 8 years". A company that is older than fifteen speaks of itself. */
const YEARS_ASKED = /(?<![\d.,$₹€£-])(\d|1[0-5])(?:\.\d)?\s*(?:\+|plus)?\s*(?:(?:-|–|—|to)\s*\d{1,2}\s*\+?)?\s*(?:years?|yrs?)\b/gi;
/**
 * The years a post asks for, when they are far more than somebody new to the work has. Then no call to Claude is spent on it, and its place goes to the next one.
 * Of 158 posts that were read for beginners 58 asked for three years or more, and the only good one of those had "Junior" in its title. Null when it is not plain.
 * @param {{ years: number | null, doctorate: number | null }} them
 */
export function tooFarOff(text, title, { years, doctorate }) {
  if (years === null || years >= FEW_YEARS || doctorate !== null || FOR_BEGINNERS.test(title) || OPEN_TO_THEM.test(text)) return null;
  const asked = [...text.matchAll(YEARS_ASKED)].filter(({ index, 0: words }) => /\bexperienced?\b|\bexp\b/i.test(text.slice(Math.max(0, index - 50), index + words.length + 60))).map(([, n]) => Number(n));
  const least = Math.min(...asked);
  return asked.length && least - years >= TOO_FAR ? least : null;
}

/** What one run needs to read jobs: whose pages are whose, and the engine's search for an employer's own post. `mayLeave`: whether a job can be left out for its years. One they gave me, or asked me to read, never is. */
export function jobReader(root, { ask, open = fetchPost, find, askSite, reach = isOnline, mayLeave = () => false } = {}) {
  find ??= employerFinder(root, { open });
  const reads = loadReads(root);
  const notes = profileNotes(root);
  const reposts = repostCounts(root);
  const known = loadKnown(root);
  const { country } = wherePerson(root);
  const them = experienceOf(readProfile(root));
  const system = readerPrompt(country, placesAbroad(root));
  const save = (entry) => { reads.set(entry.id, entry); saveRead(entry, root); return entry; };
  const failing = []; // the readings that failed since the last good one
  /** What they told me about a job, also while I was reading it: on its own link, or on the one it was found by. */
  const told = (...ids) => { const now = loadReads(root); const { said, said_of } = ids.map((id) => now.get(id)).find((one) => one?.said) ?? {}; return { said, said_of }; };
  /** Whose page a link is on. When its address leaves a doubt, the employer's own site is asked, once for each board. */
  const whose = async (url, company, post) => {
    const page = ownPage(url, company, { ...known, post: () => post });
    if (page.own || !page.why) return page;
    await findOwners([{ url, company }], { root, reach, ...(askSite && { askSite }) });
    known.owners = loadKnown(root).owners;
    return ownPage(url, company, { ...known, post: () => post });
  };
  /** Read one job and keep what was learned. `pasted` is the post's text when I have it, and `reading` is an earlier reading that still holds. */
  return async function readJob(job, { pasted = null, reading = null, step = () => {} } = {}) {
    const now = () => new Date().toISOString();
    step('Opening the post');
    let post = pasted ? { text: pasted } : await open(job.url, job.title);
    let entry = { ...job, at: job.at ?? now(), ...(!pasted && post.text && { opened: now() }), ...(post.url && { url: post.url, listed: job.listed ?? job.url }), posted: post.posted ?? job.posted, reposts: reposts.get(job.id) ?? 1 };
    const asks = mayLeave(job) && !post.closed && post.text ? tooFarOff(post.text, job.title, them) : null;
    if (asks) return save({ ...entry, state: 'dropped', why: `It asks for ${asks} years or more, and you have ${them.years < 1 ? 'less than one' : them.years}.` });
    let page = post.closed ? null : await whose(entry.url, job.company, post.text);
    if (job.company && job.title && (page ? !page.own : ownPage(job.url, job.company, known).jobBoard)) {
      step(`Looking for this job on ${ownersOf(job.company)} own site`);
      const theirs = await find({ ...job, place: [job.place, reading?.read.city].filter(Boolean).join(' ') }, post.text ?? null);
      if (theirs.url) {
        const other = jobId(theirs.url) !== job.id; // the employer may list the very post I have
        if (other) save({ ...job, at: now(), state: 'dropped', why: "The employer's own post took its place", to: jobId(theirs.url) });
        entry = { ...entry, id: jobId(theirs.url), url: theirs.url, place: theirs.place || job.place, posted: theirs.posted ?? null, listed: job.listed ?? job.url, opened: now() };
        const before = reads.get(entry.id);
        if (other && (before?.state === 'read' || before?.state === 'closed')) return save({ ...before, ...told(entry.id, job.id), listed: entry.listed });
        post = { text: theirs.text ?? post.text };
        page = await whose(entry.url, job.company, post.text);
      } else {
        if (await reach()) entry = { ...entry, not_found: theirs.why, looked: now() }; // without internet I have not looked
        if (theirs.closed) post = { closed: theirs.why };
      }
    }
    let result;
    if (post.closed) {
      result = { state: 'closed', trust: { verdict: 'closed', reasons: [post.closed] } };
    } else if (!post.text) {
      result = { state: 'unread', why: post.refused ? REFUSED : post.empty ? "The page does not describe the job" : 'The page could not be read', empty: post.empty };
    } else {
      Object.assign(entry, factsIn(post.text, entry)); // from the raw text: savePost takes out what a person cannot see, and that is where a trick would be
      const text = savePost(entry.id, post.text, root);
      step('Reading the post');
      try {
        const { read, score } = reading ?? await readPost(entry, text, { country, system, notes, ask });
        failing.length = 0;
        result = read.one_job === false ? { state: 'unread', why: 'The page is not one job post', empty: true, tries: TRIES } : { state: 'read', read, score };
      } catch (err) {
        if (beyondThePost(err)) throw err;
        if (!err.refused && failing.push(entry.id) >= IN_A_ROW) {
          for (const id of failing) if (reads.get(id)?.state === 'unread') save({ ...reads.get(id), tries: 0 }); // it was not the posts
          throw new Error(KEEPS_FAILING, { cause: err });
        }
        result = { state: 'unread', why: err.message };
      }
    }
    const before = reads.get(entry.id);
    entry = { ...entry, ...told(entry.id, job.id), ...result, ...(result.state === 'unread' && !result.tries && { tries: (before?.tries ?? (before ? 1 : 0)) + 1 }) };
    const company = entry.read?.company || job.company;
    if (entry.state !== 'closed' && company !== job.company) page = await whose(entry.url, company, post.text);
    return save({ ...entry, trust: entry.state === 'closed' ? entry.trust : judge(entry, { company, page }) });
  };
}

/** Nothing they said since makes an open job under this worth a second reading. */
const NEAR_ENOUGH = 3.4;
/** The most posts read again in a day. The rest waits for the next one. */
const AGAIN_A_DAY = 40;
const POSTS_AT_ONCE = 25;
/** The most posts held against what they said, the best first. Each is sent whole, and nobody gets to the ones behind these. */
const CHECKED_AT_MOST = 100;
/** The same for all that they say in one day. What does not fit waits for the next day, and is asked about together. */
const CHECKED_A_DAY = 200;
/** A job that a limit held back is read again for this long after I found it, once they take the limit back. Older ones have mostly closed. */
const HELD_BACK_DAYS = 30;
const ON_THEIR_CV = 'On their CV: ';
/** What decides about a job, one line for each thing they said, wrote or showed. Their pay is left out: code compares it. */
const decides = (root) => {
  const lines = (text) => hidePrivatePay(text, root).split('\n').map((line) => line.trim()).filter((line) => /[\p{L}\d]/u.test(line) && !/^#|\[private\]/.test(line)).map((line) => line.replace(/ on \d{4}-\d\d-\d\d(?=: ")/g, '')); // the same words said on another day are not new
  return [...new Set([...lines(wishesOf(root)), ...lines(knownOf(root)).map((line) => `${ON_THEIR_CV}${line}`)])];
};
const readForFile = (root) => path.join(root, 'data', 'read-for.json');
/** What I did today for the older readings: how many I `read` again, and how many posts I `checked` against something new. */
const todayOf = ({ day, read, checked }) => (day === localToday() ? { read: read > 0 ? read : 0, checked: checked > 0 ? checked : 0 } : { read: 0, checked: 0 });
/** data/read-for.json: what I knew of them when I last looked at the older readings again (`lines`), and which jobs are `left` to read. One I cannot use says nothing. */
function readFor(root) {
  const last = readJson(readForFile(root));
  return Array.isArray(last?.lines) ? { ...last, left: Array.isArray(last.left) ? last.left : [], ...todayOf(last) } : null;
}
/** Write down what I know of them now, when nothing says what it was: from then on a change can be seen. */
export function noteWhatIKnow(root) {
  if (!readFor(root) && loadReads(root).size && existsSync(path.join(root, 'modes', '_profile.md'))) writeWhole(readForFile(root), JSON.stringify({ lines: decides(root), left: [], day: localToday(), read: 0 }));
}
const isSame = (before, lines) => String(before) === String(lines);
/** A look begins: what I read from now on, I read with all of this in mind. `look`: since when that is so. */
export function noteLook(root) {
  noteWhatIKnow(root);
  const last = readFor(root);
  if (!last) return;
  const lines = decides(root);
  if (!isSame(last.look?.lines, lines)) writeWhole(readForFile(root), JSON.stringify({ ...last, look: { at: new Date().toISOString(), lines } }));
}
/** What is new, and what they took back. A line of their CV says something about a job only with a skill that no line had before, and one that is gone takes nothing back. */
function changedSince({ lines: before }, lines) {
  const isCv = (line) => line.startsWith(ON_THEIR_CV);
  const shown = extractSkills(before.filter(isCv).join('\n'));
  return {
    said: lines.filter((line) => !before.includes(line) && (!isCv(line) || [...extractSkills(line)].some((skill) => !shown.has(skill)))),
    gone: before.filter((line) => !lines.includes(line) && !isCv(line)),
  };
}
/** Is there a reading to look at again? */
export function toReadAgain(root) {
  const last = readFor(root);
  if (!last) noteWhatIKnow(root);
  const { said, gone } = last ? changedSince(last, decides(root)) : { said: [], gone: [] };
  return ((said.length > 0 || gone.length > 0) && last.checked < CHECKED_A_DAY) || (last?.left.length > 0 && last.read < AGAIN_A_DAY);
}
/**
 * Read an open job again when a wish, a limit or a skill on their CV that is newer than its reading can change it, and one that a limit held back when they took that limit back. Each change is asked about once.
 * The old reading stays until the new one is there.
 */
export async function readAgain(root, { ask, step = () => {} } = {}) {
  const last = readFor(root);
  if (!last) return noteWhatIKnow(root);
  const lines = decides(root);
  // What the last look read is left alone, unless they told me something after it began.
  const before = isSame(last.look?.lines, lines) ? last.look.at : new Date().toISOString();
  const save = () => writeWhole(readForFile(root), JSON.stringify(now));
  const reads = loadReads(root);
  const shown = loadJobs(root, { years: yearsOfExperience(root) }).filter((job) => !job.tracked && /^(?:best|stretch|weak)$/.test(viewOf(job)) && reads.get(job.id)?.state === 'read' && loadPost(job.id, root));
  const isRecent = ({ foundAt }) => Date.now() - Date.parse(foundAt) < HELD_BACK_DAYS * 86_400_000;
  const entries = (jobs) => jobs.map(({ id }) => reads.get(id));
  const [open, held] = [entries(shown.filter(({ score }) => score >= NEAR_ENOUGH)), entries(shown.filter((job) => job.score < NEAR_ENOUGH && job.read.dealbreakers?.length && isRecent(job)))];
  const { said, gone } = changedSince(last, lines);
  const old = (jobs, about) => (about.length ? jobs.filter((entry) => (entry.read_at ?? entry.at) < before).slice(0, CHECKED_AT_MOST) : []);
  const toCheck = [[old(open, said), said], [old(held, gone), gone.map((line) => `They took this back: ${line}`)]];
  const checked = last.checked + toCheck.reduce((sum, [jobs]) => sum + jobs.length, 0);
  const isFull = checked > CHECKED_A_DAY; // then what is new stays new
  const now = { ...last, lines: isFull ? last.lines : lines, day: localToday(), checked: Math.min(checked, CHECKED_A_DAY) };
  const asked = isFull ? [] : toCheck.flatMap(([jobs, about]) => Array.from({ length: Math.ceil(jobs.length / POSTS_AT_ONCE) }, (_, i) => [jobs.slice(i * POSTS_AT_ONCE, (i + 1) * POSTS_AT_ONCE), about]));
  const changed = [];
  await inParallel(asked, 3, async ([jobs, about]) => { changed.push(...await changedBy(jobs, about, root, ask && { ask })); });
  // What a limit held back comes first: they see nothing of it now. One that closed meanwhile is not waited for.
  const waiting = [...held, ...open].filter(({ id }) => last.left.includes(id) || changed.some((job) => job.id === id));
  now.left = waiting.map(({ id }) => id);
  save();
  const jobs = waiting.slice(0, Math.max(0, AGAIN_A_DAY - now.read));
  const [notes, { country }, them] = [profileNotes(root), wherePerson(root), forContracts(root)];
  const system = readerPrompt(country, placesAbroad(root));
  let done = 0;
  await inParallel(jobs, 6, async (job) => {
    try {
      const made = await readPost(job, loadPost(job.id, root), { country, system, notes, them, ...(ask && { ask }) });
      // It can have closed while I read, or they said something about it. `at` says when I found it, so it stays.
      const entry = loadReads(root).get(job.id);
      if (made.read.one_job !== false && entry?.state === 'read') saveRead({ ...entry, ...made, read_at: new Date().toISOString() }, root);
    } catch (err) {
      if (beyondThePost(err)) throw err;
    }
    now.left = now.left.filter((id) => id !== job.id);
    now.read += 1;
    save();
    done += 1;
    step(`Read ${done} of ${jobs.length} jobs again`);
  });
}

/** Read these, so many at once. One that could not be read costs them no place: the next of `spare` begins in its stead, at once. */
export async function readEach(jobs, { spare = [], parallel, readJob, say = console.log }) {
  const next = [...spare];
  let [done, all] = [0, jobs.length];
  const readOne = async (job) => {
    say(`reading | ${job.company} | ${job.title}`);
    const result = await readJob(job);
    const instead = result.state === 'read' ? undefined : next.shift();
    done += 1;
    if (instead) all += 1;
    say(`${done}/${all} ${result.state} ${result.score ?? ''} ${result.trust?.verdict ?? ''} | ${job.company} | ${job.title}`);
    if (instead) await readOne(instead);
  };
  await inParallel(jobs, parallel, readOne);
}

async function main() {
  const args = process.argv.slice(2);
  const usage = 'Usage: node agent/read-jobs.mjs [--best N | --limit N [--spare N]] [--parallel N] [--picked] [--by-years]';
  validateFlags(args, ['--best', '--limit', '--spare', '--parallel', '--picked', '--by-years', '--help'], usage, { valueFlags: ['--best', '--limit', '--spare', '--parallel'], requireOperand: true, rejectPositionals: true });
  if (hasFlag(args, '--help')) {
    console.log(usage);
    return;
  }
  const root = getCallbackRoot();
  const reads = loadReads(root);
  const best = flagValue(args, '--best');
  if (best) noteLook(root);
  const notes = profileNotes(root);
  const waiting = toWeigh(root);
  const listed = new Set(waiting.map((job) => job.id));
  const toRead = (job) => !reads.has(job.id) || worthAnotherTry(reads.get(job.id));
  const tracked = trackedJobs(loadTrackerRows(root).rows).filter((job) => !listed.has(job.id) && toRead(job));
  // They take places among the best of this look, so a change in what they want costs no more than any other morning.
  const second = best ? secondLook(root) : null;
  const open = [...waiting.filter(toRead), ...(second?.jobs ?? [])];
  const orStop = (err) => { throw beyondThePost(err) ? err : new Error(KEEPS_FAILING, { cause: err }); };
  const limit = Number(flagValue(args, '--limit') ?? Infinity);
  const jobs = best ? await bestToRead({ tracked, waiting: open }, Number(best), { spare: Math.ceil(Number(best) / 2) }).catch(orStop) : [...tracked, ...open].slice(0, limit);
  console.log(`${jobs.length} of ${tracked.length + open.length} jobs to read`);
  const at = () => new Date().toISOString();

  // `--picked`: the titles were chosen a moment ago, so none of them is judged twice.
  const dropped = hasFlag(args, '--picked') ? new Map() : await sortTitles(jobs, notes).catch(orStop);
  for (const job of jobs) if (dropped.has(job.id)) saveRead({ ...job, at: at(), state: 'dropped', why: dropped.get(job.id) }, root);
  const kept = jobs.filter((job) => !dropped.has(job.id));
  const [keep, spare] = best ? [kept.slice(0, Number(best)), kept.slice(Number(best))] : [kept, [...tracked, ...open].slice(limit, limit + Number(flagValue(args, '--spare') ?? 0))];
  console.log(`${dropped.size} dropped by title, ${keep.length} to read in full`);

  const mayLeave = (job) => (Boolean(best) || hasFlag(args, '--by-years')) && !tracked.includes(job);
  await readEach(keep, { spare, parallel: Number(flagValue(args, '--parallel') ?? 6), readJob: jobReader(root, { mayLeave }) });
  second?.done();
}

if (isMainModule(import.meta.url)) {
  main().catch(sayWhy);
}
