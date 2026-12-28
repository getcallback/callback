/**
 * Finds a saved job posting in jds/ by its report number, which never changes, while the company and role
 * in a file name can. `064-` and `64-` are the same number, and 64 is not 640.
 */

import { readdirSync, statSync } from 'fs';
import { join, extname } from 'path';

const SLUG_MAX = 60;

/** Cut between two characters. */
function truncateUtf8(value, max) {
  let bytes = 0;
  let out = '';
  for (const char of value) {
    bytes += Buffer.byteLength(char);
    if (bytes > max) break;
    out += char;
  }
  return out.replace(/-+$/g, '');
}

/** The form of a company or role in a file name, as archive-posting.mjs writes it. */
export function captureSlug(text) {
  const fold = (value) => value
    .replace(/[\s_]+/g, '-')
    .replace(/^-+|-+$/g, '');
  const lowered = String(text ?? '').toLowerCase();
  const ascii = fold(lowered.replace(/[^\w\s-]/g, '')).slice(0, SLUG_MAX);
  if (ascii !== '') return ascii;
  // A name in another script (アクメ, Яндекс) would be '' and could never be found again, so then letters of
  // every script count. The limit is in bytes, because a file name has at most 255.
  return truncateUtf8(fold(lowered.normalize('NFC').replace(/[^\p{L}\p{M}\p{N}\s_-]/gu, '')), SLUG_MAX);
}

/** Three digits, as in the names of reports. */
export function reportPrefix(num) {
  return String(num).padStart(3, '0');
}

/**
 * Whether the file belongs to this company. The company comes first, after the number and a date:
 *
 *   {NNN}-{YYYY-MM-DD}_{company}_{role}_{sha256(url)[0:16]}[-2, -3, ...].pdf   archive-posting.mjs
 *   {NNN}-{company}-{role}.{ext}              named by hand
 *
 * Only that place counts, or a word of the role ("marketing") would match as a company.
 */
function companyMatches(filename, slug) {
  if (slug === '') return false; // nothing to compare
  const rest = filename
    .replace(/^\d+-/, '')                      // report number
    .replace(/^\d{4}-\d{2}-\d{2}[_-]/, '')     // date, when there is one
    .toLowerCase();
  const s = slug.toLowerCase();
  if (!rest.startsWith(s)) return false;
  const next = rest.charAt(s.length);
  return next === '' || next === '-' || next === '_' || next === '.';
}

/**
 * The saved posting of a report, or null.
 * @param {string} jdsDir            Directory holding captures (usually jds/).
 * @param {number|string} reportNum  Tracker/report number.
 * @param {object} [opts]
 * @param {string} [opts.companySlug] The company it must belong to. Without it the newest file wins.
 * @returns {{path: string, filename: string, ext: string, candidates: string[]}|null}
 */
export function findCaptureForReport(jdsDir, reportNum, { companySlug } = {}) {
  const target = Number(reportNum);
  if (!Number.isInteger(target) || target <= 0) return null;

  let entries;
  try {
    entries = readdirSync(jdsDir);
  } catch {
    return null; // no such folder yet
  }

  // The hyphen keeps `64` from matching `640-epsilon.txt`. A name that starts with a date has no number.
  const matches = entries.filter(name => {
    if (/^\d{4}-\d{2}-\d{2}_/.test(name)) return false;
    const m = /^(\d+)-/.exec(name);
    return m ? parseInt(m[1], 10) === target : false;
  });
  if (matches.length === 0) return null;

  const byRecency = matches
    .map(name => {
      let mtimeMs = 0;
      try {
        mtimeMs = statSync(join(jdsDir, name)).mtimeMs;
      } catch { /* gone in the meantime: comes last */ }
      return { name, mtimeMs };
    })
    .sort((a, b) => b.mtimeMs - a.mtimeMs || a.name.localeCompare(b.name));

  // The newest wins, but never one of another company: outcome.mjs would keep it as the record of this
  // job. Finding nothing only means saving the posting again.
  let chosen = byRecency[0];
  if (companySlug !== undefined && companySlug !== null) {
    chosen = byRecency.find(e => companyMatches(e.name, String(companySlug)));
    if (!chosen) return null;
  }

  return {
    path: join(jdsDir, chosen.name),
    filename: chosen.name,
    ext: extname(chosen.name),
    candidates: byRecency.map(e => e.name),
  };
}
