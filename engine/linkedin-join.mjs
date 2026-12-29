/**
 * linkedin-join.mjs: read the Connections.csv that LinkedIn sends a person, and
 * tell whether two company names are the same employer.
 *
 * Names are free text, so they are compared by their words, without the generic ones:
 *
 *   exact   the whole names are equal            "GE HealthCare" ~ "GE Healthcare"
 *   strong  only generic words differ            "Siemens" ~ "Siemens Digital Industries Software"
 *   weak    some distinctive words are the same  "Epic Systems" ~ "Epic Games"
 *
 * Whole words only: "Loop" is not "Loopio".
 */

import { normalizeTextKey } from './tracker-parse.mjs';
import { asciiFold } from './lib/ascii-fold.mjs';

/**
 * Words that do not say which company it is, so two health companies never match on "health". Names
 * such as "stealth" are here too: a row without an employer then matches nobody.
 */
const LEGAL_FORMS = new Set([
  'inc', 'incorporated', 'llc', 'llp', 'ltd', 'limited', 'corp', 'corporation',
  'co', 'company', 'gmbh', 'mbh', 'ag', 'kg', 'sa', 'sas', 'sarl', 'bv', 'nv',
  'ab', 'oy', 'as', 'aps', 'plc', 'pty', 'srl', 'spa', 'kk', 'pte', 'pvt',
]);
const ARTICLES = new Set(['the', 'a', 'an', 'and', 'of', 'for']);
const GENERIC = new Set([
  ...ARTICLES,
  ...LEGAL_FORMS,
  'holdings', 'holding', 'group', 'groupe', 'international', 'global',
  'worldwide', 'enterprises', 'enterprise', 'ventures', 'capital', 'partners',
  'associates', 'consulting', 'consultancy', 'industries', 'industrial',
  // common in many sectors
  'technologies', 'technology', 'tech', 'software', 'systems', 'system',
  'solutions', 'solution', 'services', 'service', 'labs', 'lab', 'digital',
  'data', 'cloud', 'ai', 'health', 'healthcare', 'medical', 'media', 'network',
  'networks', 'platform', 'platforms', 'security', 'cybersecurity', 'cyber',
  'financial', 'finance', 'insurance', 'energy', 'studio', 'studios',
  // employers without a name
  'stealth', 'startup', 'unknown', 'confidential', 'undisclosed', 'anon',
  'anonymous', 'client', 'various',
]);

/**
 * One word as a key. asciiFold also knows letters such as ø, ß and ı, which do not fall apart into a
 * letter and a mark. 'delete', because the name is already split into words. asciiFold leaves nothing
 * of Japanese or Cyrillic text, so normalizeTextKey takes that.
 */
function foldToken(token) {
  const raw = String(token);
  const folded = asciiFold(raw, { punctuation: 'delete' });
  if (folded) return folded;
  return normalizeTextKey(raw);
}

/**
 * Put the letters of a dotted legal form together: "Acme L.L.C." gives l, l, c, which would count as
 * distinctive words and hide the match. Other letters ("A.P. Moller") stay as they are.
 *
 * @param {string[]} tokens
 * @returns {string[]}
 */
function joinDottedLegalForms(tokens) {
  const out = [];
  for (let i = 0; i < tokens.length;) {
    let j = i;
    while (j < tokens.length && [...tokens[j]].length === 1) j++;
    if (j - i > 1 && LEGAL_FORMS.has(tokens.slice(i, j).join(''))) {
      out.push(tokens.slice(i, j).join(''));
      i = j;
    } else if (j > i) {
      out.push(...tokens.slice(i, j));
      i = j;
    } else {
      out.push(tokens[i]);
      i++;
    }
  }
  return out;
}

/**
 * A company name as folded words. Text in parentheses is not part of the name ("FORT (client
 * undisclosed)"), but it can name an agency, so it is returned on its own.
 *
 * @param {string} name
 * @returns {{all: string[], distinctive: string[], key: string, parenthetical: string|null}}
 */
export function companyTokens(name) {
  const raw = String(name || '');
  const parens = [...raw.matchAll(/\(([^)]*)\)/g)].map(m => m[1].trim()).filter(Boolean);
  // "Private" alone can be part of a name.
  const base = raw.replace(/\([^)]*\)/g, ' ').replace(/\bprivate\s+(?=(?:limited|ltd)\b)/i, 'pvt ');
  const all = joinDottedLegalForms(base
    .split(/[^\p{L}\p{M}\p{N}]+/u)
    .filter(Boolean)
    .map(foldToken)
    .filter(Boolean));
  return {
    all,
    distinctive: all.filter(t => !GENERIC.has(t)),
    // Without spaces: "GoDaddy" and "Go Daddy" are one employer.
    key: all.join(''),
    parenthetical: parens.length ? parens.join(' ') : null,
  };
}

/**
 * The generic words of a name that are neither article nor legal form ("group", "capital"). A name
 * with one is not the same as one without: "The One Group" is not "Capital One plc".
 *
 * @param {{all: string[]}} tokens - companyTokens() output.
 * @returns {string[]}
 */
export function fillerTokens(tokens) {
  return tokens.all.filter((t) => GENERIC.has(t) && !ARTICLES.has(t) && !LEGAL_FORMS.has(t));
}

/**
 * Compare two companyTokens() results.
 *
 * @returns {'exact'|'strong'|'weak'|null} null when the names are unrelated.
 */
export function matchCompany(a, b) {
  if (!a.key || !b.key) return null;
  if (a.key === b.key) return 'exact';

  const da = new Set(a.distinctive);
  const db = new Set(b.distinctive);
  // Only generic words ("Stealth Startup"): nothing to match on but the whole name.
  if (!da.size || !db.size) return null;

  const shared = [...da].filter(t => db.has(t));
  if (!shared.length) return null;

  // The distinctive words must be EQUAL. One more makes another company: "Blue" is in "Blue Cloud
  // Ventures" and in "Optimal Blue".
  const identical = da.size === db.size && shared.length === da.size;
  // Two letters in common are as often chance.
  const substantive = shared.some(t => t.length >= 3);
  if (identical && substantive) return 'strong';
  return 'weak';
}

/**
 * CSV text (RFC 4180) as rows of cells. LinkedIn quotes a cell that holds a comma.
 *
 * @param {string} text
 * @returns {string[][]}
 */
export function parseCsv(text) {
  const s = String(text || '').replace(/^﻿/, '');
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  let i = 0;

  while (i < s.length) {
    const c = s[i];
    if (inQuotes) {
      if (c === '"') {
        if (s[i + 1] === '"') { field += '"'; i += 2; continue; }
        inQuotes = false; i++; continue;
      }
      if (c === '\r' && s[i + 1] === '\n') { field += '\n'; i += 2; continue; }
      field += c; i++; continue;
    }
    if (c === '"') { inQuotes = true; i++; continue; }
    if (c === ',') { row.push(field); field = ''; i++; continue; }
    if (c === '\r') { i++; continue; }
    if (c === '\n') { row.push(field); rows.push(row); row = []; field = ''; i++; continue; }
    field += c; i++;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows;
}

/** The header row, found by its names: a "Notes:" text of changing length stands above it. */
export function findHeaderRow(rows) {
  for (let i = 0; i < rows.length; i++) {
    const lower = rows[i].map(c => c.trim().toLowerCase());
    if (lower.includes('first name') && lower.includes('company')) return i;
  }
  return -1;
}

const MONTHS = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
  jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
};

/** True when an ISO yyyy-mm-dd names a day that actually exists. */
function isRealDate(iso) {
  const d = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === iso;
}

/** Parse LinkedIn's "03 Aug 2026" (or an ISO date) into `{iso, year, raw}`. */
export function parseConnectedOn(value) {
  const s = String(value || '').trim();
  if (!s) return { iso: null, year: null, raw: '' };

  let m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (m) return isRealDate(s) ? { iso: s, year: Number(m[1]), raw: s } : { iso: null, year: null, raw: s };

  m = /^(\d{1,2})\s+([A-Za-z]{3,})\s+(\d{4})$/.exec(s);
  if (m) {
    const month = MONTHS[m[2].slice(0, 3).toLowerCase()];
    if (month) {
      const iso = `${m[3]}-${String(month).padStart(2, '0')}-${String(Number(m[1])).padStart(2, '0')}`;
      // "31 Feb" has the right form too, and later sums would take it for a real day.
      if (isRealDate(iso)) return { iso, year: Number(m[3]), raw: s };
    }
  }
  return { iso: null, year: null, raw: s };
}

/**
 * The connections in a CSV text. Cells are found by the name in the header, because the order can change.
 *
 * @returns {{connections: object[], quality: object}}
 */
export function parseConnections(text) {
  const quality = { noHeader: false, noCompany: 0, noName: 0, unparsedDates: 0 };
  const rows = parseCsv(text);
  const headerIdx = findHeaderRow(rows);
  if (headerIdx === -1) {
    quality.noHeader = true;
    return { connections: [], quality };
  }

  const header = rows[headerIdx].map(c => c.trim().toLowerCase());
  const col = (name) => header.indexOf(name);
  const idx = {
    first: col('first name'),
    last: col('last name'),
    url: col('url'),
    email: col('email address'),
    company: col('company'),
    position: col('position'),
    connected: col('connected on'),
  };

  const connections = [];
  for (let i = headerIdx + 1; i < rows.length; i++) {
    const cells = rows[i];
    if (!cells.length || cells.every(c => !c.trim())) continue;
    const get = (k) => (idx[k] !== -1 && cells[idx[k]] != null ? String(cells[idx[k]]).trim() : '');

    const name = [get('first'), get('last')].filter(Boolean).join(' ');
    const company = get('company');
    if (!name) { quality.noName++; continue; }
    // Nothing to compare without an employer, but it is counted.
    if (!company) { quality.noCompany++; continue; }

    const connected = parseConnectedOn(get('connected'));
    if (connected.raw && !connected.iso) quality.unparsedDates++;

    connections.push({
      name,
      company,
      title: get('position'),
      linkedin: get('url'),
      email: get('email'),
      connectedOn: connected.iso,
      connectedYear: connected.year,
      tokens: companyTokens(company),
    });
  }
  return { connections, quality };
}
