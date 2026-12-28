/** Pay the person noted, from data/salary-observations.tsv: one line for each figure, only ever added. */

import { join } from 'path';

/** The observation log of the workspace a tracker belongs to. */
export const observationsPath = (workspaceRoot) => join(workspaceRoot, 'data/salary-observations.tsv');

/**
 * One key for a row number: a person writes `29`, and the name of a report has `029`.
 *
 * @param {string|number} raw - An id as written by a human or a filename.
 * @returns {string} The id without leading zeros, or the input trimmed.
 */
export function normalizeId(raw) {
  const s = String(raw ?? '').trim();
  return /^\d+$/.test(s) ? String(parseInt(s, 10)) : s;
}

const VALID_TYPES = new Set(['desired', 'advertised', 'actual', 'stated']);

// {tracker#}\t{YYYY-MM-DD}\t{type}\t{amount}\t{currency}\t{source}\t{note}\t{round}\t{interviewer}
// The last two are only for `stated` (in which round, and to whom). They stand at the end because older rows do not have them.
export function parseObservations(content) {
  const out = [];
  for (const line of String(content || '').split('\n')) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const cells = t.split('\t');
    if (cells.length < 6) continue;
    const [num, date, type, amount, currency, source, note = '', round = '', interviewer = ''] = cells.map(c => c.trim());
    if (!VALID_TYPES.has(type)) continue;
    // A blank currency cell is UNKNOWN, never a guess.
    out.push({ num, date, type, amount, currency: currency ? currency.toUpperCase() : 'UNKNOWN', source, note, round, interviewer });
  }
  return out;
}

// Every figure the person already named for this job, oldest first: before a later round they need all of them.
export function getStatedObservations(observations, num) {
  const want = normalizeId(num);
  return observations
    .filter(o => o.type === 'stated' && normalizeId(o.num) === want)
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}
