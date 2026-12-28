/**
 * negotiation-roi.mjs: the results that can back a person who asks for more pay, for the page of an
 * offer (agent/offer.mjs).
 *
 * A result comes from interview-prep/story-bank.md and counts ONLY when cv.md has the same number and
 * unit. Any other is left out, not shown with a warning: the person says these words out loud, and a
 * figure that does not hold can cost the offer. Stories marked `**Provenance:** user-cannot-confirm`
 * never count.
 *
 * Two forms are read: "N hours ... to M hours" and "cut/reduced/dropped ... by X%".
 */

import { parseStories, splitStoryBlocks } from './lib/story-bank.mjs';

// Only at the start of a line, after one list or quote mark at most: inside another field it is a word of the story.
const PROVENANCE_RE = /^[ \t]*(?:[-*+>][ \t]+)?\*\*Provenance:\*\*[ \t]*(.+)$/im;

// The second unit may be missing ("8 hours to 2"). Little may stand between the two numbers, or others in
// the sentence would be joined.
const TIME_REDUCTION_RE = /(\d+(?:\.\d+)?)\s*(hours?|hrs?|h)\b[^.\n\d]{0,40}?(?:down to|to|→|->|➞)\s*(\d+(?:\.\d+)?)\s*(hours?|hrs?|h|minutes?|mins?)?\b/gi;

const PERCENT_REDUCTION_RE = /(?:cut|reduced?|decreased?|dropped|shaved)[^.\n]{0,60}?by\s+(\d+(?:\.\d+)?)\s*%/gi;

function sentenceAround(text, start, end) {
  const beforeDot = text.lastIndexOf('. ', start);
  const sStart = beforeDot === -1 ? 0 : beforeDot + 2;
  let sEnd = text.indexOf('. ', end);
  sEnd = sEnd === -1 ? text.length : sEnd + 1;
  return text.slice(sStart, sEnd).trim();
}

/** The results with a number in the text of one story. */
function resultsIn(text) {
  const results = [];
  for (const m of text.matchAll(TIME_REDUCTION_RE)) {
    results.push({
      sentence: sentenceAround(text, m.index, m.index + m[0].length),
      before: parseFloat(m[1]),
      after: parseFloat(m[3]),
      afterUnit: m[4] || m[2], // the first unit when the second is missing
    });
  }
  for (const m of text.matchAll(PERCENT_REDUCTION_RE)) {
    results.push({ sentence: sentenceAround(text, m.index, m.index + m[0].length), percent: parseFloat(m[1]) });
  }
  return results;
}

const HOUR_UNIT_FAMILY = ['hour', 'hours', 'hr', 'hrs', 'h'];
const MINUTE_UNIT_FAMILY = ['minute', 'minutes', 'min', 'mins'];

function numberVariants(value, unitFamily) {
  const num = String(value);
  const variants = [];
  for (const u of unitFamily) {
    variants.push(`${num} ${u}`);
    variants.push(`${num}${u}`);
  }
  return variants;
}

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Whole numbers and words only: "8 hours" is not in "18 hours" or "1,200 hours", nor "60%" in "0.60%".
// Otherwise a claim would be confirmed by an unrelated figure.
function anyVariantInText(variants, text) {
  const hay = text.toLowerCase();
  return variants.some((v) => {
    const escaped = escapeRegExp(v.toLowerCase());
    const re = new RegExp(`(?<![\\p{L}\\p{M}\\p{N}_.])(?<!\\d,)${escaped}(?![\\p{L}\\p{M}\\p{N}_])`, 'iu');
    return re.test(hay);
  });
}

// A period ends a sentence only before a space, so "1.5 hours" stays whole.
function cvSentences(text) {
  return text.split(/\n+|(?<=[.!?])\s+/).filter((s) => s.trim());
}

/**
 * Whether cv.md has the numbers of this result, with the unit. For a time both must be in ONE sentence:
 * "8 hours of on-call coverage" and "a 2 hours workshop" are two facts.
 */
function confirmed(result, cvText) {
  if (result.percent !== undefined) return anyVariantInText([`${result.percent}%`, `${result.percent} %`], cvText);
  const before = numberVariants(result.before, HOUR_UNIT_FAMILY);
  const after = numberVariants(result.after, /^min/i.test(result.afterUnit) ? MINUTE_UNIT_FAMILY : HOUR_UNIT_FAMILY);
  return cvSentences(cvText).some((sentence) => anyVariantInText(before, sentence) && anyVariantInText(after, sentence));
}

/**
 * The lines of the stories whose figures the person cannot confirm. The marker counts also when a table
 * or a heading cut it off from its story.
 */
function deniedStories(storyBankText) {
  const { blocks, trailing } = splitStoryBlocks(storyBankText);
  return new Set(blocks.filter((block, i) => [block.body, ...trailing.filter(({ story }) => story === i).map(({ text }) => text)]
    .map((text) => text.match(PROVENANCE_RE)?.[1].trim().toLowerCase()).find(Boolean) === 'user-cannot-confirm').map(({ line }) => line));
}

/** The sentences of the story bank with a result that cv.md confirms, in the order of the file. */
export function confirmedResults(storyBankText, cvText) {
  const denied = deniedStories(storyBankText);
  return parseStories(storyBankText)
    .filter(({ line }) => !denied.has(line))
    .flatMap((story) => resultsIn([story.situation, story.task, story.action, story.result, story.reflection].filter(Boolean).join(' ')))
    .filter((result) => confirmed(result, cvText))
    .map((result) => result.sentence);
}
