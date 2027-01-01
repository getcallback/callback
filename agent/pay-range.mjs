/**
 * What a job probably pays where it is, and the one figure to say when they ask. The web is searched with nothing
 * about the person. Every figure is then looked up on the page it is said to come from, by this code.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { localToday } from '../engine/lib/local-today.mjs';
import { htmlToText } from '../engine/providers/_html-to-text.mjs';
import { boardOfPosting, titleSimilarity } from '../engine/confirm-at-employer.mjs';
import { getCallbackRoot } from '../engine/path-resolver.mjs';
import { askClaude, inParallel } from './claude.mjs';
import { companyKey, sameCompany, whoHires } from './companies.mjs';
import { boardReader } from './confirm.mjs';
import { currencyIn, likely, moneyAt, moneyIn, namesPay, paysByDay, readPay, sayMoney, sayPay } from '../web/src/lib/money.mjs';
import { asksPresentPay } from '../web/src/lib/apply/sensitive-questions.mjs';
import { placeName } from '../web/src/lib/you/start.mjs';
import { flat, inventedQuote, leakedPay, nameIn, sentences } from './grounding.mjs';
import { jobId } from './job-reads.mjs';
import { get } from './logos.mjs';
import { loadJobs } from './jobs.mjs';
import { mostToAsk, privatePay, readProfile, theirPay, wherePerson } from './person.mjs';
import { shape } from './schema.mjs';

const PROMPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'prompts', 'pay-range.md');
const PAGE_MAX = 6_000_000;
const HOURS_A_YEAR = 2080;

const text = (description) => ({ type: 'string', description });
const maybe = (type, description) => ({ type: [type, 'null'], description });
const PAY_SCHEMA = shape({
  found: { type: 'array', maxItems: 8, items: shape({
    who: { enum: ['company', 'similar'], description: 'company: this employer pays it. similar: another employer, or a survey of many' },
    what: text('Whose pay it is, as the page says it: the job title, the level and the place'),
    url: text('The page that shows the figure'),
    low: { type: 'number', description: 'As a plain number: ₹25 lakh is 2500000' }, high: maybe('number', 'Null when the page gives one figure'),
    currency: text('Three letters, such as INR'), per: { enum: ['year', 'month', 'hour'] }, covers: { enum: ['fixed', 'total', 'unclear'] },
    reports: maybe('integer', 'How many people it rests on, when the page says'), as_of: maybe('string', 'The year or date the page gives for it'),
  }) },
  must_tell: { anyOf: [shape({ law: text('Its name in English'), says: text('What it makes the employer do, in one plain sentence'), url: text('The official page'), quote: text('The sentence on that page, copied exactly') }), { type: 'null' }] },
});

const figuresOn = (page) => moneyIn(page).flatMap(({ could }) => could);
const siteOf = (url) => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return url; } };
const about = (a, b) => Math.abs(a - b) <= b * 0.01;
async function pageText(url, fetchPage) {
  const { bytes } = await fetchPage(url, PAGE_MAX);
  if (bytes.subarray(0, 4).toString() === '%PDF') throw new Error('A PDF, which I cannot read here.');
  return htmlToText(bytes.toString('utf8').replace(/<(script|style|noscript)\b[\s\S]*?<\/\1>/gi, ' '));
}

/** Search, then open every page. A figure that is not on its page is dropped, and a page that will not open is only a link. */
export async function findPay(kit, { root = getCallbackRoot(), post = '', ask = askClaude, fetchPage = get, listBoard = boardReader() } = {}) {
  const { country } = wherePerson(root);
  const role = kit.evaluation?.role;
  const given = role?.place ?? '';
  const place = !given || /\bremote\b/i.test(given) ? [given || 'a job with no place given', country && !flat(given).includes(flat(country)) && `paid in ${placeName(country)}`].filter(Boolean).join(', ') : given;
  const found = await ask({
    task: 'research', schema: PAY_SCHEMA, system: readFileSync(PROMPT, 'utf8'),
    prompt: `Job: ${kit.title}\nEmployer: ${whoHires(kit.company)}\n${role?.seniority ? `Level: ${role.seniority}\n` : ''}Place: ${place}\nPost: ${kit.url}\nToday: ${localToday()}`,
    check: (data) => (data.found.some(({ url, low, high }) => !/^https?:\/\/\S+\.\S+/.test(url) || !(low > 0) || (high !== null && high < low)) ? 'give each figure a page address, and a low that is not above its high.' : null),
  });
  const pages = new Map();
  await inParallel([...new Set([...found.found.map(({ url }) => url), found.must_tell?.url].filter(Boolean))], 4, async (url) => pages.set(url, await pageText(url, fetchPage).catch(() => null)));
  const figures = [];
  const links = new Map();
  for (const entry of found.found) {
    const page = pages.get(entry.url);
    const seen = page && figuresOn(page);
    if (!seen?.length) { // refused, or the figures only show in a browser
      // One link for each site: this company's page before another company's.
      const site = siteOf(entry.url);
      if (!links.has(site) || (links.get(site).who !== 'company' && entry.who === 'company')) links.set(site, entry);
      continue;
    }
    if (![entry.low, entry.high ?? entry.low].every((amount) => seen.some((shown) => about(shown, amount)))) continue;
    const times = { year: 1, month: 12, hour: HOURS_A_YEAR }[entry.per];
    const [words, key] = [flat(page), companyKey(kit.company)];
    // "Arc" is not on a page about Monarch. A script without spaces has no edge to look for.
    const named = key && [key, flat(kit.company)].some((name) => (/\p{Script=Latin}/u.test(name) ? nameIn(name).test(words) : words.includes(name)));
    figures.push({ ...entry, who: named ? entry.who : 'similar', site: siteOf(entry.url), low: entry.low * times, high: (entry.high ?? entry.low) * times, as_of: entry.as_of && page.includes(entry.as_of.match(/20\d\d/)?.[0] ?? '\0') ? entry.as_of : null });
  }
  const post_says = statedIn(kit, post);
  const currency = post_says?.currency ?? found.found[0]?.currency ?? ourCurrency(root);
  const mine = postsLikeIt(kit, currency, root);
  const theirs = await onTheirBoard(kit, currency, listBoard).catch(() => []);
  // One post can come from the list, their board and the search. It counts once.
  const known = new Set([...mine, ...theirs].map(({ url }) => jobId(url)));
  const listed = new Set(mine.map(({ url }) => jobId(url)));
  const all = [...theirs.filter(({ url }) => !listed.has(jobId(url))), ...mine, ...figures.filter(({ url }) => !known.has(jobId(url)))];
  const law = found.must_tell;
  const lawful = law && pages.get(law.url) && !inventedQuote([law.quote], pages.get(law.url)) ? law : null;
  return { on: localToday(), place, currency, post_says, figures: all, links: [...links].map(([site, { url }]) => ({ site, url })), must_tell: lawful };
}

/** The currency of the place the job is in, for a "$" or a figure without a sign. Null when it can be done from several countries. */
export const paidIn = ({ where, role } = {}) => (where ? (where.countries.length === 1 ? moneyAt(where.countries[0]) : null) : moneyAt(role?.place));
const linesOf = (text) => String(text ?? '').split(/\n+|(?<=[.!?;])\s/).map((line) => line.trim()).filter((line) => line && line.length < 5_000); // no sentence is that long, and thousands of digits in one piece take minutes to read
/** The one pay a longer text states, sentence by sentence. Null when it states none, or two that differ. */
function statedPay(text, home) {
  const all = linesOf(text).map((line) => readPay(line, { home })).filter((pay) => pay?.low);
  return all.length && all.every(({ low, high, currency }) => low === all[0].low && high === all[0].high && currency === all[0].currency) ? all[0] : null;
}
/**
 * The range in the post itself, when the figures the study named are in it. The words around them may differ, so what
 * they are for is read from the post: "a month" that only the study says does not count.
 */
function statedIn(kit, post) {
  const words = kit.evaluation?.pay?.stated;
  const home = paidIn(kit.evaluation);
  const day = paysByDay(post ?? '');
  const pay = words ? readPay(words, { home, day }) : null;
  if (!pay || !post) return pay && { words, currency: pay.currency };
  const amounts = moneyIn(words);
  const isIn = (text) => { const known = new Set(figuresOn(text)); return amounts.every(({ low, high }) => known.has(Math.round(low)) && known.has(Math.round(high))); };
  if (!isIn(post)) return null;
  const near = linesOf(post).flatMap((line, i, all) => (isIn(line) ? [line, `${all[i - 1] ?? ''} ${line}`] : []));
  const from = [...(inventedQuote([words], post) ? [] : [words]), ...near, amounts[0]?.said ?? words].find((text) => readPay(text, { home, day })?.low);
  return { words: from ?? near[0] ?? words, currency: readPay(from ?? words, { home })?.currency ?? pay.currency, ...(day && { day }) };
}

const ALIKE = 0.5;
const YEARS_APART = 2;
const POSTS = 6;
const levels = (title) => (title.toLowerCase().match(/\b(?:intern|junior|senior|sr|staff|principal|lead|manager|director|head|vp)\b/g) ?? []).map((word) => (word === 'sr' ? 'senior' : word)).sort().join();
/** The same work at the same level, as far as two titles can say. */
const alike = (a, b) => levels(a) === levels(b) && titleSimilarity(a, b) >= ALIKE;

/** The company's other open posts that state their pay, read from its own hiring system. Outside India a posted range is the base, and equity or a bonus comes on top. */
async function onTheirBoard(kit, currency, listBoard) {
  const board = boardOfPosting(kit.url);
  const jobs = board ? await listBoard(board, kit.company) : null;
  return (jobs ?? []).flatMap((job) => {
    if (jobId(job.url) === kit.job_id || !alike(job.title, kit.title)) return [];
    // A hiring system that keeps pay as a field gives the yearly range of the job itself.
    const { min, max, currency: paid } = job.salary ?? {};
    const pay = min ? { low: min, high: max ?? min, currency: paid, per: 'year' } : statedPay(job.description, moneyAt(job.location));
    if (pay?.currency !== currency || pay.per !== 'year' || !likely(pay.low, pay.high, currency)) return [];
    return [{ who: 'company', what: `${job.title}, ${job.location}`, url: job.url, low: pay.low, high: pay.high, currency, covers: currency === 'INR' ? 'unclear' : /\bOTE\b|on[- ]target earnings/i.test(job.description) ? 'total' : 'fixed', reports: null, as_of: null, open: true, site: siteOf(job.url) }];
  }).slice(0, POSTS);
}

/** Posts I already read for them that state their pay, in the same currency. */
function postsLikeIt(kit, currency, root) {
  const jobs = loadJobs(root);
  const own = jobs.find((job) => job.ids.includes(kit.job_id));
  return jobs.flatMap((job) => {
    if (job === own || !job.read?.pay || !/^(?:verified|check)$/.test(job.trust.verdict) || !alike(job.title, kit.title)) return [];
    if (own?.read?.min_years && job.read.min_years && Math.abs(own.read.min_years - job.read.min_years) > YEARS_APART) return [];
    const pay = readPay(job.read.pay, { home: moneyAt(job.place) });
    if (!pay?.low || pay.currency !== currency || !['year', 'month'].includes(pay.per)) return [];
    return [{ low: pay.low, high: pay.high, currency, covers: pay.covers, who: sameCompany(job.company, kit.company) ? 'company' : 'similar', what: `${job.title} at ${job.company}, ${job.place}`, url: job.url, job: job.id, site: siteOf(job.url), reports: null, as_of: job.posted }];
  }).slice(0, POSTS);
}
const ourCurrency = (root) => { const { target_range: goal, currency = null } = readProfile(root).compensation ?? {}; return currencyIn(String(goal ?? ''), currency) ?? currency; };

const middle = (numbers) => { const all = numbers.toSorted((a, b) => a - b); const half = (all.length - 1) / 2; return (all[Math.floor(half)] + all[Math.ceil(half)]) / 2; };
/** One range from several sources: the middle of the lows and the middle of the highs, for this company when anyone reports it. */
function rangeOf(figures, currency, covers) {
  const all = figures.filter((entry) => entry.currency === currency && covers.includes(entry.covers));
  const theirs = all.filter(({ who }) => who === 'company');
  const used = theirs.length ? theirs : all;
  if (!used.length) return null;
  return { low: middle(used.map(({ low }) => low)), high: middle(used.map(({ high }) => high)), who: theirs.length ? 'company' : 'similar', sites: new Set(used.map(({ site, job, open, url }) => (job || open ? url : site))).size, apart: Math.max(...used.map(({ high }) => high)) > 1.6 * Math.min(...used.map(({ high }) => high)) };
}

/** A round figure to say: a lakh, or a step that suits the size of a year's, a month's or an hour's pay. */
const roundTo = (amount, currency, per) => { const step = currency === 'INR' && per === 'year' ? 100_000 : amount >= 100_000 ? 5000 : amount >= 20_000 ? 1000 : amount >= 1000 ? 100 : 1; return Math.round(amount / step) * step; };
const PER = { year: 'a year', month: 'a month', week: 'a week', day: 'a day', hour: 'an hour' };

/** Do they name what they want as all of the pay? Without a word on it, it is what comes as salary. */
export const wantsAll = (goal) => /\b(?:total|ctc|all in|overall|package)\b/i.test(goal ?? '');

/** The pay they want and the least they would take, as they told me. */
export function wishes(root) {
  const { target_range: goalWords = '', minimum = '' } = readProfile(root).compensation ?? {};
  const ours = ourCurrency(root);
  return { ours, goal: theirPay(goalWords, ours), floor: theirPay(minimum, ours), wantsFixed: !wantsAll(goalWords) };
}

const FAR_UP = 0.75;
/** What the company said that it pays, in the notes of a talk: "Budget is 18 to 22 lakh fixed". Their own range is another thing. */
export const budgetIn = (told) => sentences(told).find((said) => /(?<!\b(?:my|your) )\b(?:budget|(?:pay|salary) (?:range|band))\b/i.test(said) && moneyIn(said).length > 0) ?? null;

/**
 * What to say on the call, worked out from what was found and what they want. Nothing here is saved with the job, and
 * `sentence` never holds the least they would take. The post is read again from its words each time, so a misread
 * figure does not stay. `secret`: what never goes in, and the last one what they want, for whoever asks this of every application and has read them once.
 */
export function payTalk(kit, root = getCallbackRoot(), secret = privatePay(root), { ours, goal, floor, wantsFixed } = wishes(root)) {
  const found = kit?.pay_range ?? null;
  const read = (words) => readPay(words, { home: paidIn(kit?.evaluation) ?? ours, prefer: wantsFixed ? 'fixed' : 'total' });
  // What the company said on the phone counts before its post: it is newer, and said to them. All of one call is read together, or a bonus that they named first would be the pay.
  const heard = kit?.replies?.flatMap(({ call, kept, scam, facts }) => (call && kept && !scam ? [facts.filter(({ about }) => about === 'pay').map(({ says }) => says.replace(/\.$/, '')).join('. ')] : [])).map(read).concat(read(kit?.review?.budget ?? '')).find((pay) => pay?.low);
  const said = heard ?? (found?.post_says ? readPay(found.post_says.words, { home: paidIn(kit.evaluation), day: found.post_says.day, prefer: wantsFixed ? 'fixed' : 'total' }) : null);
  const post = said?.low ? said : null;
  // Two places, two currencies: pay is said in the one the job is paid in.
  const currency = post?.currency ?? found?.currency ?? ours;
  const inOurs = currency === ours;
  const figures = (found?.figures ?? []).filter((entry) => likely(entry.low, entry.high, entry.currency));
  const fixed = found && rangeOf(figures, currency, ['fixed']);
  const all = found && rangeOf(figures, currency, ['total', 'unclear']);
  const total = all && fixed && all.high < fixed.low ? null : all; // from another post, as all of the pay is never less than a part of it
  // Fixed is compared with fixed. When nobody tells the two apart, the wider figure can still say a wish is too high.
  const range = post ?? (wantsFixed && inOurs ? fixed : fixed ?? total);
  const sure = post ? 'post' : range?.who === 'company' && range.sites > 1 && !range.apart ? 'good' : range?.who === 'company' ? 'some' : range ? 'similar' : total || fixed ? 'mixed' : 'none';
  const wish = inOurs ? goal : null;
  const least = wish?.low ?? 0;
  // What other companies pay is a guess about this one, and no reason to ask for more than they said.
  const aim = range && !(sure === 'similar' && least) ? range.low + (range.high - range.low) * (sure === 'post' || sure === 'good' ? FAR_UP : 0.5) : 0;
  // Pay by the month or the hour is said back the way they say it. India counts by the year.
  const like = post ?? wish;
  const per = !like || (like.per === 'month' && currency === 'INR') ? 'year' : like.per;
  const times = per === 'year' ? 1 : like.low / like.said[0];
  const sentenceFor = (year) => {
    const whole = post && year > least ? post.covers === 'total' : !wantsFixed;
    const covers = whole ? ' in all' : currency === 'INR' ? '' : currency === 'USD' && per === 'year' ? ' as base salary' : ' before tax';
    return `${sayMoney(year / times, currency)}${currency === 'INR' && !whole ? ' fixed' : ''} ${PER[per]}${covers}`;
  };
  const most = mostToAsk(post, wish);
  // In order: what they pay, then the figure the person already names. Never one that gives away the least they take.
  const wanted = [Math.max(roundTo(aim / times, currency, per) * times, least), least].filter((year) => year > 0 && !(inOurs && floor && year <= floor.low) && !leakedPay(sentenceFor(year), secret));
  const year = most && wanted[0] > most ? null : wanted[0] ?? null;
  // "From ₹45 lakh" has no top. Without a post it is the highest figure they see in the list, and not the middle of the highest ones.
  // A post with one figure says where the pay is and not where it ends, so what I found beside it counts too.
  const highest = Math.max(0, ...figures.filter((entry) => entry.currency === currency).map(({ high }) => high));
  const one = Boolean(post) && !heard && post.low === post.high;
  const top = !post ? highest : post.open ? 0 : one ? Math.max(post.high, highest) : post.high;
  const market = fixed ?? total;
  return {
    number: year && year / times, say: year && (per === 'year' ? sayMoney(year, currency) : sayPay([year / times, year / times], currency, per)), currency, sure,
    post: said && { ...(heard && { heard: true }), words: heard?.words ?? found.post_says.words, say: post && `${post.open ? 'from ' : ''}${sayPay(per === 'year' ? [post.low, post.high] : post.said, currency, per)}` },
    fixed, total, on: found?.on ?? null, place: found?.place ?? null, figures, links: found?.links ?? [], must_tell: found?.must_tell ?? null,
    asks: year ? sentenceFor(year) : null,
    sentence: year ? `I am looking for ${sentenceFor(year)}. Does that fit your budget for this role?` : 'What is the budget for this role?',
    now_line: currency === 'INR' && year ? `I would rather talk about what this role is worth. I am looking for ${sentenceFor(year)}.` : null,
    // For their eyes only, on their own page. `too_far`: a figure was there, and more than one and a half times this.
    too_far: wanted.length && !year ? (post ? 'post' : 'goal') : null,
    warn: top && inOurs && floor && (post?.most ?? top) < floor.low ? 'under' : top && least > top ? 'over' : null,
    known: post ? { low: one && market ? Math.min(post.low, market.low) : post.low, high: top, from: heard ? 'heard' : 'post', say: sayPay(per === 'year' ? [post.low, post.high] : post.said, currency, per) }
      : market ? { low: market.low, high: top, from: market.who, say: `${sayPay([market.low, market.high], currency, 'year')}${!fixed && figures.some(({ covers }) => covers === 'total') ? ', everything together' : ''}` } : null,
  };
}

/** Each pay that a sentence of a message names, not counting what they earn now. */
export const paysNamed = (body, currency) => sentences(String(body ?? '').replaceAll('\n', '\n\n')).filter((said) => namesPay(said) && !asksPresentPay(said)).map((said) => readPay(said, { home: currency, own: true })).filter((pay) => pay?.low);

const KNOWN_FROM = { heard: 'they told you', post: 'the post says', company: 'I found for this job', similar: 'similar jobs pay' };
/**
 * One line for their eyes over a message that names a pay outside what I know, with where that comes from: "₹55 lakh is more than the post says: ₹50 lakh a year."
 * Null when the pay is inside it, when I know none, and when no sentence names one pay alone. Before I looked the pay up, the post is all there is.
 */
export function payAside(kit, body, root = getCallbackRoot()) {
  const stated = kit?.evaluation?.pay?.stated;
  const { known, currency } = payTalk(kit?.pay_range || !stated ? kit : { ...kit, pay_range: { on: null, post_says: { words: stated }, figures: [], links: [] } }, root);
  const named = paysNamed(body, currency).at(-1);
  if (!known || named?.currency !== currency) return null;
  const more = known.high > 0 && named.low > known.high;
  return more || named.high < known.low ? `${named.words} is ${more ? 'more' : 'less'} than ${KNOWN_FROM[known.from]}: ${known.say}.` : null;
}
