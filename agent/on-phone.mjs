/** What a company said on the phone after its letter: kept beside the offer, and held against it, until a newer letter is read. Code reads it from the facts of those calls, so no figure here comes from a model. */
import { localToday } from '../engine/lib/local-today.mjs';
import { inDigits, moneyIn, sayMoney } from '../web/src/lib/money.mjs';
import { restIsSame, settledOnPhone } from '../web/src/lib/offers.mjs';
import { isDay } from '../web/src/lib/you/start.mjs';
import { packageSums } from './ctc.mjs';
import { dayWords } from './timeline.mjs';

const MONTHS = 'jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec';
const DAY = new RegExp(`(?<!\\d)(\\d{1,2})(?:st|nd|rd|th)? (?:of )?(${MONTHS})[a-z]*|(?<!\\p{L})(${MONTHS})[a-z]*\\.? (\\d{1,2})(?!\\d)`, 'giu');
/** The days these words name with their month, each the next one from `from` on. "8 feb" is one, and "Friday" alone is none. */
export const daysNamed = (text, from) => [...inDigits(text).matchAll(DAY)].flatMap(([, before, month, first, after]) => {
  const [m, d] = [String(MONTHS.split('|').indexOf((month ?? first).toLowerCase()) + 1).padStart(2, '0'), (before ?? after).padStart(2, '0')];
  const [on] = [0, 1].map((more) => `${Number(from.slice(0, 4)) + more}-${m}-${d}`).filter((day) => day >= from && isDay(day));
  return on ?? [];
});

/** Days in the office from one side and days at home from the other that make no week of five: one of the two is wrong, and only the company knows which. `said`: what the engineer was told. */
export function weekClash({ offer, post = '', said = '' }) {
  const [letter, posted, told] = [offer, post, said].map(weekIn);
  const [office, from] = letter.office ? [letter.office, 'The letter says'] : posted.office ? [posted.office, 'Their post says'] : [told.office, 'You noted'];
  const [home, home_from] = told.home ? [told.home, 'you were told'] : letter.home ? [letter.home, 'the letter says'] : [posted.home, 'their post says'];
  return office && home && office + home !== 5 ? { office, home, from, home_from } : null;
}

const daysAt = (place) => new RegExp(`(?<!\\d)([1-5])(?: (?:${place})[- ]days?| days?(?: (?:a|per|each|every) week)?(?: (?:in|at|from|of))?(?: (?:the|an?|our|your))? (?:${place}))(?!\\p{L})|(?<!\\p{L})(?:${place})(?: for)? ([1-5])(?: |-)days?`, 'iu');
const [OFFICE, HOME] = ['office|on-?site', 'home|remote(?:ly)?|wfh'].map(daysAt);
const count = (said, place) => { const found = said.match(place); return found ? Number(found[1] ?? found[2]) : null; };
/** How many days a week these words put them in the office, and how many at home. Null for what they do not count. */
export const weekIn = (text) => { const said = inDigits(text).replace(/\s+/g, ' '); return { office: count(said, OFFICE), home: count(said, HOME) }; };

const FIXED = /\b(?:fixed|base)\b/i;
const OTHER_PAY = /\b(?:ctc|total|package|bonus|variable|stock|shares|options|esops?|rsus?)\b/i;
/** What a letter has words on, beside pay and days. */
const LETTER = /\b(?:clause|contract|letter|remove\w*|take out|notice|probation|relocat\w*|visa|title|(?:paid )?leave|holidays?)\b/i;
const NO = /\b(?:cannot|can not|will not|no longer|not possible|refuse\w*)\b/i;
/** The new fixed pay for a year in their own words, or null when it is not plain. "3 lakh more" is a rise and no new pay, so an amount far under the letter's is none here. */
function fixedIn({ says, quote }, was, currency) {
  if (!FIXED.test(`${says} ${quote}`) || !was) return null;
  const amounts = (text) => [...new Set(moneyIn(text).filter((one) => !one.currency || one.currency === currency).flatMap(({ could, low, high }) => [...could, low, high]).filter((amount) => amount !== was && amount >= was * 0.7 && amount <= was * 3))];
  const near = amounts(quote.split(/[,;.](?=\s)|\band\b/).filter((part) => FIXED.test(part)).join('; '));
  const all = near.length || OTHER_PAY.test(`${says} ${quote}`) ? near : amounts(quote);
  return all.length === 1 ? all[0] : null;
}

const MORE = /\b(?:more|extra|additional|another|on top|up by|goes? up|higher|add\w*|increas\w*|rais\w*)\b/i;
/** Not agreed, or not for a year. */
const NOT_SO = /\b(?:may|maybe|perhaps|might|could|would|try|tries|ask\w*|up to|around|about|not|no|less|lower|month\w*|week\w*)\b/i;
/** The fixed pay with the rise they told, such as "3 lakh more fixed" on top of the letter's, or null when the words leave anything open. */
function raisedIn({ says, quote }, was, currency) {
  const all = `${says} ${quote}`;
  if (!was || !FIXED.test(all) || !MORE.test(all) || NOT_SO.test(all) || NO.test(all) || OTHER_PAY.test(all)) return null;
  const sums = moneyIn(quote);
  const [{ low, high, could, currency: theirs } = {}] = sums;
  return sums.length === 1 && low === high && could.length === 1 && (!theirs || theirs === currency) && low < was * 0.7 ? was + low : null;
}

/** The offer as it would be in writing: with that fixed pay, and that first day. */
function withPhone(parts, { fixed, start_on: start }) {
  const was = packageSums(parts).fixed;
  const [one, split] = [parts.lines.some(({ kind }) => kind === 'fixed'), (kind) => /^(?:basic|allowance)$/.test(kind)];
  const lines = !fixed ? parts.lines : [
    ...parts.lines.map((line) => (line.kind === 'fixed' ? { ...line, amount: fixed, per: 'year' } : split(line.kind) && line.amount ? { ...line, amount: (line.amount * fixed) / was } : line)),
    ...(one || parts.lines.some(({ kind }) => split(kind)) ? [] : [{ kind: 'fixed', name: 'Fixed pay', amount: fixed, per: 'year', counted: 'in total', quote: '' }]),
  ];
  return { ...parts, lines, ...(fixed && parts.total && { total: { ...parts.total, amount: parts.total.amount + fixed - was } }), ...(start && { start_on: start }) };
}

/**
 * What the calls since the letter changed, or null when they changed nothing. `figures`: turns an offer into its figures, as for the letter.
 * @returns {{ at: string, logged: number, on: string, with: string | null, text: string, fixed: number | null, figures: object, terms: { id: 'pay' | 'start' | 'office', what: string, says: string, letter: string | null }[], also: string[] } | null} `terms`: what I can hold against the letter. `also`: the rest of what they said, in words
 */
export function onPhone(offer, replies = [], figures) {
  const calls = replies.filter(({ call, kept, scam, elsewhere, at }) => call && kept && !scam && !elsewhere && at > (offer?.at ?? '9'));
  const facts = calls.flatMap(({ at, facts: told = [] }) => told.filter(({ about, says }) => about !== 'rounds' && !restIsSame(says)).map((fact) => ({ ...fact, from: localToday(new Date(at)) })));
  if (!facts.length || !offer.package) return null;
  const letter = figures(offer);
  /** The newest call that says something about it, and the facts that say it. */
  const read = (of) => { for (const fact of facts) { const found = of(fact); if (found) return found; } return null; };
  const used = new Set();
  const using = (of) => (fact) => { const found = of(fact); if (found) used.add(fact); return found; };
  const pay = (of) => (fact) => (fact.about === 'pay' ? of(fact, letter.fixed, letter.currency) : null);
  // Two different rises can be one on top of the other, or the second in place of the first, so they stay in words.
  const oneRise = new Set(facts.map(pay(raisedIn)).filter(Boolean)).size === 1;
  const fixed = read(using(pay(fixedIn))) ?? (oneRise ? read(using(pay(raisedIn))) : null);
  const start = read(using(({ says, quote, from }) => (/\b(?:start\w*|join(?:ing)?|begin|first day)\b(?! bonus)/i.test(`${says} ${quote}`) ? daysNamed(quote, from)[0] ?? daysNamed(says, from)[0] : null)));
  const office = read(using(({ quote, says }) => { const { office: days } = weekIn(quote); return days ?? weekIn(says).office; }));
  // A figure the letter does not have, or a change to its words. "They cannot go higher" changes nothing.
  const inLetter = moneyIn(offer.text).map(({ low }) => low);
  const periods = (text) => [...inDigits(text).matchAll(/(\d+)[ -](day|week|month|year)/gi)].map(([, n, unit]) => `${n} ${unit.toLowerCase()}`);
  const otherSum = (quote) => /%|\bper ?cent\b/i.test(quote) || moneyIn(quote).some(({ low, could }) => ![low, ...could].some((amount) => inLetter.includes(amount))) || periods(quote).some((time) => !periods(offer.text).includes(time)); // "pay it back only within 12 months", and not 18
  const changes = ({ about, says, quote }) => (about === 'pay' && otherSum(quote)) || (LETTER.test(says) && !NO.test(says));
  const also = [...new Set(facts.filter((fact) => !used.has(fact) && changes(fact)).map(({ says }) => says))];
  const terms = [
    fixed && { id: 'pay', what: 'Fixed pay', says: `${sayMoney(fixed, letter.currency)} a year`, letter: letter.fixed ? `${sayMoney(letter.fixed, letter.currency)} a year` : null },
    start && start !== letter.start_on && { id: 'start', what: 'First day', says: dayWords(start), letter: letter.start_on ? dayWords(letter.start_on) : null },
    office && weekIn(offer.text).office !== office && { id: 'office', what: 'Days in the office', says: `${office} a week`, letter: weekIn(offer.text).office ? `${weekIn(offer.text).office} a week` : null },
  ].filter(Boolean);
  if (!terms.length && !also.length) return null;
  const [{ at, signed, text, logged = 0 }] = calls;
  return { at, logged, on: localToday(new Date(at)), with: signed ?? null, text, fixed, figures: figures({ ...offer, package: withPhone(offer.package, { fixed, start_on: start }) }), terms, also };
}

/** What they said on the phone against the new letter, by code: pay and days are not left to a reading. An entry about the same thing gets this verdict, and one that is missing is added. @param {{ promise: string, state: string, note: string }[]} promised @param {ReturnType<typeof onPhone>} phone @param {{ text: string, package: object }} letter the new one */
export function heldAgainst(promised, phone, letter) {
  const { fixed } = packageSums(letter.package);
  const has = { pay: () => fixed && sayMoney(fixed, letter.package.currency), start: () => letter.package.start_on && dayWords(letter.package.start_on), office: () => weekIn(letter.text).office && `${weekIn(letter.text).office} a week` };
  return (phone?.terms ?? []).reduce((all, term) => {
    const theirs = has[term.id]();
    const kept = theirs && term.says.startsWith(theirs);
    const state = kept ? 'in the offer' : theirs ? 'different' : 'missing';
    const at = all.findIndex(({ promise }) => settledOnPhone({ terms: [term] })({ what: promise }));
    if (kept ? at < 0 || all[at].state === state : all[at]?.state === state) return all;
    const entry = { promise: at < 0 ? `${term.what}: ${term.says}` : all[at].promise, state, note: kept ? `The letter has it: ${theirs}.` : `They said ${term.says} on the phone, and the letter ${theirs ? `has ${theirs}` : 'does not say'}.` };
    return at < 0 ? [...all, entry] : all.with(at, entry);
  }, promised);
}
