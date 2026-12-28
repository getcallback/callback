/** What the web says about an employer. The prompt holds nothing about the user but their country, and nothing a stranger wrote. */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getCallbackRoot } from '../engine/path-resolver.mjs';
import { askClaude } from './claude.mjs';
import { localToday } from '../engine/lib/local-today.mjs';
import { companyKey } from './companies.mjs';
import { mistakenFor, researchFile } from './corrections.mjs';
import { copiedFrom, flat, inventedLink, inventedNumber, inventedPay, problems } from './grounding.mjs';
import { readJson, writeWhole } from './kits.mjs';
import { wherePerson } from './person.mjs';
import { list, shape } from './schema.mjs';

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
const RESEARCH_SCHEMA = {
  type: 'object', additionalProperties: false,
  required: ['what_they_do', 'legal_name', 'stage', 'india', 'ai_work', 'pay', 'interviews', 'good_signs', 'warnings', 'role_seen_elsewhere'],
  properties: { what_they_do: toldFacts(1), legal_name: facts(1), stage: toldFacts(3), india: toldFacts(3), ai_work: toldFacts(4), pay: facts(4), interviews: facts(6), good_signs: toldFacts(4), warnings: facts(4), role_seen_elsewhere: facts(2) },
};

/** A year, a day of the month and a name such as "GPT-4" have digits in them, and are no figures. */
const NO_FIGURE = /\b(?:19|20)\d\d\b|\b\d{1,2}(?:st|nd|rd|th)?(?= (?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec))|\p{L}+-?\d[\d.]*/giu;
/** May this fact be said to the company? Each number in it has to stand in a sentence that is about the company itself. An old fact may have no `figures`, and then no number in it may be said. */
export const tellable = ({ fact, figures = [] }) => figures.every(({ whose }) => !whose) && !inventedNumber({ fact: fact.replace(NO_FIGURE, ' ') }, figures.map(({ quote }) => quote).join('\n'));

/** Every address of a page is the same page: with www or m before it, and with whatever a "?" or a "#" adds. */
const pageOf = (address) => address.replace(/[?#].*$/, '').replace(/^(https?:\/\/)(?:www|m)\./i, '$1');

/** Why a fact cannot stay, or null. A page or a quote that no search gave is a guess. `seen`: the pages each search listed and what it said of them, or "" without a search. */
function wrongWith({ fact, source: page, figures = [] }, seen, part) {
  const said = fact.slice(0, 80);
  const of = figures.find(({ whose }) => whose && whose !== 'not clear' && !flat(fact).includes(flat(whose)))?.whose;
  const guess = figures.find(({ quote }) => !copiedFrom(quote, seen))?.quote;
  return problems(
    !(/^https?:\/\/\S+\.\S+$/.test(page) && URL.canParse(page)) ? `"${said}" has no page address. Give its address or leave it out.`
      : inventedLink(pageOf(page), seen) && `no search result gave the page ${page} for "${said}". Use the address a result gave, or leave the fact out.`,
    of && `a figure in "${said}" is about ${of}, and the fact does not say so. Name them in the fact.`,
    guess !== undefined && `the quote "${guess}" for "${said}" is in no search result. Copy the words exactly, or leave the fact out.`,
    part === 'pay' && inventedPay({ [`"${said}"`]: fact }, seen), // these have no quote
  );
}
export function checkResearch(data, seen) {
  if (!seen && Object.values(data).flat().length) return 'You did not search. Search first, and report only what a search gave.';
  return problems(...Object.entries(data).flatMap(([part, all]) => all.map((entry) => wrongWith(entry, seen, part))));
}

export function loadResearch(company, root = getCallbackRoot()) {
  return companyKey(company) ? readJson(researchFile(company, root)) : null;
}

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
  if (told && !again && Date.now() - Date.parse(known.at) < FRESH_FOR_DAYS * 86_400_000) return known;
  const { site, other } = mistakenFor(company, root);
  let searched = '';
  const found = await ask({
    task: 'research', system: readFileSync(PROMPT, 'utf8').replaceAll('{country}', wherePerson(root).country || 'their own country'), schema: RESEARCH_SCHEMA,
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
