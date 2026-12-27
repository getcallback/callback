/** The tailored CV as the person hiring would read it: judged by a model that did not write it and is told nothing else. */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { askClaude } from './claude.mjs';
import { whoHires } from './companies.mjs';
import { pageText } from './cv-text.mjs';
import { inventedQuote } from './grounding.mjs';
import { shape } from './schema.mjs';

const PROMPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'prompts', 'review.md');

const text = { type: 'string' };
const REVIEW_SCHEMA = shape({
  first_look: text, advance: { enum: ['yes', 'maybe', 'no'] }, because: text,
  convinced: { type: 'array', maxItems: 4, items: shape({ quote: text, why: text }) },
  doubts: { type: 'array', maxItems: 5, items: shape({ quote: { type: ['string', 'null'] }, doubt: text, fix: text, needs_fact: { type: 'boolean' } }) },
  first_question: text,
});

/** What somebody hiring there knows of their own company. What the web says of its pay, its interviews and its troubles is for the engineer to weigh: a reader who held it would judge more than the page. */
const KNOWN_INSIDE = ['what_they_do', 'stage', 'india', 'ai_work', 'good_signs'];
export const companyAsKnown = (research) => KNOWN_INSIDE.flatMap((part) => research?.[part] ?? []).map(({ fact }) => `- ${fact}`).join('\n');

const ANSWERS = ['no', 'maybe', 'yes'];
/** Would the person hiring sooner pass on the new page than on the one before it? */
export const readsWorse = (now, before) => ANSWERS.indexOf(now.advance) < ANSWERS.indexOf(before.advance);

export async function reviewCv({ job, post, research, cv }) {
  const page = pageText(cv);
  const review = await askClaude({
    task: 'review', schema: REVIEW_SCHEMA, system: readFileSync(PROMPT, 'utf8'),
    prompt: `<post>\n${post}\n</post>\n\n<your_company>\n${companyAsKnown(research)}\n</your_company>\n\n<cv>\n${page}\n</cv>\n\nThe job: ${job.title} at ${whoHires(job.company)}.`,
    check: (data) => inventedQuote([...data.convinced, ...data.doubts].map((item) => item.quote), page)?.replace('in the post', 'on the CV') ?? null,
  });
  return { ...review, at: new Date().toISOString() };
}
