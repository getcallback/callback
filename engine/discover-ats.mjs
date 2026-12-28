#!/usr/bin/env node
/**
 * Finds the job board of each company in a list, by asking the public job APIs that engine/providers/
 * reads. A company is found when its board exists and lists at least one job; the others are reported.
 * Without --write nothing is written: the new entries are only shown.
 *
 * Run: node engine/discover-ats.mjs --in companies.yml            (preview, writes nothing)
 *      node engine/discover-ats.mjs --in companies.yml --write    (adds them to portals.yml)
 *      node engine/discover-ats.mjs Stripe Ramp Mollie            (bare names)
 *      node engine/discover-ats.mjs --in companies.yml --vendors gh,ashby
 *
 * It asks live services. CALLBACK_PORTALS points it at another portals file for a test.
 */

import { readFileSync, existsSync, writeFileSync, rmSync } from 'fs';
import { randomUUID } from 'crypto';
import { join, resolve } from 'path';
import { loadYaml } from './lib/yaml-document.mjs';
import { renameSyncWithRetry } from './tracker-utils.mjs';
import { withPipelineLock } from './pipeline-lock.mjs';

import { makeHttpCtx, isRefusedRedirectError } from './providers/_http.mjs';
import greenhouse from './providers/greenhouse.mjs';
import ashby from './providers/ashby.mjs';
import lever from './providers/lever.mjs';
import workday from './providers/workday.mjs';
import workable from './providers/workable.mjs';
import recruitee from './providers/recruitee.mjs';
import breezy from './providers/breezy.mjs';
import joinProvider from './providers/join.mjs';
import { isMainModule } from './lib/is-main-module.mjs';
import { getCallbackRoot } from './path-resolver.mjs';
import { isSmallBoard, smallBoardDetail } from './lib/small-board.mjs';
import { findBlacklistEntry, loadBlacklist } from './scan.mjs';
import { BOARD_URL_BUILDERS, SLUG_RE } from './lib/ats-board-url.mjs';
import { asciiFold } from './lib/ascii-fold.mjs';

const DATA_ROOT = getCallbackRoot();
const PORTALS_PATH = process.env.CALLBACK_PORTALS || join(DATA_ROOT, 'portals.yml');
const BLACKLIST_PATH = process.env.CALLBACK_BLACKLIST || join(DATA_ROOT, 'data', 'blacklist.md');

// Low, because Ashby's provider holds a connection for about 30 seconds for each board.
const DEFAULT_CONCURRENCY = 8;

// buildUrl gives the address that the provider's detect() knows, so a board found here is one that
// scan.mjs can read. `host` is the host that address must have; a vendor with the company in the
// subdomain has `hostFor(slug)` instead, in lowercase, because its provider accepts nothing else.
// Slugs are not lowercased everywhere: Ashby's boards are case-sensitive.
// Workday is missing: it needs tenant, instance and site, and a name does not give the site.
const lower = (s) => String(s).toLowerCase();
const B = BOARD_URL_BUILDERS;

const VENDORS = {
  gh:    { id: 'greenhouse', provider: greenhouse, host: 'job-boards.greenhouse.io', buildUrl: B.greenhouse, api: (s) => `https://boards-api.greenhouse.io/v1/boards/${s}/jobs` },
  ashby: { id: 'ashby',      provider: ashby,      host: 'jobs.ashbyhq.com',        buildUrl: B.ashby },
  lever: { id: 'lever',      provider: lever,      host: 'jobs.lever.co',           buildUrl: B.lever },

  // Asked only after the three above found nothing.
  workable:        { id: 'workable',        provider: workable,        host: 'apply.workable.com',          buildUrl: B.workable },
  join:            { id: 'join',            provider: joinProvider,            host: 'join.com',                    buildUrl: B.join },
  recruitee:       { id: 'recruitee',       provider: recruitee,       hostFor: (s) => `${lower(s)}.recruitee.com`,  buildUrl: B.recruitee },
  breezy:          { id: 'breezy',          provider: breezy,          hostFor: (s) => `${lower(s)}.breezy.hr`,      buildUrl: B.breezy },
};
// The first match wins, so the three vendors that match most often stand first and most companies cost
// one to three requests.
const VENDOR_ORDER = ['gh', 'ashby', 'lever', 'workable', 'recruitee', 'breezy', 'join'];

// Workday's instances, most common first, for a hint that names tenant and site only.
const WORKDAY_INSTANCES = ['wd1', 'wd2', 'wd3', 'wd5', 'wd10', 'wd12', 'wd101', 'wd103'];

const USAGE = `Usage:
  node engine/discover-ats.mjs --in companies.yml            # PREVIEW — resolve + print entries, write nothing
  node engine/discover-ats.mjs --in companies.yml --write    # opt in: append resolved entries to portals.yml
  node engine/discover-ats.mjs Stripe Ramp Mollie            # company names as positional args
  node engine/discover-ats.mjs --in companies.yml --vendors gh,ashby,lever  # restrict probes
  node engine/discover-ats.mjs --in companies.yml --vendors workday         # Workday only
  node engine/discover-ats.mjs --help                        # print this usage block

portals.yml is a user-layer file: this command NEVER writes it unless you pass
--write. The default previews the entries it would add (see pendingEntries).

Vendors: gh, ashby, lever, workable, recruitee, breezy, join (all resolve from a name/slug) and workday
(resolves from a coordinate hint — a name alone cannot locate a Workday site).
Default: all of them, probed in that order, first match wins.

Input YAML shape:
  companies:
    - name: Adyen
    - name: Monzo
      slug: monzo-bank      # optional explicit slug (needed for camelCase Ashby boards)
    - name: Mollie
      website: mollie.com   # optional; surfaced for unresolved companies
    # Workday — give a full careers URL ...
    - name: Nvidia
      workday: https://nvidia.wd5.myworkdayjobs.com/NVIDIAExternalCareerSite
    # ... or the coordinates (instance auto-probed if omitted):
    - name: Salesforce
      workday: { tenant: salesforce, site: External_Career_Site }`;

/**
 * Lowercase, so an Ashby board like DeepL needs an explicit `slug` in the input. Without its accents: "Zoé"
 * is zoe, and never zo, which can be another company.
 * @param {string} name
 * @returns {string}
 */
export function deriveSlug(name) {
  return asciiFold(name).replace(/ /g, '-');
}

/**
 * The companies from the input file and the command line. The first entry of a name wins, the file before
 * the command line. Broken YAML gives a warning and does not throw.
 * @param {string} rawYaml   Contents of the --in file, or '' when none given.
 * @param {string[]} [cliNames]  Bare positional company names.
 * @returns {{companies: {name:string, slug?:string, website?:string, workday?:string|object}[], warnings: string[]}}
 */
export function parseCompanyInput(rawYaml, cliNames = []) {
  const warnings = [];
  /** @type {Map<string, {name:string, slug?:string, website?:string, workday?:string|object}>} */
  const byName = new Map();

  const add = (raw, origin) => {
    if (!raw || typeof raw !== 'object') {
      if (raw !== undefined && raw !== null) warnings.push(`${origin}: dropped non-object entry`);
      return;
    }
    const name = typeof raw.name === 'string' ? raw.name.trim() : '';
    if (!name) {
      warnings.push(`${origin}: dropped entry with missing/empty name`);
      return;
    }
    const key = name.toLowerCase();
    if (byName.has(key)) return;
    /** @type {{name:string, slug?:string, website?:string, workday?:string|object}} */
    const entry = { name };
    if (typeof raw.slug === 'string' && raw.slug.trim()) entry.slug = raw.slug.trim();
    if (typeof raw.website === 'string' && raw.website.trim()) entry.website = raw.website.trim();
    // A careers URL or {tenant, site, instance?}, checked by parseWorkdayHint. Another type gives a warning.
    if (typeof raw.workday === 'string' && raw.workday.trim()) entry.workday = raw.workday.trim();
    else if (raw.workday && typeof raw.workday === 'object' && !Array.isArray(raw.workday)) entry.workday = raw.workday;
    else if (raw.workday !== undefined && raw.workday !== null && raw.workday !== '') {
      warnings.push(`${origin}: ignored "workday" hint for "${name}" — expected a URL string or {tenant, site} object`);
    }
    byName.set(key, entry);
  };

  if (rawYaml && rawYaml.trim()) {
    let doc;
    try {
      doc = loadYaml(rawYaml);
    } catch (err) {
      warnings.push(`input: malformed YAML — ${err.message}`);
      doc = null;
    }
    const list = Array.isArray(doc?.companies) ? doc.companies
      : (Array.isArray(doc) ? doc : null);
    if (doc && !list) {
      warnings.push('input: expected a top-level `companies:` list (or a bare YAML list)');
    }
    for (const item of list || []) {
      // A bare `- Adyen` is fine too.
      add(typeof item === 'string' ? { name: item } : item, 'input');
    }
  }

  for (const raw of cliNames) {
    if (typeof raw === 'string' && raw.trim()) add({ name: raw.trim() }, 'args');
  }

  return { companies: [...byName.values()], warnings };
}

/**
 * The addresses to try for one company: its name with dashes between the words, and as one word. SLUG_RE is
 * checked before a slug goes into any address, so an input cannot choose the host. `skipped` lists vendors
 * that failed this, `unsupported` those whose provider does not accept the shape of the slug.
 * @param {{name:string, slug?:string}} company
 * @param {string[]} [vendors]  Subset of VENDOR_ORDER.
 * @returns {{candidates: {vendor:string, slug:string, careers_url:string}[], skipped: string[], unsupported: string[]}}
 */
export function buildCandidateUrls(company, vendors = VENDOR_ORDER) {
  const dashed = deriveSlug(company.name);
  const slugs = company.slug ? [company.slug] : [...new Set([dashed, dashed.replace(/-/g, '')])];
  const candidates = [];
  const skipped = [];
  const unsupported = [];
  for (const [vendor, slug] of vendors.flatMap((one) => slugs.map((form) => [one, form]))) {
    const cfg = VENDORS[vendor];
    if (!cfg) continue;
    if (!SLUG_RE.test(slug)) {
      skipped.push(vendor);
      continue;
    }
    const careers_url = cfg.buildUrl(slug);
    // A second guard: the host must be exactly the one we meant, whatever buildUrl does later.
    let host;
    try { host = new URL(careers_url).hostname; } catch { host = null; }
    const expected = cfg.hostFor ? cfg.hostFor(slug) : cfg.host;
    if (host !== expected) {
      skipped.push(vendor);
      continue;
    }
    // The provider knows which slugs it accepts. `foo.bar.breezy.hr` passes the check of the host but cannot
    // exist: asked anyway, it fails like a broken network and the person is told to run again for nothing.
    // detect() only reads the address, it asks no server.
    if (!cfg.provider.detect({ name: company.name, careers_url })) {
      unsupported.push(vendor);
      continue;
    }
    candidates.push({ vendor, slug, careers_url });
  }
  return { candidates, skipped: [...new Set(skipped)], unsupported: [...new Set(unsupported)] };
}

// Workday's site names hold letters, digits, `_` and `-`; an instance is wdNN.
const WORKDAY_SEGMENT_RE = /^[A-Za-z0-9_-]+$/;

/**
 * Tenant, instance and site of a Workday board, from `workday: {tenant, site, instance?}` or from an
 * address in `workday`, `careers_url` or `website`:
 *   https://<tenant>.<instance>.myworkdayjobs.com[/<locale>]/<site>[/...]
 *   https://<tenant>.<instance>.myworkdayjobs.com/wday/cxs/<tenant>/<site>[/jobs]
 * Null when there is none. Without an instance the caller tries WORKDAY_INSTANCES.
 * @param {{name?:string, workday?:string|object, careers_url?:string, website?:string}} company
 * @returns {{tenant:string, instance:string|null, site:string}|null}
 */
export function parseWorkdayHint(company) {
  if (!company || typeof company !== 'object') return null;
  const clean = (v) => (typeof v === 'string' && WORKDAY_SEGMENT_RE.test(v) ? v : null);

  if (company.workday && typeof company.workday === 'object' && !Array.isArray(company.workday)) {
    const tenant = clean(company.workday.tenant);
    const site = clean(company.workday.site);
    const instance = clean(company.workday.instance);
    if (tenant && site) return { tenant, instance: instance || null, site };
  }

  const urlCandidates = [company.workday, company.careers_url, company.website]
    .filter((v) => typeof v === 'string');
  for (const raw of urlCandidates) {
    let u;
    try {
      u = new URL(raw.trim());
    } catch {
      continue;
    }
    if ((u.protocol !== 'https:' && u.protocol !== 'http:') || u.username || u.password) continue;
    const host = u.hostname.replace(/\.$/, '').toLowerCase();
    const hostMatch = host.match(/^([\w-]+)\.(wd[\w-]*)\.myworkdayjobs\.com$/);
    if (!hostMatch) continue;
    const [, tenant, instance] = hostMatch;
    const cxs = u.pathname.match(/^\/wday\/cxs\/[\w-]+\/([^/?#]+)(?:\/jobs)?(?:\/|$)/);
    const m = cxs || u.pathname.match(/^\/(?:[a-z]{2}-[A-Z]{2}\/)?([^/?#]+)/);
    if (!m) continue;
    const site = m[1];
    if (clean(tenant) && clean(instance) && clean(site)) {
      return { tenant, instance, site };
    }
  }
  return null;
}

/**
 * The addresses to try: one when the instance is known, else one for each of WORKDAY_INSTANCES.
 * @param {{tenant:string, instance:string|null, site:string}} coords
 * @returns {{careers_url:string, instance:string}[]}
 */
export function buildWorkdayCandidates(coords) {
  const instances = coords.instance ? [coords.instance] : WORKDAY_INSTANCES;
  return instances.map((instance) => ({
    instance,
    careers_url: `https://${coords.tenant}.${instance}.myworkdayjobs.com/${coords.site}`,
  }));
}

const YAML_LITERAL_RE = /^(?:true|false|yes|no|on|off|null|~|\.inf|[+-]\.inf|\.nan|[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?|0x[0-9a-f]+|0o[0-7]+)$/i;

/**
 * Quotes a value when YAML could read it as something else: a second key, another line, a boolean or a number.
 * @param {string} value
 * @returns {string}
 */
export function yamlScalar(value) {
  const s = String(value ?? '');
  const needsQuote = s === ''
    || /^[\s]|[\s]$/.test(s)
    || /[\x00-\x1f\x7f-\x9f]/.test(s)
    || /[:#"'{}\[\],&*!|>%@`]/.test(s)
    || /^[-?]/.test(s)
    || YAML_LITERAL_RE.test(s);
  if (!needsQuote) return s;
  const escaped = s
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\n/g, '\\n')
    .replace(/\r/g, '\\r')
    .replace(/\t/g, '\\t')
    .replace(/[\x00-\x1f\x7f-\x9f]/g, (ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`);
  return `"${escaped}"`;
}

function yamlSafeInlineValue(value) {
  const s = String(value ?? '');
  // Clean addresses stay without quotes.
  if (!s || /[\s#"'{}\[\]\x00-\x1f\x7f-\x9f]/.test(s) || /^[-?:,*!&|>%@`]/.test(s)) {
    return yamlScalar(s);
  }
  return s;
}

/**
 * One found board as an entry for portals.yml, with a line break first. Only Greenhouse gets `api:`, as in
 * the shipped file. Workday gets an explicit `provider:`.
 * @param {{name:string, careers_url:string, api?:string, provider?:string, notes?:string}} match
 * @returns {string}
 */
export function renderPortalEntry(match) {
  const lines = [`  - name: ${yamlScalar(match.name)}`];
  lines.push(`    careers_url: ${yamlSafeInlineValue(match.careers_url)}`);
  if (match.api) lines.push(`    api: ${yamlSafeInlineValue(match.api)}`);
  if (match.provider) lines.push(`    provider: ${yamlSafeInlineValue(match.provider)}`);
  lines.push(`    enabled: true`);
  if (match.notes) lines.push(`    notes: ${yamlScalar(match.notes)}`);
  // A comment and not a key: the person sees it next to the entry, and the file reads the same.
  if (match.smallBoard) lines.push(`    # verify: ${smallBoardDetail(match.jobCount)}`);
  return '\n' + lines.join('\n') + '\n';
}

/**
 * Marks boards with few jobs, as advice only.
 * @param {any[]} resolved
 * @returns {any[]} the same array, entries mutated in place
 */
export function flagSmallBoards(resolved) {
  for (const r of resolved) {
    if (isSmallBoard(r.jobCount)) r.smallBoard = true;
  }
  return resolved;
}

function normalizeUrl(u) {
  return String(u || '').trim().toLowerCase().replace(/\/+$/, '');
}

/**
 * Splits the found boards into new ones and ones that portals.yml or an earlier match has, by name or by address.
 * @param {{name:string, careers_url:string, api?:string}[]} matches
 * @param {any[]} existingEntries  Parsed portals.yml tracked_companies (or []).
 * @returns {{fresh: any[], duplicates: any[]}}
 */
export function dedupeAgainstPortals(matches, existingEntries) {
  const names = new Set();
  const urls = new Set();
  for (const e of Array.isArray(existingEntries) ? existingEntries : []) {
    if (!e || typeof e !== 'object') continue;
    if (typeof e.name === 'string') names.add(e.name.trim().toLowerCase());
    if (e.careers_url) urls.add(normalizeUrl(e.careers_url));
    if (e.api) urls.add(normalizeUrl(e.api));
  }
  const fresh = [];
  const duplicates = [];
  for (const m of matches) {
    const nameKey = String(m.name || '').trim().toLowerCase();
    const urlKey = normalizeUrl(m.careers_url);
    const apiKey = m.api ? normalizeUrl(m.api) : null;
    const dup = names.has(nameKey) || urls.has(urlKey) || (apiKey && urls.has(apiKey));
    if (dup) {
      duplicates.push(m);
    } else {
      fresh.push(m);
      names.add(nameKey);
      urls.add(urlKey);
      if (apiKey) urls.add(apiKey);
    }
  }
  return { fresh, duplicates };
}

/**
 * Puts the entries into the tracked_companies block and leaves every other byte as it is.
 * @param {string} fileText   Current portals.yml contents.
 * @param {string[]} snippets  Output of renderPortalEntry(), one per entry.
 * @returns {string}
 */
export function insertIntoTrackedCompanies(fileText, snippets) {
  if (!snippets.length) return fileText;
  // The entries end lines with "\n", so a CRLF file is changed as LF and gets its CRLF back. A file that
  // mixes the two stays as it is.
  if (/\r\n/.test(fileText) && !/(?<!\r)\n/.test(fileText)) {
    return insertIntoTrackedCompanies(fileText.replace(/\r\n/g, '\n'), snippets).replace(/\n/g, '\r\n');
  }
  let block = snippets.join('');

  // People also write a comment after the key, or an empty list (`tracked_companies: []`). Missing those
  // would add a second key, which no YAML parser accepts.
  const header = fileText.match(/^tracked_companies:[ \t]*(?:\[[ \t]*\][ \t]*)?(?:#[^\n]*)?$/m);
  if (!header) {
    // No block yet, so it goes to the end of the file.
    const sep = fileText.endsWith('\n') ? '\n' : '\n\n';
    return `${fileText}${sep}tracked_companies:${block}`;
  }

  // An empty list becomes a block; its comment stays.
  const headerText = header[0].replace(/^(tracked_companies:)[ \t]*\[[ \t]*\]/, '$1');
  const headerEnd = header.index + header[0].length; // the line break after the key
  const rest = fileText.slice(headerEnd);
  // The block ends at the next key that starts a line. An entry can also start a line (`- name:` without
  // indentation), so a "-" never ends it.
  const boundary = rest.match(/\n(?!-(?:[ \t]|\r?\n|$))[^\s#][^\n]*:/);
  const blockEnd = boundary ? headerEnd + boundary.index : fileText.length;

  // Entries at two different indentations are no valid YAML, so ours follow the ones already there.
  const firstItem = fileText.slice(headerEnd, blockEnd).match(/\n([ ]*)-[ \t]/);
  if (firstItem && firstItem[1].length !== 2) {
    const shift = firstItem[1].length - 2;
    block = block.replace(/^( *)(\S)/gm, (_m, spaces, ch) => (
      shift > 0 ? `${' '.repeat(shift)}${spaces}${ch}` : `${spaces.slice(Math.min(-shift, spaces.length))}${ch}`
    ));
  }

  let before = fileText.slice(0, header.index) + headerText + fileText.slice(headerEnd, blockEnd);
  const after = fileText.slice(blockEnd);
  // Our entries begin with a line break, so empty lines at the end of the block go.
  const bodyStart = header.index + headerText.length;
  before = before.replace(/\n[ \t]*(?=\n*$)/g, (m2, off) => (off >= bodyStart ? '\n' : m2));

  return before + block + after;
}

/**
 * Whether the changed text still parses and has the expected number of entries. The change above works on
 * lines and not on YAML, so it is checked before the person's file is replaced.
 * @param {string} text
 * @param {number} expectedCount
 * @returns {boolean}
 */
export function splicedCorrectly(text, expectedCount) {
  try {
    const doc = loadYaml(text);
    return Array.isArray(doc?.tracked_companies) && doc.tracked_companies.length === expectedCount;
  } catch {
    return false;
  }
}

/** @returns {Promise<{status:'match'|'empty'|'error', jobCount:number, error?:string}>} */
async function probeVendor(company, candidate, ctx) {
  const cfg = VENDORS[candidate.vendor];
  const entry = { name: company.name, careers_url: candidate.careers_url };
  if (!cfg || !cfg.provider.detect(entry)) {
    return { status: 'error', jobCount: 0, error: 'no API URL derivable' };
  }
  try {
    const jobs = await cfg.provider.fetch(entry, ctx);
    const jobCount = Array.isArray(jobs) ? jobs.length : 0;
    return { status: jobCount > 0 ? 'match' : 'empty', jobCount };
  } catch (err) {
    /** @type {any} */
    const out = { status: 'error', jobCount: 0, error: err?.message || String(err) };
    // The caller tells "not there" (404) from "try again" (5xx) by this number.
    if (Number.isInteger(err?.status)) out.httpStatus = err.status;
    // A refused redirect has no status, only "fetch failed"; what the vendor answered is in err.cause. Some
    // vendors answer for an unknown company with a redirect to their own site.
    if (isRefusedRedirectError(err)) {
      out.refusedRedirect = true;
      out.error = `${out.error} (${err.cause.message})`;
    }
    return out;
  }
}

/**
 * Whether the failure proves that there is no board. Only 404 and 410 do. After a 5xx, a timeout or a
 * refused redirect the question is still open.
 * @param {{httpStatus?: number}} probeError
 * @returns {boolean}
 */
function isDefinitiveAbsence(probeError) {
  return probeError?.httpStatus === 404 || probeError?.httpStatus === 410;
}

/**
 * Asks each possible Workday host for one page of jobs. The first with a job wins.
 * @returns {Promise<{resolved:any}|{status:'empty'|'error', tried:string[], careers_url?:string, detail?:string}>}
 */
export async function resolveWorkday(company, coords, ctx) {
  const candidates = buildWorkdayCandidates(coords);
  const probeCtx = { ...ctx, maxPages: 1 };
  const tried = [];
  let emptyUrl = null;
  let lastError;
  let lastRefusedRedirect = false;

  for (const candidate of candidates) {
    tried.push(candidate.careers_url);
    const entry = { name: company.name, careers_url: candidate.careers_url };
    if (!workday.detect(entry)) { lastError = 'no CXS endpoint derivable'; continue; }
    try {
      const jobs = await workday.fetch(entry, probeCtx);
      const jobCount = Array.isArray(jobs) ? jobs.length : 0;
      if (jobCount > 0) {
        return {
          resolved: {
            name: company.name,
            vendor: 'workday',
            provider: 'workday',
            slug: coords.tenant,
            careers_url: candidate.careers_url,
            jobCount,
          },
        };
      }
      // The first host that answered without jobs, so the report names an address that was really asked.
      if (!emptyUrl) emptyUrl = candidate.careers_url;
    } catch (err) {
      lastError = err?.message || String(err);
      // As in probeVendor: the cause says that the host redirects.
      if (isRefusedRedirectError(err)) {
        lastError = `${lastError} (${err.cause.message})`;
        lastRefusedRedirect = true;
      } else {
        lastRefusedRedirect = false;
      }
    }
  }
  return emptyUrl
    ? { status: 'empty', tried, careers_url: emptyUrl }
    : { status: 'error', tried, detail: lastError, refusedRedirect: lastRefusedRedirect };
}

/** Asks the vendors in order, then Workday when there is a hint. The first board with a job wins. */
export async function resolveCompany(company, { vendors = VENDOR_ORDER, ctx, includeWorkday = true } = {}) {
  const { candidates, skipped, unsupported } = buildCandidateUrls(company, vendors);
  const triedVendors = [];
  const emptyBoards = [];
  const errors = [];
  // Asking again cannot change the answer: a 404 or 410 says that the board is not there, a refused
  // redirect says "not this slug". The second does not prove that there is no board, so it gets its own message.
  const isSettled = (e) => isDefinitiveAbsence(e) || e.refusedRedirect === true;

  for (const candidate of candidates) {
    // A vendor that did not answer for one form of the name is not asked for the other.
    if (errors.some((e) => e.vendor === candidate.vendor && !isSettled(e))) continue;
    if (!triedVendors.includes(candidate.vendor)) triedVendors.push(candidate.vendor);
    const result = await probeVendor(company, candidate, ctx);
    if (result.status === 'match') {
      const cfg = VENDORS[candidate.vendor];
      /** @type {any} */
      const resolved = {
        name: company.name,
        vendor: cfg.id,
        slug: candidate.slug,
        careers_url: candidate.careers_url,
        jobCount: result.jobCount,
      };
      if (cfg.api) resolved.api = cfg.api(candidate.slug);
      return { resolved };
    }
    if (result.status === 'empty') {
      emptyBoards.push({ vendor: candidate.vendor, careers_url: candidate.careers_url });
    } else {
      /** @type {any} */
      const entry = { vendor: candidate.vendor, error: result.error };
      if (Number.isInteger(result.httpStatus)) entry.httpStatus = result.httpStatus;
      if (result.refusedRedirect) entry.refusedRedirect = true;
      if (isDefinitiveAbsence(result)) entry.definitive = true;
      errors.push(entry);
    }
  }

  // A name alone cannot find a Workday site.
  const coords = includeWorkday ? parseWorkdayHint(company) : null;
  if (coords) {
    triedVendors.push('workday');
    const wd = await resolveWorkday(company, coords, ctx);
    if (wd.resolved) return { resolved: wd.resolved };
    if (wd.status === 'empty') {
      // The host that really answered, not always wd1.
      emptyBoards.push({ vendor: 'workday', careers_url: wd.careers_url });
    } else if (wd.detail) {
      /** @type {any} */
      const wdEntry = { vendor: 'workday', error: wd.detail };
      // Only so that errors[] describes this failure like any other.
      if (wd.refusedRedirect) wdEntry.refusedRedirect = true;
      errors.push(wdEntry);
    }
  }

  // A hint that could not be read: the message says to correct it, not to add one.
  const workdayHintProvided = includeWorkday
    && (typeof company.workday === 'string' ? !!company.workday.trim()
      : (company.workday && typeof company.workday === 'object'));
  const reason = emptyBoards.length
    ? 'board(s) found but currently list 0 jobs — re-run later or force-add manually'
    // One failure that can pass leaves the question open, so say "unknown" and not "no board".
    : (errors.length && !coords && !errors.every(isSettled))
      ? 'probe error(s) occurred — board status unknown, see errors[] and re-run'
      // A redirect: the slug is the thing to correct.
      : (errors.length && !coords && errors.some((e) => e.refusedRedirect))
        ? 'vendor(s) redirected off-tenant ('
          + [...new Set(errors.filter((e) => e.refusedRedirect).map((e) => e.vendor))].join(', ')
          + ') — the slug is wrong, or no board exists under it. The same probe '
          + 'will redirect again, so set an explicit `slug` and re-run.'
        : (workdayHintProvided && !coords)
          ? 'Workday hint given but rejected (invalid/missing tenant or site) — check the `workday` field and re-run'
          : coords
            ? 'Workday coordinates given but no live board with open jobs found at the probed host(s).'
            // Nothing was asked, so do not say that no board was found.
            : (!candidates.length && unsupported.length)
              ? `slug "${company.slug || deriveSlug(company.name)}" is not a valid board slug for any probed vendor `
                + `(${unsupported.join(', ')}) — nothing was probed; fix the \`slug\` field and re-run.`
              : 'no supported ATS board found. If this company uses Workday, add a hint — '
                + 'a full careers URL (workday: https://<tenant>.wd<N>.myworkdayjobs.com/<site>) or '
                + 'workday: {tenant, site} — and re-run; discover-ats will confirm and add it.';

  /** @type {any} */
  const unresolved = { name: company.name, triedVendors, reason };
  if (skipped.length) unresolved.skippedUnsafeSlug = skipped;
  // Kept apart, so it does not read as a failed request.
  if (unsupported.length) unresolved.unsupportedSlugShape = unsupported;
  if (emptyBoards.length) unresolved.emptyBoards = emptyBoards;
  if (errors.length) unresolved.errors = errors;
  if (company.website) unresolved.website = company.website;
  return { unresolved };
}

/**
 * Takes out the companies on the person's do-not-apply list, by the rule of scan.mjs, which would drop
 * their jobs anyway. Before the search this checks the name, `website` and a Workday address; after it,
 * `urlsOf` gives the address of the board that was found.
 * @returns {{allowed:any[], blacklisted:{name:string, entry:string, reason:string}[]}}
 */
export function partitionBlacklisted(companies, blacklist, urlsOf = (c) => [typeof c.workday === 'string' ? c.workday : null, c.website]) {
  const allowed = [];
  const blacklisted = [];
  for (const c of companies) {
    const urls = urlsOf(c).filter(Boolean).map(asBlacklistUrl);
    let hit = null;
    for (const url of urls.length ? urls : ['']) {
      hit = findBlacklistEntry(blacklist, c.name, url);
      if (hit) break;
    }
    if (hit) blacklisted.push({ name: c.name, entry: hit.company, reason: hit.reason });
    else allowed.push(c);
  }
  return { allowed, blacklisted };
}

/** Input may be a bare `mollie.com`, which `new URL()` rejects, so it gets a scheme here. */
function asBlacklistUrl(value) {
  const v = String(value).trim();
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(v) ? v : `https://${v}`;
}

async function parallelEach(items, limit, fn) {
  let i = 0;
  async function worker() {
    while (i < items.length) {
      const idx = i++;
      await fn(items[idx], idx);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => worker()));
}

/** @returns {Promise<{resolved:any[], unresolved:any[]}>} */
async function runDiscovery(companies, { vendors = VENDOR_ORDER, ctx, concurrency = DEFAULT_CONCURRENCY, includeWorkday = true } = {}) {
  const results = new Array(companies.length);
  const httpCtx = ctx || makeHttpCtx();
  await parallelEach(companies, concurrency, async (company, idx) => {
    results[idx] = await resolveCompany(company, { vendors, ctx: httpCtx, includeWorkday });
  });
  const resolved = [];
  const unresolved = [];
  for (const r of results) {
    if (r?.resolved) resolved.push(r.resolved);
    else if (r?.unresolved) unresolved.push(r.unresolved);
  }
  return { resolved, unresolved };
}

const KNOWN_FLAGS = ['--in', '--vendors', '--write', '--help', '-h'];
const VALUE_FLAGS = ['--in', '--vendors'];

function parseArgs(argv) {
  const args = argv.slice(2);

  if (args.includes('--help') || args.includes('-h')) {
    console.log(USAGE);
    process.exit(0);
  }

  const consumedValueIndices = new Set();
  args.forEach((a, idx) => {
    if (VALUE_FLAGS.includes(a) && args[idx + 1] !== undefined && !args[idx + 1].startsWith('--')) {
      consumedValueIndices.add(idx + 1);
    }
  });

  const unknownFlags = args.filter((a, idx) =>
    a.startsWith('-') && !consumedValueIndices.has(idx) && !KNOWN_FLAGS.includes(a.split('=')[0]));
  if (unknownFlags.length) {
    console.error(`Error: unrecognized flag(s): ${unknownFlags.join(', ')}. Valid flags: ${KNOWN_FLAGS.join(', ')}`);
    process.exit(1);
  }

  const valueOf = (flag) => {
    const idx = args.indexOf(flag);
    if (idx !== -1 && args[idx + 1] && !args[idx + 1].startsWith('--')) return args[idx + 1];
    const kv = args.find((a) => a.startsWith(flag + '='));
    return kv ? kv.split('=').slice(1).join('=') : null;
  };

  // `workday` is a switch: it runs only for a company with a hint, so a run can be for Workday alone.
  const vendorsArg = valueOf('--vendors');
  const requested = vendorsArg
    ? vendorsArg.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean)
    : [...VENDOR_ORDER, 'workday'];
  const validVendors = new Set([...VENDOR_ORDER, 'workday']);
  const unknownVendors = requested.filter((v) => !validVendors.has(v));
  if (unknownVendors.length) {
    console.error(`Error: unknown vendor(s): ${unknownVendors.join(', ')}. Valid: ${[...validVendors].join(', ')}`);
    process.exit(1);
  }
  const vendors = requested.filter((v) => VENDORS[v]);
  const includeWorkday = requested.includes('workday');

  // What is no flag and no value of a flag is a company's name.
  const names = args.filter((a, idx) => !a.startsWith('-') && !consumedValueIndices.has(idx));

  return {
    inPath: valueOf('--in'),
    vendors,
    includeWorkday,
    write: args.includes('--write'),
    names,
  };
}

async function main() {
  const opts = parseArgs(process.argv);

  let rawYaml = '';
  if (opts.inPath) {
    const path = resolve(process.cwd(), opts.inPath);
    if (!existsSync(path)) {
      console.error(`Error: input file not found: ${opts.inPath}`);
      process.exit(1);
    }
    rawYaml = readFileSync(path, 'utf-8');
  }

  const { companies, warnings } = parseCompanyInput(rawYaml, opts.names);

  if (companies.length === 0) {
    // The same shape as a full run, so a reader finds every field.
    const out = {
      metadata: {
        resolved: 0, unresolved: 0, duplicatesSkipped: 0, blacklistedSkipped: 0, fresh: 0, freshWritten: 0,
        written: false, previewOnly: true, portalsPath: PORTALS_PATH, warnings,
      },
      resolved: [], unresolved: [], blacklisted: [],
    };
    console.log(JSON.stringify(out, null, 2));
    process.exit(0);
  }

  const blacklist = loadBlacklist(BLACKLIST_PATH);
  const pre = partitionBlacklisted(companies, blacklist);
  const discovered = await runDiscovery(pre.allowed, { vendors: opts.vendors, includeWorkday: opts.includeWorkday });
  const unresolved = discovered.unresolved;
  // A blacklist entry can name the host of the board that was found, while the company's name differs.
  const post = partitionBlacklisted(discovered.resolved, blacklist, (r) => [r.careers_url]);
  const resolved = post.allowed;
  const blacklisted = [...pre.blacklisted, ...post.blacklisted];
  flagSmallBoards(resolved);

  // Locked from the comparison to the replacement, so two runs with --write do not overwrite each other.
  const updatePortals = () => {
    let existingEntries = [];
    if (existsSync(PORTALS_PATH)) {
      try {
        const parsed = loadYaml(readFileSync(PORTALS_PATH, 'utf-8'));
        existingEntries = Array.isArray(parsed?.tracked_companies) ? parsed.tracked_companies : [];
      } catch (err) {
        warnings.push(`portals.yml: could not parse for dedupe — ${err.message}`);
      }
    }
    const { fresh, duplicates } = dedupeAgainstPortals(resolved, existingEntries);
    const snippets = fresh.map(renderPortalEntry);

    // portals.yml is the person's file: only --write changes it.
    let written = false;
    if (opts.write && fresh.length && existsSync(PORTALS_PATH)) {
      const current = readFileSync(PORTALS_PATH, 'utf-8');
      const next = insertIntoTrackedCompanies(current, snippets);
      if (splicedCorrectly(next, existingEntries.length + fresh.length)) {
        // A new file with a random name, then a rename: the person's file is never half written.
        const tmpPath = `${PORTALS_PATH}.tmp-${process.pid}-${randomUUID()}`;
        try {
          writeFileSync(tmpPath, next, { encoding: 'utf-8', flag: 'wx' });
          renameSyncWithRetry(tmpPath, PORTALS_PATH);
          written = true;
        } finally {
          rmSync(tmpPath, { force: true });
        }
      } else {
        // Changing lines does not cover every way to write this block. Then the file stays as it is and the
        // person gets the entries to paste.
        warnings.push(`--write skipped — splicing into ${PORTALS_PATH} would not leave it as valid YAML with ${existingEntries.length + fresh.length} tracked_companies entries; the file is unchanged and the entries are shown in pendingEntries to add by hand`);
      }
    } else if (opts.write && fresh.length && !existsSync(PORTALS_PATH)) {
      warnings.push(`--write given but portals.yml not found at ${PORTALS_PATH} — printing entries instead`);
    } else if (!opts.write && fresh.length) {
      warnings.push(`preview only — ${fresh.length} new entr${fresh.length === 1 ? 'y' : 'ies'} shown in pendingEntries; re-run with --write to append them to portals.yml`);
    }
    return { fresh, duplicates, snippets, written };
  };
  const { fresh, duplicates, snippets, written } = opts.write
    ? await withPipelineLock(PORTALS_PATH, updatePortals)
    : updatePortals();

  const metadata = {
    resolved: resolved.length,
    unresolved: unresolved.length,
    duplicatesSkipped: duplicates.length,
    blacklistedSkipped: blacklisted.length,
    fresh: fresh.length,
    freshWritten: written ? fresh.length : 0,
    written,
    previewOnly: !written,
    portalsPath: PORTALS_PATH,
    warnings,
  };

  const out = { metadata, resolved, unresolved, blacklisted };
  // Not written, so show the entries to paste.
  if (!written) out.pendingEntries = snippets.join('');
  console.log(JSON.stringify(out, null, 2));
  // No process.exit() after a request: on Windows, Node 24 then aborts with a crash code (nodejs/node#56645).
  // The exits further up run before any request.
}

if (isMainModule(import.meta.url)) {
  import('../agent/keep-out.mjs').then(() => main()).catch((err) => { // no refused site gets an address, as in scan.mjs
    console.error(`discover-ats: ${err?.stack || err?.message || err}`);
    process.exitCode = 1; // not process.exit(1), see the end of main()
  });
}
