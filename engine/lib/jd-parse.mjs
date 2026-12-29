/** Job descriptions out of HTML, for jd-page-fetch.mjs. Every function takes a string and reads nothing else. */

import { visibleMarkup } from '../posting-guard.mjs';
import { flattenJsonLd, isJobPosting } from '../providers/_json-ld.mjs';
import { decodeEntities } from '../providers/_html-entities.mjs';

/** A-Z only: toLowerCase can change the length (U+0130), and the positions would no longer fit the source. */
export const asciiLower = (s) => String(s).replace(/[A-Z]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 32));

// A tag written with entities: `&lt;p&gt;`, `&lt;a href=&quot;x&quot;&gt;`. Known tags only, and attributes must be
// name=value or `hidden`, so `&lt;b and c&gt;` stays text.
const ESCAPED_TAG_NAMES = 'p|br|hr|div|span|b|i|u|em|strong|ul|ol|li|h[1-6]|a|table|thead|tbody|tr|td|th|section|article|blockquote|font|sup|sub|pre|code|small|big';
// `&amp;` may stand in a quoted value (the query of an address). Any other `&` means text.
const ESCAPED_ATTR = String.raw`\s+[a-z_:][\w:.-]*=(?:"(?:[^"<>&]|&amp;)*"|'(?:[^'<>&]|&amp;)*'|&quot;(?:[^<>&]|&amp;)*?&quot;|[^\s"'<>&=]+)|\s+hidden(?=\s|/|&gt;)`;
const ESCAPED_TAG_RE = new RegExp(String.raw`&lt;(/?(?:${ESCAPED_TAG_NAMES}))((?:${ESCAPED_ATTR})*)\s*/?&gt;`, 'gi');

function htmlToText(html) {
  // Some boards (Phenom) send the description with its tags as entities. Only the tags are turned back: a decoded
  // `latency &lt; 50 ms` would lose its text up to the next `>`.
  const markup = String(html ?? '').replace(
    ESCAPED_TAG_RE,
    (_m, name, attrs) => `<${name}${String(attrs).replace(/&quot;/gi, '"')}>`,
  );
  // Without what the page hides from people, also when it shows only after the last decode.
  return visibleMarkup(decodeEntities(stripMarkup(visibleMarkup(markup))))
    .replace(/[ \t ]+/g, ' ')
    .replace(/\n\s*\n\s*\n+/g, '\n\n')
    .replace(/^[ \t]+|[ \t]+$/gm, '')
    .trim();
}

export const wordCount = (t) => t.split(/\s+/).filter(Boolean).length;

const BLOCK_END_TAG = /^\/(p|div|li|h[1-6]|tr|section|article)$/;

/**
 * Takes out scripts, styles and every tag in one pass. The end of a block and `<br>` become a line break.
 * indexOf, not a pattern: a page with many unclosed `<script` would make a pattern read the rest again for each one.
 *
 * @param {string} markup
 * @param {{unclosedPayloadIsText?: boolean}} [options] - `unclosedPayloadIsText`: what follows a script or style that
 *   never closes is text (himalayas-posting asks for it). By default it is left out.
 * @returns {string}
 */
export function stripMarkup(markup, { unclosedPayloadIsText = false } = {}) {
  const src = String(markup);
  const lower = asciiLower(src);
  const out = [];
  let i = 0;
  let noMoreGt = false;
  // Names that have no closing tag ahead: one search is enough for the rest of the page.
  const noCloser = new Set();
  while (i < src.length) {
    const lt = src.indexOf('<', i);
    if (lt === -1) { out.push(src.slice(i)); break; }
    out.push(src.slice(i, lt));
    const gt = noMoreGt ? -1 : src.indexOf('>', lt + 1);
    if (gt === -1) { noMoreGt = true; out.push(src.slice(lt)); break; }
    // With the hyphen, so `<style-guide>` is not a style.
    const name = /^\/?[a-z][a-z0-9-]*|^br(?=[\s/])/.exec(lower.slice(lt + 1, lt + 12))?.[0] ?? '';
    if (name === 'script' || name === 'style') {
      // `</scripture>` closes nothing, `</SCRIPT >` does. The same rule as in _html-to-text.mjs, without a pattern.
      const opener = `</${name}`;
      let close = -1;
      if (!noCloser.has(name)) {
        for (let at = lower.indexOf(opener, gt + 1); at !== -1; at = lower.indexOf(opener, at + 1)) {
          const after = lower[at + opener.length];
          if (after === '>' || after === '/' || after === ' ' || after === '\t'
              || after === '\n' || after === '\r' || after === '\f') { close = at; break; }
        }
        if (close === -1) noCloser.add(name);
      }
      const closeGt = close === -1 ? -1 : src.indexOf('>', close);
      if (closeGt === -1) {
        if (!unclosedPayloadIsText) { out.push(' '); break; }
        // A closing tag without `>` closes nothing, and nothing later will.
        noCloser.add(name);
        i = gt + 1;
        continue;
      }
      out.push(' ');
      i = closeGt + 1;
      continue;
    }
    out.push(name === 'br' || BLOCK_END_TAG.test(name) ? '\n' : ' ');
    i = gt + 1;
  }
  return out.join('');
}

/** Skips a `>` inside a quoted value. The limit of 4 KB stops an open quote from making every `<script` read the page again. */
function scriptTagEnd(src, start) {
  let quote = '';
  const stop = Math.min(src.length, start + 4096);
  for (let i = start; i < stop; i += 1) {
    const ch = src[i];
    if (quote) { if (ch === quote) quote = ''; }
    else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '>') return i;
  }
  return -1;
}

/**
 * With indexOf only, for the same reason as stripMarkup.
 *
 * @param {string} html
 * @returns {string[]}
 */
function ldJsonBlocks(html) {
  const src = String(html ?? '');
  const lower = asciiLower(src);
  const blocks = [];
  let i = 0;
  let nextGt = -2;
  for (;;) {
    const start = lower.indexOf('<script', i);
    if (start === -1) break;
    if (nextGt < start) nextGt = src.indexOf('>', start);
    if (nextGt === -1) break; // no later '>' exists
    // A `>` this far away is not worth a careful look, and many unclosed `<script` would each read the page again.
    const gt = nextGt - start > 4096 ? -1 : scriptTagEnd(src, start);
    if (gt === -1) { i = start + 7; continue; }
    const tag = lower.slice(start, gt);
    i = gt + 1;
    if (!/type\s*=\s*["']application\/ld\+json["']/.test(tag)) continue;
    const close = lower.indexOf('</script', i);
    if (close === -1) break;
    blocks.push(src.slice(i, close));
    const closeGt = src.indexOf('>', close);
    if (closeGt === -1) break;
    i = closeGt + 1;
  }
  return blocks;
}

/** A broken block is normal (commas at the end, HTML comments) and is skipped. */
export const jobPostingNodes = (html) => ldJsonBlocks(html).flatMap((block) => {
  try { return flattenJsonLd(JSON.parse(block.trim())).filter(isJobPosting); } catch { return []; }
});

const plain = (text) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** Some sites keep the tasks and the skills apart from the description. A part that the description holds already is not said twice. */
function otherParts(node, body) {
  const said = plain(body);
  return [['Responsibilities', node.responsibilities], ['Qualifications', node.qualifications], ['Skills', node.skills], ['Experience', node.experienceRequirements], ['Education', node.educationRequirements], ['Benefits', node.jobBenefits]].flatMap(([name, value]) => {
    const text = htmlToText([value].flat().filter((part) => typeof part === 'string').join('\n'));
    return text && !said.includes(plain(text).slice(0, 80)) ? [`${name}:\n${text}`] : [];
  });
}

/** "USD 120000 to 150000 for one year". Some sites write 0 for pay that they do not give. */
function payOf(base) {
  const value = base?.value;
  const [from, to] = [value?.minValue ?? value?.value ?? value, value?.maxValue].map(Number);
  const unit = String(value?.unitText ?? base?.unitText ?? '').toLowerCase();
  const currency = base?.currency ?? value?.currency;
  if (!(from > 0) || !/^[A-Z]{3}$/.test(currency) || !/^(?:hour|day|week|month|year)$/.test(unit)) return undefined;
  return `${currency} ${from}${to > from ? ` to ${to}` : ''} for one ${unit}`;
}

function composeJd({ title, company, location, employmentType, pay, remote, node }) {
  const head = [
    title && `# ${title}`,
    company && `**Company:** ${company}`,
    location && `**Location:** ${location}`,
    employmentType && `**Employment type:** ${employmentType}`,
    pay && `**Pay:** ${pay}`,
    remote && `**Remote:** ${remote}`,
  ].filter(Boolean).join('\n');
  const body = htmlToText(node.description);
  return [head, body, ...otherParts(node, body)].filter(Boolean).join('\n\n').trim();
}

/** On one line: a street can hold a line break, and the Location is read back as one line, so the city would be lost. */
const named = (value) => String((typeof value === 'object' ? value?.name : value) ?? '').replace(/\s+/g, ' ').trim();

/** Most boards put a JobPosting in the page for Google Jobs, also when the page itself needs JavaScript. */
export function fromLdJson(html) {
  // A list page can carry several postings, and the first could be another job: only a page with exactly one counts.
  const candidates = new Map();
  for (const node of jobPostingNodes(html)) {
    if (!node.description) continue;

    const places = [node.jobLocation].flat().map((one) => {
      const addr = one?.address ?? one;
      return [addr?.streetAddress, addr?.addressLocality, addr?.addressRegion, addr?.addressCountry].map(named).filter(Boolean).join(', ');
    });
    const from = [node.applicantLocationRequirements].flat().map(named).filter(Boolean);
    const text = composeJd({
      title: node.title,
      // softgarden names the employer only by an @id.
      company: [node.hiringOrganization?.name, node.hiringOrganization].find((name) => typeof name === 'string'),
      location: [...new Set(places.filter(Boolean))].slice(0, 12).join('; '),
      employmentType: [node.employmentType].flat().join(', '),
      pay: payOf(node.baseSalary),
      remote: node.jobLocationType === 'TELECOMMUTE' && (from.length ? `yes, for people in ${from.join(', ')}` : 'yes'),
      node,
    });
    if (wordCount(text) > 0) candidates.set(text, { text, method: 'ld+json' });
  }
  return candidates.size === 1 ? [...candidates.values()][0] : null;
}

/**
 * The description fields of the data inside a page: Ashby can send its data and no JSON-LD. The shape of that data is
 * not promised, so only these three keys are read. `description` alone also labels other things.
 * Each string is read once, and one that never ends runs to the end of the page.
 * @returns {string[]}
 */
export function embeddedDescriptionStrings(html, { lenient = false } = {}) {
  const out = [];
  const keyRe = /"(?:descriptionHtml|descriptionPlainText|jobDescriptionHtml)"\s*:\s*"/g;
  const src = String(html);
  while (keyRe.exec(src) !== null) {
    const start = keyRe.lastIndex;
    let i = start;
    while (i < src.length && src[i] !== '"') i += src[i] === '\\' ? 2 : 1;
    if (i >= src.length) break;
    keyRe.lastIndex = i + 1;
    const rawStr = src.slice(start, i);
    try { out.push(JSON.parse(`"${rawStr}"`)); } catch {
      // Broken, for example a raw control character: never used as text. A caller that counts postings (lenient) still
      // gets it, with those characters escaped, so it equals its valid twin and hides no second posting.
      if (!lenient) continue;
      const fixed = rawStr.replace(/[\u0000-\u001f]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
      try { out.push(JSON.parse(`"${fixed}"`)); } catch { out.push(rawStr.replace(/\\./g, ' ').replace(/[\u0000-\u001f]/g, ' ')); }
    }
  }
  return out;
}

/** The longest one: the job description is by far the biggest of these fields. */
export function fromEmbeddedDescription(html) {
  let best = '';
  for (const raw of embeddedDescriptionStrings(html)) {
    const text = htmlToText(raw);
    if (text.length > best.length) best = text;
  }
  if (!best) return null;
  return { text: best, method: 'embedded-description' };
}
