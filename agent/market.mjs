/**
 * How hiring works where they look for work, in the engine's own words. The set is
 * the one `language.modes_dir` names in their profile, or else the English one for the country they live in.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveEvalModeFiles } from '../engine/lib/eval-mode-files.mjs';
import { readText } from './kits.mjs';
import { readProfile } from './person.mjs';

const CODE_ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const BY_COUNTRY = new Map([['india', 'modes/in'], ['austria', 'modes/at'], ['singapore', 'modes/sg']]);
/** The headings each task needs. A set in another language has the same facts under one heading, marked "(IMPORTANT)" in that language. */
const PARTS = {
  offer: ['_shared.md', /^(For every \w+ posting|Experienced candidates|Pay\b|The salary statement|Contract terms|Negotiation scripts)/],
  reply: ['_shared.md', /^(Experienced candidates|Pay\b|Contract terms|Negotiation scripts)/],
  form: ['apply.md', /-specific fields/],
  // The first reading of a post runs for every job, and asks nothing about contracts or permits beyond what its own prompt says.
  read: ['_shared.md', /^(For every \w+ posting|Freshers|Experienced candidates|Pay\b|The salary statement)/],
  study: ['_shared.md', /^(For every \w+ posting|Freshers|Experienced candidates|Pay\b|The salary statement|Contract terms|Work authorization)/],
};
const IN_ANOTHER_LANGUAGE = /\(\p{Lu}{5,}\)\s*$/u;

/** Each heading with everything under it, the smaller headings too. */
const sections = (text) => [...text.matchAll(/^(#{2,3}) (.+)$/gm)].map(({ index, 1: level, 2: title }) => {
  const rest = text.slice(index + level.length);
  const end = rest.search(new RegExp(`\\n#{2,${level.length}} `));
  return { title, text: text.slice(index, end < 0 ? undefined : index + level.length + end).trim() };
});

/** The rules for the other stage of a career. Both stay when their years are not known. */
const notTheirs = ({ candidate }) => (candidate?.years_of_experience == null ? /^$/ : Number(candidate.years_of_experience) < 1 ? /^Experienced candidates/ : /^Freshers/);

/** The set of rules for this person, as `modes/<name>`, or null. */
export function marketOf(profile = readProfile()) {
  const [named] = resolveEvalModeFiles(CODE_ROOT, profile.language?.modes_dir).markets;
  return named && named !== 'modes' ? named : BY_COUNTRY.get(profile.location?.country?.trim().toLowerCase()) ?? null;
}

/**
 * The market rules one task needs, ready to go into its system prompt, or "" when there are none.
 * @param {'offer' | 'reply' | 'form' | 'read' | 'study'} part
 */
export function marketRules(part, profile = readProfile()) {
  const dir = marketOf(profile);
  if (!dir) return '';
  const read = (file) => sections(readText(path.join(CODE_ROOT, dir, file)));
  const [file, wanted] = PARTS[part];
  const other = notTheirs(profile);
  const found = read(file).filter(({ title }) => wanted.test(title) && !other.test(title));
  const rules = found.length ? found : read('_shared.md').filter(({ title }) => IN_ANOTHER_LANGUAGE.test(title)).slice(0, 1);
  return rules.length ? `<market_rules>\nHow hiring works in the engineer's country. These rules hold when the company that would employ them is there. They tell you what matters and what to check, never a fact about the engineer. They were written for a longer report: where they name a block, a signal, a field or a file that you do not have, put what they say where it fits in your own answer, and leave it out when it fits nowhere.${part === 'form' ? ' Where they say "Ask candidate", leave the answer empty and mark it as one only the engineer can give.' : ''}\n\n${rules.map(({ text }) => text).join('\n\n')}\n</market_rules>` : '';
}
