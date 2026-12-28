// @ts-check
// The person's own list of staffing agencies, which do not name the employer. It is not part of templates/aggregator-domains.txt,
// because an agency also hires for itself and those jobs are real. In portals.yml:
//   staffing_agency_filter:
//     mode: flag                                  # flag (default) keeps the job with a note, skip drops it
//     agencies: [Michael Page, Morgan McKinley]   # the whole name: "Apex" does not match "Apex Systems"
//     hosts: [michaelpage.com]                    # the host of the address, or a subdomain

const AGENCY_MODES = Object.freeze(['flag', 'skip']);
const DEFAULT_AGENCY_MODE = 'flag';
/** The note a flagged posting carries in data/pipeline.md. */
export const AGENCY_FLAG_NOTE = 'agency, employer unknown';

const KNOWN_KEYS = ['mode', 'agencies', 'hosts'];

/**
 * @param {unknown} value
 * @returns {string}
 */
export function foldAgencyName(value) {
  return String(value ?? '')
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/**
 * The host in what a person wrote ("michaelpage.com", "https://www.michaelpage.com/uk"), or ''.
 * @param {unknown} value
 * @returns {string}
 */
function normalizeHost(value) {
  let text = String(value ?? '').trim().toLowerCase();
  if (!text) return '';
  if (!/^[a-z][a-z0-9+.-]*:\/\//.test(text)) text = `https://${text}`;
  try {
    const host = new URL(text).hostname.replace(/\.$/, '');
    return /^[a-z0-9.-]+$/.test(host) && host.includes('.') ? host : '';
  } catch {
    return '';
  }
}

/** @param {unknown} v */
const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/**
 * @param {unknown} block - portals.yml `staffing_agency_filter`.
 * @returns {{mode: 'flag'|'skip', agencies: Map<string, string>, hosts: string[]} | null}
 *   null when the block is absent (the filter is off).
 * @throws {Error} when the block is malformed.
 */
export function parseStaffingAgencyFilterConfig(block) {
  if (block === undefined || block === null) return null;
  if (!isPlainObject(block)) {
    throw new Error('staffing_agency_filter must be an object with `agencies` and/or `hosts` (and an optional `mode`)');
  }
  const obj = /** @type {Record<string, unknown>} */ (block);
  const unknown = Object.keys(obj).filter((k) => !KNOWN_KEYS.includes(k));
  if (unknown.length > 0) {
    throw new Error(`staffing_agency_filter has unknown key(s) ${unknown.map((k) => `"${k}"`).join(', ')} (expected ${KNOWN_KEYS.join(', ')})`);
  }

  let mode = DEFAULT_AGENCY_MODE;
  if (obj.mode !== undefined) {
    if (typeof obj.mode !== 'string' || !AGENCY_MODES.includes(obj.mode)) {
      throw new Error(`staffing_agency_filter.mode must be one of ${AGENCY_MODES.join(', ')}, got ${JSON.stringify(obj.mode)}`);
    }
    mode = obj.mode;
  }

  /** @type {Map<string, string>} folded name -> the name as written */
  const agencies = new Map();
  if (obj.agencies !== undefined) {
    if (!Array.isArray(obj.agencies)) throw new Error('staffing_agency_filter.agencies must be a list of company names');
    for (const entry of obj.agencies) {
      if (typeof entry !== 'string' || !foldAgencyName(entry)) {
        throw new Error(`staffing_agency_filter.agencies has an entry that is not a company name: ${JSON.stringify(entry)}`);
      }
      agencies.set(foldAgencyName(entry), entry.trim());
    }
  }

  /** @type {string[]} */
  const hosts = [];
  if (obj.hosts !== undefined) {
    if (!Array.isArray(obj.hosts)) throw new Error('staffing_agency_filter.hosts must be a list of hostnames');
    for (const entry of obj.hosts) {
      const host = normalizeHost(entry);
      if (!host) throw new Error(`staffing_agency_filter.hosts has an entry that is not a hostname: ${JSON.stringify(entry)}`);
      if (!hosts.includes(host)) hosts.push(host);
    }
  }

  if (agencies.size === 0 && hosts.length === 0) {
    throw new Error('staffing_agency_filter needs a non-empty `agencies` or `hosts` list: with neither it would switch on and match nothing');
  }
  return { mode: /** @type {'flag'|'skip'} */ (mode), agencies, hosts };
}

/** @typedef {{mode: 'flag'|'skip', by: 'agency'|'host', value: string}} AgencyHit */

/**
 * A function that gives the hit for a job of a listed agency, or null.
 *
 * @param {unknown} block - portals.yml `staffing_agency_filter`.
 * @returns {((job: {company?: unknown, url?: unknown}) => AgencyHit | null) & {mode: 'flag'|'skip'|null}}
 * @throws {Error} when the block is malformed.
 */
export function buildStaffingAgencyFilter(block) {
  const cfg = parseStaffingAgencyFilterConfig(block);
  if (!cfg) return Object.assign(() => null, { mode: null });
  const { mode, agencies, hosts } = cfg;
  const check = (/** @type {{company?: unknown, url?: unknown}} */ job) => {
    const name = agencies.get(foldAgencyName(job?.company));
    if (name !== undefined) return { mode, by: /** @type {const} */ ('agency'), value: name };
    if (hosts.length > 0 && typeof job?.url === 'string') {
      let host = '';
      try { host = new URL(job.url).hostname.toLowerCase().replace(/\.$/, ''); } catch { /* not a URL: no host match */ }
      const hit = host && hosts.find((h) => host === h || host.endsWith(`.${h}`));
      if (hit) return { mode, by: /** @type {const} */ ('host'), value: hit };
    }
    return null;
  };
  return Object.assign(check, { mode });
}
