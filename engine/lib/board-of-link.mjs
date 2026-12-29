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

// Their providers read only HTTPS, so an http:// link becomes https://.
const HTTPS_VENDORS = new Set([
  'adp-workforcenow', 'applicantpro', 'breezy', 'careerpuck', 'comeet', 'csod', 'darwinbox', 'deel', 'gem', 'homerun',
  'inhire', 'inrecruiting', 'jazzhr', 'jobvite', 'join', 'keka', 'kula', 'manatal', 'oraclecloud', 'paycom',
  'personio', 'polymer', 'recruitee', 'taleez', 'teamtailor', 'trakstar', 'varbi', 'workable', 'zoho-recruit',
]);

// Their providers read the board from the host name alone.
const TENANT_ORIGIN_VENDORS = new Set([
  'applicantpro', 'breezy', 'inhire', 'inrecruiting', 'jazzhr', 'keka', 'personio',
  'recruitee', 'taleez', 'teamtailor', 'varbi', 'zoho-recruit',
]);

// Their providers read the board from the first part of the path. The names in a set are addresses of the platform.
const FIRST_SEGMENT_VENDORS = new Map([
  ['ashby', new Set()],
  ['jobvite', new Set(['api'])],
  ['lever', new Set()],
  ['workable', new Set(['api', 'j'])],
]);

// Another host of theirs (the API) has no board in its path.
const BOARD_HOST_OF = { gem: 'jobs.gem.com', polymer: 'jobs.polymer.co' };

/** Turns the link of a posting into the address of its board, as the provider reads it. An unknown system keeps its link. */
export function atsBoardUrlOf(rawUrl, vendor = atsVendorOf(rawUrl)) {
  let u;
  try { u = new URL(rawUrl); } catch { return null; }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  u.hostname = u.hostname.replace(/\.$/, '');
  if (HTTPS_VENDORS.has(vendor)) u.protocol = 'https:';

  const parts = u.pathname.split('/').filter(Boolean);
  if (vendor === 'greenhouse') {
    // Older postings use boards.greenhouse.io, but the provider knows only job-boards.greenhouse.io.
    if (u.hostname.toLowerCase() === 'boards.greenhouse.io') {
      u.hostname = 'job-boards.greenhouse.io';
    }
    if (parts[0]?.toLowerCase() === 'embed') {
      // An embedded posting (/embed/job_app?for=acme) names its board in ?for=. Without a good one there is no board.
      if (!greenhouse.detect({ careers_url: u.href })) return null;
      u.pathname = `/${u.searchParams.get('for').trim()}`;
    } else if (parts[0]) u.pathname = `/${parts[0]}`;
  } else if (FIRST_SEGMENT_VENDORS.has(vendor)) {
    // The provider reads only jobs.jobvite.com/<slug>.
    if (vendor === 'jobvite' && u.hostname.toLowerCase() !== 'jobs.jobvite.com') return null;
    if (!parts[0] || FIRST_SEGMENT_VENDORS.get(vendor).has(parts[0].toLowerCase())) return null;
    u.pathname = `/${parts[0]}`;
  } else if (Object.hasOwn(BOARD_HOST_OF, vendor)) {
    if (u.hostname.toLowerCase() !== BOARD_HOST_OF[vendor] || !parts[0]) return null;
    u.pathname = `/${parts[0]}`;
  } else if (vendor === 'manatal') {
    // With and without www it is one board.
    if (!manatal.detect({ careers_url: u.href })) return null;
    u.hostname = 'www.careers-page.com';
    u.pathname = `/${parts[0]}`;
  } else if (vendor === 'join') {
    if (parts[0] !== 'companies' || !parts[1]) return null;
    u.pathname = `/companies/${parts[1]}`;
  } else if (vendor === 'homerun') {
    // <slug>.homerun.co and feed.homerun.co/<slug> are one board. The feed is the one spelling.
    return resolveHomerunFeedUrl({ careers_url: u.href });
  } else if (vendor === 'deel' || vendor === 'kula') {
    // jobs.deel.com/<slug>/..., careers.kula.ai/<slug>/<id>. Kula's detect() gives the feed, so /feed goes.
    const detected = (vendor === 'deel' ? deel : kula).detect({ careers_url: u.href });
    if (!detected) return null;
    return vendor === 'deel' ? detected.url : detected.url.replace(/\/feed$/, '');
  } else if (vendor === 'softgarden') {
    // The provider reads every softgarden address as the jobs widget of the company.
    return resolveSoftgardenWidgetUrl({ careers_url: u.href });
  } else if (vendor === 'darwinbox') {
    // …/ms/candidatev2/<companyId>/careers/jobDetails/<id>
    const board = resolveDarwinboxBoard({ careers_url: u.href });
    return board ? `${board.origin}/ms/candidatev2/${board.companyId}/careers/allJobs` : null;
  } else if (vendor === 'paycom') {
    // …/portal/<clientKey>/jobs/<id>
    const key = resolvePaycomClientKey({ careers_url: u.href });
    return key ? `https://www.paycomonline.net/v4/ats/web.php/portal/${key}/career-page` : null;
  } else if (vendor === 'careerpuck') {
    // /job-board/<permalink>/job/<id>
    const permalink = careerPuckPermalinkOf(u.href);
    return permalink ? `https://app.careerpuck.com/job-board/${permalink}` : null;
  } else if (vendor === 'adp-workforcenow') {
    // The company stands in the query, which the end of this function drops.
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
    // /<site>/cx/job-details?reqId=<id>. The provider reads only HTTPS.
    u.protocol = 'https:';
    const site = resolveAdpMyjobsSite({ careers_url: u.href });
    return site ? `https://myjobs.adp.com/${site}/cx/job-listing` : null;
  } else if (vendor === 'comeet') {
    // /jobs/<slug>/<uid>/<title>/<posting uid>. An address of the API gives nothing: it is no page.
    u.protocol = 'https:';
    const tenant = parseComeetCareersPage(u.href);
    return tenant ? `https://www.comeet.com/jobs/${tenant.slug}/${tenant.uid}` : null;
  } else if (vendor === 'workday') {
    // The three forms of a board, which engine/providers/workday.mjs reads:
    //   {tenant}.{wdN}.myworkdayjobs.com[/{locale}]/{site}
    //   {host}.{wdN}.myworkdayjobs.com/wday/cxs/{tenant}/{site}
    //   {wdN}.myworkdaysite.com/recruiting/{tenant}/{site}
    // The locale (/en-US) goes, so that every link of one board looks the same.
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
    // career<N>.successfactors.eu/career?company=<id> and /sfcareer/… give nothing: its robots.txt closes every address.
    const host = u.hostname.toLowerCase();
    const sapHost = ['successfactors.eu', 'successfactors.com'].some((d) => host === d || host.endsWith(`.${d}`));
    if (sapHost && /^\/(?:sf)?career(?:\/|$)/i.test(u.pathname)) return null;
    const endpointAt = parts.findIndex((part) => /^(?:job|search|tile-search-results|services)$/i.test(part));
    u.pathname = endpointAt > 0 ? `/${parts.slice(0, endpointAt).join('/')}` : '/';
  } else if (vendor === 'oraclecloud') {
    // …/sites/<site>/job/<id>
    const site = resolveOracleSite({ careers_url: u.href });
    return site ? `https://${site.host}/hcmUI/CandidateExperience/${site.lang}/sites/${site.siteNumber}` : null;
  } else if (vendor === 'csod') {
    // …/careersite/<id>/home/requisition/<n>?c=<corp>. homeUrl keeps the query with the company.
    return resolveCsodConfig({ careers_url: u.href })?.homeUrl ?? null;
  } else if (vendor === 'trakstar') {
    // Also the older <client>.recruiterbox.com, and ?client_name= of the API.
    const client = extractTrakstarClient(u.href);
    return client ? `https://${client}.hire.trakstar.com` : null;
  } else if (TENANT_ORIGIN_VENDORS.has(vendor)) {
    // www.applicantpro.com/openings/<tenant>/… is the same board as the company's own host.
    if (vendor === 'applicantpro' && u.hostname.toLowerCase() === 'www.applicantpro.com') {
      const tenant = parts[0]?.toLowerCase() === 'openings' ? parts[1]?.toLowerCase() : '';
      if (!tenant || !/^[a-z0-9][a-z0-9-]*$/.test(tenant)) return null;
      u.hostname = `${tenant}.applicantpro.com`;
    }
    u.pathname = '/';
  } else if (vendor === 'hibob') {
    if (!resolveHibobTenant(u.href)) return null;
    u.pathname = '/';
  } else if (vendor === 'hirehive') {
    if (u.protocol !== 'https:' || !hireHiveTenantOf(u.hostname)) return null;
    u.pathname = '/';
  } else if (vendor === 'talentlink') {
    // The path (`/internal`, `/FO/<code>/components`) belongs to the board. Only the page file goes.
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
  // "100%-remote" is no valid escape and would throw, so such a part stays as it is.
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
    // /wday/cxs/{tenant}/{site}/..., /{locale}/{site}/job/... or /{site}/job/...
    const isCxs = seg[0]?.toLowerCase() === 'wday' && seg[1]?.toLowerCase() === 'cxs';
    const jobIdx = seg.indexOf('job');
    const site = isCxs
      ? (seg[3] || '')
      : ((jobIdx > 0 ? seg[jobIdx - 1] : (seg.length > 1 && /^[a-z]{2}-[a-z]{2}$/i.test(seg[0]) ? seg[1] : seg[0])) || '');
    if (site) return { ats: 'workday', slug: `${wd[1]}|${wd[2]}|${site}`.toLowerCase() };
  }
  // Workday's other host: /recruiting/{tenant}/{site}/..., also after a locale.
  const wds = host.match(/^(wd\d+)\.myworkdaysite\.com$/);
  if (wds) {
    const at = /^[a-z]{2}-[a-z]{2}$/i.test(seg[0] || '') ? 1 : 0;
    if (seg[at]?.toLowerCase() === 'recruiting' && seg[at + 1] && seg[at + 2]) {
      return { ats: 'workday', slug: `${seg[at + 1]}|${wds[1]}|${seg[at + 2]}`.toLowerCase() };
    }
  }
  const ic = host.match(/^(?:careers-)?([^.]+)\.icims\.com$/);
  if (ic) return { ats: 'icims', slug: ic[1].toLowerCase() };
  // A company's own site with Greenhouse inside: the address does not name the board.
  if (u.searchParams.has('gh_jid')) return { ats: 'greenhouse', slug: null };
  return { ats: null };
}
