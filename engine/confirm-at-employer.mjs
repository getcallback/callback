/**
 * Looks for a job from a job board at the employer itself, through the public addresses of the hiring systems. The verdict is
 * `unidentified` (no employer named, never guessed), `no_board`, `found` (a candidate that is still compared with the post) or
 * `board_without_role`, where `complete: false` means that the job may still be there.
 */

import { fileURLToPath } from 'node:url';
import { resolveAtsApi } from './liveness-api.mjs';
import { normalizeCompany } from './tracker-utils.mjs';
import { atsVendorOf } from './ats-vendor.mjs';
import { atsBoardUrlOf } from './lib/board-of-link.mjs';
import { loadProviders, resolveProvider } from './providers/_registry.mjs';
import { makeHttpCtx } from './providers/_http.mjs';
import { resolveTenant as resolveInrecruitingTenant } from './providers/inrecruiting.mjs';
import { buildCandidateUrls, deriveSlug } from './discover-ats.mjs';
import { buildBoardUrl } from './lib/ats-board-url.mjs';
import { forEachScanHistoryLine, forEachScanHistoryTextLine, scanHistoryCell } from './lib/scan-history-columns.mjs';
import { loadYaml } from './lib/yaml-document.mjs';
import { boardTruncation, markTruncated } from './lib/board-truncation.mjs';

const TITLE_MATCH = 0.8;

// Not role-matcher.mjs, which never matches on common words alone: "Senior Product Manager" and "Sr. Product Manager"
// are two jobs in the tracker, but one job on the board of one employer.
const GENDER_TAG = /\((?:[^)]*\b(?:m|w|f|d|x|all|gn|div)\b[^)]*)\)/gi;
const SYNONYMS = { sr: 'senior', snr: 'senior', jr: 'junior', mgr: 'manager' };
const STOP = new Set(['m', 'w', 'f', 'd', 'x', 'gn', 'all', 'genders', 'and', 'und', 'the', 'of', 'for', 'in', 'a', 'an', 'at', 'with', 'mit']);

export function titleTokens(title) {
  return String(title || '').toLowerCase().normalize('NFKD').replace(/\p{Mn}/gu, '')
    .replace(GENDER_TAG, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .split(/\s+/).map((w) => SYNONYMS[w] || w).filter((w) => w && !STOP.has(w));
}

/** From 0 to 1: the part of the words that both titles share. */
export function titleSimilarity(a, b) {
  const A = new Set(titleTokens(a)), B = new Set(titleTokens(b));
  if (!A.size || !B.size) return 0;
  let shared = 0;
  for (const w of A) if (B.has(w)) shared++;
  return (2 * shared) / (A.size + B.size);
}

export function titleContains(a, b) {
  const A = new Set(titleTokens(a)), B = new Set(titleTokens(b));
  const [small, large] = A.size <= B.size ? [A, B] : [B, A];
  return small.size >= 3 && [...small].every((w) => large.has(w));
}

const hostOf = (u) => { try { return new URL(u).hostname.toLowerCase(); } catch { return ''; } };
const SUBDOMAIN_BOARD_HOSTS = {
  'recruitee.com': 'recruitee',
  'breezy.hr': 'breezy',
};
const SUBDOMAIN_BOARD_RE = /^([a-z0-9](?:[a-z0-9-]*[a-z0-9])?)\.(recruitee\.com|breezy\.hr)$/;
const NON_TENANT_SUBDOMAINS = new Set(['www', 'app', 'api']);
// Vendors for which engine/lib/board-of-link.mjs turns the link of a job into its board. One that gives something else stays out:
// a board taken for known stops the search for the right one.
const HISTORY_SEED_VENDORS = new Set([
  'applicantpro', 'csod', 'gem', 'homerun', 'inhire', 'jazzhr', 'jobvite',
  'keka', 'oraclecloud', 'polymer', 'teamtailor', 'trakstar',
]);

// The name of an Ashby board can hold a space (jobs.ashbyhq.com/Acme%20Labs/<id>), which buildBoardUrl refuses.
// engine/providers/ashby.mjs reads it as it is written, so it stays unchanged.
function ashbyBoardUrl(org) {
  try { if (!decodeURIComponent(org).trim()) return ''; } catch { return ''; }
  return `https://jobs.ashbyhq.com/${org}`;
}

/** The board that the address of a job belongs to, or '' when no provider can list it. */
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
  // InRecruiting has one board for each language (/en/career), and the provider reads a bare host as the Italian one.
  if (vendor === 'inrecruiting') {
    const tenant = resolveInrecruitingTenant({ careers_url: url });
    return tenant ? `${tenant.origin}/${tenant.lang}/career` : '';
  }
  // Without a site in the address the provider takes CX_1, which can be another board.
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

/** The boards of this company in portals.yml and the scan history. Give `historyPath` for a real history: it can be hundreds of MB. */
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

export function companySlugs(company) {
  const base = String(company || '').replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim().replace(LEGAL, '');
  // deriveSlug keeps ASCII only: fold accents first, so "Café" probes "cafe", not "caf".
  const slug = deriveSlug(base.replace(/ß/g, 'ss').normalize('NFKD').replace(/\p{Mn}/gu, ''));
  return [...new Set([slug, slug.replace(/-/g, '')])].filter((s) => s && s.length >= 3);
}

function probeCandidates(company) {
  const out = [];
  for (const slug of companySlugs(company)) {
    const { candidates } = buildCandidateUrls({ name: company, slug });
    out.push(...candidates.map((c) => c.careers_url), `https://${slug}.jobs.personio.de`);
  }
  return [...new Set(out)];
}

// The Greenhouse provider takes an answer without a jobs array for an empty board. Here an empty board is proof that the job is
// not there, so such an answer is refused first.
const GREENHOUSE_JOBS = /^https:\/\/boards-api(?:\.eu)?\.greenhouse\.io\/v1\/boards\/[^/]+\/jobs(?:[/?]|$)/;
function strictCtx(ctx) {
  if (typeof ctx?.fetchJson !== 'function') return ctx;
  return { ...ctx, fetchJson: async (url, opts) => {
    const json = await ctx.fetchJson(url, opts);
    if (GREENHOUSE_JOBS.test(String(url)) && !Array.isArray(json?.jobs)) throw new Error('greenhouse: the board returned no jobs array');
    return json;
  } };
}

/** Reads a board to its end. null: the board did not answer. []: it answered and is empty. */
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

const unknownEmployer = (c) => !c || c === '?' || /^(confidential|undisclosed|unknown|vertraulich|anonym)/i.test(c);

/**
 * @param {{company?: string, title?: string}} posting
 * @param {{listBoard?: Function, portalsText?: string, historyText?: string, historyPath?: string, candidates?: Function}} [deps]
 * @returns {Promise<{verdict: string, match: ''|'exact'|'near'|'contained', employerUrl: string, board: string, complete: boolean, near: Array<{title: string, url: string}>, evidence: string}>}
 */
export async function confirmAtEmployer(posting, deps = {}) {
  const {
    listBoard = makeBoardLister(),
    portalsText = '', historyText = '', historyPath = '',
    candidates = probeCandidates,
  } = deps;
  const company = String(posting?.company || '').trim();
  const title = String(posting?.title || '').trim();
  const out = (o) => ({ employerUrl: '', board: '', match: '', complete: false, near: [], evidence: '', ...o });

  if (unknownEmployer(company)) return out({ verdict: 'unidentified', evidence: 'the posting does not name the employer' });

  // A board from the person's own data is the employer's. One found by guessing the name may be another company's.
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
  // A near title counts only when it is the only one and both have three words or more: "Product Manager" for
  // "Product Manager - Realtime" would be a guess. One job listed for several places counts once.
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
    return out({ verdict: 'found', match, employerUrl: hit.url, board: hit.board,
      evidence: `"${hit.title}" is listed on ${hit.board} today (${match} title match): compare it with the listing before treating it as the same role` });
  }
  const nearest = [];
  for (const j of jobs) if (nearest.length < 3 && !nearest.some((n) => n.title === j.title)) nearest.push({ title: j.title, url: j.url });
  const why = complete ? '' : '; the absence is not established (a board was read in part, did not answer, or was found by slug probing only)';
  return out({ verdict: 'board_without_role', board: read[0], near: nearest, complete,
    evidence: `${read.join(', ')} list${read.length > 1 ? '' : 's'} ${jobs.length} roles today, none with this title${why}` });
}
