// @ts-check
/**
 * The public address where a hiring system gives one job, and the few sites that must be asked there.
 *
 * resolveAtsApi() turns the link of a job into that address. checkLivenessViaApi() asks the sites that keep the page of
 * a closed job up, button included. Only the site's own word for closed counts, and anything unclear is null: a false
 * "closed" costs the person a real job.
 *
 * The address is built from a fixed host and parts of the link with safe characters only.
 */

import { DEFAULT_USER_AGENT } from './user-agent.mjs';
import { hireHiveTenantOf } from './providers/hirehive.mjs';
import { ZOHO_HOST_RE } from './providers/zoho-recruit.mjs';
import { HOST_RE as ULTIPRO_HOST_RE } from './providers/ultipro.mjs';
import { BOARD_URL as ATLASSIAN_BOARD_URL, parseListings as parseAtlassianListings } from './providers/atlassian.mjs';
import { resolveHibobTenant } from './providers/hibob.mjs';
import { cxsTenantFromHost } from './providers/workday.mjs';
import { atsVendorOf } from './ats-vendor.mjs';
import { isRefusal } from './lib/refusal.mjs';

const TIMEOUT_MS = 8_000;
// One part of a path: no slash, no "..". %20 is the one escape allowed, because some Ashby names have a space.
const SAFE_SEGMENT = /^(?:[A-Za-z0-9._-]|%20)+$/;

// Workday's job path has several parts, so each one is checked on its own.
function isSafeValue(v) {
  if (typeof v !== 'string' || v.length === 0) return false;
  // The pattern lets "." through, so ".." needs its own check.
  return v.split('/').every((seg) => seg.length > 0 && SAFE_SEGMENT.test(seg) && !seg.includes('..'));
}

// One entry for each hiring system. `match` takes the parts out of the link, or gives null; `api` builds the address.
// Optional:
//   `acceptsHttp` takes a plain http link too, only where the host of the API is fixed.
//   `timeoutMs`   a longer limit, for a slow API.
//   `throttleMs`  the least time between two of our requests.
//   `accept`, `headers`, `method`, `body` for the request.
//   `followEmbed` reads the address of the API from the answer to a first request.
//   `interpret`   only where the page of a closed job stays up: what the answer says of this job.
//   `interpretStatuses` the HTTP statuses `interpret` reads, [200] by default.
const GREENHOUSE_BOARD_HOSTS = new Set([
  'boards.greenhouse.io',
  'boards.eu.greenhouse.io',
  'job-boards.greenhouse.io',
  'job-boards.eu.greenhouse.io',
]);
const SR_POSTING_PATH_RE = /^\/([^/]+)\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[A-Za-z0-9]+)(?:-[^/]*)?\/?$/i;

// An apply link is the job path plus /apply. The API answers 404 for that, and an open job would look removed.
function withoutApplySuffix(jobPath) {
  return jobPath.replace(/\/apply(?:\/.*)?$/i, '');
}

// On these boards the link itself names the job, so a gh_jid in it is a leftover (ids from ats-vendor.mjs, or the host).
// A site that can stand before another system, such as CareerPuck, must stay off the list.
const OWN_ID_BOARDS = new Set([
  'lever', 'ashby', 'workable', 'jobs.workable.com', 'workday', 'smartrecruiters',
  'jobvite', 'teamtailor', 'recruitee', 'icims', 'personio', 'breezy', 'bamboohr',
  'rippling', 'hirehive', 'zoho-recruit', 'ultipro', 'hibob',
]);

const ATS_PROVIDERS = [
  {
    id: 'greenhouse',
    // boards[.eu].greenhouse.io and job-boards[.eu].greenhouse.io: /{board}/jobs/{id} or /embed/job_app?for={board}&token={id}
    match(u) {
      if (!GREENHOUSE_BOARD_HOSTS.has(u.hostname)) return null;
      const m = u.pathname.match(/^\/([^/]+)\/jobs\/(\d+)\/?$/);
      if (m && m[1].toLowerCase() !== 'embed') return { board: m[1], id: m[2] };
      if (!/^\/embed\/job_app\/?$/.test(u.pathname)) return null;
      const board = u.searchParams.get('for');
      const id = u.searchParams.get('token');
      return board && !board.includes('/') && id && /^\d+$/.test(id) ? { board, id } : null;
    },
    api: ({ board, id }) => `https://boards-api.greenhouse.io/v1/boards/${board}/jobs/${id}`,
  },
  {
    id: 'lever',
    // jobs.(eu.)?lever.co/{slug}/{id}[/apply]
    match(u) {
      if (atsVendorOf(u.href) !== 'lever') return null;
      const host = u.hostname.match(/^jobs\.((?:eu\.)?lever\.co)$/);
      if (!host) return null;
      const m = u.pathname.match(/^\/([^/]+)\/([^/?#]+)(?:\/apply)?\/?$/);
      if (!m || m[2].toLowerCase() === 'apply') return null;
      return { apiHost: `api.${host[1]}`, slug: m[1], id: m[2] };
    },
    api: ({ apiHost, slug, id }) => `https://${apiHost}/v0/postings/${slug}/${id}`,
    // A 404 here does not mean closed: Lever leaves its confidential jobs out of this API.
  },
  {
    id: 'workable',
    // apply.workable.com/{account}/j/{shortcode}[/apply] or /{account}/jobs/view/{shortcode}
    match(u) {
      if (u.hostname !== 'apply.workable.com') return null;
      const m = u.pathname.match(/^\/([^/]+)\/(?:j\/([A-Za-z0-9_-]+)(?:\/apply)?|jobs\/view\/([A-Za-z0-9_-]+))\/?$/);
      if (!m) return null;
      const lower = m[1].toLowerCase();
      if (lower === 'j' || lower === 'api') return null;
      const shortcode = m[2] || m[3];
      if (shortcode.toLowerCase() === 'apply') return null;
      return { account: m[1], shortcode };
    },
    api: ({ account, shortcode }) => `https://apply.workable.com/api/v2/accounts/${account}/jobs/${shortcode}`,
  },
  {
    id: 'workable-short',
    // The share link does not name the account. Its redirect does: /{account}/j/{shortcode}.
    match(u) {
      if (u.hostname !== 'apply.workable.com') return null;
      const m = u.pathname.match(/^\/j\/([A-Za-z0-9_-]+)(?:\/apply)?\/?$/);
      if (!m || m[1].toLowerCase() === 'apply') return null;
      return { shortcode: m[1] };
    },
    api: ({ shortcode }) => `https://apply.workable.com/j/${shortcode}`,
    async followEmbed(res, { shortcode }) {
      if (res.status !== 301 && res.status !== 302) return null;
      let target;
      try { target = new URL(res.headers.get('location'), 'https://apply.workable.com'); }
      catch { return null; }
      if (target.protocol !== 'https:' || target.hostname !== 'apply.workable.com') return null;
      const m = target.pathname.match(/^\/([^/]+)\/j\/([A-Za-z0-9_-]+)\/?$/);
      if (!m || m[2] !== shortcode || !isSafeValue(m[1])) return null;
      return `https://apply.workable.com/api/v2/accounts/${m[1]}/jobs/${m[2]}`;
    },
  },
  {
    id: 'ashby',
    // jobs.ashbyhq.com/{org}/{jobId}[/application]. The API gives the whole board, and the reader looks for {jobId} in it.
    match(u) {
      if (atsVendorOf(u.href) !== 'ashby' || u.hostname !== 'jobs.ashbyhq.com') return null;
      const m = u.pathname.match(/^\/([^/]+)\/([^/]+)(?:\/application)?\/?$/);
      return m ? { org: m[1], jobId: m[2] } : null;
    },
    api: ({ org }) => `https://api.ashbyhq.com/posting-api/job-board/${org}`,
    // Slow, and it limits repeated requests (engine/providers/ashby.mjs).
    timeoutMs: 20_000,
  },
  {
    id: 'workday',
    // {tenant}.{shard}.myworkdayjobs.com[/{xx-XX}]/{site}/job/{jobPath...}
    // {shard}.myworkdaysite.com[/{xx-XX}]/recruiting/{tenant}/{site}/job/{jobPath...}
    // {jobPath} has several parts: "Toronto-ON-CAN/Agentic-AI-Engineer_R260010125".
    match(u) {
      if (atsVendorOf(u.href) !== 'workday') return null;
      const jobs = `${u.hostname}${u.pathname}`.match(
        /^([\w-]+)\.(wd[\w-]*)\.myworkdayjobs\.com\/(?:[a-z]{2}-[A-Z]{2}\/)?([^/?#]+)\/job\/(.+?)\/?$/
      );
      if (jobs) {
        const [, tenant, shard, site, rawPath] = jobs;
        return { hostKind: 'jobs', tenant, shard, site, jobPath: withoutApplySuffix(rawPath) };
      }
      const siteMatch = `${u.hostname}${u.pathname}`.match(
        /^(wd[\w-]*)\.myworkdaysite\.com\/(?:[a-z]{2}-[A-Z]{2}\/)?recruiting\/([\w-]+)\/([^/?#]+)\/job\/(.+?)\/?$/
      );
      if (!siteMatch) return null;
      const [, shard, tenant, site, rawPath] = siteMatch;
      return { hostKind: 'site', tenant: tenant.toLowerCase(), shard, site, jobPath: withoutApplySuffix(rawPath) };
    },
    api: ({ hostKind, tenant, shard, site, jobPath }) => hostKind === 'site'
      ? `https://${shard}.myworkdaysite.com/wday/cxs/${tenant}/${site}/job/${jobPath}`
      // A host with a hyphen serves a tenant with an underscore (cxsTenantFromHost).
      : `https://${tenant}.${shard}.myworkdayjobs.com/wday/cxs/${cxsTenantFromHost(tenant)}/${site}/job/${jobPath}`,
  },
  {
    id: 'smartrecruiters',
    match(u) {
      if (u.hostname !== 'jobs.smartrecruiters.com') return null;
      const m = u.pathname.match(SR_POSTING_PATH_RE);
      if (!m) return null;
      const id = m[2].includes('-') ? m[2].toLowerCase() : m[2];
      return { company: m[1], id };
    },
    api: ({ company, id }) => `https://api.smartrecruiters.com/v1/companies/${company}/postings/${id}`,
  },
  {
    id: 'oraclecloud',
    // {tenant}.fa.{dc}.oraclecloud.com/hcmUI/CandidateExperience/{lang}/sites/{site}/job/{id}
    match(u) {
      if (atsVendorOf(u.href) !== 'oraclecloud') return null;
      const [, site, id] = u.pathname.match(/\/sites\/([\w-]+)\/(?:job|requisitions\/preview)\/(\d+)(?:\/|$)/) ?? [];
      return id ? { host: u.hostname, site, id } : null;
    },
    api: ({ host, site, id }) => `https://${host}/hcmRestApi/resources/latest/recruitingCEJobRequisitionDetails?expand=all&onlyData=true&finder=ById;Id=%22${id}%22,siteNumber=${site}`,
  },
  {
    id: 'zoho-recruit',
    // {tenant}.zohorecruit.<tld>/jobs/{portal}/{id}[/{slug}]. No JSON address: the page itself holds the record.
    match(u) {
      const host = u.hostname.match(ZOHO_HOST_RE);
      if (!host) return null;
      const m = u.pathname.match(/^\/jobs\/([^/]+)\/(\d+)(?:\/[^/]*)?\/?$/);
      return m ? { tenant: host[1], host: u.hostname, portal: m[1], id: m[2] } : null;
    },
    api: ({ host, portal, id }) => `https://${host}/jobs/${portal}/${id}`,
    accept: 'text/html',
  },
  {
    id: 'hirehive',
    // <tenant>.hirehive.com/<title-slug>-<shortid> is in the v2 API, /job/<number>[/<title-slug>] in v1.
    match(u) {
      const tenant = hireHiveTenantOf(u.hostname);
      if (!tenant) return null;
      const host = `${tenant}.hirehive.com`;
      const byNumber = u.pathname.match(/^\/job\/(\d+)(?:\/[^/]*)?\/?$/);
      if (byNumber) return { host, version: 'v1', id: byNumber[1] };
      const bySlug = u.pathname.match(/^\/[^/]*-([A-Za-z0-9]+)\/?$/);
      return bySlug ? { host, version: 'v2', id: `job_${bySlug[1]}` } : null;
    },
    api: ({ host, version, id }) => `https://${host}/api/${version}/jobs/${id}`,
  },
  {
    id: 'ultipro',
    // {host}/{tenant}/JobBoard/{boardId}/OpportunityDetail?opportunityId={id}. No JSON address: the page holds the record.
    match(u) {
      if (!ULTIPRO_HOST_RE.test(u.hostname)) return null;
      const m = u.pathname.match(/^\/([^/]+)\/JobBoard\/([^/]+)\/OpportunityDetail\/?$/);
      const id = u.searchParams.get('opportunityId');
      if (!m || !id || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return null;
      // UKG answers with the id in lower case.
      return { host: u.hostname, tenant: m[1], boardId: m[2], id: id.toLowerCase() };
    },
    api: ({ host, tenant, boardId, id }) => `https://${host}/${tenant}/JobBoard/${boardId}/OpportunityDetail?opportunityId=${id}`,
    accept: 'text/html',
  },
  {
    id: 'atlassian',
    // The page of a closed job answers 200 with its Apply button. Only the page with all open jobs tells, so that one is
    // read, and {id} is looked for in it.
    match(u) {
      if (u.hostname !== 'www.atlassian.com') return null;
      const m = u.pathname.match(/^\/company\/careers\/details\/(\d+)\/?$/);
      return m ? { id: m[1] } : null;
    },
    api: () => ATLASSIAN_BOARD_URL,
    accept: 'text/html',
    // The list page is about 2 MB.
    timeoutMs: 20_000,
    interpret: (html, { id }) => classifyAtlassianBoard(html, id),
  },
  {
    id: 'hibob',
    // {tenant}.careers.hibob.com/jobs/{uuid}[/apply]. Without the `companyidentifier` header the answer is 401.
    match(u) {
      const tenant = resolveHibobTenant(u.href);
      if (!tenant) return null;
      const m = u.pathname.match(/^\/jobs\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:\/apply)?\/?$/i);
      return m ? { tenant, jobId: m[1] } : null;
    },
    api: ({ tenant, jobId }) => `https://${tenant}.careers.hibob.com/api/job-ad/${jobId}/application-form`,
    headers: ({ tenant }) => ({ companyidentifier: tenant }),
  },
  {
    id: 'nofluffjobs',
    // nofluffjobs.com/pl/job/{slug}, or another language. A browser reads this board wrong: the "Aplikuj" of an open job
    // is in a <header>, which counts as page chrome, and a closed job moves to a search page with an "APLIKUJ ›" link.
    match(u) {
      if (u.hostname !== 'nofluffjobs.com' && u.hostname !== 'www.nofluffjobs.com') return null;
      const m = u.pathname.match(/^\/(?:[a-z]{2}\/)?job\/([A-Za-z0-9-]+)\/?$/);
      return m ? { slug: m[1] } : null;
    },
    api: ({ slug }) => `https://nofluffjobs.com/api/posting/${slug}`,
    // Open: 200 "PUBLISHED". Closed: 200 "EXPIRED". Unknown slug: 404 "DOES_NOT_EXIST".
    interpretStatuses: [200, 404],
    interpret: (posting, _parts, status) => classifyNoFluffJobsPosting(posting, status),
  },
  {
    id: 'tencent',
    // careers.tencent.com/jobdesc.html?postId={id}. A closed job moves to a /404.html that answers 200.
    acceptsHttp: true,
    match(u) {
      if (u.hostname !== 'careers.tencent.com' || u.pathname !== '/jobdesc.html') return null;
      const id = u.searchParams.get('postId');
      return id && /^\d+$/.test(id) ? { id } : null;
    },
    api: ({ id }) => `https://careers.tencent.com/tencentcareer/api/post/ByPostId?postId=${id}&language=zh-cn`,
    // Open: 200 {"Code":200,"Data":{…}}. Closed: 500 {"Code":500,"Data":"E1005"}.
    interpretStatuses: [200, 500],
    throttleMs: 1_000,
    interpret: (json, { id }) => classifyTencentPost(json, id),
  },
  {
    id: 'meituan',
    // zhaopin.meituan.com/web/position/detail?jobUnionId={id}. The page of a closed job keeps its 立即申请 button.
    // The API answers only a POST.
    match(u) {
      if (u.hostname !== 'zhaopin.meituan.com' || u.pathname !== '/web/position/detail') return null;
      const id = u.searchParams.get('jobUnionId');
      return id && /^\d+$/.test(id) ? { id } : null;
    },
    api: () => 'https://zhaopin.meituan.com/api/official/job/getJobDetail',
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: ({ id }) => JSON.stringify({ jobUnionId: id, jobShareType: '1' }),
    throttleMs: 1_000,
    interpret: (json, { id }) => classifyMeituanJob(json, id),
  },
  {
    id: 'vdab',
    // www.vdab.be/vindeenjob/vacatures/{id}[/{slug}]. A closed job keeps its "Solliciteer nu" button, which can show
    // before the banner that says it is closed.
    match(u) {
      if (u.hostname !== 'www.vdab.be' && u.hostname !== 'vdab.be') return null;
      const m = u.pathname.match(/^\/vindeenjob\/vacatures\/(\d+)(?:\/[^/]+)?\/?$/);
      return m ? { id: m[1] } : null;
    },
    api: ({ id }) => `https://www.vdab.be/rest/vindeenjob/v4/vacatures/${id}?preview=false`,
    // Without this key the answer is 403. It is in the code of VDAB's own page, and every visitor's browser sends it.
    headers: { 'vej-key-monitor': 'b277002f-e1fa-4fc5-868a-fdab633c3851' },
    // Open: 200 with gepubliceerd true. Closed: 200 with false and a status. Unknown id: 404 "NOT_FOUND".
    interpretStatuses: [200, 404],
    interpret: (json, { id }, status) => classifyVdabVacancy(json, id, status),
  },
  {
    id: '4dayweek',
    // 4dayweek.io/job/{slug}. The terms of the site keep software off this page and let it use the API.
    match(u) {
      const m = u.hostname === '4dayweek.io' ? u.pathname.match(/^\/job\/([a-z0-9-]+)\/?$/) : null;
      return m ? { slug: m[1] } : null;
    },
    api: ({ slug }) => `https://4dayweek.io/api/v2/jobs/${slug}`,
    interpretStatuses: [200, 404],
    interpret: (json, { slug }, status) => openOnBoard('4 Day Week', status, json?.slug === slug),
  },
  {
    id: 'jobtech',
    // arbetsformedlingen.se/platsbanken/annonser/{id}, of the Swedish employment service. The page is empty until its script ran.
    match(u) {
      const m = /^(?:www\.)?arbetsformedlingen\.se$/.test(u.hostname) ? u.pathname.match(/^\/platsbanken\/annonser\/(\d+)\/?$/) : null;
      return m ? { id: m[1] } : null;
    },
    api: ({ id }) => `https://jobsearch.api.jobtechdev.se/ad/${id}`,
    interpretStatuses: [200, 404],
    interpret: (json, { id }, status) => openOnBoard('Platsbanken', status, isSameId(json?.id, id), json?.removed === true),
  },
  {
    id: 'greenhouse-embedded',
    // Last in the list, so a board with its own entry answers for its own links.
    // The careers page of a company can have only gh_jid and no board. The redirect of the embed names the board, and the
    // job is still asked there, because a closed job can have that redirect too.
    acceptsHttp: true,
    match(u) {
      if (GREENHOUSE_BOARD_HOSTS.has(u.hostname)) {
        if (u.protocol !== 'https:' || !/^\/embed\/job_app\/?$/.test(u.pathname) || u.searchParams.has('for')) return null;
        const id = u.searchParams.get('token');
        return id && /^\d+$/.test(id) ? { id } : null;
      }
      if (/(^|\.)greenhouse\.io$/.test(u.hostname)) return null;
      if (OWN_ID_BOARDS.has(atsVendorOf(u.href))) return null;
      const id = u.searchParams.get('gh_jid');
      if (!id || !/^\d+$/.test(id)) return null;
      // The name of the domain (careers.stripe.com) is usually the board. A guess, so followEmbed checks that it exists.
      const labels = u.hostname.toLowerCase().split('.');
      const boardHint = labels.length >= 2 ? labels[labels.length - 2] : '';
      return /^[a-z0-9-]+$/.test(boardHint) ? { id, boardHint } : { id };
    },
    api: ({ id }) => `https://boards.greenhouse.io/embed/job_app?token=${id}`,
    accept: '*/*', // the first answer is a page or a redirect
    async followEmbed(res, { id, boardHint }, signal) {
      // A closed job has no redirect, so ask the board that the domain names, once it is known to exist.
      if (res.status === 404 && boardHint) {
        const board = await fetch(`https://boards-api.greenhouse.io/v1/boards/${boardHint}`, {
          headers: { 'user-agent': DEFAULT_USER_AGENT, accept: 'application/json' },
          redirect: 'error',
          signal,
        });
        await board.body?.cancel().catch(() => {});
        return board.status === 200 ? `https://boards-api.greenhouse.io/v1/boards/${boardHint}/jobs/${id}` : null;
      }
      if (res.status !== 301 && res.status !== 302) return null;
      let target;
      try { target = new URL(res.headers.get('location'), 'https://boards.greenhouse.io'); }
      catch { return null; }
      if (target.protocol !== 'https:' || !/(^|\.)greenhouse\.io$/.test(target.hostname)) return null;
      const board = target.searchParams.get('for');
      // isSafeValue() allows a slash, and a board is one part.
      if (!isSafeValue(board) || board.includes('/') || target.searchParams.get('token') !== id) return null;
      return `https://boards-api.greenhouse.io/v1/boards/${board}/jobs/${id}`;
    },
  },
];

// When each provider may be asked next, so callers queue and do not all go at once.
const nextRequestAt = new Map();

/**
 * Wait for this provider's next turn, and reserve the one after it.
 *
 * @param {string} providerId
 * @param {number} [intervalMs] - no value: no waiting
 * @returns {Promise<number>} milliseconds waited
 */
export async function throttleProviderRequest(providerId, intervalMs) {
  if (!intervalMs) return 0;
  const now = Date.now();
  const earliest = Math.max(now, nextRequestAt.get(providerId) ?? 0);
  nextRequestAt.set(providerId, earliest + intervalMs);
  const wait = earliest - now;
  if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
  return wait;
}

/**
 * What No Fluff Jobs says of one job. On a 404 only "DOES_NOT_EXIST" means gone.
 *
 * @param {any} posting - the parsed answer
 * @param {number} [httpStatus=200]
 * @returns {{ result: 'active' | 'expired' | 'uncertain', code: string, reason: string } | null} null: not readable
 */
export function classifyNoFluffJobsPosting(posting, httpStatus = 200) {
  if (!posting || typeof posting !== 'object' || typeof posting.status !== 'string' || !posting.status) return null;
  if (httpStatus === 404) {
    return posting.status === 'DOES_NOT_EXIST'
      ? { result: 'expired', code: 'nofluffjobs_api_gone', reason: 'No Fluff Jobs has no posting under this slug (404 DOES_NOT_EXIST)' }
      : null;
  }
  if (posting.status === 'PUBLISHED') {
    return { result: 'active', code: 'nofluffjobs_api_published', reason: 'No Fluff Jobs reports the posting published (live)' };
  }
  if (posting.status === 'EXPIRED') {
    const days = Number.isFinite(posting.expiredBeforeDays) ? ` ${posting.expiredBeforeDays} day(s) ago` : '';
    return { result: 'expired', code: 'nofluffjobs_api_expired', reason: `No Fluff Jobs reports the posting expired${days}` };
  }
  return {
    result: 'uncertain',
    code: 'nofluffjobs_status_unrecognised',
    reason: `No Fluff Jobs reports status ${String(posting.status)}; not a clear answer`,
  };
}

/**
 * A board that answers 404 for a job it does not have, and otherwise with the job itself.
 *
 * @param {string} board
 * @param {number} status
 * @param {boolean} same whether the answer is about this job
 * @param {boolean} [removed]
 * @returns {{ result: 'active' | 'expired', code: string, reason: string } | null} null: not readable
 */
export function openOnBoard(board, status, same, removed = false) {
  if (status === 404 || (same && removed)) return { result: 'expired', code: 'board_api_gone', reason: `${board} no longer has this job` };
  return same ? { result: 'active', code: 'board_api_open', reason: `${board} returns the job (live)` } : null;
}

// A number too large to be exact (a 19-digit Tencent id) never matches.
function isSameId(value, id) {
  if (typeof value === 'string') return value === id;
  return Number.isSafeInteger(value) && String(value) === id;
}

/**
 * What Tencent says of one job. E1005 is its answer for a job it does not have, also for an id that never existed.
 *
 * @param {any} json - the parsed answer
 * @param {string} postId
 * @returns {{ result: 'active' | 'expired' | 'uncertain', code: string, reason: string } | null} null: not readable
 */
export function classifyTencentPost(json, postId) {
  if (!json || typeof json !== 'object') return null;
  if (json.Code === 200 && isSameId(json.Data?.PostId, postId)) {
    return { result: 'active', code: 'tencent_api_active', reason: 'Tencent returns the posting (live)' };
  }
  if (json.Code === 500 && json.Data === 'E1005') {
    return { result: 'expired', code: 'tencent_api_e1005', reason: 'Tencent answers E1005: posting closed or removed' };
  }
  const data = typeof json.Data === 'string' ? json.Data.slice(0, 80) : json.Data === null ? 'null' : typeof json.Data;
  return {
    result: 'uncertain',
    code: 'tencent_answer_unrecognised',
    reason: json.Code === 200
      ? 'Tencent answers Code 200 without this PostId; not a clear answer'
      : `Tencent answers Code ${String(json.Code)}, Data ${data}; not a clear answer`,
  };
}

/**
 * What Meituan says of one job. A closed job keeps `status: 1` and its record; only `jobStatus` goes from "000" to "001".
 * `status: 0` also comes for a wrong request, so it is not proof.
 *
 * @param {any} json - the parsed answer
 * @param {string} jobUnionId
 * @returns {{ result: 'active' | 'expired' | 'uncertain', code: string, reason: string } | null} null: not readable
 */
export function classifyMeituanJob(json, jobUnionId) {
  if (!json || typeof json !== 'object') return null;
  if (json.status !== 1 || !isSameId(json.data?.jobUnionId, jobUnionId)) {
    return {
      result: 'uncertain',
      code: 'meituan_answer_unrecognised',
      reason: json.status === 1
        ? 'Meituan answers status 1 without this jobUnionId; not a clear answer'
        : `Meituan answers status ${String(json.status)}; not a clear answer`,
    };
  }
  if (json.data.jobStatus === '000') {
    return { result: 'active', code: 'meituan_api_open', reason: 'Meituan reports jobStatus "000" (live)' };
  }
  if (json.data.jobStatus === '001') {
    return { result: 'expired', code: 'meituan_api_closed', reason: 'Meituan reports jobStatus "001" (closed)' };
  }
  return {
    result: 'uncertain',
    code: 'meituan_answer_unrecognised',
    reason: `Meituan reports jobStatus ${String(json.data.jobStatus)}; not a clear answer`,
  };
}

/**
 * What VDAB says of one job. Not published and PASSIEF is closed. HANGEND can be a job that is not published yet, so it
 * is not proof. On a 404 only NOT_FOUND means gone.
 *
 * @param {any} json - the parsed answer
 * @param {string} id
 * @param {number} [httpStatus=200]
 * @returns {{ result: 'active' | 'expired' | 'uncertain', code: string, reason: string } | null} null: not readable, or another job
 */
export function classifyVdabVacancy(json, id, httpStatus = 200) {
  if (!json || typeof json !== 'object') return null;
  if (httpStatus === 404) {
    return json.code === 'NOT_FOUND'
      ? { result: 'expired', code: 'vdab_api_gone', reason: 'VDAB has no vacancy under this id (404 NOT_FOUND)' }
      : null;
  }
  if (!isSameId(json.referentie?.id, id) || typeof json.gepubliceerd !== 'boolean') return null;
  if (json.gepubliceerd) {
    return { result: 'active', code: 'vdab_api_published', reason: 'VDAB reports the vacancy published (live)' };
  }
  if (json.status === 'PASSIEF') {
    return { result: 'expired', code: 'vdab_api_closed', reason: 'VDAB reports the vacancy no longer published (PASSIEF)' };
  }
  if (json.status === 'HANGEND') {
    return { result: 'uncertain', code: 'vdab_api_pending', reason: 'VDAB reports the vacancy pending (HANGEND): not published, and not closed' };
  }
  return {
    result: 'uncertain',
    code: 'vdab_status_unrecognised',
    reason: `VDAB reports the vacancy unpublished with status ${String(json.status)}; not a clear answer`,
  };
}

/**
 * Whether Atlassian's list of open jobs has this one. An empty list is more likely a broken page than no jobs, and a row
 * without an id could be this job, so neither is proof.
 *
 * @param {any} html - the page with the list
 * @param {string} id
 * @returns {{ result: 'active' | 'expired' | 'uncertain', code: string, reason: string }}
 */
export function classifyAtlassianBoard(html, id) {
  const unreadable = { result: 'uncertain', code: 'atlassian_board_unreadable', reason: 'Atlassian jobs list page has no readable list of postings' };
  let items;
  try {
    items = parseAtlassianListings(html);
  } catch {
    return unreadable;
  }
  const ids = new Set();
  let missingIds = 0;
  for (const item of items) {
    const raw = item && typeof item === 'object' ? /** @type {any} */ (item).fields?.id : undefined;
    const value = typeof raw === 'string' || typeof raw === 'number' ? String(raw).trim() : '';
    if (value) ids.add(value);
    else missingIds += 1;
  }
  if (ids.size === 0) return unreadable;
  if (ids.has(String(id))) {
    return { result: 'active', code: 'atlassian_board_listed', reason: 'Atlassian jobs list includes the posting (live)' };
  }
  if (missingIds > 0) {
    return { result: 'uncertain', code: 'atlassian_board_partial', reason: `Atlassian jobs list has ${missingIds} posting(s) without a readable id, one of them could be this posting` };
  }
  return { result: 'expired', code: 'atlassian_board_unlisted', reason: 'Atlassian jobs list no longer includes the posting' };
}

/**
 * The address of the API for the link of a job, or null when the link is of no known system or has an unsafe part.
 * @param {string} rawUrl
 * @returns {{ ats: string, apiUrl: string, method: string, body?: string, parts: Record<string, string>, timeoutMs?: number, throttleMs?: number, accept?: string, headers?: Record<string, string>, followEmbed?: (res: Response, parts: Record<string, string>, signal?: AbortSignal) => Promise<string | null>, interpret?: (answer: any, parts: Record<string, string>, status: number) => { result: 'active' | 'expired' | 'uncertain', code: string, reason: string } | null, interpretStatuses?: number[] } | null}
 */
export function resolveAtsApi(rawUrl) {
  let u;
  try {
    u = new URL(rawUrl);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  const plainHttp = u.protocol === 'http:';
  for (const provider of ATS_PROVIDERS) {
    if (plainHttp && !provider.acceptsHttp) continue;
    const parts = provider.match(u);
    if (!parts) continue;
    // Every part goes into the address of a request, so none may lead to another host or path.
    if (!Object.values(parts).every(isSafeValue)) return null;
    return {
      ats: provider.id,
      apiUrl: provider.api(parts),
      method: provider.method || 'GET',
      body: provider.body?.(parts),
      parts,
      timeoutMs: provider.timeoutMs,
      throttleMs: provider.throttleMs,
      accept: provider.accept,
      headers: typeof provider.headers === 'function' ? provider.headers(parts) : provider.headers,
      followEmbed: provider.followEmbed,
      interpret: provider.interpret,
      interpretStatuses: provider.interpretStatuses,
    };
  }
  return null;
}

// The systems whose public address gives the text of the job. BambooHR and Himalayas have their own in resolveJdApi().
// One on each line, in alphabetical order, so that two changes seldom touch the same line.
export const JD_TEXT_API_ATS = new Set([
  '4dayweek',
  'ashby',
  'bamboohr',
  'greenhouse',
  'greenhouse-embedded',
  'hibob',
  'himalayas',
  'hirehive',
  'jobtech',
  'lever',
  'smartrecruiters',
  'ultipro',
  'workable',
  'workable-short',
  'workday',
  'zoho-recruit',
]);

const refusedBy = (status) => ({ result: 'uncertain', code: 'access_blocked', reason: `The hiring system refused to answer (HTTP ${status})` });

/**
 * Ask a site that keeps the page of a closed job up whether this job is still open.
 * @param {string} url
 * @returns {Promise<{ result: 'active' | 'expired' | 'uncertain', code: string, reason: string } | null>}
 *   null: no such site, or no clear answer. `access_blocked`: the site said no.
 */
export async function checkLivenessViaApi(url) {
  const resolved = resolveAtsApi(url);
  if (!resolved?.interpret) return null;
  const { ats, apiUrl, method, body, parts, interpret, interpretStatuses = [200], timeoutMs = TIMEOUT_MS, throttleMs, accept = 'application/json', headers } = resolved;
  // Before the time limit starts, which is for the request itself.
  await throttleProviderRequest(ats, throttleMs);
  try {
    const res = await fetch(apiUrl, {
      method,
      headers: { 'user-agent': DEFAULT_USER_AGENT, accept, ...headers },
      body,
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (isRefusal(res)) return refusedBy(res.status);
    if (!interpretStatuses.includes(res.status)) return null;
    return interpret(accept === 'text/html' ? await res.text() : await res.json(), parts, res.status);
  } catch {
    return null; // no answer, a redirect, or one that cannot be read
  }
}
