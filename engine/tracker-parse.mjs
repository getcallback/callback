/**
 * tracker-parse.mjs: read `data/applications.md`, with its columns found by the name in the header.
 *
 * The person can add or move a column, so every script that reads the tracker reads it through here.
 * An index is the one of `line.split('|')`: 0 is the empty text before the first pipe, `#` is 1.
 */

import { readFileSync } from 'fs';
import { createHash } from 'node:crypto';

/** The original fixed 9-column layout (num … notes at indices 1 … 9). */
export const LEGACY_COLMAP = {
  num: 1, date: 2, company: 3, role: 4, score: 5, status: 6, pdf: 7, report: 8, notes: 9,
};

/** A new tracker. Its URL column lets duplicates be found by address from the first merge on. */
export const NEW_TRACKER_CONTENT = [
  '# Applications Tracker',
  '',
  '| # | Date | Company | Role | Score | Status | PDF | Report | Notes | URL |',
  '|---|------|---------|------|-------|--------|-----|--------|-------|-----|',
  '',
].join('\n');

/**
 * Header text (lowercased) → canonical field name. New aliases go into tracker-aliases.json.
 * A missing file is a broken install and stops everything: a silent fallback would read wrong columns.
 */
const HEADER_ALIASES = (() => {
  const src = new URL('./tracker-aliases.json', import.meta.url);
  try {
    return JSON.parse(readFileSync(src, 'utf-8'));
  } catch (e) {
    throw new Error(
      `tracker-parse.mjs: cannot load tracker-aliases.json (${e.message}). ` +
      'The file ships with Callback next to tracker-parse.mjs — ' +
      'restore it from the repo.',
    );
  }
})();

/** `N/5`, `N.N/5` or `N,N/5`. A status never looks like this, so score and status cannot be confused. */
const SCORE_CELL_RE = /^\d+(?:[.,]\d+)?\/5$/;

/** @param {string} v @returns {boolean} whether the cell reads as a score. */
export function looksLikeScoreCell(v) {
  const t = foldScoreText(v).replace(/\*\*/g, '').trim();
  return SCORE_CELL_RE.test(t) || t === 'N/A' || t === 'DUP' || t === '—' || t === '-';
}

function foldScoreText(s) {
  // Fullwidth digits, dot and comma (a CJK keyboard, a paste from Word) are the same number. Left as
  // they are, only the ASCII "5" after the slash would be read as the score.
  return String(s ?? '').replace(/[\uFF10-\uFF19\uFF0E\uFF0C]/g, (ch) => {
    const code = ch.charCodeAt(0);
    if (code === 0xFF0E) return '.';
    if (code === 0xFF0C) return ',';
    return String.fromCharCode(code - 0xFEE0);
  });
}

/**
 * The first number in a Score cell, with a decimal comma read as a dot.
 *
 * @param {string} [s] - Raw score cell such as `4.2/5` or `**4.2/5**`.
 * @returns {number} Parsed score, or 0 when no numeric value is present.
 */
export function parseScore(s) {
  const m = foldScoreText(s).replace(/\*\*/g, '').match(/(\d+(?:[.,]\d+)?)/);
  return m ? parseFloat(m[1].replace(',', '.')) : 0;
}

/**
 * The `|---|------|` row, alignment colons allowed. The whole shape counts: a data row can hold
 * `---` too, in a URL for example.
 */
export const SEPARATOR_ROW_RE = /^\|(?:\s*:?-+:?\s*\|)+\s*$/;

/** @param {string} line @returns {boolean} whether the line is the `|---|` separator row. */
export function isSeparatorRow(line) {
  return typeof line === 'string' && SEPARATOR_ROW_RE.test(line);
}

/** The columns a row must label before it counts as the tracker header. */
const REQUIRED_HEADER_FIELDS = ['num', 'company', 'role', 'score', 'status'];

/**
 * What makes a row the tracker header: all of REQUIRED_HEADER_FIELDS. One label is not enough,
 * because a company can be named "Company".
 *
 * @param {string[]} cells - Lowercased, trimmed cells from `line.split('|')`.
 * @returns {Object<string,number>|null} Field → column index, or null.
 */
function headerSchemaMap(cells) {
  // Only the alias table decides: a test for the English words would miss a header in another language.
  const map = {};
  cells.forEach((c, i) => { if (HEADER_ALIASES[c] != null) map[HEADER_ALIASES[c]] = i; });
  return REQUIRED_HEADER_FIELDS.every(k => map[k] != null) ? map : null;
}

/**
 * Whether a table row is the tracker's header row.
 *
 * @param {string} line - One line from applications.md.
 * @returns {boolean}
 */
export function isHeaderRow(line) {
  if (typeof line !== 'string' || !line.startsWith('|')) return false;
  return headerSchemaMap(splitPipes(line).map(s => s.trim().toLowerCase())) !== null;
}

/**
 * The columns an addition must label. More than the tracker itself needs: a program writes it in one
 * go, and each of these has a documented value, so a label that is not there is a mistake.
 */
export const TSV_REQUIRED_FIELDS = ['num', 'date', 'company', 'role', 'score', 'status', 'pdf', 'report'];

/** Recognized labels a first row needs before it is READ as a header at all. */
const TSV_HEADER_MIN_LABELS = 3;

/**
 * Whether the first row of an addition is meant as a header: no number in front, and three known
 * labels. If it does not resolve it is reported, never read as data.
 *
 * @param {string[]} cells - Raw cells of the first row.
 * @returns {boolean}
 */
export function looksLikeTsvHeaderRow(cells) {
  if (!Array.isArray(cells) || cells.length < TSV_HEADER_MIN_LABELS) return false;
  if (/^\d+$/.test(String(cells[0] ?? '').trim())) return false;
  const recognized = new Set();
  for (const c of cells) {
    const key = HEADER_ALIASES[String(c ?? '').trim().toLowerCase()];
    if (key != null) recognized.add(key);
  }
  return recognized.size >= TSV_HEADER_MIN_LABELS;
}

/**
 * Field name → column index for the header of an addition. It reports and does not throw: the caller
 * decides what to say and whether to skip the file.
 *
 * @param {string[]} cells - Raw cells of the header row.
 * @returns {{map: Object<string,number>, missing: string[], duplicates: string[], unknown: string[]}}
 */
export function resolveTsvColumns(cells) {
  const map = {};
  const duplicates = [];
  const unknown = [];
  (cells || []).forEach((c, i) => {
    const label = String(c ?? '').trim();
    if (!label) return;
    const key = HEADER_ALIASES[label.toLowerCase()];
    if (key == null) { unknown.push(label); return; }
    // A label that comes twice is reported: which one has the value would be a guess.
    if (map[key] != null) { duplicates.push(key); return; }
    map[key] = i;
  });
  const missing = TSV_REQUIRED_FIELDS.filter(k => map[k] == null);
  return { map, missing, duplicates, unknown };
}

/** In a Markdown table `\|` is a pipe inside a cell, and does not end it. */
const splitPipes = (line) => line.split(/(?<!\\)\|/);

// Old rows can have tabs between their cells after the first pipe. Only a caller that can write such
// a row back may ask for it. In a normal pipe row a tab is just a space.
export function trackerRowSeparator(line) {
  return line.includes('\t') && splitPipes(line).length <= 3 ? '\t' : '|';
}

/** Return raw cells in the same index space as line.split('|'). */
export function splitTrackerCells(line) {
  if (trackerRowSeparator(line) === '|') return splitPipes(line);
  const opening = line.indexOf('|');
  if (opening < 0) return splitPipes(line);
  const closing = line.trimEnd().endsWith('|') ? line.lastIndexOf('|') : -1;
  const body = line.slice(opening + 1, closing > opening ? closing : undefined);
  return [line.slice(0, opening), ...body.split('\t'), ...(closing > opening ? [line.slice(closing + 1)] : [])];
}

/**
 * Find the header row and map field names to columns. Null when no row labels every column that
 * is needed, so a stray line with pipes never gives a wrong map.
 *
 * @param {string[]} lines - All lines of applications.md.
 * @param {{allowTabs?: boolean, allowIndentation?: boolean}} [options] - Explicit legacy-layout support.
 * @returns {Object<string,number>|null}
 */
export function detectColumns(lines, { allowTabs = false, allowIndentation = false } = {}) {
  for (const line of lines) {
    if (!(allowIndentation ? line.trimStart() : line).startsWith('|')) continue;
    const cells = allowTabs ? splitTrackerCells(line) : splitPipes(line);
    const map = headerSchemaMap(cells.map(s => s.trim().toLowerCase()));
    if (map) {
      // The real number of cells: a column at the end that no field claims counts too.
      COLMAP_WIDTH.set(map, cells.length - (line.trimEnd().endsWith('|') ? 2 : 1));
      return map;
    }
  }
  return null;
}

/**
 * The columns of the header, else the original fixed ones.
 * @param {string[]} lines
 * @param {{allowTabs?: boolean, allowIndentation?: boolean, allowLegacyHeader?: boolean}} [options]
 * @returns {Object<string,number>}
 */
export function resolveColumns(lines, options) {
  const map = detectColumns(lines, options);
  if (map) return map;
  if (options?.allowLegacyHeader) {
    // An indented or tabbed header counts only right above the separator and the first row: a sample
    // elsewhere in the file must not change the order of the columns.
    for (let i = 0; i < lines.length; i++) {
      if (!lines[i].startsWith('|')) continue;
      if (i >= 2 && isSeparatorRow(splitTrackerCells(lines[i - 1]).join('|').trimStart())) {
        const header = detectColumns([lines[i - 2]], { allowIndentation: true, allowTabs: true });
        if (header && parseTrackerRow(lines[i], header)?.num > 0) return header;
      }
      if (parseTrackerRow(lines[i])?.num > 0) break;
    }
  }
  return LEGACY_COLMAP;
}

// How many columns the header of a map has. A last column that no field claims is not in the map, and
// counting without it would push the person's own column into Notes. Kept outside the map, because
// callers take the highest of its values.
const COLMAP_WIDTH = new WeakMap();

/**
 * The cells of one row as they are written. A pipe typed into Notes is part of Notes, and a URL cell
 * missing at the end is there, empty. Joined again with the separator they give the row back byte for byte.
 *
 * @param {string} line - One line from applications.md.
 * @param {Object<string,number>} colmap - From resolveColumns().
 * @param {{allowTabs?: boolean}} [options]
 * @returns {string[]|null} null for a row that is too short to read.
 */
export function trackerRowCells(line, colmap, { allowTabs = false } = {}) {
  const parts = allowTabs ? splitTrackerCells(line) : splitPipes(line);
  const closed = /(?<!\\)\|\s*$/.test(line);
  const last = Math.max(...Object.values(colmap));
  // The full width is needed: a cell missing in the middle moves every later one to the left. A row
  // typed without its last pipe is one part shorter, but complete.
  const width = last + (closed ? 2 : 1);
  if (parts.length === width - 1 && colmap.url === last && lacksOnlyTheLast(parts, colmap)) {
    // A person who adds the URL column does not add its cell to every row.
    if (closed) parts.splice(-1, 0, ' ');
    else parts.splice(-1, 1, `${parts.at(-1).trimEnd()} `, ' ', line.slice(line.trimEnd().length));
    return parts;
  }
  if (parts.length < width) return null;
  // A pipe typed into Notes makes extra cells and moves every column after it. They go back into
  // Notes, so the URL cell keeps its own value.
  const notesAt = colmap.notes;
  const physical = COLMAP_WIDTH.get(colmap) ?? last;
  if (notesAt != null && parts.length > physical + (closed ? 2 : 1)) {
    const trailing = physical - notesAt;
    const tailStart = parts.length - (closed ? 1 : 0) - trailing;
    if (trailing >= 0 && tailStart > notesAt) {
      parts.splice(notesAt, tailStart - notesAt, parts.slice(notesAt, tailStart).join(allowTabs ? trackerRowSeparator(line) : '|'));
    }
  }
  return parts;
}

/** Is the one missing cell the last? With another one missing, the score or the report would hold something else. */
function lacksOnlyTheLast(parts, { score, report }) {
  const isReport = (cell) => extractTrackerReportLinks(cell).length > 0;
  return report != null && (isUnsetUrlCell(parts[score]) || looksLikeScoreCell(parts[score]))
    && (isUnsetUrlCell(parts[report]) || isReport(parts[report])) && !parts.slice(0, report).some(isReport);
}

/** What a cell says: without the space around it, and with a plain pipe for `\|`. */
const cellText = (cell) => splitPipes(cell).map((part) => part.trim()).join(' | ').replaceAll('\\|', '|');

/**
 * Read one table row, or null when it has no number (header, separator) or is too short.
 *
 * @param {string} line - One line from applications.md.
 * @param {Object<string,number>} [colmap] - From resolveColumns(); defaults to legacy.
 * @param {{allowTabs?: boolean, allowIndentation?: boolean}} [options] - Opt in only when writes preserve this layout.
 * @returns {object|null} `{num,date,company,role,score,status,pdf,report,notes,url,location?,via?,raw}`.
 */
export function parseTrackerRow(line, colmap = LEGACY_COLMAP, { allowTabs = false, allowIndentation = false } = {}) {
  if (typeof line !== 'string' || !(allowIndentation ? line.trimStart() : line).startsWith('|')) return null;
  const cells = trackerRowCells(line, colmap, { allowTabs })?.map(cellText);
  if (!cells) return null;
  const num = parseInt(cells[colmap.num], 10);
  if (isNaN(num)) return null;
  const at = (k) => (colmap[k] != null ? (cells[colmap[k]] ?? '') : '');
  const row = {
    num,
    date: at('date'),
    company: at('company'),
    role: at('role'),
    score: at('score'),
    status: at('status'),
    pdf: at('pdf'),
    report: at('report'),
    notes: at('notes'),
    // The address out of the link, never the raw cell: normalizeUrl() gives '' for a link, and every
    // reader takes that for "no URL". Always there, so it means the same in every layout.
    url: extractCellUrl(at('url')),
    raw: line,
  };
  if (colmap.location != null) row.location = at('location');
  if (colmap.via != null) row.via = at('via');
  return row;
}

/**
 * The rows of the tracker's own table that have a number and cannot be read, such as one typed with too few cells.
 * Their numbers are taken. Another table in the file is not ours.
 *
 * @param {string[]} lines - All lines of applications.md.
 * @param {Object<string,number>} colmap - From resolveColumns().
 * @param {{allowTabs?: boolean, allowIndentation?: boolean}} [options] - As the caller gives them to parseTrackerRow().
 * @returns {{num: number, line: string}[]}
 */
export function unreadRows(lines, colmap, options) {
  let ours = false;
  return lines.flatMap((line, i) => {
    if (isSeparatorRow(line.trim())) ours = detectColumns(lines.slice(Math.max(0, i - 1), i), { allowTabs: true, allowIndentation: true }) !== null;
    if (!ours || !line.includes('|') || parseTrackerRow(line, colmap, options)) return [];
    // Without its first pipe a row is still one in Markdown.
    const cell = splitTrackerCells(/^\s*\|/.test(line) ? line : `|${line}`)[colmap.num]?.trim() ?? '';
    const num = /^\d+$/.test(cell) ? Number(cell) : 0;
    return num > 0 && Number.isSafeInteger(num) ? [{ num, line: line.trim() }] : [];
  });
}

/**
 * Hash of every cell but Status, so set-status.mjs (`--expect-row`) can tell that the row is still
 * the one the person was shown. Status has its own guard (`--expect-status`).
 *
 * @param {object} row - parseTrackerRow output (extra keys such as lineIdx are ignored).
 * @returns {string} Lowercase SHA-256 hex digest.
 */
export function trackerRowIdentity(row) {
  const cells = ['num', 'date', 'company', 'role', 'score', 'pdf', 'report', 'notes', 'url', 'location', 'via']
    .map(key => [key, row[key] ?? null]);
  return createHash('sha256').update(JSON.stringify(cells), 'utf8').digest('hex');
}

// The number of a requisition in Notes, only behind a label: `R_1488728`, `Req #1311`, `Job ID 65136`,
// `JR00124259`, `Ref R2857957`. Without one, a salary or a date would count.
// - The name of an id parameter may stand between (`job id gh_jid 1234567`), but no other word:
//   `job posted_at 2026-10-01` must not give a date.
// - "no" counts only with `.`, `:` or `#`: `Posting: no H1B sponsorship` holds no id.
// - An id with a label of its own is left to that one: `Req ID: JR25919` reads 25919, like `JR25919`.
export const REQ_NUMBER_RE = /\b(?:job\s*id|posting\s*id|(?:requisition|req|job|posting|ref(?:erence)?)\s*(?:(?:id|number)(?=[\s:#])|no(?:\.|(?=\s*[:#])))(?![\s:#_-]*(?:req|jr|job|posting|ref|r_))|requisition|req|jr|job|posting|ref(?:erence)?|r_)(?:[\s:#-]+(?:gh_jid|(?:job|req|requisition|posting)_id)(?=[\s:#-]))?[\s:#_-]*([a-z][a-z0-9-]*\d[a-z0-9-]*|\d[a-z0-9-]*)\b/i;

/**
 * The req, job or posting number in a Notes cell. Two that differ prove two postings, even at one
 * company and with titles that look alike.
 *
 * @param {string} notes - Raw Notes cell from a tracker row or TSV addition.
 * @returns {string|null} Uppercased req/job number, or null when none is found.
 */
export function extractReqNumber(notes) {
  if (!notes) return null;
  const m = String(notes).match(REQ_NUMBER_RE);
  return m ? m[1].toUpperCase() : null;
}

/**
 * The destination of a Markdown link, from the text between `](` and its `)`. It can stand in angle
 * brackets and hold balanced or escaped parentheses. One cut short would still parse, as a wrong key.
 *
 * @param {string} raw - Text after `](`, up to the closing paren.
 * @returns {string|null} The destination, or null when there is none.
 */
function markdownLinkDestination(raw) {
  const value = String(raw).trimStart();
  if (value.startsWith('<')) {
    for (let i = 1; i < value.length; i++) {
      if (value[i] === '\\') {
        i++;
      } else if (value[i] === '>') {
        return value.slice(1, i).replace(/\\([\\()<> ])/g, '$1');
      }
    }
    return null;
  }

  let depth = 0;
  let end = value.length;
  for (let i = 0; i < value.length; i++) {
    if (value[i] === '\\') {
      i++;
      continue;
    }
    if (value[i] === '(') depth++;
    else if (value[i] === ')' && depth > 0) depth--;
    else if (/\s/.test(value[i]) && depth === 0) {
      end = i;
      break;
    }
  }
  const destination = value.slice(0, end).trim();
  return destination ? destination.replace(/\\([\\()<> ])/g, '$1') : null;
}

/**
 * Every Markdown link in a cell, in order. All scripts read links through here: a simple pattern cuts
 * a report named `001-acme-(berlin)-….md` at the first `)`.
 *
 * @param {string} value - A raw tracker cell.
 * @returns {{label: string, target: string}[]}
 */
export function parseMarkdownLinks(value) {
  return scanMarkdownLinks(value).map(({ label, target }) => ({ label, target }));
}

/**
 * The destination of the first Markdown link in a cell.
 *
 * @param {string} value - A raw tracker cell.
 * @returns {string|null}
 */
export function firstLinkTarget(value) {
  return scanMarkdownLinks(String(value ?? ''))[0]?.target ?? null;
}

/**
 * The cell's link when the cell is one link and nothing else.
 *
 * @param {string} value - A raw tracker cell.
 * @returns {{label: string, target: string}|null}
 */
export function soleMarkdownLink(value) {
  const cell = String(value ?? '').trim();
  const links = scanMarkdownLinks(cell);
  if (links.length !== 1 || links[0].start !== 0 || links[0].end !== cell.length) return null;
  return { label: links[0].label, target: links[0].target };
}

// parseMarkdownLinks plus each link's span in `value` (`end` exclusive).
function scanMarkdownLinks(value) {
  const links = [];
  let cursor = 0;
  while (cursor < value.length) {
    const labelStart = value.indexOf('[', cursor);
    if (labelStart === -1) break;

    let labelEnd = -1;
    for (let i = labelStart + 1; i < value.length; i++) {
      if (value[i] === '\\') i++;
      else if (value[i] === ']') {
        labelEnd = i;
        break;
      }
    }
    // No closing bracket from here means none for any later `[` either.
    if (labelEnd === -1) break;
    if (value[labelEnd + 1] !== '(') {
      cursor = labelEnd + 1;
      continue;
    }

    let depth = 1;
    let linkEnd = -1;
    for (let i = labelEnd + 2; i < value.length; i++) {
      if (value[i] === '\\') {
        i++;
      } else if (value[i] === '(') {
        depth++;
      } else if (value[i] === ')' && --depth === 0) {
        linkEnd = i;
        break;
      }
    }
    if (linkEnd === -1) {
      // Go on after the label: a good link can stand inside a broken destination.
      cursor = labelEnd + 1;
      continue;
    }

    const target = markdownLinkDestination(value.slice(labelEnd + 2, linkEnd));
    if (target != null) links.push({ label: value.slice(labelStart + 1, labelEnd), target, start: labelStart, end: linkEnd + 1 });
    cursor = linkEnd + 1;
  }
  return links;
}

/**
 * The posting URL in a tracker's URL cell, written as a link or bare. Both must give the same key:
 * normalizeUrl() reads a whole link as "no URL", without an error, and two postings with one title
 * would then merge. A cell without a link comes back as it is.
 *
 * @param {string} cellValue - Raw `URL` cell from a tracker row.
 * @returns {string} The href, or the trimmed cell when it holds no link.
 */
export function extractCellUrl(cellValue) {
  const value = String(cellValue ?? '').trim();
  if (!value) return '';
  for (const link of parseMarkdownLinks(value)) {
    const target = String(link.target).trim().replace(/^<|>$/g, '');
    if (/^https?:\/\//i.test(target)) return target;
  }
  return value;
}

// What stands in a URL cell for "no URL".
const URL_PLACEHOLDER_RE = /^(?:—|-|n\/a)$/i;

/**
 * Whether a URL cell names no posting. Ask this before falling back to the row's report: `—` is a
 * text like any other, and taken for a URL it hides the report.
 *
 * @param {string} [cell] - A URL cell, raw or through extractCellUrl().
 * @returns {boolean}
 */
export function isUnsetUrlCell(cell) {
  const value = String(cell ?? '').trim();
  return value === '' || URL_PLACEHOLDER_RE.test(value);
}

function reportNumberFromTarget(rawTarget) {
  const target = String(rawTarget).trim().replace(/^<|>$/g, '');
  if (!target || /^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(target)) return null;
  const pathname = target.split(/[?#]/, 1)[0];
  const match = pathname.match(/(?:^|[\\/])reports[\\/]0*(\d+)-/i)
    || pathname.match(/(?:^|[\\/])0*(\d+)-[^\\/]*\.md$/i);
  if (!match) return null;
  const num = parseInt(match[1], 10);
  return Number.isInteger(num) && num > 0 ? num : null;
}

/**
 * The report links of a row, with the number a link points at (`target`) and the one it says
 * (`label`). The file decides which report it is: `[5](../reports/006-globex-...md)` is report 6. A
 * label that differs is a mistake in the tracker, so the caller gets both.
 *
 * @param {string} reportCell - Report cell, markdown link or bare path.
 * @param {string} [notesCell] - Free-form Notes cell, used when Report is empty.
 * @returns {{target: number, label: number|null}[]} In cell order. `label` is null when absent or non-numeric.
 */
export function extractTrackerReportLinks(reportCell, notesCell = '') {
  const value = String(reportCell ?? '').trim();
  if (!value || value === '-' || value === '—') return scanNotesForReportLinks(notesCell);

  const links = [];
  const markdownLinks = parseMarkdownLinks(value);
  for (const link of markdownLinks) {
    const target = reportNumberFromTarget(link.target);
    if (target == null) continue;
    const rawLabel = link.label.trim();
    const labelNum = /^\d+$/.test(rawLabel) ? parseInt(rawLabel, 10) : null;
    links.push({ target, label: labelNum != null && labelNum > 0 ? labelNum : null });
  }

  if (markdownLinks.length === 0) {
    const target = reportNumberFromTarget(value);
    if (target != null) links.push({ target, label: null });
  }
  // An empty Report cell falls back to Notes, the same as a tracker without that column.
  return links.length > 0 ? links : scanNotesForReportLinks(notesCell);
}

/**
 * Every report number a row names, from the label and from the file, so that a link whose two numbers
 * differ stays visible.
 *
 * @param {string} reportCell - Raw Report cell value.
 * @returns {number[]} Unique positive report IDs in encounter order.
 */
export function extractTrackerReportNumbers(reportCell, notesCell = '') {
  const numbers = new Set();
  for (const { target, label } of extractTrackerReportLinks(reportCell, notesCell)) {
    // The label first: callers rely on this order.
    if (label != null) numbers.add(label);
    numbers.add(target);
  }
  return [...numbers];
}

export function linkedReportNumbers(reportCell, notesCell) {
  // Any link in the cell, even a broken one such as `[1](<missing)`, rules out a number from Notes.
  if (!/\[(?:\\[\s\S]|[^\]\\])*\]\(/.test(String(reportCell ?? ''))) return extractTrackerReportNumbers(reportCell, notesCell);
  // Exactly one number proves a local link whose label and file agree.
  const validated = extractTrackerReportNumbers(reportCell);
  return validated.length === 1 ? validated : [];
}

/**
 * The report links in Notes, where a tracker without a Report column has them. Stricter than for the
 * Report cell: Notes are prose, so only a path with `reports/` counts, not `[9](../notes/9-thing.md)`.
 *
 * @param {string} [notesCell] - Free-form Notes cell.
 * @returns {{target: number, label: null}[]} `label` is always null: a number in prose is not a link label.
 */
function scanNotesForReportLinks(notesCell) {
  const notes = String(notesCell ?? '').trim();
  if (!notes) return [];
  const seen = new Set();
  const links = [];
  for (const link of parseMarkdownLinks(notes)) {
    const target = String(link.target).trim().replace(/^<|>$/g, '');
    // A URL is never a local report, and a posting URL often stands in the same note.
    if (/^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(target)) continue;
    const pathname = target.split(/[?#]/, 1)[0];
    if (!/(?:^|[\\/])reports[\\/]/i.test(pathname)) continue;
    const match = pathname.match(/(?:^|[\\/])reports[\\/]0*(\d+)-/i);
    if (!match) continue;
    const num = parseInt(match[1], 10);
    if (!Number.isInteger(num) || num <= 0 || seen.has(num)) continue;
    seen.add(num);
    links.push({ target: num, label: null });
  }
  return links;
}

/**
 * The key to compare agencies (Via) by.
 *
 * @param {string} name - Raw Via cell.
 * @returns {string} Case-folded, punctuation-free, script-preserving key.
 */
export function normalizeVia(name) {
  return normalizeTextKey(name);
}

/**
 * The key to group any free text by. It keeps letters and digits of every script: with [a-z0-9] alone,
 * all Japanese company names would share one empty key. Marks (\p{M}) stay too, because without them
 * two different Devanagari words become one. NFKC makes full and half width equal.
 *
 * @param {string} value - Raw cell value (company, role, agency, slug, …).
 * @param {string} [separator=''] - Put in for each stripped run, ' ' to keep words apart. `$` is special, as in String.replace.
 * @returns {string} Case-folded, punctuation-free, script-preserving key.
 */
export function normalizeTextKey(value, separator = '') {
  // `??`, because String(null) would give the key "null".
  return String(value ?? '')
    .normalize('NFKC')
    .toLowerCase()
    // 'İ' in lower case is `i` and a combining dot (U+0307). The dot goes, so that `İstanbul` and
    // `Istanbul` are one employer. No NFD before it: that would also take the dots of ż, ė and ġ,
    // which are letters of their own.
    .replace(/̇/gu, '')
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, separator)
    .trim();
}

/**
 * A `**URL:**` token without the punctuation after it and without `<>`. Punctuation goes first, or
 * `<https://…/job>,` keeps its `>`. A last `)` goes only when it has no partner: in `…/eng-(remote)`
 * it is part of the address, and without it the posting would have another key.
 *
 * @param {string} token
 * @returns {string}
 */
export function unwrapReportUrlToken(token) {
  let url = String(token);
  let depth = 0;
  for (const ch of url) {
    if (ch === '(') depth++;
    else if (ch === ')') depth--;
  }
  for (;;) {
    const last = url.at(-1);
    if (last === ',' || last === '.' || last === ';') url = url.slice(0, -1);
    else if (last === ')' && depth < 0) {
      url = url.slice(0, -1);
      depth++;
    } else break;
  }
  return url.replace(/^<|>$/g, '');
}

// A date in a Status cell with what joins it to the state: `Applied - 2026-01-02`, `Applied (2026-01-02)`,
// `Applied on 2026-01-02`. Group 1 is the text after it.
const STATUS_DATE_RE = /\s*(?:[-–—,:/(]\s*)?(?:\bon\s+)?\d{4}-\d{2}-\d{2}\)?(.*)$/i;
// The date before the state: `2026-01-02 Applied` or `(2026-01-02) Applied`. Group 1 or 2 is the date.
const LEADING_STATUS_DATE_RE = /^(?:\((\d{4}-\d{2}-\d{2})\)|(\d{4}-\d{2}-\d{2})\b)[\s,:–—-]*/;

/** A Status cell without its bold or a leading date. */
function withoutBoldOrLeadingDate(input) {
  return String(input ?? '').replace(/\*\*/g, '').trim().replace(LEADING_STATUS_DATE_RE, '');
}

/**
 * A Status cell without bold and date: the label or alias that states.yml knows. A writer that copies
 * a cell must strip it like this too, or it writes a value that reads as unknown.
 *
 * @param {*} input - Raw status cell from applications.md.
 * @returns {string}
 */
export function stripStatusDecoration(input) {
  return withoutBoldOrLeadingDate(input).replace(STATUS_DATE_RE, '').trim();
}

/**
 * The text after the date in a Status cell (`Applied 2026-01-02 via referral`), or ''. It is not part
 * of the state, so a writer that strips the date must keep it somewhere else.
 *
 * @param {*} input - Raw status cell from applications.md.
 * @returns {string}
 */
export function statusTextAfterDate(input) {
  return withoutBoldOrLeadingDate(input).match(STATUS_DATE_RE)?.[1].trim() ?? '';
}

/** Not checked as a real calendar day. That is the caller's job. */
export function statusDateInCell(input) {
  const raw = String(input ?? '').replace(/\*\*/g, '').trim();
  const leading = raw.match(LEADING_STATUS_DATE_RE);
  if (leading) return leading[1] ?? leading[2];
  const matched = withoutBoldOrLeadingDate(input).match(STATUS_DATE_RE);
  const date = matched?.[0].match(/\d{4}-\d{2}-\d{2}/);
  return date ? date[0] : '';
}
