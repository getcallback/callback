/** What the web says about an employer. The prompt holds nothing about the user but their country, and nothing a stranger wrote. */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getCallbackRoot } from '../engine/path-resolver.mjs';
import { askClaude } from './claude.mjs';
import { localToday } from '../engine/lib/local-today.mjs';
import { companyKey } from './companies.mjs';
import { mistakenFor, researchFile } from './corrections.mjs';
import { copiedFrom, digitsOnly, flat, inventedLink, inventedNumber, inventedPay, numbers, problems } from './grounding.mjs';
import { readJson, writeWhole } from './kits.mjs';
import { wherePerson } from './person.mjs';
import { list, shape } from './schema.mjs';
import { inDigits, moneyIn } from '../web/src/lib/money.mjs';
import { isLately, MOVES } from '../web/src/lib/new-there.mjs';
import { isDay } from '../web/src/lib/you/start.mjs';

const PROMPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'prompts', 'research.md');
const FRESH_FOR_DAYS = 30;

const text = (description) => ({ type: 'string', description });
const source = text('https address of the page, as a search result gave it');
const facts = (maxItems) => list(maxItems, shape({ fact: { type: 'string' }, source }));
/** What a letter may say back to the company, so every number in it needs an owner. */
const toldFacts = (maxItems) => list(maxItems, shape({
  fact: { type: 'string' }, source,
  figures: { ...list(4, shape({
    quote: text('The words of the search result with the figure in them, copied word for word'),
    whose: { type: ['string', 'null'], description: 'Whom that sentence is about, by name, when it is not the employer as a whole: a customer, a partner, a product they compare with. "not clear" when the sentence does not say. Null when it is the employer' },
  })), description: 'One for each number in `fact` that is not a date. Empty without one' },
}));
/** What changed there in the last half year. */
const NEWS = shape({
  fact: { type: 'string' }, source,
  quote: text('The words of the search result that say it, copied word for word. For a leader they hold the name and the role'),
  when: { type: 'string', description: 'The day it happened, as a result gives it: YYYY-MM-DD, or YYYY-MM when it gives no day' },
  kind: { enum: ['leader', 'launch', 'money', 'growth'] },
  who: { anyOf: [{ type: 'null' }, shape({ name: text('Their name, as in the quote'), role: text('Their new role, as in the quote') })], description: 'For a leader only' },
});
const RESEARCH_SCHEMA = {
  type: 'object', additionalProperties: false,
  required: ['what_they_do', 'legal_name', 'stage', 'new_there', 'india', 'ai_work', 'pay', 'interviews', 'good_signs', 'warnings', 'role_seen_elsewhere'],
  properties: { what_they_do: toldFacts(1), legal_name: facts(1), stage: toldFacts(3), new_there: list(4, NEWS), india: toldFacts(3), ai_work: toldFacts(4), pay: facts(4), interviews: facts(6), good_signs: toldFacts(4), warnings: facts(4), role_seen_elsewhere: facts(2) },
};

/** A year, a day of the month and a name such as "GPT-4" have digits in them, and are no figures. */
const NO_FIGURE = /\b(?:19|20)\d\d\b|\b\d{1,2}(?:st|nd|rd|th)?(?= (?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec))|\p{L}+-?\d[\d.]*/giu;
/** May this fact be said to the company? Each number in it has to stand in a sentence that is about the company itself. An old fact may have no `figures`, and then no number in it may be said. */
export const tellable = ({ fact, figures = [] }) => figures.every(({ whose }) => !whose) && !inventedNumber({ fact: fact.replace(NO_FIGURE, ' ') }, figures.map(({ quote }) => quote).join('\n'));

const SMALL = 200;
const A_NUMBER = String.raw`(\d+(?:\.\d+)?)(\s?k\b)?`;
/** "About 60 people", "51 to 200 employees", "more than 2,000 staff". */
const HEADS = new RegExp(String.raw`(\b(?:over|above|more than) )?${A_NUMBER}(\+)?(?:\s*(?:-|–|to)\s*${A_NUMBER}(\+)?)?\s+(?:[\p{L}-]+ ){0,2}?(?:people|employees|staff|team members)\b`, 'giu');
const EARLY = /\b(?:pre-?seed|seed|series a)\b/i;
const LATER = /\bseries [b-z]\b|\b(?:public(?:ly)?|ipo|listed|acquired|subsidiary)\b/i;
/** "The Pune office has 80 employees", "a subsidiary with 90": a part, and the whole can be large. */
const A_PART = /\b(?:office|hub|site|campus|branch|division|team)\b.{0,30}\b(?:has|have|employs?|with|of)\b.{0,20}\d|\bsubsidiary\b/i;
/** Does the research show a small company: 200 people or fewer, or one before its Series B? One that I cannot tell is not, because a wrong yes costs more. */
export function smallCompany(research) {
  const said = digitsOnly(inDigits([...(research?.stage ?? []), ...(research?.new_there ?? []).filter(({ kind }) => kind === 'money')].map(({ fact }) => fact).join('\n')));
  const size = (n, k, more) => Number.parseFloat(n) * (k ? 1000 : 1) + (more ? 1 : 0);
  const heads = (text) => [...text.matchAll(HEADS)].map(([, over, n, k, plus, to, toK, toPlus]) => Math.max(size(n, k, over || plus), to ? size(to, toK, toPlus) : 0));
  const counts = heads(said);
  // People who came or went, or who sit in one office, are not how many there are. A large number of them still says that it is no small company.
  const sized = said.split(/\n|(?<=[.;])\s+/).some((line) => heads(line).length > 0 && !MOVES.test(line) && !A_PART.test(line));
  // "60 people in Pune, 3,000 worldwide": any other large number there can be the whole company. Money and years are none.
  const rest = moneyIn(said).filter(({ bare }) => !bare).reduce((left, one) => left.replace(one.said, ' '), said.replace(HEADS, ' ')).replace(NO_FIGURE, ' ');
  return ![...counts, ...numbers(rest).map((n) => size(n))].some((n) => n > SMALL) && (sized || (EARLY.test(said) && !LATER.test(said)));
}

/** Every address of a page is the same page: with www or m before it, and with whatever a "?" or a "#" adds. */
const pageOf = (address) => address.replace(/[?#].*$/, '').replace(/^(https?:\/\/)(?:www|m)\./i, '$1');

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
/** Does a search give this day, in one of the ways that people and addresses write it? "Two months ago" is no day. */
function givesDay(seen, when) {
  const [year, month, day] = when.split('-');
  const [name, date] = [`\\b${MONTHS[month - 1]}\\p{L}*\\.?`, day ? `0?${Number(day)}(?:st|nd|rd|th)?` : '(?:\\d{1,2}(?:st|nd|rd|th)?)?'];
  return new RegExp(`${name},?\\s*${date},?\\s*${year}\\b|\\b${year}[-/.]${month}${day ? `[-/.]${day}` : ''}(?!\\d)${day ? `|\\b${date}\\s+(?:of\\s+)?${name},?\\s+${year}\\b` : ''}`, 'iu').test(seen);
}
/** Why something is no news, or null. Only what has a day of the last half year is, and a new leader needs a name and a role. */
function noNews({ fact, quote, when, kind, who }, seen) {
  const said = fact.slice(0, 80);
  if (!isDay(when.length === 7 ? `${when}-01` : when) || !isLately(when)) return `"${said}" did not happen in the last half year, or has no real day. Give the day as YYYY-MM-DD or YYYY-MM, or leave it out.`;
  return problems(
    !copiedFrom(quote, seen) && `the quote "${quote}" for "${said}" is in no search result. Copy the words exactly, or leave it out.`,
    !givesDay(seen, when) && `no search result gives ${when} as the day of "${said}". Give the month alone if that is all there is, or leave it out.`,
    kind === 'leader' && !(who?.name && who.role && [who.name, who.role].every((words) => flat(quote).includes(flat(words)))) && `the quote for "${said}" does not hold both their name and their new role. Copy the sentence that has both, or leave it out.`,
  );
}

/** Why a fact cannot stay, or null. A page or a quote that no search gave is a guess. `seen`: the pages each search listed and what it said of them, or "" without a search. */
function wrongWith({ fact, source: page, figures = [], ...more }, seen, part) {
  const said = fact.slice(0, 80);
  const of = figures.find(({ whose }) => whose && whose !== 'not clear' && !flat(fact).includes(flat(whose)))?.whose;
  const guess = figures.find(({ quote }) => !copiedFrom(quote, seen))?.quote;
  return problems(
    !(/^https?:\/\/\S+\.\S+$/.test(page) && URL.canParse(page)) ? `"${said}" has no page address. Give its address or leave it out.`
      : inventedLink(pageOf(page), seen) && `no search result gave the page ${page} for "${said}". Use the address a result gave, or leave the fact out.`,
    of && `a figure in "${said}" is about ${of}, and the fact does not say so. Name them in the fact.`,
    guess !== undefined && `the quote "${guess}" for "${said}" is in no search result. Copy the words exactly, or leave the fact out.`,
    part === 'pay' && inventedPay({ [`"${said}"`]: fact }, seen), // these have no quote
    part === 'new_there' && noNews({ fact, ...more }, seen),
  );
}
export function checkResearch(data, seen) {
  if (!seen && Object.values(data).flat().length) return 'You did not search. Search first, and report only what a search gave.';
  return problems(...Object.entries(data).flatMap(([part, all]) => all.map((entry) => wrongWith(entry, seen, part))));
}

export function loadResearch(company, root = getCallbackRoot()) {
  return companyKey(company) ? readJson(researchFile(company, root)) : null;
}

/** Did I look within the last month? Then what I know is still good, also when it is little. */
export const readLately = (known) => Boolean(known) && Date.now() - Date.parse(known.at) < FRESH_FOR_DAYS * 86_400_000;

const going = new Map();
/** One search for each employer at a time: whoever asks while it runs gets the same answer. */
export function researchCompany(job, { root = getCallbackRoot(), again = false, ask = askClaude } = {}) {
  if (!companyKey(job.company)) return Promise.resolve({}); // the post names no employer, so there is nobody to look up
  const file = researchFile(job.company, root);
  if (!going.has(file)) going.set(file, research(job, { root, again, ask }).finally(() => going.delete(file)));
  return going.get(file);
}

async function research({ company, title = '', url = '' }, { root, again, ask }) {
  const known = loadResearch(company, root);
  // A search that gave nothing may only have been down for an hour.
  const told = known && Object.values(known).some((part) => Array.isArray(part) && part.length);
  if (told && !again && readLately(known)) return known;
  const { site, other } = mistakenFor(company, root);
  let searched = '';
  const found = await ask({
    task: 'research', system: readFileSync(PROMPT, 'utf8').replaceAll('{country}', wherePerson(root).country || 'their own country'), schema: RESEARCH_SCHEMA, exact: ['name', 'role'],
    prompt: `Employer: ${company}\n${title ? `Job: ${title}\n` : ''}${url ? `Post: ${url}\n` : ''}${site ? `Their own site: ${site}\n` : ''}${other ? `Not this one, which has the same name: ${other}\n` : ''}Today: ${localToday()}`,
    check(data, attempt, seen) {
      searched = seen.replaceAll('\\n', ' ').replaceAll('\\"', '"');
      return attempt === 0 || (attempt === 1 && !seen) ? checkResearch(data, searched) : null; // each try is a new search of minutes
    },
  });
  // What is still wrong is left out, so one bad fact does not cost them the rest.
  const kept = Object.fromEntries(Object.entries(found).map(([part, entries]) => [part, entries.filter((fact) => !wrongWith(fact, searched, part))]));
  const entry = { company, at: new Date().toISOString(), ...kept };
  writeWhole(researchFile(company, root), JSON.stringify(entry, null, 1));
  return entry;
}
