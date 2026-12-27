/** What the web says about an employer. The prompt holds nothing about the user but their country, and nothing a stranger wrote. */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getCallbackRoot } from '../engine/path-resolver.mjs';
import { askClaude } from './claude.mjs';
import { localToday } from '../engine/lib/local-today.mjs';
import { companyKey } from './companies.mjs';
import { mistakenFor, researchFile } from './corrections.mjs';
import { flat, inventedNumber, problems } from './grounding.mjs';
import { readJson, writeWhole } from './kits.mjs';
import { wherePerson } from './person.mjs';
import { list, shape } from './schema.mjs';

const PROMPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'prompts', 'research.md');
const FRESH_FOR_DAYS = 30;

const text = (description) => ({ type: 'string', description });
const source = text('https address of the page');
const facts = (maxItems) => list(maxItems, shape({ fact: { type: 'string' }, source }));
/** What a letter may say back to the company, so every number in it needs an owner. */
const toldFacts = (maxItems) => list(maxItems, shape({
  fact: { type: 'string' }, source,
  figures: { ...list(4, shape({
    quote: text('The sentence of the page with the figure in it, copied word for word'),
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
/** May this fact be said to the company? Each number in it has to stand in a sentence that is about the company itself. A fact from before I asked whose a number is has none. */
export const tellable = ({ fact, figures = [] }) => figures.every(({ whose }) => !whose) && !inventedNumber({ fact: fact.replace(NO_FIGURE, ' ') }, figures.map(({ quote }) => quote).join('\n'));

export function checkResearch(data) {
  const all = Object.values(data).flat();
  const loose = all.find((entry) => !/^https?:\/\/[^\s]+\.[^\s]+/.test(entry.source));
  const [theirs, of] = all.flatMap((entry) => (entry.figures ?? []).filter(({ whose }) => whose && whose !== 'not clear' && !flat(entry.fact).includes(flat(whose))).map(({ whose }) => [entry, whose]))[0] ?? [];
  return problems(
    loose && `"${loose.fact.slice(0, 80)}" has no page address. Give its address or leave it out.`,
    of && `a figure in "${theirs.fact.slice(0, 80)}" is about ${of}, and the fact does not say so. Name them in the fact.`,
  );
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
  if (known && !again && Date.now() - Date.parse(known.at) < FRESH_FOR_DAYS * 86_400_000) return known;
  const { site, other } = mistakenFor(company, root);
  const found = await ask({
    task: 'research', system: readFileSync(PROMPT, 'utf8').replaceAll('{country}', wherePerson(root).country || 'their own country'), schema: RESEARCH_SCHEMA,
    prompt: `Employer: ${company}\n${title ? `Job: ${title}\n` : ''}${url ? `Post: ${url}\n` : ''}${site ? `Their own site: ${site}\n` : ''}${other ? `Not this one, which has the same name: ${other}\n` : ''}Today: ${localToday()}`,
    check: checkResearch,
  });
  const entry = { company, at: new Date().toISOString(), ...found };
  writeWhole(researchFile(company, root), JSON.stringify(entry, null, 1));
  return entry;
}
