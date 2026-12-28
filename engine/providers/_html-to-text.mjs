// @ts-check
// HTML to plain text, for every provider whose jobs come with markup.
import { decodeEntities } from './_html-entities.mjs';

// A tag starts with `<` and a letter, `/`, `!` or `?`: "teams of <10 engineers" is text. It ends at an unquoted `>`,
// because an attribute can hold one. No unquoted `<` inside: a text with many openers and no `>` would take seconds.
export const HTML_TAG_RE = /<(?=[a-z/!?])(?:[^<>"']|"[^"]*"|'[^']*')+>/gi;
const HTML_MEDIA_OPEN_RE = /<(script|style)\b(?:[^<>"']|"[^"]*"|'[^']*')*>/gi;

/**
 * Comments go first: one can hold a `<` (`<!-- salary < 100000 -->`), which HTML_TAG_RE does not accept. With indexOf,
 * because a pattern is slow on many `<!--` without an end. One that never ends stays for the later steps.
 *
 * @param {string} text
 * @returns {string}
 */
export function stripHtmlComments(text) {
  let out = '';
  let from = 0;
  for (;;) {
    const start = text.indexOf('<!--', from);
    if (start < 0) break;
    const end = text.indexOf('-->', start + 4);
    if (end < 0) break;
    out += `${text.slice(from, start)} `;
    from = end + 3;
  }
  return from === 0 ? text : out + text.slice(from);
}

/**
 * The same as the pattern `<(script|style)\b…>[\s\S]*?<\/\1\s*>`, which takes a second on many openers without a closer.
 * Here the closers are listed once and looked up.
 *
 * @param {string} text
 * @returns {string}
 */
function stripMediaBlocks(text) {
  const closers = { script: closerSpans(text, 'script'), style: closerSpans(text, 'style') };
  const opener = new RegExp(HTML_MEDIA_OPEN_RE.source, 'gi');
  let out = '';
  let from = 0;
  for (let m = opener.exec(text); m; m = opener.exec(text)) {
    const close = firstAtOrAfter(closers[m[1].toLowerCase()], m.index + m[0].length);
    if (!close) {
      // No block starts here.
      opener.lastIndex = m.index + 1;
      continue;
    }
    out += `${text.slice(from, m.index)} `;
    from = close.end;
    opener.lastIndex = close.end;
  }
  return from === 0 ? text : out + text.slice(from);
}

/**
 * Read from the text itself and not from text.toLowerCase(), which can change its length (`İ`) and move every position.
 *
 * @param {string} text
 * @param {string} kind - `script` or `style`
 * @returns {Array<{start: number, end: number}>}
 */
function closerSpans(text, kind) {
  const spans = [];
  for (const m of text.matchAll(new RegExp(`</${kind}\\s*>`, 'gi'))) {
    spans.push({ start: m.index, end: m.index + m[0].length });
  }
  return spans;
}

/**
 * @param {Array<{start: number, end: number}>} spans
 * @param {number} pos
 */
function firstAtOrAfter(spans, pos) {
  let lo = 0;
  let hi = spans.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (spans[mid].start < pos) lo = mid + 1;
    else hi = mid;
  }
  return spans[lo];
}

/**
 * The same as `text.replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, replacement)`, but fast on many openers without a
 * closer. Other rules than stripMediaBlocks(): an opener ends at its first `>`, quoted or not, and a closer has no space
 * in it. `wordBoundary` asks for the end of the name after `script` or `style`.
 *
 * @param {string} text
 * @param {string} replacement
 * @param {{ wordBoundary?: boolean }} [options]
 * @returns {string}
 */
export function replaceScriptStyleBlocks(text, replacement, { wordBoundary = false } = {}) {
  const closers = { script: exactCloserSpans(text, 'script'), style: exactCloserSpans(text, 'style') };
  const opener = new RegExp(`<(script|style)${wordBoundary ? '\\b' : ''}`, 'gi');
  let out = '';
  let from = 0;
  // The first `>` after the last opener. Openers only move on, so no part of the text is searched twice.
  let gt = -2;
  for (let m = opener.exec(text); m; m = opener.exec(text)) {
    const afterName = m.index + m[0].length;
    if (gt === -2 || (gt !== -1 && gt < afterName)) gt = text.indexOf('>', afterName);
    if (gt === -1) break;
    const close = firstAtOrAfter(closers[m[1].toLowerCase()], gt + 1);
    if (!close) {
      opener.lastIndex = m.index + 1;
      continue;
    }
    out += text.slice(from, m.index) + replacement;
    from = close.end;
    opener.lastIndex = close.end;
  }
  return from === 0 ? text : out + text.slice(from);
}

/**
 * @param {string} text
 * @param {string} kind - `script` or `style`
 * @returns {Array<{start: number, end: number}>}
 */
function exactCloserSpans(text, kind) {
  const spans = [];
  for (const m of text.matchAll(new RegExp(`</${kind}>`, 'gi'))) {
    spans.push({ start: m.index, end: m.index + m[0].length });
  }
  return spans;
}

/** @param {string} content */
function stripMarkup(content) {
  return stripMediaBlocks(stripHtmlComments(content)).replace(HTML_TAG_RE, ' ');
}

/** A short piece of markup, such as a title in a list, as one line of text. @param {string} s */
export function inlineText(s) {
  return decodeEntities(s.replace(/<[^>]*(>?)/g, (tag, close) => (close ? ' ' : tag))).replace(/\s+/g, ' ').trim();
}

/**
 * Decoded twice, because many boards send escaped tags (`&lt;p&gt;`): the first pass shows the tags, the second the
 * characters between them.
 *
 * @param {unknown} content
 * @returns {string}
 */
export function htmlToText(content) {
  if (typeof content !== 'string' || !content) return '';
  // Tags go before each decode, because a decoded quote would end an attribute too early, and after it, so that escaped
  // markup never comes out as real markup. An opener without its `>` loses only the bracket, and its text stays.
  const decoded = decodeEntities(stripMarkup(content));
  const decodedTwice = decodeEntities(stripMarkup(decoded));
  return stripMarkup(decodedTwice)
    .replace(/<(?=\/?[a-z!?])/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}
