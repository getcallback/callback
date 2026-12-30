/** The tailored CV as the person hiring would read it: judged by a model that did not write it and is told nothing else. */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { askClaude } from './claude.mjs';
import { whoHires } from './companies.mjs';
import { pageText } from './cv-text.mjs';
import { inventedQuote, sentences } from './grounding.mjs';
import { profileSections } from './person.mjs';
import { shape } from './schema.mjs';

const PROMPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'prompts', 'review.md');

const text = { type: 'string' };
const REVIEW_SCHEMA = shape({
  advance: { enum: ['yes', 'maybe', 'no'] }, because: text,
  doubts: { type: 'array', maxItems: 5, items: shape({ quote: { type: ['string', 'null'] }, doubt: text, fix: text, needs_fact: { type: 'boolean' } }) },
  first_question: text,
});

/** What somebody hiring there knows of their own company. What the web says of its pay, its interviews and its troubles is for the engineer to weigh: a reader who held it would judge more than the page. */
const KNOWN_INSIDE = ['what_they_do', 'stage', 'india', 'ai_work', 'good_signs'];
export const companyAsKnown = (research) => KNOWN_INSIDE.flatMap((part) => research?.[part] ?? []).map(({ fact }) => `- ${fact}`).join('\n');

const GAP = /\b(?:gap|unexplained|no explanation|(?:not|never|nothing) (?:explains?|says?)\b[^.]{0,30}\b(?:months?|time|years?)|next (?:job|one|role) (?:starts?|begins?))\b/i;
const LEFT_OUT = /\b(?:leave|keep)\b[^.!?]{0,60}\bout\b|(?:\bdo not|\bdon['’]?t|\bnever) (?:mention|bring|say|write)\b/i;
const yearsOf = (words) => words.match(/\b(?:19|20)\d\d\b/g) ?? [];
/** A time without work that they asked to leave out is settled, so nobody tells them to explain it on the page. @param {string} notes what they told me, with the day of each */
export function withoutSettled(doubts, notes) {
  const left = sentences(notes.replace(/Asked "[^"]*"|(?:Said by them|Told) on \S+/g, ' ')).filter((said) => LEFT_OUT.test(said) && (yearsOf(said).length || /\b(?:gap|break|time|months?)\b/i.test(said)));
  return doubts.filter(({ quote, doubt }) => !GAP.test(doubt) || !left.some((said) => !yearsOf(said).length || yearsOf(said).some((year) => `${quote} ${doubt}`.includes(year))));
}

const ANSWERS = ['no', 'maybe', 'yes'];
/** Would the person hiring sooner pass on the new page than on the one before it? */
export const readsWorse = (now, before) => ANSWERS.indexOf(now.advance) < ANSWERS.indexOf(before.advance);

export async function reviewCv({ job, post, research, cv }) {
  const page = pageText(cv);
  const review = await askClaude({
    task: 'review', schema: REVIEW_SCHEMA, system: readFileSync(PROMPT, 'utf8'),
    prompt: `<post>\n${post}\n</post>\n\n<your_company>\n${companyAsKnown(research)}\n</your_company>\n\n<cv>\n${page}\n</cv>\n\nThe job: ${job.title} at ${whoHires(job.company)}.`,
    check: (data) => inventedQuote(data.doubts.map((item) => item.quote), page)?.replace('in the post', 'on the CV') ?? null,
  });
  return { ...review, doubts: withoutSettled(review.doubts, profileSections(['Your Exit Narrative'])), at: new Date().toISOString() };
}
