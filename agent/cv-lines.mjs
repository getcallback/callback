/** The single lines of a CV: which of them waste their space, and other ways to say one. Each version is checked by whoever asks, because a line is only as true as the page around it. */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loose } from '../web/src/lib/cv-page/edits.mjs';
import { askClaude } from './claude.mjs';
import { fullWords } from './full-words.mjs';
import { unlinked } from './grounding.mjs';
import { shape } from './schema.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const key = (line) => unlinked(fullWords(line)).replaceAll('**', '').replace(/[^\p{L}\p{N}]/gu, '').toLowerCase();
const long = (line) => unlinked(line).replaceAll('**', '').length;

/** How a line was printed: its rows, and how much of the last one has text. @param {{ text: string, rows: number, last: number }[]} rows */
export const printed = (rows, line) => rows.find(({ text }) => key(text) === key(line)) ?? null;

/** One full row and two, in characters as wide as those of this line. */
const roomOf = (line, { rows, last }) => [0.7, 0.95, 1.65, 1.88].map((share) => Math.floor((long(line) / (rows - 1 + last)) * share));
/** The lines worth another look: each that ends early, and on a page with room each that takes one row, because their history may have more to say about that work. @param {(line: string) => object | null} rowOf */
export const worthMore = (lines, rowOf, room) => lines.filter((line) => loose(rowOf(line)) || (room && rowOf(line)?.rows === 1));
/** What to ask for such a line: two full rows where the page has room, and one where it has none. */
export function fuller(line, row, room) {
  const [least, one, from, to] = roomOf(line, row);
  const said = `It has ${long(line)} characters${loose(row) ? ` and ends early in its ${row.rows > 1 ? 'second' : 'only'} row` : ''}.`;
  return room ? `${said} The page has room, so make it ${from} to ${to} characters with what else their history says about this work. ${loose(row) ? `When it says nothing more, make it ${least} to ${one}.` : 'When it says nothing more, give no version.'}`
    : `${said} The page is full, so make it ${least} to ${one} characters${row.rows > 1 ? `, or ${from} to ${to} when that brings a fact this job would miss` : ''}.`;
}
/** What they can ask for beside a line in the editor. @param {'stronger' | 'shorter' | 'other'} how @param {'headline' | 'summary' | 'line'} kind */
export function wanted(how, kind, line, row) {
  const [least, one, from, to] = roomOf(line, row);
  const size = kind === 'headline' ? 'It is the headline under their name and no line of work: one phrase of at most seven words that a person would say, a title and then what they build or run that this job needs most, as in "Backend Engineer building payment APIs on Kafka", with nothing in bold. A "Senior" or "Lead" that they hold stays in it.'
    : kind === 'summary' ? 'It is the summary at the top of the page: at most 330 characters, about who they are and what they have done for a job like this one, and no single piece of work.'
      : how === 'shorter' && row.rows < 2 ? `It has ${long(line)} characters. Say it in fewer.` : how === 'shorter' ? `Make it ${least} to ${one} characters, which is one row.` : `Make it ${least} to ${one} characters, or ${from} to ${to}.`;
  return `${{ stronger: 'Make it as strong as their history allows, with the best proof of this work for this job.', shorter: 'Make it shorter, and keep what this job would miss.', other: 'Say the same with another opening and in another order.' }[how]} ${size}`;
}

/**
 * Other ways to say these lines, the best first. None of them is checked yet.
 * @param {{ line: string, want: string }[]} lines
 * @param {{ page: object, post: string, known: string, rules: string, task?: string, ask?: typeof askClaude }} from `task`: the row of models.mjs
 * @returns {Promise<string[][]>} in the order of `lines`. A line it had nothing for has none
 */
export async function otherWays(lines, { page, post, known, rules, task = 'write', ask = askClaude }) {
  const { lines: found } = await ask({
    task, retries: 1,
    schema: shape({ lines: { type: 'array', items: shape({ n: { type: 'integer', description: 'The number of the line' }, versions: { type: 'array', items: { type: 'string' }, description: 'One to three, the best first, or none' } }) } }),
    system: `${readFileSync(path.join(HERE, 'prompts', 'lines.md'), 'utf8')}\n\n<their_rules>\n${rules}\n</their_rules>\n\n<their_history>\n${known}\n</their_history>`,
    prompt: `<post>\n${post}\n</post>\n\n<page>\n${JSON.stringify(page)}\n</page>\n\n<lines>\n${JSON.stringify(lines.map((one, i) => ({ n: i + 1, ...one })), null, 1)}\n</lines>\n\nGive the versions of ${lines.length === 1 ? 'this line' : `these ${lines.length} lines`}.`,
    check: () => null, // each version is checked alone, by whoever asked
  });
  return lines.map(({ line }, i) => (found.find(({ n }) => n === i + 1)?.versions ?? []).map((version) => version.trim()).filter((version) => version && version !== line).slice(0, 3));
}

/** The page with one line in place of another. */
export const swapLine = (page, line, by) => {
  const inside = (one) => ({ ...one, ...(one.bullets && { bullets: one.bullets.map((own) => (own === line ? by : own)) }), ...(one.description === line && { description: by }) });
  return { ...page, experience: page.experience.map(inside), projects: page.projects.map(inside), ...(page.asks && { asks: page.asks.map((ask) => (ask.line === line ? { ...ask, line: by } : ask)) }) };
};
