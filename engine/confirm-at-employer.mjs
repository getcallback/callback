/**
 * confirm-at-employer.mjs — find an aggregator listing at the employer, zero tokens.
 *
 * AGENTS.md → "Aggregator Listings -- Confirm at the Employer" asks for every
 * aggregator listing to be found on the employer's own careers page / ATS before
 * it is evaluated or applied to. Done by hand that is several web calls per
 * posting. This script does the deterministic part through the public ATS APIs
 * the repo already reads (engine/providers/, discover-ats.mjs, liveness-api.mjs):
 *
 *   1. The URL is not an aggregator → it already is the employer's posting
 *      (`employer_url`); liveness through checkLivenessViaApi when the ATS has an API.
 *   2. The posting names its employer link (`origin`, e.g. "apply on company site")
 *      and that link is not an aggregator → `found` via the origin.
 *   3. No employer name → `unidentified` (AGENTS.md step 5: a Block G signal; never guess).
 *   4. Find the employer's board: `tracked_companies` in portals.yml, then ATS links
 *      of the same company already in data/scan-history.tsv, then slug probing over
 *      the discover-ats vendors (plus Personio). No board → `no_board`.
 *   5. List every board found and match the title:
 *      - the same title (gender tags dropped, `Sr.` → `senior`), the only near
 *        title (token Dice ≥ 0.8) when both have three words or more, or the
 *        only board title that contains ours or is contained in it (three
 *        content words or more) → `found` with `match` saying which; a board
 *        title match is a candidate the agent compares with the listing;
 *      - otherwise → `board_without_role` with the three nearest titles, so the
 *        agent decides between "renamed" and "stale" (AGENTS.md step 3).
 *        `complete: false` when a board was read only in part or was found by
 *        slug probing alone: then the absence is not established.
 *
 * Read-only: it writes nothing.
 */

import { fileURLToPath } from 'node:url';
import { checkLivenessViaApi, isAtsPosting, resolveAtsApi } from './liveness-api.mjs';
import { isAggregatorUrl } from './url-key.mjs';
import { normalizeCompany } from './tracker-utils.mjs';
import { atsVendorOf, KNOWN_ATS_VENDORS } from './ats-vendor.mjs';
import { atsBoardUrlOf } from './lib/board-of-link.mjs';
import { loadProviders, resolveProvider } from './providers/_registry.mjs';
import { makeHttpCtx } from './providers/_http.mjs';
import { resolveTenant as resolveInrecruitingTenant } from './providers/inrecruiting.mjs';
import { buildCandidateUrls, deriveSlug } from './discover-ats.mjs';
import { buildBoardUrl } from './lib/ats-board-url.mjs';
import { forEachScanHistoryLine, forEachScanHistoryTextLine, scanHistoryCell } from './lib/scan-history-columns.mjs';
import { loadYaml } from './lib/yaml-document.mjs';
import { boardTruncation, markTruncated } from './lib/board-truncation.mjs';

export const TITLE_MATCH = 0.8;

// ── Title matching ─────────────────────────────────────────────────────
// role-matcher.mjs is built for tracker dedup and never matches on baseline
// words alone ("Senior Product Manager" vs "Sr. Product Manager" is false
// there). On one employer's board that is exactly the match we need, so the
// comparison here is a plain token Dice over the same title on both sides.
const GENDER_TAG = /\((?:[^)]*\b(?:m|w|f|d|x|all|gn|div)\b[^)]*)\)/gi;
const SYNONYMS = { sr: 'senior', snr: 'senior', jr: 'junior', mgr: 'manager' };
const STOP = new Set(['m', 'w', 'f', 'd', 'x', 'gn', 'all', 'genders', 'and', 'und', 'the', 'of', 'for', 'in', 'a', 'an', 'at', 'with', 'mit']);

export function titleTokens(title) {
  return String(title || '').toLowerCase().normalize('NFKD').replace(/\p{Mn}/gu, '')
    .replace(GENDER_TAG, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .split(/\s+/).map((w) => SYNONYMS[w] || w).filter((w) => w && !STOP.has(w));
}

/** Title similarity 0..1 (Dice coefficient over distinct tokens). */
export function titleSimilarity(a, b) {
  const A = new Set(titleTokens(a)), B = new Set(titleTokens(b));
  if (!A.size || !B.size) return 0;
  let shared = 0;
  for (const w of A) if (B.has(w)) shared++;
  return (2 * shared) / (A.size + B.size);
}

/** One title fully contains the other, and the shorter one has at least three words. */
export function titleContains(a, b) {
  const A = new Set(titleTokens(a)), B = new Set(titleTokens(b));
  const [small, large] = A.size <= B.size ? [A, B] : [B, A];
  return small.size >= 3 && [...small].every((w) => large.has(w));
}

// ── Boards ─────────────────────────────────────────────────────────────
const hostOf = (u) => { try { return new URL(u).hostname.toLowerCase(); } catch { return ''; } };
const SUBDOMAIN_BOARD_HOSTS = {
  'recruitee.com': 'recruitee',
  'breezy.hr': 'breezy',
};
const SUBDOMAIN_BOARD_RE = /^([a-z0-9](?:[a-z0-9-]*[a-z0-9])?)\.(recruitee\.com|breezy\.hr)$/;
const NON_TENANT_SUBDOMAINS = new Set(['www', 'app', 'api']);
// ATSs with no rule here whose posting links the scanner's history-seed rule
// (engine/lib/board-of-link.mjs) reduces to the board itself: one URL per board, in a
// form the vendor's provider reads as that board. A vendor whose seed keeps the
// posting's own path, or names another board, stays out: a known board stops
// the slug probes.
const HISTORY_SEED_VENDORS = new Set([
  'applicantpro', 'csod', 'gem', 'homerun', 'inhire', 'jazzhr', 'jobvite',
  'keka', 'oraclecloud', 'polymer', 'teamtailor', 'trakstar',
]);

// An Ashby board id may hold a space or another character outside the
// registry's slug set (jobs.ashbyhq.com/Acme%20Labs/<id>), which buildBoardUrl
// refuses. engine/providers/ashby.mjs reads the board from the careers URL's first
// path segment as written, percent-encoding included, so the board URL keeps
// the posting's segment unchanged.
function ashbyBoardUrl(org) {
  try { if (!decodeURIComponent(org).trim()) return ''; } catch { return ''; }
  return `https://jobs.ashbyhq.com/${org}`;
}

/**
 * The careers URL of the board a posting URL belongs to, or '' when the URL is
 * not a posting on a board the providers can list.
 */
export function boardOfPosting(url) {
  const api = resolveAtsApi(url);
  const host = hostOf(url);
  if (api) {
    const p = api.parts;
    switch (api.ats) {
      case 'greenhouse': return buildBoardUrl({ ats: 'greenhouse', region: /\.eu\.greenhouse\.io$/.test(host) ? 'eu' : 'us', board: p.board }) || '';
      case 'lever': return buildBoardUrl({ ats: 'lever', region: /\.eu\./.test(p.apiHost || host) ? 'eu' : 'us', board: p.slug }) || '';
      case 'ashby': return buildBoardUrl({ ats: 'ashby', board: p.org }) || ashbyBoardUrl(p.org);
      case 'workable': return buildBoardUrl({ ats: 'workable', board: p.account }) || '';
      case 'workday':
        if (!p.tenant || !p.shard || !p.site) return '';
        return p.hostKind === 'site'
          ? `https://${p.shard}.myworkdaysite.com/recruiting/${p.tenant}/${p.site}`
          : `https://${p.tenant}.${p.shard}.myworkdayjobs.com/${p.site}`;
      case 'hibob': return buildBoardUrl({ ats: 'hibob', board: p.tenant }) || '';
      case 'hirehive': return p.host ? `https://${p.host}` : '';
      case 'zoho-recruit': return p.host ? `https://${p.host}/jobs/Careers` : '';
      default: break;
    }
  }
  let u;
  try { u = new URL(url); } catch { return ''; }
  if (u.protocol !== 'https:') return '';
  const seg = u.pathname.split('/').filter(Boolean);
  const subMatch = host.match(SUBDOMAIN_BOARD_RE);
  if (subMatch && !NON_TENANT_SUBDOMAINS.has(subMatch[1])) {
    return buildBoardUrl({ ats: SUBDOMAIN_BOARD_HOSTS[subMatch[2]], board: subMatch[1] }) || '';
  }
  if (host === 'join.com' && seg[0] === 'companies' && seg[1]) return buildBoardUrl({ ats: 'join', board: seg[1] }) || '';
  if (/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.jobs\.personio\.(de|com)$/.test(host)) return `https://${host}`;
  const vendor = atsVendorOf(url);
  // An InRecruiting board is one language's career page: /en/career lists the
  // English postings. A posting names its language (/jobs/<slug>/en/), which
  // the history seed drops, and the provider reads a bare host as /it/career.
  if (vendor === 'inrecruiting') {
    const tenant = resolveInrecruitingTenant({ careers_url: url });
    return tenant ? `${tenant.origin}/${tenant.lang}/career` : '';
  }
  // An Oracle posting names its site (…/sites/<site>/job/<id>). Without one,
  // the provider falls back to the site CX_1, which can be another board.
  if (vendor === 'oraclecloud') {
    const sites = seg.indexOf('sites');
    if (sites === -1 || !seg[sites + 1]) return '';
  }
  if (HISTORY_SEED_VENDORS.has(vendor)) return atsBoardUrlOf(url, vendor) || '';
  return '';
}

// Trailing legal forms and group words that one source writes and another drops ("Acme GmbH" / "Acme").
const LEGAL = /(?:[\s,]+(?:GmbH(?:\s*&\s*Co\.?\s*KG)?|mbH|AG|SE|KGaA|KG|Inc\.?|Ltd\.?|LLC|B\.V\.|S\.A\.|Holding|Group))+\s*$/i;
const companyKey = (c) => normalizeCompany(String(c || '').replace(GENDER_TAG, ' ').trim().replace(LEGAL, '')) || '';

/**
 * Boards the user's own data already ties to this company: portals.yml, then scan history.
 * Pass the history as `historyPath` to stream it (a long-running history is
 * hundreds of MB), or as `historyText`.
 */
export function knownBoards(company, { portalsText = '', historyText = '', historyPath = '' } = {}) {
  const key = companyKey(company);
  if (!key) return [];
  const out = new Set();
  try {
    for (const e of loadYaml(portalsText)?.tracked_companies || []) {
      if (e?.careers_url && e.enabled !== false && companyKey(e.name) === key) out.add(e.careers_url);
    }
  } catch { /* an unreadable portals.yml only means no hint from it */ }
  const eachLine = historyPath
    ? (fn) => { try { forEachScanHistoryLine(historyPath, fn); } catch { /* an unreadable history only means no hint from it */ } }
    : (fn) => forEachScanHistoryTextLine(historyText, fn);
  eachLine((line) => {
    if (!line.trim()) return;
    const url = scanHistoryCell(line, 'url');
    if (!url || (companyKey(scanHistoryCell(line, 'company')) !== key && companyKey(scanHistoryCell(line, 'normalized_company')) !== key)) return;
    const board = boardOfPosting(url);
    if (board) out.add(board);
  });
  return [...out];
}

/** Slugs to probe for a company name: hyphenated and joined, legal suffixes dropped. */
export function companySlugs(company) {
  const base = String(company || '').replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim().replace(LEGAL, '');
  // deriveSlug keeps ASCII only: fold accents first, so "Café" probes "cafe", not "caf".
  const slug = deriveSlug(base.replace(/ß/g, 'ss').normalize('NFKD').replace(/\p{Mn}/gu, ''));
  return [...new Set([slug, slug.replace(/-/g, '')])].filter((s) => s && s.length >= 3);
}

/** Probe candidates for a company: the discover-ats vendors, then Personio. */
export function probeCandidates(company) {
  const out = [];
  for (const slug of companySlugs(company)) {
    const { candidates } = buildCandidateUrls({ name: company, slug });
    out.push(...candidates.map((c) => c.careers_url), `https://${slug}.jobs.personio.de`);
  }
  return [...new Set(out)];
}

/**
 * Default board lister: the provider that reads that board, through engine/providers/.
 * The whole board is read (the provider's own page limit, no probe cap); a
 * board the provider read only in part keeps its engine/lib/board-truncation.mjs mark.
 * null means the board did not answer; [] is an answered, empty board.
 */
// The Greenhouse provider reads a body without a jobs array as an empty board,
// which suits a scan. Here an empty board is evidence (board_without_role), so a
// malformed board response is refused before the provider sees it.
const GREENHOUSE_JOBS = /^https:\/\/boards-api(?:\.eu)?\.greenhouse\.io\/v1\/boards\/[^/]+\/jobs(?:[/?]|$)/;
function strictCtx(ctx) {
  if (typeof ctx?.fetchJson !== 'function') return ctx;
  return { ...ctx, fetchJson: async (url, opts) => {
    const json = await ctx.fetchJson(url, opts);
    if (GREENHOUSE_JOBS.test(String(url)) && !Array.isArray(json?.jobs)) throw new Error('greenhouse: the board returned no jobs array');
    return json;
  } };
}

export function makeBoardLister(httpCtx = makeHttpCtx()) {
  let providers = null;
  const ctx = strictCtx(httpCtx);
  return async (careersUrl, company) => {
    providers ||= await loadProviders(fileURLToPath(new URL('./providers', import.meta.url)));
    const entry = { name: company, careers_url: careersUrl };
    const resolved = resolveProvider(entry, providers, { skipIds: ['local-parser'] });
    if (!resolved?.provider) return null;
    try {
      const jobs = await resolved.provider.fetch(entry, ctx);
      if (!Array.isArray(jobs)) return null;
      const kept = jobs.filter((j) => j?.title && j?.url);
      const cut = boardTruncation(jobs);
      return cut ? markTruncated(kept, cut.reason || 'truncated') : kept;
    } catch { return null; }
  };
}

// ── The confirmation ───────────────────────────────────────────────────
const liveOf = (v) => (v?.result === 'active' ? 'open' : v?.result === 'expired' ? 'closed' : 'unknown');
// AGENTS.md (Aggregator Listings) also names boards the shared list lacks. They are
// added here only: the shared list also drives dedup in merge-tracker and scan.
const EXTRA_AGGREGATORS = [
  'instahyre.com', 'cutshort.io', 'internshala.com', 'naukri.com',
  // Built In has a site for each city, and the shared list names builtin.com only.
  'builtinseattle.com', 'builtinnyc.com', 'builtinsf.com', 'builtinla.com', 'builtinboston.com', 'builtinaustin.com', 'builtinchicago.org', 'builtincolorado.com',
];
// A board configured under `job_boards` in portals.yml lists other employers'
// postings: Getro's vanity domains, and every other board the scanner
// reads there (a Consider VC board, a WordPress job board, ...). Use
// the configured board hosts, not discovery provenance: a board result may
// already link to an employer's ATS. An entry whose URL or provider is an
// employer's own ATS (Ashby, Greenhouse, Teamtailor, ...) stays an employer board.
function configuredBoardHosts(portalsText) {
  const hosts = new Set();
  try {
    const entries = loadYaml(portalsText)?.job_boards;
    if (!Array.isArray(entries)) return hosts;
    for (const entry of entries) {
      try {
        const url = new URL(entry?.careers_url);
        if (url.protocol !== 'https:' && url.protocol !== 'http:') continue;
        const host = url.hostname.toLowerCase().replace(/\.$/, '');
        // An employer ATS on a branded domain ("careers.example.com" for a
        // Teamtailor tenant) is unknown to atsVendorOf(), so the entry's
        // provider is checked too. Leaving out an entry here never hides a
        // recognized board: isAggregator() matches a known aggregator, an
        // EXTRA_AGGREGATORS host whatever its provider says.
        // On any other host the provider is the only signal there is.
        if (entry.provider !== 'getro'
          && (KNOWN_ATS_VENDORS.includes(entry.provider) || atsVendorOf(url.href) !== host)) continue;
        hosts.add(host.replace(/^www\./, ''));
      } catch { /* one malformed board must not hide the other hosts */ }
    }
  } catch { /* unreadable config supplies no dynamic host hints */ }
  return hosts;
}
const isAggregator = (u, configuredHosts = new Set()) => {
  try { if (isAggregatorUrl(u)) return true; } catch { /* fall through */ }
  const h = hostOf(u).replace(/\.$/, '');
  if (!h) return false;
  if (configuredHosts.has(h.replace(/^www\./, ''))) return true;
  return EXTRA_AGGREGATORS.some((d) => h === d || h.endsWith(`.${d}`));
};
const unknownEmployer = (c) => !c || c === '?' || /^(confidential|undisclosed|unknown|vertraulich|anonym)/i.test(c);

/**
 * @param {{url: string, company?: string, title?: string, origin?: string}} posting
 * @param {{listBoard?: Function, checkLiveness?: Function, portalsText?: string, historyText?: string, historyPath?: string, candidates?: Function}} [deps]
 * @returns {Promise<{verdict: string, match: ''|'origin'|'exact'|'near'|'contained', employerUrl: string, board: string, live: 'open'|'closed'|'unknown', complete: boolean, near: Array<{title: string, url: string}>, evidence: string}>}
 */
export async function confirmAtEmployer(posting, deps = {}) {
  const {
    listBoard = makeBoardLister(),
    checkLiveness = (u) => checkLivenessViaApi(u).catch(() => null),
    portalsText = '', historyText = '', historyPath = '',
    candidates = probeCandidates,
  } = deps;
  const url = String(posting?.url || '').trim();
  const company = String(posting?.company || '').trim();
  const title = String(posting?.title || '').trim();
  const origin = String(posting?.origin || '').trim();
  const configuredHosts = configuredBoardHosts(portalsText);
  const out = (o) => ({ employerUrl: '', board: '', live: 'unknown', match: '', complete: false, near: [], evidence: '', ...o });

  // 1. Already the employer's posting.
  if (url && !isAggregator(url, configuredHosts)) {
    const v = isAtsPosting(url) ? await checkLiveness(url) : null;
    return out({ verdict: 'employer_url', employerUrl: url, board: boardOfPosting(url), live: liveOf(v),
      evidence: v ? `employer posting; ATS API: ${v.result}${v.reason ? ` (${v.reason})` : ''}` : 'employer posting; no ATS API for this host' });
  }
  // 2. The posting links to the employer.
  if (origin && !isAggregator(origin, configuredHosts)) {
    const v = isAtsPosting(origin) ? await checkLiveness(origin) : null;
    return out({ verdict: 'found', match: 'origin', employerUrl: origin, board: boardOfPosting(origin), live: liveOf(v),
      evidence: `employer link given by the posting${v ? `; ATS API: ${v.result}` : ''}` });
  }
  // 3. No employer to look for.
  if (unknownEmployer(company)) return out({ verdict: 'unidentified', evidence: 'the posting does not name the employer' });

  // 4. The employer's boards: known boards first; with none, every probe candidate that answers.
  // A board known from the user's own data is the employer's; a slug match alone is not proof of that.
  const lists = new Map();
  const boards = knownBoards(company, { portalsText, historyText, historyPath }).map((url) => ({ url, source: 'known' }));
  if (!boards.length) {
    const probed = await Promise.all(candidates(company).map(async (c) => [c, await listBoard(c, company)]));
    for (const [c, jobs] of probed) {
      if (!Array.isArray(jobs)) continue;
      boards.push({ url: c, source: 'probe' }); lists.set(c, jobs);
    }
  }
  if (!boards.length) return out({ verdict: 'no_board', evidence: `no ATS board found for "${company}"` });

  // 5. Match the title across the boards.
  const jobs = [];
  const read = [];
  let complete = boards.every((b) => b.source === 'known');
  for (const b of boards) {
    const list = lists.has(b.url) ? lists.get(b.url) : await listBoard(b.url, company);
    if (!Array.isArray(list)) { complete = false; continue; }
    read.push(b.url);
    if (boardTruncation(list)) complete = false;
    for (const j of list) jobs.push({ ...j, board: b.url, s: titleSimilarity(title, j.title), c: titleContains(title, j.title) });
  }
  if (!read.length) return out({ verdict: 'no_board', evidence: `the board did not answer: ${boards[0].url}` });
  jobs.sort((a, b) => b.s - a.s);
  // An exact title (the same role listed per location counts once) is found. A near or containing title
  // is found only when it is the one such title and both titles have three words or more: "Product
  // Manager" vs "Product Manager - Realtime" is a guess, not a match.
  const key = (j) => titleTokens(j.title).join(' ');
  const sole = (list) => (list.length && new Set(list.map(key)).size === 1 ? list[0] : null);
  const words = (t) => new Set(titleTokens(t)).size;
  const exact = jobs.find((j) => j.s === 1);
  const near = sole(jobs.filter((j) => j.s >= TITLE_MATCH));
  const contained = sole(jobs.filter((j) => j.c));
  const [hit, match] = exact ? [exact, 'exact']
    : near && words(title) >= 3 && words(near.title) >= 3 ? [near, 'near']
    : contained ? [contained, 'contained'] : [null, ''];
  if (hit) {
    return out({ verdict: 'found', match, employerUrl: hit.url, board: hit.board, live: 'open',
      evidence: `"${hit.title}" is listed on ${hit.board} today (${match} title match): compare it with the listing before treating it as the same role` });
  }
  const nearest = [];
  for (const j of jobs) if (nearest.length < 3 && !nearest.some((n) => n.title === j.title)) nearest.push({ title: j.title, url: j.url });
  const why = complete ? '' : '; the absence is not established (a board was read in part, did not answer, or was found by slug probing only)';
  return out({ verdict: 'board_without_role', board: read[0], near: nearest, complete,
    evidence: `${read.join(', ')} list${read.length > 1 ? '' : 's'} ${jobs.length} roles today, none with this title${why}` });
}
