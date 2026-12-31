/**
 * Is this job real? A verdict from facts we can check, with the reason for each point against it.
 *   verified    it opened, on a page that is the employer's own, and nothing I look for speaks against it
 *   check       something needs a look before the user spends time on it
 *   fake        it shows a sign that real employers do not
 *   closed      the employer's own page says it is over
 */
import { boardOfPosting } from '../engine/confirm-at-employer.mjs';
import { isAggregatorUrl } from '../engine/url-key.mjs';
import { checkedBoards, loadOwners, ownersOf, whoseBoard } from './boards.mjs';
import { loadReads, saveNote } from './job-reads.mjs';
import { refusesSoftware } from '../engine/lib/refused.mjs';
import { hostOf } from '../engine/lib/same-job.mjs';
import { SIGNS } from './signs.mjs';

export const OLD_AFTER_DAYS = 60;
const REPOSTED_TOO_OFTEN = 3;

// Hiring systems the engine has no reader for. The employer runs its own page on each of them.
export const HIRING_SYSTEMS = /(?:^|\.)(?:workable\.com|eightfold\.ai|dayforcehcm\.com|sapsf\.(?:com|eu)|darwinbox\.(?:in|com)|pyjamahr\.com|paylocity\.com|kula\.ai|careerpuck\.com|icims\.com|successfactors\.(?:com|eu)|taleo\.net|keka\.com|turbohire\.co|avature\.net|jobvite\.com|bamboohr\.com|greenhouse\.io|lever\.co)$/;
/** Sites that list other companies' jobs. Add one here and the whole app treats its links as "Check first". The engine's own list is about reposting sites and also decides which tracker rows merge, so it stays as it is. */
const JOB_BOARDS = new Set(`linkedin.com naukri.com naukrigulf.com cutshort.io hiring.cafe hiringcafe.com instahyre.com wellfound.com angel.co iimjobs.com hirist.com hirist.tech apna.co
  shine.com timesjobs.com freshersworld.com internshala.com updazz.com placementindia.com unstop.com hirect.in hasjob.co uplers.com weekday.works weekday.technology jobs.weekday.works clanx.ai
  turing.com toptal.com crossover.com arc.dev upwork.com freelancer.com contra.com usebraintrust.com andela.com jobgether.com jobright.ai simplify.jobs tealhq.com himalayas.app
  ycombinator.com workatastartup.com speedrun-talent-network.com trueup.io startup.jobs remoterocketship.com remoteok.com remoteok.io remotive.com weworkremotely.com workingnomads.com
  jobspresso.co dailyremote.com jobicy.com nodesk.co 4dayweek.io getonbrd.com arbetsformedlingen.se echojobs.io devitjobs.com aijobs.net ai-jobs.net levels.fyi otta.com welcometothejungle.com dice.com ziprecruiter.com
  simplyhired.com builtin.com jobleads.com bebee.com jobilize.com whatjobs.com learn4good.com xing.com arbeitsagentur.de totaljobs.com reed.co.uk seek.com.au jobstreet.com jobsdb.com bayt.com gulftalent.com`.split(/\s+/));
/** Boards with a site for each country: indeed.co.uk, de.indeed.com, foundit.sg. */
const BOARD_NAMES = /(?:^|\.)(?:indeed|glassdoor|monster|foundit|stepstone|jooble|talent|careerjet|adzuna)\.(?:com?\.)?[a-z]{2,3}$/;
/** Boards that post other companies' jobs from an account of their own on a hiring system. */
const BOARD_ACCOUNTS = /^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?(?:jobgether|weekdayworks|weekday|uplers|cutshort)(?:\/|$)/i;

/** A link to a site that lists other companies' jobs, so it is never the employer's own. */
export function isJobBoard(url) {
  const host = hostOf(url);
  if (!host) return false;
  const inList = host.split('.').some((_, i, parts) => JOB_BOARDS.has(parts.slice(i).join('.')));
  return inList || BOARD_NAMES.test(host) || isAggregatorUrl(url) || (Boolean(boardOfPosting(url) || HIRING_SYSTEMS.test(host)) && BOARD_ACCOUNTS.test(new URL(url).pathname));
}

/** What tells one company's pages from another's: a checked list, and the employers I have asked. */
export const loadKnown = (root) => ({ checked: checkedBoards(root), owners: loadOwners(root) });

/** Whether this link is the company's own page, with how I know or why I doubt it. A job board, a form or a chat link never is. */
export function ownPage(url, company, known) {
  if (!hostOf(url) || !company) return { own: false, why: null };
  return isJobBoard(url) ? { own: false, why: null, jobBoard: true } : whoseBoard(url, company, known);
}

/** A careers page or a home page, with nothing in its address that names one job. */
function notOneJob(url) {
  const { pathname, search } = new URL(url);
  if (/\d{3}/.test(search)) return null;
  if (pathname === '/') return 'The link opens a home page, not this job';
  return /^\/(?:[a-z]{2}\/)?(?:careers?|jobs?|join(?:-us)?|open-?(?:roles|positions)|work-with-us)\/?$/i.test(pathname) ? 'The link opens a page about all their jobs, not this one' : null;
}

const WHOSE = {
  list: (company) => `on ${ownersOf(company)} own careers page`,
  site: (company) => `on the careers page that ${ownersOf(company)} own site links to`,
  domain: (company) => `on ${ownersOf(company)} own site`,
  name: (company) => `on a careers page in ${ownersOf(company)} name`,
  contract: (company) => `on a careers page in ${ownersOf(company)} name`,
};

/** Signs only a reader can find, beside the ones the code finds in the words themselves. */
const ALL_SIGNS = {
  ...SIGNS,
  mail: { why: "The address it gives only looks like the company's" },
  personal: { why: 'It asks you to apply through a personal contact' },
  scam: { why: "It says something real employers do not" },
  other: { why: 'It describes another company' },
};
const contactKind = (quote) => (SIGNS.contact.says.test(quote) || /telegram|\bt\.me\b/i.test(quote) ? 'contact' : SIGNS.mailbox.says.test(quote) ? 'mailbox' : /whats ?app/i.test(quote) ? 'whatsapp' : 'personal');

/** Whether a sign says that nobody real is hiring. The others say something about the job itself. */
const doubtsIt = ({ kind }) => Boolean(ALL_SIGNS[kind].fake) || /^(?:mailbox|whatsapp|personal|scam)$/.test(kind);

/** Everything in the post that speaks against it. When they told me it is real, what made it look fake no longer counts. */
export const signsOf = (entry) => { const all = allSigns(entry); return saidOf(entry) === 'real' ? all.filter((sign) => !doubtsIt(sign)) : all; };

/** The gravest first: what no real employer does, then what a stranger could use against them, then what only says that nobody real is hiring. */
const gravity = (sign) => (ALL_SIGNS[sign.kind].fake ? 0 : /^(?:papers|scam)$/.test(sign.kind) ? 1 : doubtsIt(sign) ? 2 : 3);

const plain = (quote) => ` ${quote.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;
/** Whether the other signs already quote all of these words. */
const isSaid = (quote, others) => !others.reduce((left, other) => (other.includes(left) ? '' : left.replace(other, ' ')), plain(quote)).trim();

/** What the code matched, and what Claude noticed. One of each kind, the worst first. */
function allSigns({ signs = [], read }) {
  const noticed = !read ? [] : [
    ['money', read.asks_for_money], [contactKind(read.off_platform_contact ?? ''), read.off_platform_contact], [SIGNS.filled.says.test(read.no_real_opening ?? '') ? 'filled' : 'pool', read.no_real_opening],
    ['ai', read.aimed_at_ai], ['other', read.other_employer], ['scam', read.scam_sign],
  ].filter(([, quote]) => quote).map(([kind, quote]) => ({ kind, quote }));
  if (read?.employer_type === 'staffing_firm') noticed.push({ kind: 'recruiter', quote: null });
  const all = new Map();
  for (const sign of [...signs, ...noticed]) if (!all.has(sign.kind)) all.set(sign.kind, sign);
  const { quote } = all.get('scam') ?? {};
  if (quote && isSaid(quote, [...all.values()].flatMap((sign) => (sign.kind !== 'scam' && sign.quote ? plain(sign.quote) : [])))) all.delete('scam'); // the same thing, said less exactly
  return [...all.values()].sort((a, b) => gravity(a) - gravity(b));
}

/**
 * @param {{ closed?: string | null, url: string, company: string, page: { own: boolean, by?: string, why?: string | null }, signs?: { kind: string, quote: string | null }[], elsewhere?: { kind: string, quote: string | null }[],
 *           opened: string | null, ageDays: number | null, reposts: number, read: boolean, empty?: boolean, employerNamed: boolean, notFound?: string | null }} facts
 *   `elsewhere`: signs in another copy of the same job
 */
export function trustVerdict({ closed, url, company, page, signs = [], elsewhere = [], opened, ageDays, reposts, read, empty, employerNamed, notFound }) {
  if (closed) return { verdict: 'closed', reasons: [closed] };
  const fake = [];
  const check = [];
  const say = ({ kind, quote }) => (quote ? `${ALL_SIGNS[kind].why}: "${quote}"` : ALL_SIGNS[kind].why);
  // Papers can be a clumsy habit of a real employer. Their word that it is real leaves that warning.
  const never = (sign) => ALL_SIGNS[sign.kind].fake || (!page.own && (doubtsIt(sign) || sign.kind === 'papers'));
  for (const sign of signs) (never(sign) ? fake : check).push(say(sign));
  // A stranger can copy a real post and add a fee to it. The employer's own page stays real, and the copy is worth knowing about.
  for (const sign of elsewhere) (never(sign) && !page.own ? fake : check).push(`Another copy of this post is different. ${say(sign)}`);
  const refuses = refusesSoftware(url);
  if (refuses) check.push(`${refuses} does not let me read it, so I cannot check it is still open. Open it yourself before you spend time on it`, ...(notFound ? [notFound] : []));
  else if (!page.own) check.push(page.why ?? notFound ?? "It is not on the employer's own careers page");
  if (/^https?:/.test(url) && notOneJob(url)) check.push(notOneJob(url));
  if (!employerNamed) check.push("It does not name the employer");
  if (ageDays === null && page.own) check.push('It gives no date, so I cannot tell how old it is');
  else if (ageDays > OLD_AFTER_DAYS) check.push('It is an old post, so the job may be filled already');
  if (reposts >= REPOSTED_TOO_OFTEN) check.push(`I have come across it ${reposts} times, each time as a new post`);
  if (!opened && !refuses) check.push("I only have the text you gave me. I have not opened its page");
  if (!read) check.push(empty ? "The page does not describe the job" : "I could not read the full post");
  if (fake.length) return { verdict: 'fake', reasons: [...fake, ...check] };
  if (check.length) return { verdict: 'check', reasons: check };
  return { verdict: 'verified', reasons: [`The page opened on ${dayWords(opened)}, ${WHOSE[page.by](company)}, and I found no warning signs`] };
}

/** The day I last opened a job's page, or null when I never have. An old reading of a site that refuses software counts for nothing. */
export const openedOn = (entry) => (entry.opened === null || refusesSoftware(entry.url) ? null : entry.opened ?? entry.checked ?? entry.at);

/** Days since the employer posted it, or null when only a job board gives a date: theirs is the day it was copied. A day that is still to come is no such date, and it is tomorrow already in some places. */
export function ageOf(entry, page, now = new Date()) {
  const at = Date.parse([page.jobBoard ? null : entry.posted, entry.says_posted].filter(Boolean).sort()[0] ?? '');
  return Number.isNaN(at) || at - now > 86_400_000 ? null : Math.max(0, Math.floor((now - at) / 86_400_000));
}

/** What the person can tell me about a job. They looked, so it beats anything I found. */
const CORRECTIONS = {
  closed: () => ({ verdict: 'closed', reasons: ["You told me it has closed"] }),
  not_real: () => ({ verdict: 'fake', reasons: ["You told me it is not real"] }),
  not_them: (company) => ({ verdict: 'check', reasons: [`You told me it is not from ${company}`] }),
};
/** These two take a doubt of mine away. What else I found stays. */
const THEIR_WORD = { open: 'You told me it is still open', real: 'You told me it is real' };

/** What they told me about a job, while it holds. The post can change after that: "still open" ends when it closes in another way, and "real" when it shows a new sign. */
export function saidOf(entry) {
  // Old readings kept a free mail address as "contact".
  const knew = (kind) => entry.said_of?.includes(kind) || (kind === 'mailbox' && entry.said_of?.includes('contact'));
  const changed = entry.said === 'open' ? entry.state === 'closed' && entry.trust?.reasons[0] !== entry.said_of
    : entry.said === 'real' && allSigns(entry).some((sign) => doubtsIt(sign) && !knew(sign.kind));
  return changed ? null : entry.said ?? null;
}

/**
 * Keep a correction from the person, or take it back with null. It holds through every later reading.
 * @param {string[]} ids every listing of the job: `job.ids` @param {keyof typeof CORRECTIONS | keyof typeof THEIR_WORD | null} said
 */
export function correctJob(ids, said, root) {
  if (said !== null && !Object.hasOwn({ ...CORRECTIONS, ...THEIR_WORD }, said)) throw new Error(`I do not know the correction "${said}".`);
  const reads = loadReads(root);
  // What it was that they told me is wrong, so that I notice when there is something new.
  const about = (entry) => ({ open: entry?.trust?.reasons[0], real: entry && allSigns(entry).map(({ kind }) => kind) })[said] ?? null;
  for (const id of ids) saveNote(id, { said, said_of: about(reads.get(id)) }, root);
}

/** The verdict on a job as it stands today, from what was kept when it was read and last opened. */
export function judge(entry, { company, page, signs = signsOf(entry), elsewhere, now = new Date() }) {
  const said = saidOf(entry);
  if (CORRECTIONS[said]) return CORRECTIONS[said](company);
  if (entry.state === 'closed' && said !== 'open') return entry.trust ?? { verdict: 'closed', reasons: ['It is no longer open'] }; // a line that somebody changed by hand can lack the reason
  const ageDays = ageOf(entry, page, now);
  const trust = trustVerdict({
    url: entry.url, company, page, signs, elsewhere, opened: openedOn(entry), ageDays, notFound: entry.not_found,
    reposts: entry.reposts ?? Number(entry.trust?.reasons?.join(' ').match(/posted (\d+) times/)?.[1] ?? 1), // older readings kept the number in the sentence
    read: entry.state === 'read' || Boolean(said && entry.read), empty: entry.empty, employerNamed: entry.read?.employer_named ?? Boolean(entry.company),
    // Its age is only a reason to doubt that it is open, and the page it is on that it is real.
    ...(said === 'open' && { ageDays: 0, reposts: 1 }),
    ...(said === 'real' && { page: { by: 'domain', ...page, own: true }, ageDays: page.own ? ageDays : ageDays ?? 0, employerNamed: true }),
  });
  return THEIR_WORD[said] ? { ...trust, reasons: [THEIR_WORD[said], ...(trust.verdict === 'verified' ? [] : trust.reasons)] } : trust;
}

const DAY_MONTH = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long' }); // slow to make, and every job needs it
const dayWords = (day) => DAY_MONTH.format(new Date(day.length === 10 ? `${day}T00:00` : day));

const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** Whether a last day to apply has gone by. */
export const hasClosed = (closesOn, today) => DAY.test(closesOn ?? '') && closesOn < today;

/** A closing date can pass after I read the post. The page may well stay up, so it needs a look, not a goodbye. */
export function pastClosing(trust, closesOn, today) {
  if (!hasClosed(closesOn, today) || !/^(verified|check)$/.test(trust.verdict)) return trust;
  return { verdict: 'check', reasons: [`Its closing date was ${dayWords(closesOn)}, though the page was still up`, ...(trust.verdict === 'check' ? trust.reasons : [])] };
}

/** A last day to apply that falls in the next week, in words. */
export function closingWords(closesOn, today) {
  if (!DAY.test(closesOn ?? '')) return null;
  const days = Math.round((Date.parse(closesOn) - Date.parse(today)) / 86_400_000);
  if (!(days >= 0 && days < 7)) return null;
  return ['Closes today', 'Closes tomorrow'][days] ?? `Closes on ${new Date(`${closesOn}T00:00`).toLocaleDateString('en-GB', { weekday: 'long' })}`;
}
