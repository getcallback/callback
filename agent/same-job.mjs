/** Which listings are one opening. A company, a title and even the whole text can repeat across two real jobs, so a pair needs proof: the employer's own number, or one title that nothing else speaks against. */
import { titleIdentityKey } from '../engine/detect-reposts.mjs';
import { jaccardSimilarity, tokenize } from '../engine/jd-similarity.mjs';
import { asciiFold } from '../engine/lib/ascii-fold.mjs';
import { LEVEL_TOKENS, SENIORITY_TOKENS } from '../engine/role-matcher.mjs';
import { normalizeCompany } from '../engine/tracker-utils.mjs';
import { postingKey } from '../engine/url-key.mjs';

/** Two requisitions with one text are one job with two seats. Below this, the same title is two teams. */
export const SAME_TEXT = 0.92;
/** The same job on two sites, when an employer has several jobs of this title. */
const BEST_TEXT = 0.78;
/** Sites print the same post differently. With two different cities as well, less than this is two jobs. */
const HALF_THE_TEXT = 0.5;

const NOTE = /\s*\(\s*(?:the )?(?:post(?:'s)?(?: body| text)? |body )?(?:says|describes|calls it|described|listed|advertised|titled)\b(?: in the (?:post|body))?(?: as)? ?([^()]*)\)/i;

/** A title without the reader's note about it: "Data Scientist (body says Senior)" is the first, and the note is the second. */
export function plainTitle(title) {
  const text = String(title ?? '');
  const note = text.match(NOTE)?.[1].trim();
  return { title: note === undefined ? text : text.replace(NOTE, '').trim(), called: note || null };
}

const SPELLINGS = new Map([['sr', 'senior'], ['snr', 'senior'], ['jr', 'junior'], ['mgr', 'manager'], ['engr', 'engineer'], ['dev', 'developer'], ...[...LEVEL_TOKENS].map(([word, level]) => [word, `level${level}`])]);
const NOT_THE_JOB = [
  /\(\s*(?:[mwfdx]|div|gn|all genders?)(?:\s*[/|,*]\s*(?:[mwfdx]|div|gn))*\s*\)/gi,
  /\b\d+\s*(?:\+|(?:to|[-–])\s*\d+)?\s*\+?\s*(?:years?|yrs?)\b(?:\s+of)?(?:\s+exp(?:erience)?)?/gi,
  /\b(?:100\s*%|fully|hybrid|remote|on-?site|work from home|wfh|full[- ]time|permanent|req(?:uisition)?|job id|immediate joiners?)\b/gi,
];
const FILLER = new Set(['and', 'of', 'the', 'in', 'for', 'at', 'with', 'a', 'an', 'to', 'on', 'or']);
/** An employer's own number for a job, however it is written: R-258871, JR118258, r14407. */
const NUMBER = /^(?:jr|req|hr|r)?0*\d{4,}$/;
const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Cities as they stand in titles, at an end or in brackets, so a city that is also a word stays inside a title. */
function placesIn(listings) {
  const places = [...new Set(listings.flatMap(({ city, place }) => [city, place]).flatMap((text) => String(text ?? '').split(/\s*(?:[,;/()|–—]|\bor\b|\band\b|\s-\s)\s*/i)).map((name) => name.trim()).filter((name) => /^[\p{L}][\p{L} .'-]{2,}$/u.test(name)))];
  return places.length ? new RegExp(String.raw`(?:^|[-–—,(/|[]|\bin\b)\s*(?:${places.sort((a, b) => b.length - a.length).map(escape).join('|')})(?=\s*(?:$|[-–—,)/|\]]))`, 'giu') : null;
}

/** The words that say what the job is, in one order and one spelling. Seniority and levels stay in. */
export function titleKey(title, places = null) {
  let text = plainTitle(title).title.replace(/\\/g, '').replace(/\b(front|back|full)[\s-]?(end|stack)\b/gi, '$1$2').replace(/\bgen(?:erative)?\s?ai\b/gi, 'genai');
  for (const part of NOT_THE_JOB) text = text.replace(part, ' ');
  for (let before = null; places && before !== text;) [before, text] = [text, text.replace(places, ' ')];
  const words = titleIdentityKey(text).split(' ').map((word) => SPELLINGS.get(word) ?? word).filter((word) => !FILLER.has(word) && !NUMBER.test(word));
  return [...new Set(words)].sort().join(' ');
}

/** "Merck & Co. (MSD)" is one company under both its names. "Danaher (Cytiva)" and "Danaher (Pall)" are two, each with its own jobs. */
export const employerKey = (keyOf) => (company) => {
  const [, name, note] = String(company).match(/^(.+?)\s*\(([^()]*)\)\s*$/) ?? [];
  const [said, noted] = [name, note].map((part) => normalizeCompany(part));
  return !name || keyOf(name) === keyOf(note) || noted.includes(said) || said.includes(noted) ? keyOf(company) : normalizeCompany(company);
};

const digits = (text) => text.replace(/\D/g, '').replace(/^0+/, '');
/** The number in the address, which cannot be about another job. */
export const numberInUrl = (url) => digits(String(url).match(/(?:^|[^a-z0-9])([a-z]{0,3}-?\d{6,})(?:-\d{1,4})?(?=$|[/?#])/i)?.[1] ?? '');
/** What of a post is compared with another: its words, and the numbers of jobs that it prints. @param {string | null} text */
export const inPost = (text) => (text ? { words: tokenize(text), numbers: (text.match(/\b(?:JR|REQ|R)[-_]?\d{4,}\b/g) ?? []).map(digits) } : null);
/** Requisition numbers in the address or the title, and else the ones the post itself prints. */
function requisitions({ url, listed }, post) {
  const own = `${listed} ${String(url).split(/[?#]/)[0]}`.match(/(?<![a-z0-9])(?:JR|REQ|R)[-_]?\d{4,}(?=$|[^a-z0-9])/gi);
  return new Set(own?.map(digits) ?? post()?.numbers);
}
export const hostOf = (url) => { try { return new URL(url).hostname.toLowerCase(); } catch { return ''; } };
const shares = (a, b) => [...a].some((entry) => b.has(entry));
const within = (a, b) => { const [small, large] = a.size < b.size ? [a, b] : [b, a]; return small.size > 1 && [...small].every((word) => large.has(word)); };
/** With no post to compare, the site's own title decides. */
const sameWords = (a, b) => (asciiFold(a.listing.listed) === asciiFold(b.listing.listed) ? 1 : 0);
/** Two listings that each name a city, and not one in common. */
const apart = ({ listing: { city: a } }, { listing: { city: b } }) => { const [one, two] = [a, b].map((cities) => new Set(asciiFold(cities).split(' ').filter(Boolean))); return one.size > 0 && two.size > 0 && !shares(one, two); };
const levels = (words) => [...words].filter((word) => SENIORITY_TOKENS.has(word) || /^level\d$/.test(word)).join(' ');

/**
 * Sort listings into openings.
 * @param {{ id: string, url: string, company: string, listed: string, city?: string | null, place?: string }[]} listings `listed` is the title the site gives
 * @param {{ keyOf: (company: string) => string, post: (id: string) => ReturnType<typeof inPost> }} from
 */
export function openings(listings, { keyOf, post }) {
  const places = placesIn(listings);
  const unit = employerKey(keyOf);
  const nodes = listings.map((listing) => ({ listing, company: keyOf(listing.company), unit: unit(listing.company), key: titleKey(listing.listed, places), host: hostOf(listing.url) }));
  const lazy = (name, make) => (node) => (node[name] === undefined ? (node[name] = make(node)) : node[name]);
  const said = lazy('said', ({ listing }) => post(listing.id));
  const numbers = lazy('numbers', (node) => requisitions(node.listing, () => said(node)));
  const alike = (a, b) => (said(a) && said(b) ? jaccardSimilarity(said(a).words, said(b).words) : null);

  const leader = new Map(nodes.map((node) => [node, node]));
  const find = (node) => { let top = node; while (leader.get(top) !== top) top = leader.get(top); leader.set(node, top); return top; };
  const members = new Map(nodes.map((node) => [node, [node]]));
  const join = (a, b) => {
    const [one, two] = [find(a), find(b)];
    if (one === two) return;
    leader.set(two, one);
    members.get(one).push(...members.get(two));
    members.delete(two);
  };
  const joinBy = (keyFor, list = nodes) => {
    const seen = new Map();
    for (const node of list) for (const key of [keyFor(node)].flat().filter(Boolean)) seen.has(key) ? join(seen.get(key), node) : seen.set(key, node);
  };
  const group = (list, by) => [...Map.groupBy(list, by).values()].filter((entries) => entries.length > 1);
  /** Two groups can be one job unless one site lists both, or each has a number of its own. */
  const canBeOne = (a, b) => {
    const [ones, twos] = [members.get(find(a)), members.get(find(b))];
    if (shares(new Set(ones.map((node) => node.host)), new Set(twos.map((node) => node.host)))) return false;
    const [first, second] = [ones, twos].map((group_) => new Set(group_.flatMap((node) => [...numbers(node)])));
    return !first.size || !second.size || shares(first, second);
  };

  // One address, or the employer's number under one company or one title.
  joinBy((node) => postingKey(node.listing.url));
  joinBy((node) => { const number = numberInUrl(node.listing.url); return number && [`${number}|${node.company}`, `${number}||${node.key}`]; });

  // Two posts that do not name the employer can be from anyone.
  for (const company of group(nodes.filter((node) => node.company), (node) => node.company)) {
    const known = new Map();
    for (const same of group(company, (node) => node.key)) {
      // One site lists the title twice: seats of one job when the text is the same, and two jobs when it is not.
      for (const site of group(same, (node) => node.host)) for (const [i, a] of site.entries()) for (const b of site.slice(0, i)) if (find(a) !== find(b) && (alike(a, b) ?? sameWords(a, b)) >= SAME_TEXT) join(a, b);
      joinBy((node) => [...numbers(node)], same);
      const several = new Set(same.map((node) => node.unit)).size > 1 || group(same, (node) => node.host).some((site) => new Set(site.map(find)).size > 1);
      const pairs = same.flatMap((a, i) => same.slice(0, i).filter((b) => b.host !== a.host).map((b) => ({ a, b, score: several ? alike(a, b) ?? 0 : Number(!apart(a, b) || (alike(a, b) ?? 1) >= HALF_THE_TEXT) }))).filter(({ score }) => score >= BEST_TEXT);
      for (const { a, b } of pairs.sort((x, y) => y.score - x.score)) if (find(a) !== find(b) && canBeOne(a, b)) join(a, b);
    }
    // "Lead Data Scientist" and "Lead Data Scientist (Python, GenAI)" on two sites: one title says more, and the post is the same.
    for (const node of company) known.set(node.key, known.get(node.key) ?? new Set(node.key.split(' ')));
    for (const [i, a] of company.entries()) for (const b of company.slice(0, i)) {
      if (a.key === b.key || a.host === b.host || find(a) === find(b)) continue;
      const [one, two] = [known.get(a.key), known.get(b.key)];
      if (levels(one) === levels(two) && within(one, two) && (shares(numbers(a), numbers(b)) || (canBeOne(a, b) && (alike(a, b) ?? 0) >= SAME_TEXT))) join(a, b);
    }
  }
  return [...Map.groupBy(nodes, find).values()].map((group_) => group_.map((node) => node.listing));
}
