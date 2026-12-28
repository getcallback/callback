// @ts-check
/**
 * liveness-api.mjs — the public address where a hiring system gives one posting.
 *
 * resolveAtsApi() turns the link of a posting into that address, for everything
 * that reads a posting without a browser. checkLivenessViaApi() asks the few
 * sites that keep the page of a closed job up, text and button too, whether
 * the job is still open.
 *
 * A false "closed" is the worse mistake: the person misses a real job. Only
 * the site's own word for closed counts, and anything unclear is null.
 *
 * The address is built from a fixed host and parts of the link that hold only
 * safe characters (no slash, no "..").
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
// Strict path-segment charset. Anything with a slash, dot-dot, or other char is
// rejected before it can reach the fixed-host API URL template. The one escape
// allowed is %20, because some Ashby org slugs contain a space. A space
// cannot end a segment or form a traversal; %2F and every other escape still fail.
const SAFE_SEGMENT = /^(?:[A-Za-z0-9._-]|%20)+$/;

// Most providers extract single path segments (SAFE_SEGMENT covers those directly).
// Workday's job path is genuinely multi-segment (a location slug + a title slug,
// e.g. "Toronto-ON-CAN/Agentic-AI-Engineer_R260010125"), so a `parts` value may
// itself contain slashes. This still validates every individual segment against
// the same strict charset (and rejects ".." in any of them) — it only relaxes
// "no slash at all" to "no *unsafe* content between slashes", so the traversal/
// injection guarantee is unchanged.
function isSafeValue(v) {
  if (typeof v !== 'string' || v.length === 0) return false;
  // SAFE_SEGMENT's charset includes "." (some real segments use dots), so ".."
  // alone passes that regex — same as the single-segment guard in
  // resolveAtsApi below, the explicit `!includes('..')` check per segment is
  // load-bearing, not redundant with the regex test.
  return v.split('/').every((seg) => seg.length > 0 && SAFE_SEGMENT.test(seg) && !seg.includes('..'));
}

// Each ATS: detect its posting URL, then map to a public API URL.
// `match` returns the extracted path params (or null); `api` builds the FIXED-host URL.
// Optional per-provider fields:
//   `acceptsHttp` — take a plain http link too. Only for a provider whose API
//                  host is fixed.
//   `timeoutMs`  — a longer time limit, for a slow API.
//   `throttleMs` — minimum interval between our requests to this provider.
//   `accept`     — override the Accept header (providers that answer in HTML).
//   `headers`    — extra request headers, or a function of the extracted
//                  params that returns them (see the `hibob` entry).
//   `method`, `body` — for an endpoint that only answers a POST (see the `meituan` entry).
//   `followEmbed` — reads the API URL from the answer of a first request.
//   `interpret`  — only for a site that keeps the page of a closed job up: what
//                  its answer (JSON, or the text of a page) says of this posting.
//   `interpretStatuses` — the statuses `interpret` reads; defaults to [200].
const GREENHOUSE_BOARD_HOSTS = new Set([
  'boards.greenhouse.io',
  'boards.eu.greenhouse.io',
  'job-boards.greenhouse.io',
  'job-boards.eu.greenhouse.io',
]);
const SR_POSTING_PATH_RE = /^\/([^/]+)\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[A-Za-z0-9]+)(?:-[^/]*)?\/?$/i;

// A Workday apply link is the posting path plus /apply (and further steps such as
// /apply/useMyLastApplication). The CXS job endpoint has no such resource, so the
// suffix would make a live posting answer 404 and read as removed.
function withoutApplySuffix(jobPath) {
  return jobPath.replace(/\/apply(?:\/.*)?$/i, '');
}

// Boards whose own link names the posting, so a gh_jid on it is a leftover (ids from
// ats-vendor.mjs, or the hostname where it has none). Not every such board is here.
// A site that can front another ATS, such as CareerPuck, must stay off the list.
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
    // A 404 here does not mean closed: Lever leaves its confidential postings out of this API.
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
    // apply.workable.com/j/{shortcode}[/apply] is the share link, and it carries no
    // account. Following its own redirect yields /{account}/j/{shortcode},
    // which names the account the v2 endpoint needs.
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
    // jobs.ashbyhq.com/{org}/{jobId}[/application]. Ashby's public posting API is
    // ORG-level (the whole job board), so `api` maps to the board and the reader
    // looks for {jobId} in it.
    match(u) {
      if (atsVendorOf(u.href) !== 'ashby' || u.hostname !== 'jobs.ashbyhq.com') return null;
      const m = u.pathname.match(/^\/([^/]+)\/([^/]+)(?:\/application)?\/?$/);
      return m ? { org: m[1], jobId: m[2] } : null;
    },
    api: ({ org }) => `https://api.ashbyhq.com/posting-api/job-board/${org}`,
    // Ashby's posting-api has a server-side latency floor and rate-limits repeated
    // unauthenticated hits (see engine/providers/ashby.mjs), so it gets more time.
    timeoutMs: 20_000,
  },
  {
    id: 'workday',
    // {tenant}.{shard}.myworkdayjobs.com[/{xx-XX}]/{site}/job/{jobPath...}
    // {shard}.myworkdaysite.com[/{xx-XX}]/recruiting/{tenant}/{site}/job/{jobPath...}
    // Mirrors the tenant/shard/site detection in engine/providers/workday.mjs, but for a
    // single posting rather than the board-wide CXS search endpoint.
    //
    // jobPath is intentionally multi-segment (Workday encodes a location slug and
    // a title slug as separate path parts, e.g.
    // "Toronto-ON-CAN/Agentic-AI-Engineer_R260010125") — isSafeValue (not the
    // single-segment SAFE_SEGMENT check other providers use directly) validates
    // it component-by-component.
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
      // A hyphenated host serves an underscored tenant id (see cxsTenantFromHost).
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
    // {tenant}.zohorecruit.<regional tld>/jobs/{portal}/{id}[/{slug}]. Zoho Recruit has no
    // JSON endpoint; the posting page itself embeds the record (see
    // engine/providers/zoho-recruit.mjs), so `api` is that page.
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
    // <tenant>.hirehive.com/<title-slug>-<shortid> reads the tenant's per-posting
    // v2 API (`job_<shortid>`); /job/<number>[/<title-slug>] reads the v1 API by
    // that number.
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
    // {host}/{tenant}/JobBoard/{boardId}/OpportunityDetail?opportunityId={id}, the
    // URL engine/providers/ultipro.mjs writes. Like Zoho Recruit, UKG has no per-posting
    // JSON endpoint: the detail page embeds the record (see engine/providers/ultipro.mjs).
    match(u) {
      if (!ULTIPRO_HOST_RE.test(u.hostname)) return null;
      const m = u.pathname.match(/^\/([^/]+)\/JobBoard\/([^/]+)\/OpportunityDetail\/?$/);
      const id = u.searchParams.get('opportunityId');
      if (!m || !id || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return null;
      // UKG reads the id in any case and answers with the record's own lower-case id.
      return { host: u.hostname, tenant: m[1], boardId: m[2], id: id.toLowerCase() };
    },
    api: ({ host, tenant, boardId, id }) => `https://${host}/${tenant}/JobBoard/${boardId}/OpportunityDetail?opportunityId=${id}`,
    accept: 'text/html',
  },
  {
    id: 'atlassian',
    // www.atlassian.com/company/careers/details/{id}, the URL engine/providers/atlassian.mjs
    // writes. The details page answers 200 with the full posting and its Apply
    // button even after the posting has left the jobs list, so neither the
    // status nor the browser can tell. The jobs list page is the source of
    // truth: `api` is that fixed page, and `interpret` checks whether {id} is
    // in it. {id} never reaches the request URL.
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
    // {tenant}.careers.hibob.com/jobs/{uuid}[/apply], the URL engine/providers/hibob.mjs
    // writes. The posting page reads only this endpoint. The `companyidentifier`
    // header names the tenant; without it the answer is 401.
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
    // nofluffjobs.com/pl/job/{slug}, the address of a posting, and
    // the same posting under /job/{slug} or another language prefix.
    //
    // The browser reads this board backwards. A live posting puts "Aplikuj"
    // inside a <header> (the posting's own apply block), which the control walk
    // skips as page chrome: 40 of 40 live postings read no_apply_control on
    // 2026-10-18. A closed posting answers 200 and then moves to a search page
    // (/pl/?criteria=...), where an "APLIKUJ ›" promo link reads as an Apply
    // control: 42 of 59 closed postings read active. The board's public
    // per-posting API needs no browser and says which it is.
    match(u) {
      if (u.hostname !== 'nofluffjobs.com' && u.hostname !== 'www.nofluffjobs.com') return null;
      const m = u.pathname.match(/^\/(?:[a-z]{2}\/)?job\/([A-Za-z0-9-]+)\/?$/);
      return m ? { slug: m[1] } : null;
    },
    api: ({ slug }) => `https://nofluffjobs.com/api/posting/${slug}`,
    // Measured 2026-10-18: a live posting answers 200 with status "PUBLISHED", a
    // closed one 200 with status "EXPIRED" (and expiredBeforeDays), and a slug the
    // board does not have 404 {"status":"DOES_NOT_EXIST"}. The 404 body is read
    // too, so only that answer closes a posting.
    interpretStatuses: [200, 404],
    interpret: (posting, _parts, status) => classifyNoFluffJobsPosting(posting, status),
  },
  {
    id: 'tencent',
    // careers.tencent.com/jobdesc.html?postId={id}, the address of a posting.
    // The API's own PostURL is usually plain http (1,920
    // of 2,250 postings on 2026-10-18). The API host is fixed, so the page's
    // scheme is accepted, as for greenhouse-embedded.
    //
    // The browser reads this board wrong both ways: a live posting's
    // 申请岗位 is not an Apply label it knows (no_apply_control),
    // and a closed posting moves to /404.html served with a 200 (uncertain). The per-posting endpoint the page
    // itself calls tells the two apart.
    acceptsHttp: true,
    match(u) {
      if (u.hostname !== 'careers.tencent.com' || u.pathname !== '/jobdesc.html') return null;
      const id = u.searchParams.get('postId');
      return id && /^\d+$/.test(id) ? { id } : null;
    },
    api: ({ id }) => `https://careers.tencent.com/tencentcareer/api/post/ByPostId?postId=${id}&language=zh-cn`,
    // Measured 2026-10-18: a live posting answers 200 {"Code":200,"Data":{…}},
    // a closed one HTTP 500 {"Code":500,"Data":"E1005"}.
    interpretStatuses: [200, 500],
    throttleMs: 1_000,
    interpret: (json, { id }) => classifyTencentPost(json, id),
  },
  {
    id: 'meituan',
    // zhaopin.meituan.com/web/position/detail?jobUnionId={id}, the address of
    // a posting. The browser misses a live posting's 立即申请
    // (no_apply_control), and a closed posting's page
    // keeps the same button, so no Apply label can tell the two apart.
    // The getJobDetail endpoint the page calls can, and it only answers a POST
    // (a GET gets status 0 "请求方式不正确！").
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
    // www.vdab.be/vindeenjob/vacatures/{id}, the address of a posting;
    // older links add a title slug after the id.
    //
    // A closed vacancy keeps its page and its "Solliciteer nu" button, and only
    // a banner says it is closed, "Deze vacature is niet meer gepubliceerd". The browser reads the page while it renders: on 2026-10-22 it
    // read 13 of 87 loads of unpublished vacancies active (the button rendered
    // before the banner) and 5 no_apply_control, as it did 2 of 40 loads of
    // published ones. The detail endpoint the page itself calls has no render
    // to wait for.
    match(u) {
      if (u.hostname !== 'www.vdab.be' && u.hostname !== 'vdab.be') return null;
      const m = u.pathname.match(/^\/vindeenjob\/vacatures\/(\d+)(?:\/[^/]+)?\/?$/);
      return m ? { id: m[1] } : null;
    },
    api: ({ id }) => `https://www.vdab.be/rest/vindeenjob/v4/vacatures/${id}?preview=false`,
    // Without the key the endpoint answers 403, and the check ends there.
    // The key every visitor's browser sends: VDAB's own page has it in its code.
    headers: { 'vej-key-monitor': 'b277002f-e1fa-4fc5-868a-fdab633c3851' },
    // Measured 2026-10-22: a published vacancy answers 200 with gepubliceerd
    // true, an unpublished one 200 with gepubliceerd false and a status, and an
    // id VDAB never had 404 {"code":"NOT_FOUND"}. The 404 body is read too, so
    // that a 404 saying anything else does not close the vacancy.
    interpretStatuses: [200, 404],
    interpret: (json, { id }, status) => classifyVdabVacancy(json, id, status),
  },
  {
    id: 'greenhouse-embedded',
    // Last in the list, so a board with its own entry answers for its own links.
    // Company careers pages can expose only gh_jid, with no Greenhouse board.
    // The embed redirect supplies the board; a second per-job API request is
    // still required because even closed jobs can have an embed redirect.
    // Scanners often record these pages as plain http (http://block.xyz/careers/
    // jobs/N?gh_jid=N); only the gh_jid matters and both API hosts are fixed, so
    // the page's scheme is accepted.
    acceptsHttp: true,
    match(u) {
      if (GREENHOUSE_BOARD_HOSTS.has(u.hostname)) {
        if (u.protocol !== 'https:' || !/^\/embed\/job_app\/?$/.test(u.pathname) || u.searchParams.has('for')) return null;
        const id = u.searchParams.get('token');
        return id && /^\d+$/.test(id) ? { id } : null;
      }
      if (/(^|\.)greenhouse\.io$/.test(u.hostname)) return null;
      // On these boards the link's path is the posting; a gh_jid in the query is a leftover.
      if (OWN_ID_BOARDS.has(atsVendorOf(u.href))) return null;
      const id = u.searchParams.get('gh_jid');
      if (!id || !/^\d+$/.test(id)) return null;
      // The careers domain's name (block.xyz, careers.stripe.com) is the usual
      // board slug. It is only a guess, so followEmbed uses it only after the
      // embed endpoint has no public job under this id, and only when that
      // board exists.
      const labels = u.hostname.toLowerCase().split('.');
      const boardHint = labels.length >= 2 ? labels[labels.length - 2] : '';
      return /^[a-z0-9-]+$/.test(boardHint) ? { id, boardHint } : { id };
    },
    api: ({ id }) => `https://boards.greenhouse.io/embed/job_app?token=${id}`,
    accept: '*/*', // the first answer is a page or a redirect
    async followEmbed(res, { id, boardHint }, signal) {
      // A closed job answers the embed with 404 and no board, so the per-job
      // API is asked on the board the careers domain names, once that board is
      // known to exist.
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
      // The board is one URL path segment. isSafeValue also accepts Workday's
      // multi-segment paths, so reject a decoded slash here explicitly.
      if (!isSafeValue(board) || board.includes('/') || target.searchParams.get('token') !== id) return null;
      return `https://boards-api.greenhouse.io/v1/boards/${board}/jobs/${id}`;
    },
  },
];

// Reserved send times per provider, so back-to-back callers queue behind each
// other instead of all reading the same "last request" timestamp and firing
// together.
const nextRequestAt = new Map();

/**
 * Wait until this provider's next request slot, then reserve the one after it.
 *
 * @param {string} providerId
 * @param {number} [intervalMs] - minimum spacing; falsy means no throttling
 * @returns {Promise<number>} milliseconds actually waited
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
 * Decide liveness for one No Fluff Jobs posting from its /api/posting/{slug} answer.
 * Pure + deterministic (no I/O).
 *
 * "PUBLISHED" is live and "EXPIRED" is the board's own word for closed; on a 404,
 * only "DOES_NOT_EXIST" says the posting is gone. Any other status on a 200 is
 * uncertain. A body with no status, and a 404 saying anything else, return null.
 *
 * @param {any} posting - the parsed per-posting API response
 * @param {number} [httpStatus=200] - the response's HTTP status (200 or 404)
 * @returns {{ result: 'active' | 'expired' | 'uncertain', code: string, reason: string } | null}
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

// True when an id read from a board's answer is THIS posting's id: the same
// string, or a safe integer that prints as it. An array, an object, or a number
// too large to be exact (a 19-digit Tencent id parsed as a number) never matches.
function isSameId(value, id) {
  if (typeof value === 'string') return value === id;
  return Number.isSafeInteger(value) && String(value) === id;
}

/**
 * Decide liveness for one Tencent posting from its ByPostId answer (HTTP 200 or
 * 500). Pure + deterministic (no I/O).
 *
 * `Code 200` carrying THIS PostId is live. `Code 500` with `Data: "E1005"` is
 * the board's answer for a posting it no longer has; an id that never existed
 * gets it too. Any other readable answer, a Code 200 for another PostId
 * included, stays uncertain. An unreadable body returns null.
 *
 * @param {any} json - parsed ByPostId body
 * @param {string} postId - the postId query parameter of the posting URL
 * @returns {{ result: 'active' | 'expired' | 'uncertain', code: string, reason: string } | null}
 */
export function classifyTencentPost(json, postId) {
  if (!json || typeof json !== 'object') return null;
  if (json.Code === 200 && isSameId(json.Data?.PostId, postId)) {
    return { result: 'active', code: 'tencent_api_active', reason: 'Tencent returns the posting (live)' };
  }
  if (json.Code === 500 && json.Data === 'E1005') {
    return { result: 'expired', code: 'tencent_api_e1005', reason: 'Tencent answers E1005: posting closed or removed' };
  }
  // Data is a string on every non-200 answer seen; name anything else by its type.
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
 * Decide liveness for one Meituan posting from its getJobDetail answer.
 * Pure + deterministic (no I/O).
 *
 * A closed posting keeps `status: 1` and its whole record; only `jobStatus`
 * changes, from "000" (live) to "001" (closed). Any other readable answer
 * (another jobStatus, a record for another id, or `status: 0` "职位已下线或不存在！",
 * seen only for ids that never existed and for a wrong request method) stays
 * uncertain. An unreadable body returns null.
 *
 * @param {any} json - parsed getJobDetail body
 * @param {string} jobUnionId - the jobUnionId query parameter of the posting URL
 * @returns {{ result: 'active' | 'expired' | 'uncertain', code: string, reason: string } | null}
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
 * Decide liveness for one VDAB vacancy from its detail answer (HTTP 200 or 404).
 * Pure + deterministic (no I/O).
 *
 * `gepubliceerd` is what the page's closed banner reports ("Deze vacature is
 * niet meer gepubliceerd"): true is live. An unpublished vacancy's `status`
 * says why. PASSIEF is closed. HANGEND (pending) also covers vacancies VDAB has
 * not published yet, so it stays uncertain, as any other unpublished status does.
 * On a 404, only NOT_FOUND says the id is gone. A record for another vacancy, or
 * one without the flag, returns null.
 *
 * @param {any} json - the parsed detail response
 * @param {string} id - the vacancy id from the posting URL
 * @param {number} [httpStatus=200] - the response's HTTP status (200 or 404)
 * @returns {{ result: 'active' | 'expired' | 'uncertain', code: string, reason: string } | null}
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
 * Decide liveness for one Atlassian posting from the jobs list page.
 * Pure + deterministic (no I/O).
 *
 * The list page embeds every open posting (see engine/providers/atlassian.mjs). If
 * {id} is in the list, the posting is live. If the list parsed, every row has
 * an id and none is {id}, the posting is closed. A page that does not parse
 * (a markup change, an error page), an empty list, or a list with a row
 * whose id cannot be read is uncertain. An empty list more likely means a broken page than a closed board, and a row
 * without an id could be this posting.
 *
 * @param {any} html - the jobs list page's body
 * @param {string} id - the numeric posting id from the details URL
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
 * Map a posting URL to its ATS API URL, or null if it is not a known ATS posting
 * (or any extracted segment fails the strict charset). Pure + deterministic.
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
    // Plain http resolves only for a provider that opts in: one whose API host is
    // fixed and never derived from the page URL, so the page's scheme is irrelevant.
    if (plainHttp && !provider.acceptsHttp) continue;
    const parts = provider.match(u);
    if (!parts) continue;
    // SSRF guard: every derived value must be safe — a single path segment for
    // most providers, or (Workday) a slash-separated sequence of safe segments.
    // isSafeValue enforces the same charset + no-".." rule either way.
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

// ATS ids whose public API returns the actual JD body. Greenhouse (`content`), Lever (`descriptionPlain`), Ashby
// (`descriptionPlain` on the org board), Workday (`jobPostingInfo.jobDescription`
// on the per-job CXS endpoint) and SmartRecruiters (`jobAd.sections`) all ship
// full text for free in the same payload resolveAtsApi() already points at.
// greenhouse-embedded (a company careers page carrying only `?gh_jid=`) reaches
// the same per-job Greenhouse endpoint once its embed redirect names the board.
// Zoho Recruit has no JSON API; the posting page resolveAtsApi() points at
// embeds the record with its HTML `Job_Description`. UltiPro is the same: its
// detail page embeds the `CandidateOpportunityDetail` record with its HTML
// `Description`. HiBob's per-posting endpoint carries the posting's HTML
// description, responsibilities, requirements and benefits.
// Workable canonical and share links expose description, requirements and benefits
// on the per-posting v2 API, after the existing guarded account-resolution hop.
// HireHive, BambooHR and Himalayas expose the description in per-posting APIs.
// The last two also have JD-specific routes in resolveJdApi().
//
// One ATS per line, in alphabetical order: PRs that add different ATSes then
// touch different lines, which reduces merge conflicts.
export const JD_TEXT_API_ATS = new Set([
  'ashby',
  'bamboohr',
  'greenhouse',
  'greenhouse-embedded',
  'hibob',
  'himalayas',
  'hirehive',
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
 *   null = not a posting on such a site, or no clear answer. `access_blocked` = the site said no.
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
