/**
 * linkedin-join.mjs: read the Connections.csv that LinkedIn sends a person, and
 * tell whether two company names are the same employer.
 *
 * MATCHING. LinkedIn company names are free text, so exact string equality
 * misses most real hits ("Siemens" vs "Siemens Digital Industries Software").
 * Names are tokenized, case/diacritic-folded, and split into all-tokens and
 * DISTINCTIVE tokens (generic industry/legal words removed), then tiered:
 *
 *   exact   full folded key equal          "GE HealthCare"  ~ "GE Healthcare"
 *   strong  distinctive token sets EQUAL,   "Siemens"        ~ "Siemens Digital
 *           only generic filler differs                        Industries Software"
 *   weak    distinctive tokens overlap      "Epic Systems"   ~ "Epic Games"
 *           but the sets are not equal
 *
 * Strong deliberately requires set EQUALITY, not containment: "Epic" ⊆ "Epic
 * Games" and "Blue" ⊆ "Blue Cloud Ventures" read as matches but name different
 * companies than Epic Systems and Optimal Blue. An extra distinctive token on
 * either side changes the entity; only generic filler may differ.
 *
 * Dropping generic tokens is what stops "Monogram Health" ~ "Advocate Health"
 * and substring matching is deliberately NOT used, so "Loop" never matches
 * "Loopio". A match whose only shared tokens are under 3 characters is demoted
 * to weak ("GE" ~ "GE Inc").
 */

import { normalizeTextKey } from './tracker-parse.mjs';
import { asciiFold } from './lib/ascii-fold.mjs';

// --- Company name normalization -------------------------------------------

/**
 * Tokens carrying no identifying signal: legal suffixes, corporate filler, and
 * the industry words that dominate this pipeline's verticals. Removing them is
 * what makes subset matching safe — two health companies must not match on
 * "health" alone. Placeholder markers (stealth, undisclosed, …) are included so
 * anonymized tracker rows reduce to zero distinctive tokens and drop out as
 * targets entirely rather than matching arbitrary connections.
 */
const LEGAL_FORMS = new Set([
  'inc', 'incorporated', 'llc', 'llp', 'ltd', 'limited', 'corp', 'corporation',
  'co', 'company', 'gmbh', 'mbh', 'ag', 'kg', 'sa', 'sas', 'sarl', 'bv', 'nv',
  'ab', 'oy', 'as', 'aps', 'plc', 'pty', 'srl', 'spa', 'kk', 'pte', 'pvt',
]);
const ARTICLES = new Set(['the', 'a', 'an', 'and', 'of', 'for']);
const GENERIC = new Set([
  // articles / conjunctions
  ...ARTICLES,
  // legal forms
  ...LEGAL_FORMS,
  // corporate filler
  'holdings', 'holding', 'group', 'groupe', 'international', 'global',
  'worldwide', 'enterprises', 'enterprise', 'ventures', 'capital', 'partners',
  'associates', 'consulting', 'consultancy', 'industries', 'industrial',
  // sector words common enough to be noise in this funnel
  'technologies', 'technology', 'tech', 'software', 'systems', 'system',
  'solutions', 'solution', 'services', 'service', 'labs', 'lab', 'digital',
  'data', 'cloud', 'ai', 'health', 'healthcare', 'medical', 'media', 'network',
  'networks', 'platform', 'platforms', 'security', 'cybersecurity', 'cyber',
  'financial', 'finance', 'insurance', 'energy', 'studio', 'studios',
  // anonymized-posting placeholders
  'stealth', 'startup', 'unknown', 'confidential', 'undisclosed', 'anon',
  'anonymous', 'client', 'various',
]);

/**
 * Fold a single token to a comparison key.
 *
 * Delegates to engine/lib/ascii-fold.mjs — the tree's canonical name-folding rule —
 * rather than hand-rolling one. A naive NFKD-plus-strip-marks fold silently
 * misses NON-DECOMPOSING Latin, where the stroke or bar is part of the glyph
 * and no combining mark exists to remove: `Ørsted` never matched `Orsted`,
 * `Işık` never matched `Isik`, `Straße` never matched `Strasse`. asciiFold
 * carries the vetted mapping for those (ø→o, æ→ae, ß→ss, ı→i, ŋ→ng, …).
 *
 * `punctuation: 'delete'` because this runs per-token, AFTER companyTokens has
 * already split on punctuation — the word-splitting asciiFold's default 'space'
 * mode provides has happened by then, and re-splitting here would silently
 * produce two tokens where the caller counted one.
 *
 * FALLBACK. asciiFold returns '' for text with no Latin content (CJK, Cyrillic,
 * Greek) — the right answer when the comparison target is an ASCII hostname or
 * ATS slug, but wrong here: both sides of this join are free text, so 株式会社X
 * must still match 株式会社X. When the ASCII fold empties a non-empty token, fall
 * back to normalizeTextKey, which preserves script (and with it the Devanagari
 * क/का distinction that tracker-parse.mjs exists to protect).
 */
export function foldToken(token) {
  const raw = String(token);
  const folded = asciiFold(raw, { punctuation: 'delete' });
  if (folded) return folded;
  return normalizeTextKey(raw);
}

/**
 * Join each run of single-letter tokens that spells a legal form into that one
 * token. The split on punctuation turns "Acme L.L.C." into acme, l, l, c and
 * "Novo Nordisk A/S" into novo, nordisk, a, s: the letters are not the generic
 * "llc" or "as" that GENERIC drops, so they stayed distinctive and a dotted
 * legal form demoted an exact employer to a weak match, which is hidden by
 * default. A run that spells no legal form ("A.P. Moller") is left as it was.
 * tracker-utils.mjs's corporate-form check joins the same runs.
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
 * Split a company name into folded tokens.
 *
 * Parentheticals are dropped: tracker rows carry agency or disambiguation
 * context inline ("FORT (client undisclosed)", "Anon Cybersecurity Co.
 * (Harnham)") and that text is not part of the employer's name. The bracketed
 * content is returned separately so callers can index it as its own target —
 * knowing someone at the agency is a warm intro too.
 *
 * @param {string} name
 * @returns {{all: string[], distinctive: string[], key: string, parenthetical: string|null}}
 */
export function companyTokens(name) {
  const raw = String(name || '');
  const parens = [...raw.matchAll(/\(([^)]*)\)/g)].map(m => m[1].trim()).filter(Boolean);
  const base = raw.replace(/\([^)]*\)/g, ' ');
  const all = joinDottedLegalForms(base
    .split(/[^\p{L}\p{M}\p{N}]+/u)
    .filter(Boolean)
    .map(foldToken)
    .filter(Boolean));
  return {
    all,
    distinctive: all.filter(t => !GENERIC.has(t)),
    // Concatenated deliberately, NOT space-joined. LinkedIn employer strings
    // vary in spacing far more than they vary in words: "GoDaddy"/"Go Daddy",
    // "PayPal"/"Pay Pal", "Salesforce"/"Sales Force", "ServiceNow"/"Service
    // Now" are all the same employer typed two ways, and only a separator-free
    // key matches them. The cost is that "A B" and "AB" collide; the benefit is
    // five real variants per the tests below, and a contrived collision still
    // has to survive a human reading both raw names in the output.
    key: all.join(''),
    parenthetical: parens.length ? parens.join(' ') : null,
  };
}

/**
 * The corporate and sector filler in a tokenized name ("group", "consulting",
 * "capital"): GENERIC words that are neither an article nor a legal form.
 * They carry no identity alone, but a name that has one is not the same name
 * as one without it ("The One Group" vs "Capital One plc").
 *
 * @param {{all: string[]}} tokens - companyTokens() output.
 * @returns {string[]}
 */
export function fillerTokens(tokens) {
  return tokens.all.filter((t) => GENERIC.has(t) && !ARTICLES.has(t) && !LEGAL_FORMS.has(t));
}

/**
 * Compare two tokenized company names.
 *
 * @returns {'exact'|'strong'|'weak'|null} null when the names are unrelated.
 */
export function matchCompany(a, b) {
  if (!a.key || !b.key) return null;
  if (a.key === b.key) return 'exact';

  const da = new Set(a.distinctive);
  const db = new Set(b.distinctive);
  // A name made entirely of generic words ("Stealth Startup") has no identity
  // to match on — only full-key equality above can pair it.
  if (!da.size || !db.size) return null;

  const shared = [...da].filter(t => db.has(t));
  if (!shared.length) return null;

  // Strong requires the distinctive sets to be EQUAL, not merely nested. Mere
  // containment reads as a match but is not: "Epic" ⊆ "Epic Games" and "Blue" ⊆
  // "Blue Cloud Ventures" are different companies from Epic Systems and Optimal
  // Blue. An extra distinctive token on either side changes the entity; only
  // generic filler may differ, which is exactly what "Siemens" ~ "Siemens
  // Digital Industries Software" and "Akamai" ~ "Akamai Technologies" do.
  const identical = da.size === db.size && shared.length === da.size;
  // Two-letter overlaps are coincidence as often as signal ("GE" ~ "GE Inc").
  const substantive = shared.some(t => t.length >= 3);
  if (identical && substantive) return 'strong';
  return 'weak';
}

// --- CSV parsing (RFC 4180) -----------------------------------------------

/**
 * Parse CSV text into rows of raw cells. Handles quoted fields, doubled quotes
 * as escapes, and newlines inside quotes — LinkedIn quotes any Position or
 * Company containing a comma ("Director, Strategic Accounts").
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

/**
 * Locate the real header row.
 *
 * The export opens with a free-text "Notes:" preamble whose length LinkedIn has
 * changed before, so the header is found by content rather than a fixed offset.
 */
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
      // Regex shape is not calendar validity: "31 Feb" and "29 Feb 2026" (not a
      // leap year) both match the pattern. Round-trip through Date so an
      // impossible day is reported unparsed rather than becoming a real-looking
      // ISO string that later date math silently accepts.
      if (isRealDate(iso)) return { iso, year: Number(m[3]), raw: s };
    }
  }
  return { iso: null, year: null, raw: s };
}

/**
 * Turn raw CSV rows into connection objects, mapping cells by HEADER NAME so a
 * column reorder upstream cannot silently shift every field.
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
    // No employer means nothing to join on — counted, not dropped silently.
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
