/** The tailored CV as the person hiring would read it: judged by a model that did not write it and is told nothing else. */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { askClaude } from './claude.mjs';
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

/** The words on the page, in reading order. */
export function pageText(cv) {
  const lines = [cv.candidate.title];
  for (const job of cv.experience) lines.push([job.role, job.company, job.dates].filter(Boolean).join(', '), job.context ?? '', ...job.bullets.map((bullet) => `- ${bullet}`));
  for (const project of cv.projects ?? []) lines.push([`${project.name}${project.badge ? ` (${project.badge})` : ''}`, project.description].filter(Boolean).join(': '));
  for (const award of cv.awards ?? []) lines.push([award.title, award.org].filter(Boolean).join(', '));
  for (const { title, org, year, description } of [...(cv.education ?? []), ...(cv.certifications ?? [])]) lines.push([title, org, year, description].filter(Boolean).join(', '));
  for (const skill of cv.skills ?? []) lines.push([skill.category, skill.items].filter(Boolean).join(': '));
  return lines.filter(Boolean).join('\n').replace(/\*\*/g, '').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1');
}

const ANSWERS = ['no', 'maybe', 'yes'];
/** Would the person hiring sooner pass on the new page than on the one before it? */
export const readsWorse = (now, before) => ANSWERS.indexOf(now.advance) < ANSWERS.indexOf(before.advance);

export async function reviewCv({ job, post, research, cv }) {
  const page = pageText(cv);
  const review = await askClaude({
    task: 'review', schema: REVIEW_SCHEMA, system: readFileSync(PROMPT, 'utf8'),
    prompt: `The job: ${job.title} at ${job.company}.\n\n<research>\n${JSON.stringify(research)}\n</research>\n\n<post>\n${post}\n</post>\n\n<cv>\n${page}\n</cv>`,
    check: (data) => inventedQuote([...data.convinced, ...data.doubts].map((item) => item.quote), page)?.replace('in the post', 'on the CV') ?? null,
  });
  return { ...review, at: new Date().toISOString() };
}
