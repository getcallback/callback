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
/** The headings each task needs. An offer or a reply gets nothing about reading posts. The two readers of a post get nothing about a signed contract, but for "Contract terms": the ones a post itself speaks of, as Austrian posts do. */
const PARTS = {
  offer: ['_shared.md', /^(Pay\b|The salary statement|Contract terms|Terms of an offer|Asking about pay)/],
  reply: ['_shared.md', /^(Pay\b|Contract terms|Terms of an offer|Asking about pay)/],
  form: ['apply.md', /-specific fields/],
  // The first reading of a post runs for every job, so it gets the least.
  read: ['_shared.md', /^(Pay\b|The salary statement|Every \w+ post|New graduates|Experienced engineers)/],
  study: ['_shared.md', /^(Pay\b|The salary statement|Every \w+ post|New graduates|Experienced engineers|Contract terms|Work permits)/],
};
/** Where what a rule asks for goes, in the fields of the prompt that reads it. The offer and the reply have their own words for a question to the company and one to a lawyer. */
const WHERE = {
  read: ' A question for the employer goes in `ask_first`, and what only the engineer can check goes in `top_worry`. A demand of the post that they do not meet goes in `missing`, a sign of a scam in `scam_sign`, and a payment asked of them in `asks_for_money`.',
  study: ' A question for the employer goes in `ask_first`, and the one thing only the engineer knows in `ask_you`. A demand of the post is one of the `needs`, a sign of a scam is one of the `signals` of `legitimacy`, a term they could regret is one of the `risks`, and what a rule says about pay goes in `pay`.',
  form: ' Where a rule says that only they can answer, leave `answer` empty and set `needs_you`.',
};

/** Each heading with everything under it, the smaller headings too. */
const sections = (text) => [...text.matchAll(/^(#{2,3}) (.+)$/gm)].map(({ index, 1: level, 2: title }) => {
  const rest = text.slice(index + level.length);
  const end = rest.search(new RegExp(`\\n#{2,${level.length}} `));
  return { title, text: text.slice(index, end < 0 ? undefined : index + level.length + end).trim() };
});

/** The rules for the other stage of a career. Both stay when their years are not known. */
const notTheirs = ({ candidate }) => (candidate?.years_of_experience == null ? /^$/ : Number(candidate.years_of_experience) < 1 ? /^Experienced engineers/ : /^New graduates/);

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
  const rules = read(file).filter(({ title }) => wanted.test(title) && !other.test(title));
  return rules.length ? `<market_rules>\nHow hiring works in the country the engineer lives in. These rules hold when the employer of this job is there, and not for a job abroad. They say what matters and what to check, and none of them is a fact about the engineer. Where one differs from your instructions above, your instructions come first.${WHERE[part] ?? ''}\n\n${rules.map(({ text }) => text).join('\n\n')}\n</market_rules>` : '';
}
