/**
 * The board that a link to one job belongs to: https://jobs.lever.co/acme/<id>
 * gives https://jobs.lever.co/acme.
 */
import { atsVendorOf } from '../ats-vendor.mjs';
import { resolveSite as resolveAdpMyjobsSite } from '../providers/adp-myjobs.mjs';
import { boardPermalinkOf as careerPuckPermalinkOf } from '../providers/careerpuck.mjs';
import { parseComeetCareersPage } from '../providers/comeet.mjs';
import { resolveConfig as resolveCsodConfig } from '../providers/csod.mjs';
import { resolveBoard as resolveDarwinboxBoard } from '../providers/darwinbox.mjs';
import deel from '../providers/deel.mjs';
import greenhouse from '../providers/greenhouse.mjs';
import { hireHiveTenantOf } from '../providers/hirehive.mjs';
import { resolveHibobTenant } from '../providers/hibob.mjs';
import { resolveHomerunFeedUrl } from '../providers/homerun.mjs';
import kula from '../providers/kula.mjs';
import manatal from '../providers/manatal.mjs';
import { resolveSite as resolveOracleSite } from '../providers/oraclecloud.mjs';
import { resolvePaycomClientKey } from '../providers/paycom.mjs';
import { resolveBoard as resolveTalentlinkBoard } from '../providers/talentlink.mjs';
import { extractClient as extractTrakstarClient } from '../providers/trakstar.mjs';
import { resolveWidgetUrl as resolveSoftgardenWidgetUrl } from '../providers/softgarden.mjs';

// Vendors whose provider reads only HTTPS boards. Every one serves its boards
// over HTTPS, so an http:// posting link is upgraded instead of becoming a
// board that detect() refuses.
const HTTPS_VENDORS = new Set([
  'adp-workforcenow', 'applicantpro', 'breezy', 'careerpuck', 'comeet', 'csod', 'darwinbox', 'deel', 'gem', 'homerun',
  'inhire', 'inrecruiting', 'jazzhr', 'jobvite', 'join', 'keka', 'kula', 'manatal', 'oraclecloud', 'paycom',
  'personio', 'polymer', 'recruitee', 'taleez', 'teamtailor', 'trakstar', 'varbi', 'workable', 'zoho-recruit',
]);

// Vendors whose provider reads the board from the tenant subdomain alone, so
// every posting on one board reduces to the same origin.
const TENANT_ORIGIN_VENDORS = new Set([
  'applicantpro', 'breezy', 'inhire', 'inrecruiting', 'jazzhr', 'keka', 'personio',
  'recruitee', 'taleez', 'teamtailor', 'varbi', 'zoho-recruit',
]);

// Vendors whose provider reads the board slug from the first path segment.
// A first segment in the set is a platform route, not a board (Workable's
// `/j/<shortcode>` feed links name no company).
const FIRST_SEGMENT_VENDORS = new Map([
  ['ashby', new Set()],
  ['jobvite', new Set(['api'])],
  ['lever', new Set()],
  ['workable', new Set(['api', 'j'])],
]);

// Vendors with exactly one board host: a URL on the vendor's other (API) host
// carries no board slug in its path.
const BOARD_HOST_OF = { gem: 'jobs.gem.com', polymer: 'jobs.polymer.co' };

/**
 * Convert a posting URL into the board-shaped URL expected by the
 * corresponding provider. Unknown vendors keep the original URL.
 */
export function atsBoardUrlOf(rawUrl, vendor = atsVendorOf(rawUrl)) {
  let u;
  try { u = new URL(rawUrl); } catch { return null; }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  u.hostname = u.hostname.replace(/\.$/, '');
  if (HTTPS_VENDORS.has(vendor)) u.protocol = 'https:';

  const parts = u.pathname.split('/').filter(Boolean);
  if (vendor === 'greenhouse') {
    // Older Greenhouse postings use boards.greenhouse.io, but the current
    // provider detects the public boards API at job-boards.greenhouse.io.
    if (u.hostname.toLowerCase() === 'boards.greenhouse.io') {
      u.hostname = 'job-boards.greenhouse.io';
    }
    if (parts[0]?.toLowerCase() === 'embed') {
      // An embed link (/embed/job_app?for=acme&token=…) names its board in
      // ?for=, which the provider reads the same way; "embed" is the route.
      // A link the provider refuses gives nothing: one with no board would
      // become a dead /embed board shared by every such link, and one whose
      // board breaks the provider's slug rules (for=acme%2Fother) would read
      // as the board its first segment names.
      if (!greenhouse.detect({ careers_url: u.href })) return null;
      u.pathname = `/${u.searchParams.get('for').trim()}`;
    } else if (parts[0]) u.pathname = `/${parts[0]}`;
  } else if (FIRST_SEGMENT_VENDORS.has(vendor)) {
    // The Jobvite provider reads a board from jobs.jobvite.com/<slug> only; an
    // app.jobvite.com feed URL works as `api:`, never as a careers_url.
    if (vendor === 'jobvite' && u.hostname.toLowerCase() !== 'jobs.jobvite.com') return null;
    // A bare host names no board; the provider would refuse it.
    if (!parts[0] || FIRST_SEGMENT_VENDORS.get(vendor).has(parts[0].toLowerCase())) return null;
    u.pathname = `/${parts[0]}`;
  } else if (Object.hasOwn(BOARD_HOST_OF, vendor)) {
    if (u.hostname.toLowerCase() !== BOARD_HOST_OF[vendor] || !parts[0]) return null;
    u.pathname = `/${parts[0]}`;
  } else if (vendor === 'manatal') {
    // careers-page.com and www.careers-page.com name one board. A URL the
    // provider refuses (port, credentials, bad slug) gives nothing.
    if (!manatal.detect({ careers_url: u.href })) return null;
    u.hostname = 'www.careers-page.com';
    u.pathname = `/${parts[0]}`;
  } else if (vendor === 'join') {
    if (parts[0] !== 'companies' || !parts[1]) return null;
    u.pathname = `/companies/${parts[1]}`;
  } else if (vendor === 'homerun') {
    // <slug>.homerun.co and feed.homerun.co/<slug> are one board; the provider
    // maps both to the feed URL, so the answer uses that one spelling.
    return resolveHomerunFeedUrl({ careers_url: u.href });
  } else if (vendor === 'deel' || vendor === 'kula') {
    // A posting (jobs.deel.com/<slug>/job-details/<id>/overview,
    // careers.kula.ai/<slug>/<id>) sits under the tenant board, which the
    // provider reads from the first path segment alone; a link it refuses
    // gives nothing. Kula's detect() names the board's feed, so the answer is
    // the board page that feed belongs to.
    const detected = (vendor === 'deel' ? deel : kula).detect({ careers_url: u.href });
    if (!detected) return null;
    return vendor === 'deel' ? detected.url : detected.url.replace(/\/feed$/, '');
  } else if (vendor === 'softgarden') {
    // A posting ({tenant}.softgarden.io/job/<id>/<slug>) belongs to the
    // tenant's jobs widget, which lists every posting: the provider reads any
    // softgarden URL as that widget, so the answer is the widget URL itself.
    return resolveSoftgardenWidgetUrl({ careers_url: u.href });
  } else if (vendor === 'darwinbox') {
    // Every posting (…/ms/candidatev2/<companyId>/careers/jobDetails/<id>)
    // belongs to the company's allJobs board, the URL the provider reads.
    const board = resolveDarwinboxBoard({ careers_url: u.href });
    return board ? `${board.origin}/ms/candidatev2/${board.companyId}/careers/allJobs` : null;
  } else if (vendor === 'paycom') {
    // A posting (…/portal/<clientKey>/jobs/<id>) names the client key; the
    // provider reads that tenant's career page, so the answer is that page.
    const key = resolvePaycomClientKey({ careers_url: u.href });
    return key ? `https://www.paycomonline.net/v4/ats/web.php/portal/${key}/career-page` : null;
  } else if (vendor === 'careerpuck') {
    // A posting (/job-board/<permalink>/job/<id>) belongs to the board at
    // /job-board/<permalink>; the provider reads only the permalink.
    const permalink = careerPuckPermalinkOf(u.href);
    return permalink ? `https://app.careerpuck.com/job-board/${permalink}` : null;
  } else if (vendor === 'adp-workforcenow') {
    // The tenant lives in the query (cid, ccId, lang), which the generic
    // cleanup below would drop; keep those three and nothing else.
    const cid = u.searchParams.get('cid');
    const ccId = u.searchParams.get('ccId');
    if (!cid || !ccId) return null;
    const lang = u.searchParams.get('lang');
    const board = new URL(`${u.origin}/mascsr/default/mdf/recruitment/recruitment.html`);
    board.searchParams.set('cid', cid);
    board.searchParams.set('ccId', ccId);
    if (lang) board.searchParams.set('lang', lang);
    return board.href;
  } else if (vendor === 'adp-myjobs') {
    // Every posting of a career site (/<site>/cx/job-details?reqId=<id>) is one
    // board: the provider reads the site from the first path segment of an
    // HTTPS URL and lists all its requisitions. A route that names no site
    // (/public/…) gives nothing.
    u.protocol = 'https:';
    const site = resolveAdpMyjobsSite({ careers_url: u.href });
    return site ? `https://myjobs.adp.com/${site}/cx/job-listing` : null;
  } else if (vendor === 'comeet') {
    // A posting (www.comeet.com/jobs/<slug>/<uid>/<title>/<posting uid>) sits
    // under the tenant's careers page, which the provider reads the
    // careers-api token from. A careers-api URL gives nothing: it is not a
    // page anyone browses, and a scan-history row never holds one.
    u.protocol = 'https:';
    const tenant = parseComeetCareersPage(u.href);
    return tenant ? `https://www.comeet.com/jobs/${tenant.slug}/${tenant.uid}` : null;
  } else if (vendor === 'workday') {
    // The provider reads three board forms (engine/providers/workday.mjs):
    //   {tenant}.{wdN}.myworkdayjobs.com[/{locale}]/{site}
    //   {host}.{wdN}.myworkdayjobs.com/wday/cxs/{tenant}/{site}, the CXS API,
    //     whose first segment is the route, not the site
    //   {wdN}.myworkdaysite.com/recruiting/{tenant}/{site}, the tenant in the path
    // A posting link keeps the board form it came from. A link copied from the
    // browser starts with a locale (/en-US/recruiting/...), which is
    // dropped so every link of the same board is spelled one way — the board
    // form the entry names, which engine/providers/workday.mjs reads with or without
    // the locale.
    const segments = /^[a-z]{2}-[A-Z]{2}$/.test(parts[0] || '') ? parts.slice(1) : parts;
    if (u.hostname.toLowerCase().endsWith('.myworkdaysite.com')) {
      if (segments[0] !== 'recruiting' || !/^[\w-]+$/.test(segments[1] || '') || !segments[2]) return null;
      u.pathname = `/recruiting/${segments[1]}/${segments[2]}`;
    } else if (segments[0] === 'wday' && segments[1] === 'cxs') {
      if (!/^[\w-]+$/.test(segments[2] || '') || !segments[3]) return null;
      u.pathname = `/wday/cxs/${segments[2]}/${segments[3]}`;
    } else if (segments[0]) {
      u.pathname = `/${segments[0]}`;
    }
  } else if (vendor === 'successfactors') {
    // A classic career site (career<N>.successfactors.eu/career?company=<id>)
    // gives nothing: its robots.txt closes every address.
    const host = u.hostname.toLowerCase();
    const sapHost = ['successfactors.eu', 'successfactors.com'].some((d) => host === d || host.endsWith(`.${d}`));
    if (sapHost && u.pathname.replace(/\/+$/, '').toLowerCase() === '/career') return null;
    const endpointAt = parts.findIndex((part) => /^(?:job|search|tile-search-results|services)$/i.test(part));
    u.pathname = endpointAt > 0 ? `/${parts.slice(0, endpointAt).join('/')}` : '/';
  } else if (vendor === 'oraclecloud') {
    // Every posting of a site (…/sites/<site>/job/<id>) is one board: the
    // provider fetches the site's requisition list, never a single job.
    const site = resolveOracleSite({ careers_url: u.href });
    return site ? `https://${site.host}/hcmUI/CandidateExperience/${site.lang}/sites/${site.siteNumber}` : null;
  } else if (vendor === 'csod') {
    // A posting (…/careersite/<id>/home/requisition/<n>?c=<corp>) names its
    // career site; the provider's home URL keeps the corp name, which the
    // generic cleanup below would drop with the query.
    return resolveCsodConfig({ careers_url: u.href })?.homeUrl ?? null;
  } else if (vendor === 'trakstar') {
    // <client>.hire.trakstar.com, the legacy <client>.recruiterbox.com and the
    // openings API's ?client_name= all name one board. The provider's parser
    // applies its path, slug and reserved-label rules; the answer uses the
    // current tenant host.
    const client = extractTrakstarClient(u.href);
    return client ? `https://${client}.hire.trakstar.com` : null;
  } else if (TENANT_ORIGIN_VENDORS.has(vendor)) {
    // www.applicantpro.com/openings/<tenant>/… is an alias of the tenant host.
    if (vendor === 'applicantpro' && u.hostname.toLowerCase() === 'www.applicantpro.com') {
      const tenant = parts[0]?.toLowerCase() === 'openings' ? parts[1]?.toLowerCase() : '';
      if (!tenant || !/^[a-z0-9][a-z0-9-]*$/.test(tenant)) return null;
      u.hostname = `${tenant}.applicantpro.com`;
    }
    u.pathname = '/';
  } else if (vendor === 'hibob') {
    // A host the provider refuses gives nothing.
    if (!resolveHibobTenant(u.href)) return null;
    u.pathname = '/';
  } else if (vendor === 'hirehive') {
    // A host the provider refuses gives nothing.
    if (u.protocol !== 'https:' || !hireHiveTenantOf(u.hostname)) return null;
    u.pathname = '/';
  } else if (vendor === 'talentlink') {
    // The site path (`/internal`, `/FO/<code>/components`) is part of the
    // board; only the page file (`details.html`, `index.html`) is dropped.
    // A URL the provider refuses gives nothing.
    const board = resolveTalentlinkBoard(u.href);
    if (!board) return null;
    u = new URL(board.boardDir);
  }
  u.search = '';
  u.hash = '';
  return u.href.replace(/\/$/, '');
}

/**
 * The hiring system and board a link names, keyed the way data/cache/ats-companies/*.json lists them.
 * `slug` is lower case, so it can be compared; it is null when the link names no board.
 */
export function atsFromUrl(url) {
  let u;
  try { u = new URL(url); } catch { return { ats: null }; }
  const host = u.hostname.toLowerCase();
  // A stray % in a pasted URL ("100%-remote") is not a valid escape and makes
  // decodeURIComponent throw; keep such a segment as written.
  const decode = (segment) => { try { return decodeURIComponent(segment); } catch { return segment; } };
  const seg = u.pathname.split('/').filter(Boolean).map(decode);
  if (/(^|\.)greenhouse\.io$/.test(host)) {
    if (seg[0] === 'v1' && seg[1] === 'boards' && seg[2]) return { ats: 'greenhouse', slug: seg[2].toLowerCase() };
    if (seg[0] && !['embed', 'v1'].includes(seg[0])) return { ats: 'greenhouse', slug: seg[0].toLowerCase() };
    const forParam = u.searchParams.get('for');
    if (forParam) return { ats: 'greenhouse', slug: forParam.toLowerCase() };
  }
  if (/^api\.(?:eu\.)?lever\.co$/.test(host)) {
    if (seg[0] === 'v0' && seg[1] === 'postings' && seg[2]) return { ats: 'lever', slug: seg[2].toLowerCase() };
  } else if (/(^|\.)lever\.co$/.test(host) && seg[0]) {
    return { ats: 'lever', slug: seg[0].toLowerCase() };
  }
  if (host === 'jobs.ashbyhq.com' && seg[0]) return { ats: 'ashby', slug: seg[0].toLowerCase() };
  if (host === 'api.ashbyhq.com' && seg[0] === 'posting-api' && seg[1] === 'job-board' && seg[2]) {
    return { ats: 'ashby', slug: seg[2].toLowerCase() };
  }
  if (host === 'apply.workable.com' && seg[0]) {
    if (seg[0].toLowerCase() === 'j' && seg[1] && seg[1].toLowerCase() !== 'j') return { ats: 'workable', slug: null };
    if (seg[0].toLowerCase() === 'api') {
      const accIdx = seg.findIndex(s => s.toLowerCase() === 'accounts');
      if (accIdx > 0 && seg[accIdx + 1]) return { ats: 'workable', slug: seg[accIdx + 1].toLowerCase() };
    } else {
      return { ats: 'workable', slug: seg[0].toLowerCase() };
    }
  }
  const wd = host.match(/^([^.]+)\.(wd\d+)\.myworkdayjobs\.com$/);
  if (wd) {
    // /wday/cxs/{tenant}/{site}/..., /{locale}/{site}/job/... or /{site}/job/...:
    const isCxs = seg[0]?.toLowerCase() === 'wday' && seg[1]?.toLowerCase() === 'cxs';
    const jobIdx = seg.indexOf('job');
    const site = isCxs
      ? (seg[3] || '')
      : ((jobIdx > 0 ? seg[jobIdx - 1] : (seg.length > 1 && /^[a-z]{2}-[a-z]{2}$/i.test(seg[0]) ? seg[1] : seg[0])) || '');
    if (site) return { ats: 'workday', slug: `${wd[1]}|${wd[2]}|${site}`.toLowerCase() };
  }
  // The same boards on Workday's other host form, tenant in the path:
  // /recruiting/{tenant}/{site}/..., optionally after a locale.
  const wds = host.match(/^(wd\d+)\.myworkdaysite\.com$/);
  if (wds) {
    const at = /^[a-z]{2}-[a-z]{2}$/i.test(seg[0] || '') ? 1 : 0;
    if (seg[at]?.toLowerCase() === 'recruiting' && seg[at + 1] && seg[at + 2]) {
      return { ats: 'workday', slug: `${seg[at + 1]}|${wds[1]}|${seg[at + 2]}`.toLowerCase() };
    }
  }
  const ic = host.match(/^(?:careers-)?([^.]+)\.icims\.com$/);
  if (ic) return { ats: 'icims', slug: ic[1].toLowerCase() };
  // A custom careers domain that embeds Greenhouse: the board token is not in the URL.
  if (u.searchParams.has('gh_jid')) return { ats: 'greenhouse', slug: null };
  return { ats: null };
}
