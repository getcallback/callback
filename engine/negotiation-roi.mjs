/**
 * negotiation-roi.mjs — the results that can back a person when they ask for more pay.
 *
 * The page of an offer shows them (agent/offer.mjs). A result comes from
 * interview-prep/story-bank.md and is used ONLY if the same number, with a
 * matching unit, ALSO appears in cv.md; for "from 8 hours to 2", both numbers in
 * the SAME sentence. A number that the CV does not confirm is left out, not
 * shown with a warning: a person says these words out loud in a negotiation, and
 * a figure that does not hold costs them the offer.
 *
 * A story marked `**Provenance:** user-cannot-confirm` is left out whatever the
 * CV says: the person has said that they do not know whether its figures hold.
 *
 * Two forms are read: "N hours ... to M hours" (the second unit may be missing,
 * "8 hours to 2") and "cut/reduced/dropped ... by X%". Other units are not read.
 */

import { parseStories, splitStoryBlocks } from './lib/story-bank.mjs';

// The marker opens its own line, after an indent and one list or quote mark at most: one quoted inside another field is a word of the story.
const PROVENANCE_RE = /^[ \t]*(?:[-*+>][ \t]+)?\*\*Provenance:\*\*[ \t]*(.+)$/im;

// Second unit is OPTIONAL and inherits the first ("8 hours to 2" — the
// example this issue was filed with). `[^.\n\d]{0,40}?` keeps the connector
// short so unrelated numbers elsewhere in the sentence are not bridged.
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

// Boundary-aware match: a numeric variant like "8 hours" must NOT match
// inside "18 hours", "1,200 hours", or "8 high-availability", and "60%" must
// NOT match inside "160%" or "0.60%", while still matching sentence-ending
// forms such as "60%." and "2h.". Plain substring matching (`includes`) is
// unbounded and lets a candidate's story-bank claim "verify" against an
// unrelated figure or word in cv.md — the exact fabrication-into-negotiation
// gap this gate exists to close.
function anyVariantInText(variants, text) {
  const hay = text.toLowerCase();
  return variants.some((v) => {
    const escaped = escapeRegExp(v.toLowerCase());
    const re = new RegExp(`(?<![\\p{L}\\p{M}\\p{N}_.])(?<!\\d,)${escaped}(?![\\p{L}\\p{M}\\p{N}_])`, 'iu');
    return re.test(hay);
  });
}

// A sentence ends at a line break or at `.`/`!`/`?` followed by whitespace,
// so "1.5 hours" stays in one piece.
function cvSentences(text) {
  return text.split(/\n+|(?<=[.!?])\s+/).filter((s) => s.trim());
}

/**
 * Does cv.md have the number(s) of this result, with the unit? A time needs both numbers in
 * ONE sentence: "8 hours of on-call coverage" in one bullet and "a 2 hours workshop" in
 * another are two facts, not a reduction from 8 hours to 2.
 */
function confirmed(result, cvText) {
  if (result.percent !== undefined) return anyVariantInText([`${result.percent}%`, `${result.percent} %`], cvText);
  const before = numberVariants(result.before, HOUR_UNIT_FAMILY);
  const after = numberVariants(result.after, /^min/i.test(result.afterUnit) ? MINUTE_UNIT_FAMILY : HOUR_UNIT_FAMILY);
  return cvSentences(cvText).some((sentence) => anyVariantInText(before, sentence) && anyVariantInText(after, sentence));
}

/** The lines of the stories whose figures the person cannot confirm. The first marker counts, also when a table or a heading cut the story off from it. */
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
