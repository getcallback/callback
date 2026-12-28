/**
 * The one reader of data/pipeline.md, so all programs agree on what is a posting and what is finished.
 * One posting per line:
 *
 *   - [ ] {url} | {company} | {role} [| {location}] [| {compensation}] [| label: …]*
 *
 * A line can also start with a report number (`#NNN`), a link to a report (`[NNN](reports/…)`), `#--`
 * (sorted out before the evaluation) or a strikethrough (`~~…~~`, expired). A saved posting has
 * `local:jds/{file}.md` in place of the address. An address comes back without markdown escapes.
 */

import { sectionKind } from './pipeline-sections.mjs';

/**
 * `- [!]` does not count: that posting could not be fetched. Only at the start of a line, because a note
 * can hold a checkbox and a link too.
 */
const CHECKBOX_RE = /^(\s*)- \[([ xX])\]\s+/;

/**
 * A cell with a label (scan.mjs writes `posted:` and `note:`, older versions wrote the others). Without a
 * location such a cell stands in its place and must not be read as one. A fixed list, because
 * `Remote: EMEA` is a real location.
 */
const LABELED_SEGMENT_RE = /^(?:posted|trust|yrs|note|rank):\s/iu;

/** Only at the start: `~` is allowed in an address, and a note can have its own strikethrough. */
const STRIKETHROUGH_RE = /^~~([\s\S]*?)~~/;

/** Ends only at whitespace and `|`, which separates cells: `~` and `)` can belong to the address. */
const URL_RE = /https?:\/\/[^\s|]+/;

/** A saved posting. Any other cell that is no address is not a reference. */
export const LOCAL_JD_REF = /^local:jds\/[A-Za-z0-9._-]+\.md$/;

/**
 * One line. `body` is what follows the checkbox, without the strikethrough. An opening `~~` alone also
 * means expired.
 * @param {string} line - One raw line (a trailing `\r` is tolerated).
 * @returns {{indented: boolean, checked: boolean, expired: boolean, body: string, cells: string[]}|null}
 *   Null when the line is not an entry.
 */
export function parsePipelineEntry(line) {
  const checkbox = CHECKBOX_RE.exec(String(line ?? ''));
  if (!checkbox) return null;
  const rest = line.slice(checkbox[0].length).replace(/\r$/, '');
  let body = rest;
  let expired = false;
  if (rest.startsWith('~~')) {
    const closed = STRIKETHROUGH_RE.exec(rest);
    body = closed ? closed[1] : rest.slice(2);
    expired = true;
  }
  return {
    indented: checkbox[1] !== '',
    checked: checkbox[2] !== ' ',
    expired,
    body,
    cells: body.split('|').map((cell) => cell.trim()),
  };
}

/**
 * The address of an entry, wherever it stands. An expired entry has one too.
 * @param {ReturnType<typeof parsePipelineEntry>} entry
 * @returns {string|null}
 */
export function entryUrl(entry) {
  const url = entry ? URL_RE.exec(entry.body)?.[0] : null;
  return url ? unescapeMarkdownField(url) : null;
}

/**
 * A cell without the escapes scan.mjs writes (`\\`, `\[`, `\]`). In an address they would name another
 * page, because a URL parser reads `\` as `/`.
 * @param {unknown} value
 * @returns {string}
 */
function unescapeMarkdownField(value) {
  return String(value ?? '').replace(/\\([\\[\]])/g, '$1');
}

/**
 * @param {ReturnType<typeof parsePipelineEntry>} entry
 * @returns {string|null}
 */
export function entryLocalRef(entry) {
  return entry?.cells.find((cell) => LOCAL_JD_REF.test(cell)) ?? null;
}

/**
 * The posting of an entry. Company and role are the two cells after the address, wherever that stands.
 * Null for:
 * - an indented line: one role hides every posting that shares it, so this stays strict;
 * - an expired entry: a dead posting must not hide a live one in another city;
 * - a `#--` entry, whose next cell is the reason and not a company.
 *
 * `location` is known only when the address comes first; after a report number that cell is the score.
 * '' means unknown, which companyRoleDedupKey reads as every city. Only the address is unescaped.
 * @param {ReturnType<typeof parsePipelineEntry>} entry
 * @returns {{url: string, company: string, role: string, location: string}|null}
 */
export function entryPosting(entry) {
  if (!entry || entry.indented || entry.expired) return null;
  const { cells } = entry;
  if (cells[0].startsWith('#--')) return null;
  const urlIndex = cells.findIndex((cell) => URL_RE.test(cell) || LOCAL_JD_REF.test(cell));
  if (urlIndex === -1) return null;
  const [company = '', role = '', third = ''] = cells.slice(urlIndex + 1);
  const location = urlIndex === 0 && !LABELED_SEGMENT_RE.test(third) ? third : '';
  return { url: unescapeMarkdownField(cells[urlIndex]), company, role, location };
}

/**
 * The section after this line. `##` starts one (null when its name is unknown), a deeper heading stays in
 * it, a `#` ends it.
 * @param {string} line
 * @param {'pending'|'processed'|null} current
 * @returns {'pending'|'processed'|null}
 */
function sectionAfter(line, current) {
  const heading = /^(#+)[ \t]/.exec(line);
  if (!heading || heading[1].length > 2) return current;
  return heading[1].length === 2 ? sectionKind(line) : null;
}

/**
 * Every entry in file order. `finished`: ticked, or under the Processed heading.
 * @param {string} text
 * @returns {Array<ReturnType<typeof parsePipelineEntry> & {index: number, line: string, section: 'pending'|'processed'|null, finished: boolean}>}
 */
export function pipelineEntries(text) {
  const out = [];
  let section = null;
  const lines = String(text ?? '').split('\n');
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    section = sectionAfter(line, section);
    const entry = parsePipelineEntry(line);
    if (!entry) continue;
    out.push({ ...entry, index, line, section, finished: entry.checked || section === 'processed' });
  }
  return out;
}
