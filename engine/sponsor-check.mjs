#!/usr/bin/env node

/**
 * Looks an employer up in the Home Office register of employers that may sponsor a UK work visa.
 *
 * `not-found` never means "does not sponsor". The register has the legal name of who holds the licence, and a post can name a brand,
 * an agency or a company that hires on its parent's licence. New licences also come late. So no employer is dropped for it.
 * `licensed` is no promise for this job: an employer can hold a licence and still say no, or hold it for another kind of work.
 * When several employers fit, all of them are shown and none is picked.
 *
 * Usage:
 *   node engine/sponsor-check.mjs --company "Wayve"
 *
 * Exits with 0 whenever the check could run, whatever it found.
 */

import { existsSync, mkdirSync, readFileSync, statSync } from 'fs';
import { join } from 'path';
import './providers/_dns-cache.mjs';
import { DEFAULT_MAX_BODY_BYTES } from './providers/_http.mjs';
import { providerFetchContext } from './providers/_ip-guard.mjs';
import { normalizeCompany, writeFileAtomic } from './tracker-utils.mjs';
import { companyTokens, fillerTokens, matchCompany, parseCsv } from './linkedin-join.mjs';
import { flagValue, validateFlags } from './lib/cli-flags.mjs';
import { isMainModule } from './lib/is-main-module.mjs';
import { getCallbackRoot } from './path-resolver.mjs';
import { DEFAULT_USER_AGENT } from './user-agent.mjs';

const CACHE_DIR = join(getCallbackRoot(), 'data/cache/sponsor-register');
const CACHE_CSV = join(CACHE_DIR, 'register.csv');
const CACHE_META = join(CACHE_DIR, 'register.meta.json');

export const REGISTER_CONTENT_API =
  'https://www.gov.uk/api/content/government/publications/register-of-licensed-sponsors-workers';

/** The page for people, shown so that an answer can be checked by hand. */
const REGISTER_PAGE =
  'https://www.gov.uk/government/publications/register-of-licensed-sponsors-workers';

/** The register changes most working days, but a week old is good enough, and the file is large. */
const MAX_AGE_DAYS = 7;

const SKILLED_WORKER_ROUTE = 'Skilled Worker';

/** "University" or "NHS" fits thousands of rows. The list stops here, and the full count is still given. */
const MAX_CANDIDATES = 25;

const KNOWN_FLAGS = ['--company', '--help', '-h'];

const USAGE = `Usage: node engine/sponsor-check.mjs --company <name>

Cross-checks an employer against the Home Office "Register of licensed
sponsors: workers". Advisory only — never wired into scan.mjs as a filter.

A 'not-found' verdict means UNCONFIRMED, never "does not sponsor": the
register lists licence holders' legal names, so a subsidiary hiring under a
parent's licence, a trading name, or a licence granted since the snapshot all
read as absent. Confirm at the employer before dropping a role.

Exit code reports whether the check RAN, not what it found.`;

/** Columns are found by name: the Home Office changes their order, and by position the town would then pass for the route. */
const COLUMN_ALIASES = {
  name: ['organisation name', 'organization name', 'organisation', 'name'],
  town: ['town/city', 'town / city', 'town', 'city'],
  county: ['county'],
  rating: ['type & rating', 'type and rating', 'type & rating ', 'tier & rating'],
  route: ['route', 'sub tier', 'sub-tier'],
};

/**
 * @param {string[]} header
 * @returns {Record<string, number>} The column of each field that is there.
 */
export function resolveRegisterColumns(header) {
  const lower = (header || []).map((c) => String(c || '').trim().toLowerCase());
  const colmap = {};
  for (const [field, aliases] of Object.entries(COLUMN_ALIASES)) {
    const idx = lower.findIndex((cell) => aliases.includes(cell));
    if (idx !== -1) colmap[field] = idx;
  }
  return colmap;
}

/**
 * Reads "Worker (A rating)" or "Worker (UK Expansion Worker: Provisional )". An employer rated B can lose its licence.
 *
 * @param {string} cell
 * @returns {{raw: string, type: string|null, rating: string|null}}
 */
export function parseTypeRating(cell) {
  const raw = String(cell || '').trim();
  if (!raw) return { raw: '', type: null, rating: null };
  const m = /^(.*?)\s*\(([^)]*)\)\s*$/.exec(raw);
  if (!m) return { raw, type: raw, rating: null };
  const inner = m[2].trim();
  const letter = /^([AB])\s+rating$/i.exec(inner);
  return {
    raw,
    type: m[1].trim() || null,
    rating: letter ? letter[1].toUpperCase() : inner.replace(/\s+/g, ' ') || null,
  };
}

/**
 * The register has one row for each employer and route, so the rows of one employer are put together here.
 * Name, town and county together make one employer: many names are there twice, for two employers in two towns.
 *
 * @param {string} csvText
 * @returns {{organisations: object[], rowCount: number, columns: Record<string, number>, header: string[]}}
 */
export function parseRegister(csvText) {
  const rows = parseCsv(csvText);
  if (!rows.length) return { organisations: [], rowCount: 0, columns: {}, header: [] };

  const header = rows[0].map((c) => String(c || '').trim());
  const columns = resolveRegisterColumns(header);
  if (columns.name === undefined) {
    throw new Error(
      `register CSV has no recognizable organisation-name column (header: ${header.join(', ') || '<empty>'})`,
    );
  }

  const byName = new Map();
  let rowCount = 0;

  for (let i = 1; i < rows.length; i++) {
    const cells = rows[i];
    // parseCsv() gives a row with one empty cell for an empty line and for the line break at the end.
    const name = String(cells[columns.name] ?? '').replace(/\s+/g, ' ').trim();
    if (!name) continue;
    rowCount++;

    const route = String(cells[columns.route] ?? '').replace(/\s+/g, ' ').trim();
    const typeRating = parseTypeRating(cells[columns.rating]);
    const town = cleanPlace(cells[columns.town]);
    const county = cleanPlace(cells[columns.county]);

    const key = `${name.toLowerCase()}|${town.toLowerCase()}|${county.toLowerCase()}`;
    let org = byName.get(key);
    if (!org) {
      org = { name, town, county, routes: [], ratings: [], rows: [] };
      byName.set(key, org);
    }
    if (route && !org.routes.includes(route)) org.routes.push(route);
    if (typeRating.raw && !org.ratings.includes(typeRating.raw)) org.ratings.push(typeRating.raw);
    org.rows.push({ route, ...typeRating, town, county });
  }

  const organisations = [...byName.values()].map((org) => ({
    ...org,
    skilledWorker: org.routes.includes(SKILLED_WORKER_ROUTE),
    // Only when all rows of the employer agree.
    rating: (() => {
      const letters = [...new Set(org.rows.map((r) => r.rating).filter((r) => r === 'A' || r === 'B'))];
      return letters.length === 1 ? letters[0] : null;
    })(),
  }));

  return { organisations, rowCount, columns, header };
}

/** The register has places like "Colchester, " with nothing after the comma. A comma in the middle stays. */
function cleanPlace(cell) {
  return String(cell ?? '').replace(/\s+/g, ' ').replace(/^[\s,;]+|[\s,;]+$/g, '');
}

/**
 * One list for each step of lookupSponsor(), so that no step has to read the whole register.
 *
 * @param {object[]} organisations - From parseRegister().
 * @returns {object}
 */
export function buildRegisterIndex(organisations) {
  const orgs = organisations || [];
  const byExactKey = new Map();
  const byTokenKey = new Map();
  const byTrimmedKey = new Map();
  const byDistinctive = new Map();
  const byJurisdictionFolded = new Map();
  const byToken = new Map();
  const tokensById = [];

  const add = (map, key, id) => {
    if (!key) return;
    const bucket = map.get(key);
    if (bucket) bucket.push(id);
    else map.set(key, [id]);
  };

  orgs.forEach((org, id) => {
    const tokens = companyTokens(org.name);
    tokensById.push(tokens);
    add(byExactKey, normalizeCompany(org.name), id);
    add(byTokenKey, tokens.key, id);
    for (const trimmed of trimmedKeys(tokens)) add(byTrimmedKey, trimmed, id);
    add(byDistinctive, distinctiveKey(tokens.distinctive), id);
    add(byJurisdictionFolded, jurisdictionFoldedKey(tokens.distinctive), id);
    for (const token of new Set(tokens.distinctive)) add(byToken, token, id);
  });

  return {
    organisations: orgs, tokensById,
    byExactKey, byTokenKey, byTrimmedKey, byDistinctive, byJurisdictionFolded, byToken,
  };
}

function distinctiveKey(distinctive) {
  return [...new Set(distinctive)].sort().join('|');
}

/**
 * Words that tell no two employers apart in a register of UK employers ("AstraZeneca UK Limited"). In linkedin-join.mjs they do,
 * so they are only here. "British" and "London" are part of real names.
 */
const JURISDICTION_FILLER = new Set(['uk', 'gb']);

/** Empty when no real word is left, so that "UK Ltd" fits nothing. */
function jurisdictionFoldedKey(distinctive) {
  const kept = [...new Set(distinctive)].filter((t) => !JURISDICTION_FILLER.has(t));
  if (!kept.length || !kept.some((t) => t.length >= 3)) return '';
  return kept.sort().join('|');
}

/**
 * A register name without the general words at its end, as a post writes it: "Eleven Labs Ltd" gives 'elevenlabs' and 'eleven'.
 * One real word and three letters must stay, or "Digital Solutions Ltd" would fit any "Digital".
 *
 * @param {{all: string[], distinctive: string[]}} tokens
 * @returns {string[]} The longest first, without the full name.
 */
function trimmedKeys(tokens) {
  const distinctive = new Set(tokens.distinctive);
  const keys = [];
  const rest = [...tokens.all];
  while (rest.length > 1 && !distinctive.has(rest[rest.length - 1])) {
    rest.pop();
    if (!rest.some((t) => distinctive.has(t))) break;
    const key = rest.join('');
    if (key.length < 3) break;
    keys.push(key);
  }
  return keys;
}

function subsets(tokens) {
  const unique = [...new Set(tokens)];
  const out = [];
  for (let mask = 1; mask < (1 << unique.length); mask++) {
    const subset = unique.filter((_, i) => mask & (1 << i));
    out.push(subset);
  }
  return out.sort((a, b) => b.length - a.length);
}

/** subsets() doubles its work with each word, so a longer name is looked up only inside longer register names. */
const MAX_SUBSET_TOKENS = 12;

/**
 * "LSEG" in a post is "London Stock Exchange Group plc" in the register. Only for a name all in capitals, so that "Meta" is not read
 * as initials. It never confirms a licence: "PWC" also fits "Pearly Whites Clinic Ltd".
 *
 * @param {string} raw
 * @returns {string|null} The letters in small, or null when these are no initials.
 */
export function initialismKey(raw) {
  const letters = String(raw || '').replace(/[^A-Za-z]/g, '');
  if (letters.length < 2 || letters.length > 6) return null;
  if (letters !== letters.toUpperCase()) return null;
  return letters.toLowerCase();
}

/**
 * The first words are enough, because initials leave out the "plc" at the end.
 *
 * @param {object} index - From buildRegisterIndex().
 * @param {string} key - From initialismKey().
 * @returns {number[]}
 */
export function initialismCandidates(index, key) {
  const ids = [];
  for (let id = 0; id < index.tokensById.length; id++) {
    const all = index.tokensById[id].all;
    if (all.length < 2) continue;
    let acc = '';
    for (let k = 0; k < all.length && acc.length < key.length; k++) {
      acc += all[k][0];
      if (k >= 1 && acc === key) { ids.push(id); break; }
    }
  }
  return ids;
}

/**
 * Tries the strictest comparison first. The first one that fits gives the answer: `licensed` for one employer, `ambiguous` for
 * several. When only a part of the name fits, the answer is never `licensed`, because a guess there would invent a licence.
 *
 * @param {object} index - From buildRegisterIndex().
 * @param {string} company - The name as the post or the tracker writes it.
 * @returns {object} `{query, verdict, matchTier, skilledWorker, organisations, candidates, candidateCount, truncated, note}`
 */
export function lookupSponsor(index, company) {
  const query = String(company ?? '').trim();
  const base = {
    query,
    verdict: 'not-found',
    matchTier: null,
    skilledWorker: null,
    organisations: [],
    candidates: [],
    candidateCount: 0,
    truncated: false,
  };

  if (!query) {
    return { ...base, note: 'no company name given — nothing was checked' };
  }

  const tokens = companyTokens(query);
  const resolve = (ids) => [...new Set(ids)].map((id) => index.organisations[id]);

  // These three are equally good, so they are taken together: "Foo Bar" can be one employer and "Foo Bar Ltd" another.
  // They come before the check for short words, because "S&P Global" has only short ones.
  const exactIds = index.byExactKey.get(normalizeCompany(query)) || [];
  const tokenIds = index.byTokenKey.get(tokens.key) || [];
  const trimmedIds = index.byTrimmedKey.get(tokens.key) || [];
  const equal = resolve([...exactIds, ...tokenIds, ...trimmedIds]);
  if (equal.length) {
    const tier = exactIds.length ? 'exact' : tokenIds.length ? 'token' : 'token-trimmed';
    return decide(base, equal, tier);
  }

  if (!tokens.distinctive.length) {
    return {
      ...base,
      note: `"${query}" carries no identifying tokens (placeholder or generic-only name), so it was not matched against the register`,
    };
  }

  const substantive = tokens.distinctive.some((t) => t.length >= 3);
  if (!substantive) {
    return {
      ...base,
      note: `"${query}" reduces to tokens shorter than three characters, where a fuzzy match is coincidence as often as signal — checked for an exact register name only`,
    };
  }

  // Without their general words, "The One Group" and "CAPITAL ONE (EUROPE) PLC" would be the same. The register has the full name,
  // so a general word that only the post has means another employer. Words in brackets count, and one or many is the same word.
  const stem = (t) => t.replace(/ies$/, 'y').replace(/s$/, '');
  const queryFiller = fillerTokens(tokens).map(stem);
  const lacksFiller = new Set();
  const withFiller = (ids) => ids.filter((id) => {
    if (!queryFiller.length) return true;
    const { all, parenthetical } = index.tokensById[id];
    const words = new Set([...all, ...companyTokens(parenthetical).all].map(stem));
    if (queryFiller.every((t) => words.has(t))) return true;
    lacksFiller.add(id);
    return false;
  });

  const strong = withFiller(index.byDistinctive.get(distinctiveKey(tokens.distinctive)) || [])
    .map((id) => index.organisations[id])
    .filter((org) => matchCompany(tokens, companyTokens(org.name)) === 'strong');
  if (strong.length) return decide(base, strong, 'strong');

  const folded = jurisdictionFoldedKey(tokens.distinctive);
  if (folded) {
    const jurisdiction = resolve(withFiller(index.byJurisdictionFolded.get(folded) || []));
    if (jurisdiction.length) return decide(base, jurisdiction, 'jurisdiction');
  }

  // From here on only employers to look at, never an answer. Those left out above come first, or they would read as not found.
  const candidateIds = new Set(lacksFiller);

  // Register names that have all words of this one.
  const postings = tokens.distinctive.map((t) => index.byToken.get(t) || []);
  if (postings.every((p) => p.length)) {
    const smallest = postings.reduce((a, b) => (a.length <= b.length ? a : b));
    const others = postings.filter((p) => p !== smallest).map((p) => new Set(p));
    for (const id of smallest) {
      if (others.every((set) => set.has(id))) candidateIds.add(id);
    }
  }

  // Register names that have only a part of its words.
  if (tokens.distinctive.length <= MAX_SUBSET_TOKENS) {
    for (const subset of subsets(tokens.distinctive)) {
      if (subset.length === tokens.distinctive.length) continue;
      if (!subset.some((t) => t.length >= 3)) continue;
      for (const id of index.byDistinctive.get(distinctiveKey(subset)) || []) candidateIds.add(id);
    }
  }

  const initialism = initialismKey(query);
  const initialismIds = initialism ? new Set(initialismCandidates(index, initialism)) : new Set();
  for (const id of initialismIds) candidateIds.add(id);

  // Last, names that share two words or more: "Greater Manchester Mental Health NHS FT" is "... NHS Foundation Trust" in the register.
  // One shared word ("Manchester") is mostly chance.
  const overlapIds = new Set();
  if (!candidateIds.size) {
    const counts = new Map();
    for (const token of new Set(tokens.distinctive.filter((t) => t.length >= 3))) {
      for (const id of index.byToken.get(token) || []) counts.set(id, (counts.get(id) || 0) + 1);
    }
    for (const [id, count] of counts) {
      if (count >= 2) { overlapIds.add(id); candidateIds.add(id); }
    }
  }

  if (!candidateIds.size) {
    return {
      ...base,
      note: `"${query}" is not on this snapshot of the register — UNCONFIRMED, not a refusal. The register lists licence holders' legal names, so a subsidiary sponsored under a parent's licence, a trading name, or a licence granted since the snapshot all read as absent. Confirm the hiring entity's legal name before dropping the role.`,
    };
  }

  const queryTokens = new Set(tokens.distinctive);
  const candidates = [...candidateIds]
    .map((id) => ({
      ...index.organisations[id],
      // Sorted by this first: by length alone, a short name that fits by chance would stand above the right one.
      sharedWords: index.tokensById[id].distinctive.filter((t) => queryTokens.has(t)).length,
      // A longer register name is often the same employer, a shorter one often another.
      relation: initialismIds.has(id)
        ? 'register-name-expands-the-initials'
        : lacksFiller.has(id)
          ? 'register-name-lacks-a-filler-word'
          : overlapIds.has(id)
            ? 'shares-two-or-more-words'
            : isSubset(tokens.distinctive, index.tokensById[id].distinctive)
              ? 'register-name-is-longer'
              : 'register-name-is-shorter',
    }))
    .sort((a, b) => b.sharedWords - a.sharedWords
      || a.name.length - b.name.length
      || a.name.localeCompare(b.name));

  return {
    ...base,
    verdict: 'ambiguous',
    matchTier: 'partial',
    skilledWorker: null,
    candidates: candidates.slice(0, MAX_CANDIDATES),
    candidateCount: candidates.length,
    truncated: candidates.length > MAX_CANDIDATES,
    // A single name is worth naming: "Keele University - Human Resources" is most likely the "Keele University" of the post.
    note: candidates.length === 1 && candidates[0].relation === 'register-name-expands-the-initials'
      ? `"${query}" reads as the initials of one register organisation, "${candidates[0].name}" (${candidates[0].routes.join('; ') || 'no route published'}) — plausible but NOT confirmed: an initialism of three or four letters also picks out unrelated companies. Check that this is the hiring entity before relying on it.`
      : candidates.length === 1 && candidates[0].relation === 'register-name-is-longer'
      ? `"${query}" appears inside one register organisation's longer name, "${candidates[0].name}" (${candidates[0].routes.join('; ') || 'no route published'}) — very often the same employer's full legal name, but NOT confirmed here: an extra distinctive word can also mean a different entity. Check the hiring entity's legal name against that row.`
      : `"${query}" partially matches ${candidates.length} register organisation(s) — none is confirmed as the employer. Read the candidates and check the hiring entity's legal name; this is UNCONFIRMED either way.`,
  };
}

function isSubset(a, b) {
  const set = new Set(b);
  return a.every((t) => set.has(t));
}

function decide(base, orgs, tier) {
  if (orgs.length === 1) {
    const org = orgs[0];
    return {
      ...base,
      verdict: 'licensed',
      matchTier: tier,
      skilledWorker: org.skilledWorker,
      organisations: [org],
      candidateCount: 1,
      note: org.skilledWorker
        ? `"${org.name}" holds a licence covering the ${SKILLED_WORKER_ROUTE} route (${org.ratings.join('; ') || 'rating not published'}). A licence is a capability, not an offer — it does not mean this role comes with sponsorship.`
        : `"${org.name}" is on the register but NOT for the ${SKILLED_WORKER_ROUTE} route (listed for: ${org.routes.join('; ') || 'no route published'}). It cannot sponsor a Skilled Worker role on this licence.`,
    };
  }
  return {
    ...base,
    verdict: 'ambiguous',
    matchTier: tier,
    skilledWorker: null,
    organisations: orgs,
    candidates: orgs.map((org) => ({ ...org, relation: 'equally-good-match' })),
    candidateCount: orgs.length,
    note: `${orgs.length} register organisations match "${base.query}" equally well — separate licence holders whose names differ only by filler (a group and its UK hiring entity, or two unrelated namesakes). Pick by town/county against the hiring entity rather than assuming either; each one's routes are listed, and they can differ.`,
  };
}

/**
 * What is known about the saved register. It is written after the register, so a download that broke off counts as none. Taken for
 * a whole one, it would answer `not-found` for nearly every employer.
 *
 * @returns {object|null}
 */
export function readCacheMeta(metaPath = CACHE_META, csvPath = CACHE_CSV) {
  if (!existsSync(metaPath) || !existsSync(csvPath)) return null;
  try {
    const meta = JSON.parse(readFileSync(metaPath, 'utf-8'));
    const bytes = statSync(csvPath).size;
    // A register that was cut short has another size than the one written down.
    if (Number.isInteger(meta?.bytes) && meta.bytes !== bytes) {
      return { ...meta, bytes, corrupt: true };
    }
    return { ...meta, bytes };
  } catch {
    return null;
  }
}

/**
 * @param {object|null} meta - From readCacheMeta().
 * @param {number} maxAgeDays
 * @param {number} [now]
 * @returns {boolean}
 */
export function isCacheFresh(meta, maxAgeDays, now = Date.now()) {
  if (!meta || meta.corrupt || !meta.fetchedAt) return false;
  const fetched = Date.parse(meta.fetchedAt);
  if (!Number.isFinite(fetched)) return false;
  const ageMs = now - fetched;
  // A date in the future comes from a changed clock, and would keep the register fresh for ever.
  if (ageMs < 0) return false;
  return ageMs <= maxAgeDays * 86_400_000;
}

export function cacheAgeDays(meta, now = Date.now()) {
  if (!meta?.fetchedAt) return null;
  const fetched = Date.parse(meta.fetchedAt);
  if (!Number.isFinite(fetched)) return null;
  return Math.max(0, Math.floor((now - fetched) / 86_400_000));
}

/**
 * The address of the file changes with every new register. A fixed one would go on giving the register of one old day.
 *
 * @param {object} payload - The answer of REGISTER_CONTENT_API.
 * @returns {{url: string, filename: string|null, publishedAt: string|null}}
 */
export function pickRegisterCsvUrl(payload) {
  const attachments = payload?.details?.attachments;
  if (!Array.isArray(attachments) || !attachments.length) {
    throw new Error('GOV.UK Content API returned no attachments for the sponsor register');
  }
  const csv = attachments.find(
    (a) => a?.url && (a.content_type === 'text/csv' || /\.csv$/i.test(String(a.url))),
  );
  if (!csv) {
    throw new Error(
      `GOV.UK Content API lists ${attachments.length} attachment(s) but no CSV — the publication's format changed; check ${REGISTER_PAGE}`,
    );
  }
  return {
    url: registerAssetUrl(csv.url, REGISTER_PAGE).href,
    filename: csv.filename || null,
    publishedAt: payload?.public_updated_at || payload?.updated_at || null,
  };
}

/** The address comes out of an answer from the network, so a changed answer must not send the download to any other host. */
const REGISTER_ASSET_HOSTS = new Set(['assets.publishing.service.gov.uk', 'www.gov.uk']);

/** The file is about 11 MB. An endless answer must not fill the memory. */
const MAX_REGISTER_CSV_BYTES = 64 * 1024 * 1024;

/**
 * `www.gov.uk.` with a dot at the end is the same host, so the dot goes before the check.
 *
 * @returns {URL}
 */
function registerAssetUrl(href, base) {
  const url = new URL(href, base);
  const host = url.hostname.replace(/\.+$/, '').toLowerCase();
  if (url.protocol !== 'https:' || !REGISTER_ASSET_HOSTS.has(host) || url.username || url.password) {
    throw new Error(`refusing register CSV from an unexpected host: ${url.href}`);
  }
  if (url.hostname !== host) url.hostname = host;
  return url;
}

const MAX_REGISTER_REDIRECTS = 5;

async function cancelBodyQuietly(res) {
  try {
    await res?.body?.cancel?.();
  } catch {
    /* only so that the connection does not stay open */
  }
}

async function readResponseTextCapped(res, maxBytes) {
  const rawLength = res.headers?.get?.('content-length');
  if (rawLength !== null && rawLength !== undefined && String(rawLength).trim() !== '') {
    const declared = Number(rawLength);
    if (Number.isFinite(declared) && declared > maxBytes) {
      await cancelBodyQuietly(res);
      const err = new Error(`GOV.UK response exceeded maxBytes of ${maxBytes} (content-length ${declared})`);
      err.code = 'response_too_large';
      throw err;
    }
  }
  const reader = res.body?.getReader?.();
  if (!reader) {
    const text = await res.text();
    if (Buffer.byteLength(text, 'utf8') > maxBytes) {
      const err = new Error(`GOV.UK response exceeded maxBytes of ${maxBytes}`);
      err.code = 'response_too_large';
      throw err;
    }
    return text;
  }
  const decoder = new TextDecoder('utf-8');
  const parts = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      const view = value instanceof Uint8Array ? value : Buffer.from(value);
      total += view.byteLength;
      if (total > maxBytes) {
        try { await reader.cancel(); } catch { /* the size error below matters more */ }
        const err = new Error(`GOV.UK response exceeded maxBytes of ${maxBytes}`);
        err.code = 'response_too_large';
        throw err;
      }
      parts.push(decoder.decode(view, { stream: true }));
    }
    parts.push(decoder.decode());
    return parts.join('');
  } catch (err) {
    try { await reader.cancel(); } catch { /* the first error matters more */ }
    throw err;
  }
}

async function fetchGovUkWithRedirects(url, accept, { timeoutMs = 120_000, fetchImpl = fetch, label = 'register CSV download' } = {}) {
  let current = registerAssetUrl(url);
  for (let hop = 0; hop <= MAX_REGISTER_REDIRECTS; hop++) {
    const targetHost = current.hostname;
    const res = await providerFetchContext.run(
      { url: current.href, targetHost },
      () => fetchImpl(current.href, {
        headers: { 'User-Agent': DEFAULT_USER_AGENT, Accept: accept },
        redirect: 'manual',
        signal: AbortSignal.timeout(timeoutMs),
      }),
    );
    const location = res.status >= 300 && res.status < 400 ? res.headers.get('location') : null;
    if (!location) return { res, url: current.href };
    await cancelBodyQuietly(res);
    current = registerAssetUrl(location, current);
  }
  throw new Error(`${label} redirected more than ${MAX_REGISTER_REDIRECTS} times (${url})`);
}

/**
 * GOV.UK sends an old address on to the newest file. Each step is followed by hand, because fetch() would check only the first host.
 *
 * @param {string} url - Already checked by pickRegisterCsvUrl().
 * @returns {Promise<{res: Response, url: string}>} The last answer and the address it came from.
 */
export async function fetchRegisterCsv(url, { timeoutMs = 120_000, fetchImpl = fetch } = {}) {
  return fetchGovUkWithRedirects(url, 'text/csv', { timeoutMs, fetchImpl, label: 'register CSV download' });
}

/** With fewer rows it is an error page or a file cut short, in which every employer would be missing. */
const MIN_REGISTER_ROWS = 1000;

/**
 * Writes the register first and what is known about it last, for readCacheMeta().
 *
 * @returns {Promise<{meta: object, csvText: string}>}
 */
export async function refreshCache({
  timeoutMs = 120_000,
  cacheDir = CACHE_DIR,
  csvPath = CACHE_CSV,
  metaPath = CACHE_META,
  maxApiBytes = DEFAULT_MAX_BODY_BYTES,
  maxCsvBytes = MAX_REGISTER_CSV_BYTES,
  fetchImpl = fetch,
} = {}) {
  const { res: apiRes } = await fetchGovUkWithRedirects(
    REGISTER_CONTENT_API,
    'application/json',
    { timeoutMs, fetchImpl, label: 'GOV.UK Content API' },
  );
  if (!apiRes.ok) {
    await cancelBodyQuietly(apiRes);
    throw new Error(`GOV.UK Content API returned HTTP ${apiRes.status} for the sponsor register`);
  }
  const apiJson = JSON.parse((await readResponseTextCapped(apiRes, maxApiBytes)).replace(/^\uFEFF/, ''));
  const source = pickRegisterCsvUrl(apiJson);

  const { res: csvRes, url: csvUrl } = await fetchRegisterCsv(source.url, { timeoutMs, fetchImpl });
  if (!csvRes.ok) {
    await cancelBodyQuietly(csvRes);
    throw new Error(`register CSV download returned HTTP ${csvRes.status} (${csvUrl})`);
  }
  const csvText = await readResponseTextCapped(csvRes, maxCsvBytes);

  const parsed = parseRegister(csvText);
  if (parsed.rowCount < MIN_REGISTER_ROWS) {
    throw new Error(
      `register CSV parsed to only ${parsed.rowCount} row(s) — refusing to cache a truncated register, since every lookup against it would read as "not found". Source: ${csvUrl}`,
    );
  }

  mkdirSync(cacheDir, { recursive: true });
  writeFileAtomic(csvPath, csvText);

  const meta = {
    fetchedAt: new Date().toISOString(),
    sourceUrl: csvUrl,
    // Sent on to another address, the file has another name than the one GOV.UK gave.
    sourceFilename: csvUrl === source.url ? source.filename : decodeURIComponent(new URL(csvUrl).pathname.split('/').pop()) || null,
    publishedAt: source.publishedAt,
    contentApi: REGISTER_CONTENT_API,
    registerPage: REGISTER_PAGE,
    rowCount: parsed.rowCount,
    organisationCount: parsed.organisations.length,
    bytes: Buffer.byteLength(csvText, 'utf-8'),
    columns: parsed.header,
  };
  writeFileAtomic(metaPath, `${JSON.stringify(meta, null, 2)}\n`);

  return { meta, csvText };
}

/**
 * When the download fails, an old register with a warning is better than none.
 *
 * @returns {Promise<{csvText: string, meta: object, stale: boolean, fetched: boolean, warnings: string[]}>}
 */
async function loadRegister() {
  const warnings = [];

  const meta = readCacheMeta();
  if (meta?.corrupt) {
    warnings.push('cached register CSV does not match its staleness marker (interrupted download?) — re-downloading');
  }
  if (isCacheFresh(meta, MAX_AGE_DAYS)) {
    return { csvText: readFileSync(CACHE_CSV, 'utf-8'), meta, stale: false, fetched: false, warnings };
  }

  try {
    const { meta: freshMeta, csvText } = await refreshCache();
    return { csvText, meta: freshMeta, stale: false, fetched: true, warnings };
  } catch (err) {
    if (meta && !meta.corrupt) {
      warnings.push(
        `register download failed (${err.message}) — falling back to the cached snapshot, ${cacheAgeDays(meta)} day(s) old. Verdicts below do not reflect licences granted or revoked since then.`,
      );
      return { csvText: readFileSync(CACHE_CSV, 'utf-8'), meta, stale: true, fetched: false, warnings };
    }
    throw new Error(`could not obtain the sponsor register and no cache exists: ${err.message}`);
  }
}

async function main() {
  const args = process.argv.slice(2);
  // validateFlags() lets `--company ""` pass, and the answer would be "not-found" for no company at all. Asked before it, because it
  // ends the run on --help.
  const company = flagValue(args, '--company');
  if (company?.trim() === '') {
    console.error('Error: --company requires a value');
    process.exitCode = 1;
    return;
  }
  validateFlags(args, KNOWN_FLAGS, USAGE, { valueFlags: ['--company'], requireOperand: true });

  if (company === undefined) {
    console.error('Error: nothing to check — pass --company <name>.\n');
    console.error(USAGE);
    process.exitCode = 1;
    return;
  }

  let register;
  try {
    register = await loadRegister();
  } catch (err) {
    console.error(`Error: ${err.message}`);
    process.exitCode = 1;
    return;
  }

  const parsed = parseRegister(register.csvText);
  const index = buildRegisterIndex(parsed.organisations);
  console.log(JSON.stringify({
    ...lookupSponsor(index, company),
    unconfirmedMeans: 'not-found means UNCONFIRMED, never "does not sponsor" — the register lists licence holders\' legal names and lags new licences',
    register: {
      ...register.meta,
      stale: register.stale,
      fetchedThisRun: register.fetched,
      rowCount: parsed.rowCount,
      organisationCount: parsed.organisations.length,
    },
    warnings: register.warnings,
  }, null, 2));
}

if (isMainModule(import.meta.url)) {
  main().catch((err) => {
    console.error('Fatal:', err.message);
    process.exitCode = 1;
  });
}
