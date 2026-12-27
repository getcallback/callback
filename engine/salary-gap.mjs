/** Pay the person noted, from data/salary-observations.tsv: one line for each figure, only ever added. */

import { join } from 'path';

/** The observation log of the workspace a tracker belongs to. */
export const observationsPath = (workspaceRoot) => join(workspaceRoot, 'data/salary-observations.tsv');

/**
 * Canonical form of a tracker#/report# so `29` and `029` are one key.
 *
 * Column 1 of the observation log is a tracker#, and the docs tell the user to
 * write it plainly (`29`), while report filenames are zero-padded to three
 * digits (`029-*.md`). Joining those as raw strings made padding load-bearing:
 * the same row wrote two different keys depending on how it was typed.
 *
 * Digits only, so anything unexpected passes through untouched.
 *
 * @param {string|number} raw - An id as written by a human or a filename.
 * @returns {string} The id without leading zeros, or the input trimmed.
 */
export function normalizeId(raw) {
  const s = String(raw ?? '').trim();
  return /^\d+$/.test(s) ? String(parseInt(s, 10)) : s;
}

const VALID_TYPES = new Set(['desired', 'advertised', 'actual', 'stated']);

// --- Observation log parsing (TSV) ---
// line: {tracker#}\t{YYYY-MM-DD}\t{type}\t{amount}\t{currency}\t{source}\t{note}\t{round}\t{interviewer}
// `round`/`interviewer` are two OPTIONAL trailing columns, meaningful only for
// type `stated` (which round, and to whom, the number was said). Appended after
// `note` rather than reordering the existing 7 columns, so every pre-existing
// row in the append-only log — which has no idea these columns exist — keeps
// parsing exactly as before (round/interviewer both default to '').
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

// --- Stated-comp lookup ---
// Returns prior `stated` observations for a tracker#, oldest first, so a later
// round can be reminded of exactly what was already said and to whom. Every prior
// statement stays visible (a candidate needs the full trail, not just the "best" one).
export function getStatedObservations(observations, num) {
  const want = normalizeId(num);
  return observations
    .filter(o => o.type === 'stated' && normalizeId(o.num) === want)
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}
