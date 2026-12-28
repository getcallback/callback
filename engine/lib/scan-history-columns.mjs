/**
 * scan-history-columns.mjs: the columns of `scan-history.tsv`, and how to read a row by name.
 *
 * The file only grows. A new column goes to the END, older rows stop short, and the header is written
 * once, so it can be older than the rows below it, or missing. The order here decides, not the header.
 *
 * To add a column: put its name into {@link SCAN_HISTORY_COLUMNS} and fill it in `formatScanHistoryRow`
 * (`scan.mjs`).
 *
 * Cells are stored with an escape for spreadsheet formulas (`engine/lib/tsv-formula-escape.mjs`). The
 * file can grow to hundreds of megabytes, so a reader streams it and looks at single cells.
 */

import { closeSync, existsSync, openSync, readSync } from 'fs';
import { unescapeFormulaCell } from './tsv-formula-escape.mjs';

/**
 * In the order of the file. A new name goes to the END and none ever moves: some readers go by position.
 */
export const SCAN_HISTORY_COLUMNS = Object.freeze([
  'url',
  'first_seen',
  'portal',
  'title',
  'company',
  'status',
  'location',
  'fingerprint',
  'posted_at',
  'trust_score',
  'trust_flags',
  'normalized_company',
  'requisition_id',
  'language',
  'listing_key',
  'closes_at',
  'employment_type',
  'normalized_location',
  'work_mode',
  'metro',
]);

/**
 * Statuses that must not keep a posting out of later scans. The others describe the posting (dead,
 * blocked). These describe a setting the person can change (title, place, age), or a check that proves
 * nothing (no Apply button seen). No scan writes `skipped_no_apply_control`, `skipped_content`,
 * `skipped_visa` or `skipped_country_eligibility` any more, but old rows have them.
 */
export const OBSERVATIONAL_SCAN_HISTORY_STATUSES = new Set([
  'skipped_title',
  'skipped_location',
  'skipped_age',
  'skipped_no_apply_control',
  'skipped_content',
  'skipped_visa',
  'skipped_country_eligibility',
  'skipped_experience',
]);


/**
 * The data lines of a scan-history.tsv text. Line 0 goes only when it IS the header: an old file can
 * start with a row.
 *
 * @param {string|null|undefined} text - Raw scan-history.tsv content.
 * @returns {string[]}
 */
export function scanHistoryDataLines(text) {
  const lines = String(text ?? '').replace(/^\uFEFF/, '').split(/\r?\n/);
  if (lines[0].startsWith('url\t')) lines.shift();
  return lines;
}
/**
 * One line as a record by column name, without the formula escape. A cell that is not there is ''.
 *
 * @param {string} line - One raw line of scan-history.tsv.
 * @returns {Record<string, string>}
 */
export function parseScanHistoryLine(line) {
  const cells = String(line ?? '').split('\t');
  const row = {};
  for (let i = 0; i < SCAN_HISTORY_COLUMNS.length; i++) {
    row[SCAN_HISTORY_COLUMNS[i]] = unescapeFormulaCell(cells[i] ?? '');
  }
  return row;
}

/**
 * Every row of a scan-history text, read once for callers that need it several times.
 *
 * @param {string|null|undefined} text - Raw scan-history.tsv content.
 * @returns {Array<Record<string, string>>}
 */
export function parsedScanHistory(text) {
  const rows = [];
  for (const line of scanHistoryDataLines(text)) {
    if (!line.trim()) continue;
    rows.push(parseScanHistoryLine(line));
  }
  return rows;
}

/**
 * Whether a line reaches the named column at all, for a reader that must tell "not there" from "empty".
 *
 * @param {string} line - One raw line of scan-history.tsv.
 * @param {string} column - A name from {@link SCAN_HISTORY_COLUMNS}.
 * @returns {boolean}
 */
export function scanHistoryLineHasColumn(line, column) {
  const index = SCAN_HISTORY_COLUMNS.indexOf(column);
  if (index === -1) throw new Error(`scan-history-columns: unknown column "${column}"`);
  return String(line ?? '').split('\t').length > index;
}

/**
 * The cell at `index` as it is stored, or '' when the line stops before it. It does not split the line,
 * so testing a row that is then skipped costs little.
 *
 * @param {string} line - One raw line of scan-history.tsv.
 * @param {number} index - Zero-based column position.
 * @returns {string}
 */
export function scanHistoryRawCell(line, index) {
  let start = 0;
  for (let i = 0; i < index; i++) {
    const tab = line.indexOf('\t', start);
    if (tab === -1) return '';
    start = tab + 1;
  }
  const end = line.indexOf('\t', start);
  return end === -1 ? line.slice(start) : line.slice(start, end);
}

const COLUMN_INDEX = new Map(SCAN_HISTORY_COLUMNS.map((name, i) => [name, i]));

/**
 * One cell by column name, without the formula escape.
 *
 * @param {string} line - One raw line of scan-history.tsv.
 * @param {string} column - A name from {@link SCAN_HISTORY_COLUMNS}.
 * @returns {string}
 */
export function scanHistoryCell(line, column) {
  const index = COLUMN_INDEX.get(column);
  if (index === undefined) throw new Error(`scan-history-columns: unknown column "${column}"`);
  return unescapeFormulaCell(scanHistoryRawCell(String(line ?? ''), index));
}

const STREAM_CHUNK_BYTES = 8 * 1024 * 1024;

/**
 * Call `fn` with each data line of a scan-history file, a chunk at a time, so that memory does not grow
 * with the file. The lines are the same as from {@link scanHistoryDataLines}.
 *
 * Each line is decoded from its own bytes, so a string that `fn` keeps does not hold the whole chunk. A
 * `\n` byte is never part of another UTF-8 character. A missing file gives no line, any other read
 * error throws.
 *
 * @param {string} filePath - Path to scan-history.tsv.
 * @param {(line: string) => void} fn
 * @param {{chunkBytes?: number}} [options] - Chunk size; tests shrink it.
 */
export function forEachScanHistoryLine(filePath, fn, { chunkBytes = STREAM_CHUNK_BYTES } = {}) {
  if (!filePath || !existsSync(filePath)) return;
  const fd = openSync(filePath, 'r');
  try {
    const chunk = Buffer.allocUnsafe(chunkBytes);
    let first = true;
    // Bytes of a line that started in an earlier chunk.
    let carry = null;
    const emit = (bytes, start, end, terminated) => {
      if (terminated && end > start && bytes[end - 1] === 0x0d) end--;
      const line = bytes.toString('utf8', start, end);
      if (first) {
        first = false;
        if (line.startsWith('url\t')) return;
      }
      fn(line);
    };
    for (;;) {
      const read = readSync(fd, chunk, 0, chunkBytes, null);
      if (read === 0) break;
      const view = chunk.subarray(0, read);
      let start = 0;
      for (let nl = view.indexOf(0x0a, start); nl !== -1; nl = view.indexOf(0x0a, start)) {
        if (carry) {
          const joined = Buffer.concat([carry, view.subarray(start, nl)]);
          carry = null;
          emit(joined, 0, joined.length, true);
        } else {
          emit(view, start, nl, true);
        }
        start = nl + 1;
      }
      if (start < read) {
        const rest = view.subarray(start, read);
        carry = carry ? Buffer.concat([carry, rest]) : Buffer.from(rest);
      }
    }
    if (carry) emit(carry, 0, carry.length, false);
    else emit(Buffer.alloc(0), 0, 0, false);
  } finally {
    closeSync(fd);
  }
}

/**
 * {@link forEachScanHistoryLine} for text already in memory.
 *
 * @param {string|null|undefined} text - Raw scan-history.tsv content.
 * @param {(line: string) => void} fn
 */
export function forEachScanHistoryTextLine(text, fn) {
  for (const line of scanHistoryDataLines(text)) fn(line);
}
