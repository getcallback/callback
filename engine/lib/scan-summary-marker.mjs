/**
 * The line above the summary of a scan, for whoever cuts it out of the log. They compare the whole trimmed line, so nothing may be
 * added to it. The title below is for people and no safe mark: scan-ats-full.mjs prints nearly the same one when it starts.
 */
export const SCAN_SUMMARY_MARKER = '::callback:scan-summary::';

/**
 * @param {string} title - Human banner title, e.g. 'Portal Scan'.
 * @param {string} date - Run date, already formatted (YYYY-MM-DD).
 * @returns {string[]} Lines to print in order.
 */
export function scanSummaryHeaderLines(title, date) {
  const rule = '━'.repeat(45);
  return ['', SCAN_SUMMARY_MARKER, rule, `${title} — ${date}`, rule];
}

/**
 * @param {string} title - Human banner title, e.g. 'Portal Scan'.
 * @param {string} date - Run date, already formatted (YYYY-MM-DD).
 * @param {(line: string) => void} [emit] - The scanner's own logger: with --json only the JSON may go to stdout.
 */
export function printScanSummaryHeader(title, date, emit = console.log) {
  for (const line of scanSummaryHeaderLines(title, date)) emit(line);
}
