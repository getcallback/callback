#!/usr/bin/env node
/**
 * Reads one posting, or the list of jobs on a page, from its hiring system's public address or in a hidden browser.
 * It only reads: no clicks, no typing, no forms.
 *
 * Usage:
 *   node engine/browser-extract.mjs <url> [--mode jd|listing] [--max N] [--max-chars N] [--timeout MS]
 *
 *   jd (default)  one posting: { url, title, text }
 *   listing       a careers page: { url, jobs: [{ title, url }] }
 *
 * Compact JSON on stdout. On an error it ends with 1 and prints { "error", "code" }. Codes: `empty_text` (hardly any
 * text), `bot_challenge` (a Cloudflare page in place of the posting), `access_blocked` (the site keeps software out),
 * `unavailable` (closed), `navigation_error`.
 */

import { LIVENESS_CONTEXT_OPTIONS, rejectPrivateOrInvalid, turnedAway } from './liveness-browser.mjs';
import { resolveAtsApi, JD_TEXT_API_ATS } from './liveness-api.mjs';
import { resolveHimalayasPosting, retrieveHimalayasPosting } from './himalayas-posting.mjs';
import { fetchJdFromPage, rejectUnreadable } from './lib/jd-page-fetch.mjs';
import { fetchJson } from './providers/_http.mjs';
import { isRefusal } from './lib/refusal.mjs';
import { classifyLiveness, cloudflareInterstitial, isClosureEvidence, JOB_ID_PATTERN } from './liveness-core.mjs';
import { decodeEntities } from './providers/_html-entities.mjs';
import { HTML_TAG_RE } from './providers/_html-to-text.mjs';
import { visibleMarkup } from './posting-guard.mjs';
import { isWorkModelOnly } from './providers/greenhouse.mjs';
import { buildLocation } from './providers/hirehive.mjs';
import { isZohoRecordClosed, parseZohoDetailPage } from './providers/zoho-recruit.mjs';
import { extractCandidateOpportunityDetail, extractLocations } from './providers/ultipro.mjs';
import { postedAtFromDetail } from './providers/workday.mjs';
import { DEFAULT_USER_AGENT } from './user-agent.mjs';
import { flagValue, hasFlag, validateFlags } from './lib/cli-flags.mjs';
import { isMainModule } from './lib/is-main-module.mjs';
import { browserLaunchOptions } from './lib/browser-launch.mjs';

const DEFAULT_TIMEOUT_MS = 15_000;
const HYDRATION_WAIT_MS = 2_000;
// Playwright's error when the page navigated or reloaded itself while page.evaluate() ran.
const NAVIGATED_DURING_READ_RE = /Execution context was destroyed|because of a navigation/i;
const JD_TEXT_CAP = 12_000;
const DEFAULT_LISTING_MAX = 200;
const WORKDAY_TIMEOUT_MS = 10_000;

// Less text than this is a page that did not render (an empty shell, a consent or bot page), never a posting. Only for
// jd: an empty listing is a company without open roles.
const MIN_JD_TEXT_CHARS = 200;
/** Less text than this from a hiring system is no whole post. Its copy can hide a part, so the page itself is opened. */
export const SHORT_POST = 300;

// Labels of menus, not of jobs. Lowercase.
const NAV_LABEL_STOPWORDS = new Set([
  'home', 'about', 'about us', 'contact', 'contact us', 'login', 'log in', 'sign in',
  'sign up', 'register', 'privacy', 'privacy policy', 'terms', 'cookies', 'cookie policy',
  'careers', 'jobs', 'search', 'menu', 'back', 'next', 'previous', 'apply', 'apply now',
  'learn more', 'read more', 'faq', 'blog', 'news', 'help', 'support', 'english',
]);

export function compactText(s, cap = JD_TEXT_CAP) {
  const text = String(s ?? '').replace(/[ \t ]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
  if (text.length <= cap) return text;
  if (!(cap > 0)) return '';
  let cut = cap;
  const code = text.charCodeAt(cut - 1);
  if (code >= 0xd800 && code <= 0xdbff) cut -= 1;
  return `${text.slice(0, cut)}…`;
}

/**
 * The answer for a posting that its own source calls closed. It has the shape that lib/jd-page-fetch.mjs gives a closed
 * page. `text` is empty, so a caller that never checks `closed` has nothing to score. The text the source still serves
 * is in `closedPostingText`, for the archive only: a posting often closes after the person applied.
 *
 * @param {string} url - the posting URL the caller passed
 * @param {string} title
 * @param {string} evidence - the flag as the source states it, one line
 * @param {string} [closedPostingText]
 */
export function closedPosting(url, title, evidence, closedPostingText = '') {
  return { url, title, text: '', closed: true, evidence, closedPostingText };
}

/**
 * Makes a jd answer from what readDom() read.
 * @param {{ title?: string, text?: string }} raw
 * @param {string} finalUrl
 */
export function normalizeJd(raw, finalUrl, textCap = JD_TEXT_CAP) {
  // The longer of the page and its schema.org JobPosting wins. On some boards (Phenom) the posting is never visible
  // text. On others the JobPosting is a one-line stub.
  const ldText = jdHtmlToText(raw?.jsonLdDescription || '');
  // Without the runs of empty lines, or a page full of menus looks longer than it is.
  const domText = compactText(String(raw?.text || ''), Infinity);
  const text = ldText.length > domText.length ? ldText : domText;

  const domTitle = compactText(String(raw?.title || ''), Infinity);
  // Decoded twice, because JSON-LD is often escaped again. Tags stay: "Engineer <C++>" is a title.
  const ldTitle = typeof raw?.jsonLdTitle === 'string' ? decodeEntities(decodeEntities(raw.jsonLdTitle)) : '';
  const resolvedTitle = domTitle || compactText(ldTitle.replace(/\s+/g, ' ').trim(), Infinity);

  return {
    url: finalUrl,
    title: compactText(resolvedTitle, 300),
    text: compactText(text, textCap),
    // For jdFailure() only: the note that a posting has expired often stands in a header or footer, which `text` leaves out.
    bodyText: compactText(raw?.bodyText || '', 4100),
  };
}

/**
 * The public address of a Workday posting, or null for any other URL. liveness-api.mjs checks each part of the path.
 * @param {string} rawUrl
 * @returns {string|null}
 */
export function workdayCxsUrl(rawUrl) {
  const ats = resolveAtsApi(rawUrl);
  return ats && ats.ats === 'workday' ? ats.apiUrl : null;
}

// `li` is not here: its opening tag gives the line break, and two would double the space in every list.
const BLOCK_END_RE = /<\/(p|div|ul|ol|h[1-6]|tr|section|article|blockquote)\s*>/gi;

/**
 * Turns the markup of a description into plain text with its line breaks. The htmlToText of the providers folds every
 * line break and cuts at 4,000 characters, so it is of no use here.
 *
 * Decoded twice: many answers carry escaped markup (`&lt;p&gt;`), and what stands in it can be read only after the tags
 * are gone. For the same reason hidden parts go before and after the first decode.
 *
 * @param {unknown} html
 * @returns {string}
 */
export function jdHtmlToText(html) {
  if (typeof html !== 'string' || !html) return '';
  const stripped = visibleMarkup(decodeEntities(visibleMarkup(html)))
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<li[^>]*>/gi, '\n- ')
    .replace(BLOCK_END_RE, '\n')
    .replace(HTML_TAG_RE, ' ');
  return decodeEntities(stripped)
    .replace(/[ \t\u00a0]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Workday. null without a job or a description, so the caller opens the page. `url` is the posting's own address, as it
 * ends up in the tracker. The facts above the text are on the page but not in the description.
 *
 * @param {any} json - parsed CXS response body
 * @param {string} postingUrl
 * @param {number} [textCap]
 */
export function normalizeWorkdayJob(json, postingUrl, textCap = JD_TEXT_CAP) {
  const info = json && typeof json === 'object' ? json.jobPostingInfo : null;
  if (!info || typeof info !== 'object') return null;

  const body = jdHtmlToText(info.jobDescription);

  const str = (v) => (typeof v === 'string' && v.trim() ? v.trim() : '');
  const locations = [
    str(info.location),
    ...(Array.isArray(info.additionalLocations) ? info.additionalLocations.map(str) : []),
  ].filter(Boolean);

  const meta = [];
  if (locations.length) meta.push(`Location: ${locations.join(' | ')}`);
  if (str(info.timeType)) meta.push(`Job type: ${str(info.timeType)}`);
  // The day itself where the post gives it: "Posted 30+ Days Ago" dates nothing.
  const postedAt = postedAtFromDetail(json);
  const posted = postedAt === undefined ? str(info.postedOn) : new Date(postedAt).toISOString().slice(0, 10);
  if (posted) meta.push(`Posted: ${posted}`);
  if (str(info.jobReqId)) meta.push(`Req ID: ${str(info.jobReqId)}`);
  const title = compactText(str(info.title), 300);
  const text = body ? compactText([meta.join('\n'), body].filter(Boolean).join('\n\n'), textCap) : '';

  // Facts from this answer. A missing or odd canApply is unknown, never true.
  const hasCanApply = Object.hasOwn(info, 'canApply');
  const jobPostingInfo = {};
  for (const [field, limit] of [['title', 1000], ['jobReqId', 300], ['externalPath', 2048]]) {
    const value = info[field];
    if (Object.hasOwn(info, field) && typeof value === 'string' && value.trim()
        && value.length <= limit && !/[\u0000-\u001f\u007f-\u009f]/u.test(value)) jobPostingInfo[field] = value;
  }
  if (hasCanApply && typeof info.canApply === 'boolean') jobPostingInfo.canApply = info.canApply;
  const sourceFacts = { type: 'workday-cxs', canApplyState: !hasCanApply ? 'absent'
    : typeof info.canApply === 'boolean' ? 'boolean' : 'invalid', jobPostingInfo };

  if (info.canApply === false) return { ...closedPosting(postingUrl, title, 'Workday canApply: false', text), sourceFacts };
  if (!body) return null;
  return { url: postingUrl, title, text, sourceFacts };
}

/**
 * Reads a body that nobody uses, and gives null, or `{ refused }` when the site said no. An unread body keeps its
 * socket open, and with it the process. A cancel would make undici open a new connection that the process waits for.
 *
 * @param {Response} res
 */
async function discard(res) {
  try {
    const reader = res.body?.getReader();
    while (reader && !(await reader.read()).done) { /* drop the chunk */ }
  } catch { /* cut off by the time limit, or unreadable */ }
  return isRefusal(res) ? { refused: res.status } : null;
}

/**
 * Ask a hiring system for one posting, at the address resolveAtsApi() gives, and let `read` shape the answer.
 * null = no clear answer (an address inside this computer or network, a redirect, an error, a body that
 * cannot be read, too slow), so the caller opens the page. `{ refused }` = the site said no.
 *
 * @param {{ apiUrl: string, accept?: string, headers?: Record<string, string>, parts?: Record<string, string>, followEmbed?: Function }} resolved
 * @param {number} timeoutMs - for all requests together
 * @param {(answer: any) => object | null} read - gets the JSON, or the text of a page
 * @param {{ query?: string, onError?: (res: Response) => Promise<object | null> }} [more]
 */
async function askApi({ apiUrl, accept = 'application/json', headers, parts, followEmbed }, timeoutMs, read, { query = '', onError = discard } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const get = (address, redirect) => (rejectPrivateOrInvalid(address) ? null
    : fetch(address, { headers: { accept, 'user-agent': DEFAULT_USER_AGENT, ...headers }, redirect, signal: controller.signal }));
  let first;
  try {
    let address = apiUrl;
    if (followEmbed) {
      first = await get(address, 'manual');
      if (!first || isRefusal(first)) return first && { refused: first.status };
      address = await followEmbed(first, parts, controller.signal);
      if (!address) return null;
    }
    const res = await get(address + query, 'error');
    if (!res) return null;
    if (!res.ok) return await onError(res);
    return read(accept === 'text/html' ? await res.text() : await res.json());
  } catch {
    return null;
  } finally {
    // Only the status and the Location of the first answer count. Its body goes last, or a slow one would take the time of
    // the second request.
    if (first) await discard(first);
    clearTimeout(timer);
  }
}

/** Workday answers 403 for a withdrawn posting too, and says so in the body. */
const withdrawnAtWorkday = (postingUrl) => async (res) => {
  if (res.status !== 403) return discard(res);
  const said = await res.json().catch(() => null);
  return said?.httpStatus === 403 && said.errorCode === 'S22' ? closedPosting(postingUrl, '', 'Workday CXS answers 403 S22') : { refused: 403 };
};

/**
 * Ashby. Its API gives the whole board, so the job is picked by id here. The HTML comes first: only markup shows which
 * text the page hides.
 *
 * @param {any} json - parsed board response body
 * @param {string} jobId - the {jobId} path segment from the posting URL
 * @param {string} postingUrl
 * @param {number} [textCap]
 */
export function normalizeAshbyJob(json, jobId, postingUrl, textCap = JD_TEXT_CAP) {
  const jobs = Array.isArray(json?.jobs) ? json.jobs : [];
  const target = String(jobId ?? '').toLowerCase();
  const job = jobs.find((j) => typeof j?.id === 'string' && j.id.toLowerCase() === target);
  if (!job) return null;

  const str = (v) => (typeof v === 'string' && v.trim() ? v.trim() : '');
  const body = str(job.descriptionHtml) ? jdHtmlToText(job.descriptionHtml) : str(job.descriptionPlain);
  if (!body) return null;

  const meta = [];
  if (str(job.location)) meta.push(`Location: ${str(job.location)}`);
  if (Array.isArray(job.secondaryLocations)) {
    const extra = job.secondaryLocations.map((l) => str(l?.location)).filter(Boolean);
    if (extra.length) meta.push(`Additional locations: ${extra.join(' | ')}`);
  }
  if (str(job.employmentType)) meta.push(`Type: ${str(job.employmentType)}`);
  // `isRemote` is often true beside `workplaceType: "Hybrid"`, so it counts only when workplaceType is missing.
  const workplaceType = str(job.workplaceType);
  if (workplaceType) meta.push(`Work model: ${workplaceType}`);
  else if (job.isRemote === true) meta.push('Work model: Remote');
  if (job.isListed === false) meta.push('Not currently listed (isListed: false)');

  // The field as the API gives it. Missing or odd is never listed=true.
  const hasIsListed = Object.hasOwn(job, 'isListed');
  const sourceFacts = { type: 'ashby-listing', isListedState: !hasIsListed ? 'absent'
    : typeof job.isListed === 'boolean' ? 'boolean' : 'invalid',
    ...(hasIsListed && typeof job.isListed === 'boolean' ? { isListed: job.isListed } : {}) };
  return {
    url: postingUrl,
    title: compactText(str(job.title), 300),
    text: compactText([meta.join('\n'), body].filter(Boolean).join('\n\n'), textCap),
    // Evidence, not a closure: an unlisted posting can still take applications.
    sourceFacts,
  };
}

/**
 * Greenhouse. Some boards put the work model ("Hybrid") in `location.name` and the city only in `offices`. Then both are
 * joined. Otherwise `location.name` stands alone, because an office is often the same place in other words.
 *
 * @param {any} json - parsed boards-api response body
 * @param {string} postingUrl
 * @param {number} [textCap]
 */
export function normalizeGreenhouseJob(json, postingUrl, textCap = JD_TEXT_CAP) {
  const body = jdHtmlToText(json?.content);
  if (!body) return null;

  const str = (v) => (typeof v === 'string' && v.trim() ? v.trim() : '');
  const meta = [];
  const offices = Array.isArray(json?.offices) ? json.offices.map((o) => str(o?.name)).filter(Boolean) : [];
  let location = str(json?.location?.name);
  if (offices.length && (!location || isWorkModelOnly(location))) {
    location = [location, ...offices].filter(Boolean).join(' · ');
  }
  if (location) meta.push(`Location: ${location}`);
  if (str(json?.requisition_id)) meta.push(`Req ID: ${str(json.requisition_id)}`);

  return {
    url: postingUrl,
    title: compactText(str(json?.title), 300),
    text: compactText([meta.join('\n'), body].filter(Boolean).join('\n\n'), textCap),
  };
}

/**
 * Lever. `description` is only the start of the posting: the requirements are in `lists`, the pay in
 * `salaryDescription`, the rest in `additional`. Keep this order: compactText cuts the end. Do not add `opening` or
 * `descriptionBody`, which `description` already holds. A closed posting answers 404, so there is no state to check.
 *
 * @param {any} json - parsed postings-api response body
 * @param {string} postingUrl
 * @param {number} [textCap]
 */
export function normalizeLeverJob(json, postingUrl, textCap = JD_TEXT_CAP) {
  if (!json || typeof json !== 'object') return null;

  const str = (v) => (typeof v === 'string' && v.trim() ? v.trim() : '');
  const lists = Array.isArray(json.lists)
    ? json.lists
        .map((l) => {
          const heading = str(l?.text);
          const content = jdHtmlToText(l?.content);
          return content ? `${heading ? `${heading}\n` : ''}${content}` : '';
        })
        .filter(Boolean)
        .join('\n\n')
    : '';
  // The plain text only where there is no markup: only markup shows which text the page hides.
  const part = (name) => (str(json[name]) ? jdHtmlToText(json[name]) : str(json[`${name}Plain`]));
  const [intro, pay, closing] = ['description', 'salaryDescription', 'additional'].map(part);
  const body = [intro, lists, pay, closing].filter(Boolean).join('\n\n');
  if (!body) return null;

  const meta = [];
  if (str(json?.categories?.location)) meta.push(`Location: ${str(json.categories.location)}`);
  if (str(json?.categories?.team)) meta.push(`Team: ${str(json.categories.team)}`);

  return {
    url: postingUrl,
    title: compactText(str(json.text), 300),
    text: compactText([meta.join('\n'), body].filter(Boolean).join('\n\n'), textCap),
  };
}

/**
 * SmartRecruiters. The remote and hybrid flags are often the only sign of the work model.
 *
 * @param {any} json - parsed postings-API response body
 * @param {string} postingUrl
 * @param {number} [textCap]
 */
export function normalizeSmartRecruitersJob(json, postingUrl, textCap = JD_TEXT_CAP) {
  // `jobAd` is optional. A posting without one still reaches the `active` check below.
  const rawSections = json?.jobAd?.sections;
  const sections = rawSections && typeof rawSections === 'object' ? rawSections : {};

  const str = (v) => (typeof v === 'string' && v.trim() ? v.trim() : '');
  const title = compactText(str(json?.name), 300);
  const blocks = ['companyDescription', 'jobDescription', 'qualifications', 'additionalInformation']
    .map((key) => {
      const body = jdHtmlToText(sections[key]?.text);
      return body ? [str(sections[key]?.title), body].filter(Boolean).join('\n') : '';
    })
    .filter(Boolean);

  const loc = json?.location || {};
  const meta = [];
  // The street stands only in location.address: fullLocation stops at the city.
  const place = str(loc.fullLocation) || [str(loc.city), str(loc.region), str(loc.country)].filter(Boolean).join(', ');
  const where = [str(loc.address).replace(/\s+/g, ' '), place].filter(Boolean).join(', ');
  if (where) meta.push(`Location: ${where}`);
  if (loc.remote === true) meta.push('Work model: Remote');
  else if (loc.hybrid === true) meta.push('Work model: Hybrid');
  const text = blocks.length ? compactText([meta.join('\n'), ...blocks].filter(Boolean).join('\n\n'), textCap) : '';
  // Said as a closure, so the caller does not open a page that hides it.
  if (json?.active === false) return closedPosting(postingUrl, title, 'SmartRecruiters active: false', text);
  if (!blocks.length) return null;

  return { url: postingUrl, title, text };
}

/**
 * Zoho Recruit. The page holds the record of the posting. Another id or no record (a removed posting) gives null.
 *
 * @param {any} html - the posting page's body
 * @param {string} id - the {id} path segment from the posting URL
 * @param {string} postingUrl
 * @param {number} [textCap]
 */
export function normalizeZohoJob(html, id, postingUrl, textCap = JD_TEXT_CAP) {
  const record = parseZohoDetailPage(html);
  if (!record || String(record.id) !== String(id)) return null;
  const body = jdHtmlToText(record.Job_Description);

  const str = (v) => (typeof v === 'string' && v.trim() ? v.trim() : '');
  const meta = [];
  const location = [str(record.City), str(record.State), str(record.Country)].filter(Boolean).join(', ');
  if (location) meta.push(`Location: ${location}`);
  if (record.Remote_Job === true) meta.push('Work model: Remote');
  if (str(record.Job_Type)) meta.push(`Job type: ${str(record.Job_Type)}`);
  if (str(record.Salary)) meta.push(`Salary: ${str(record.Salary)}`);
  if (str(record.Date_Opened)) meta.push(`Posted: ${str(record.Date_Opened)}`);
  const title = compactText(str(record.Posting_Title) || str(record.Job_Opening_Name), 300);
  const text = body ? compactText([meta.join('\n'), body].filter(Boolean).join('\n\n'), textCap) : '';
  if (isZohoRecordClosed(record)) return closedPosting(postingUrl, title, 'Zoho Recruit shows the posting as filled', text);
  if (!body) return null;

  return { url: postingUrl, title, text };
}

/**
 * HireHive. An answer with another id gives null.
 *
 * @param {any} json - parsed `/api/v1|v2/jobs/<id>` response body
 * @param {string} id - `job_<shortid>` (v2) or the posting number (v1)
 * @param {string} postingUrl
 * @param {number} [textCap]
 */
export function normalizeHireHiveJob(json, id, postingUrl, textCap = JD_TEXT_CAP) {
  if (!json || String(json.id) !== String(id)) return null;
  const str = (v) => (typeof v === 'string' && v.trim() ? v.trim() : '');
  const body = str(json.description?.html) ? jdHtmlToText(json.description.html) : str(json.description?.text);
  if (!body) return null;
  const meta = [];
  const location = buildLocation(json);
  if (location) meta.push(`Location: ${location}`);
  if (str(json.type?.name)) meta.push(`Job type: ${str(json.type.name)}`);
  let posted = str(json.published_date);
  if (!posted && Number.isFinite(json.publishedDate) && json.publishedDate > 0) {
    const ms = json.publishedDate >= 1e12 ? json.publishedDate : json.publishedDate * 1000;
    const d = new Date(ms);
    if (!Number.isNaN(d.getTime())) posted = d.toISOString();
  }
  if (posted) meta.push(`Posted: ${posted.slice(0, 10)}`);
  return {
    url: postingUrl,
    title: compactText(str(json.title), 300),
    text: compactText([meta.join('\n'), body].filter(Boolean).join('\n\n'), textCap),
  };
}

// Read off rendered pages: the board explains these numbers nowhere.
const ULTIPRO_WORK_MODELS = { 0: 'Hybrid', 1: 'On-site', 2: 'Remote' };

// In the order and the words of the page's Qualifications section.
const ULTIPRO_CRITERIA = [
  ['SkillCriteria', 'Skill', (c) => [c.SkillName, c.MinimumScaleValueCode && c.MinimumScaleValueCode !== 'NONE' ? c.MinimumScaleValueDescription : '', c.SkillDescription]],
  ['BehaviorCriteria', 'Behavior', (c) => [c.BehaviorName, c.BehaviorDescription]],
  ['MotivationCriteria', 'Motivation', (c) => [c.MotivationName, c.MotivationDescription]],
  ['EducationCriteria', 'Education', (c) => [c.DegreeName && `${c.DegreeName} or better${c.MajorName ? ` in ${c.MajorName}${c.Related ? ' or related field' : ''}` : ''}`]],
  ['WorkExperienceCriteria', 'Experience', (c) => [ultiproYears(c.MinimumRequiredYears, c.MaximumRequiredYears), c.Description]],
  ['LicenseAndCertificationCriteria', 'License or certification', (c) => [c.LicenseAndCertificationName]],
];

function ultiproYears(min, max) {
  if (Number.isFinite(min) && Number.isFinite(max)) return `${min}-${max} years`;
  if (Number.isFinite(min)) return `${min} years`;
  return Number.isFinite(max) ? `Up to ${max} years` : '';
}

/**
 * UltiPro (UKG Pro Recruiting). There is no API for one posting, but the page holds its record. Another id, a changed
 * page or no record gives null.
 *
 * Qualifications go before the description: compactText cuts the end, and requirements must not be what it cuts.
 *
 * @param {any} html - the detail page's body
 * @param {string} id - the posting's opportunityId, lower-cased as the rung requests it
 * @param {string} postingUrl
 * @param {number} [textCap]
 */
export function normalizeUltiproJob(html, id, postingUrl, textCap = JD_TEXT_CAP) {
  let record;
  try {
    const found = extractCandidateOpportunityDetail(html, id);
    if (found.status !== 'ok') return null;
    record = found.detail;
  } catch {
    return null;
  }
  const body = jdHtmlToText(record.Description);

  const str = (v) => (typeof v === 'string' && v.trim() ? v.replace(/\s+/g, ' ').trim() : '');
  const meta = [];
  const location = extractLocations(record.Locations);
  if (location) meta.push(`Location: ${location}`);
  const workModel = ULTIPRO_WORK_MODELS[record.JobLocationType];
  if (workModel) meta.push(`Work model: ${workModel}`);
  if (typeof record.FullTime === 'boolean') meta.push(`Job type: ${record.FullTime ? 'Full time' : 'Part time'}`);
  if (str(record.JobCategoryName)) meta.push(`Job category: ${str(record.JobCategoryName)}`);
  const pay = record.PayRangeVisible === true ? record.PayRange : null;
  if (str(pay?.PayRangeMinimum) && str(pay?.PayRangeMaximum)) {
    meta.push(`Pay range: ${str(pay.PayRangeMinimum)} to ${str(pay.PayRangeMaximum)} ${str(record.PayRangeCurrencyCode)}`.trim());
  }
  const amount = record.CompensationAmount;
  if (str(amount?.Value)) {
    const salaried = record.Salaried === true;
    meta.push(`${salaried ? 'Salary' : 'Pay'}: ${[str(amount.Value), str(amount.Code), salaried ? 'per year' : ''].filter(Boolean).join(' ')}`);
  }
  if (typeof record.TravelRequired === 'boolean') {
    const travel = str(record.TravelDescription);
    meta.push(`Travel required: ${record.TravelRequired ? 'Yes' : 'No'}${travel ? ` (${travel})` : ''}`);
  }
  const posted = str(record.PostedDate).match(/^\d{4}-\d{2}-\d{2}/);
  if (posted) meta.push(`Posted: ${posted[0]}`);
  if (str(record.RequisitionNumber)) meta.push(`Req ID: ${str(record.RequisitionNumber)}`);

  const qualifications = [];
  for (const [key, label, words] of ULTIPRO_CRITERIA) {
    const items = Array.isArray(record[key]) ? record[key].filter((c) => c && typeof c === 'object') : [];
    for (const required of [true, false]) {
      for (const c of items.filter((item) => (item.Required === true) === required)) {
        const text = words(c).map(str).filter(Boolean).join(': ');
        if (text) qualifications.push(`- ${label} (${required ? 'required' : 'preferred'}): ${text}`);
      }
    }
  }

  const title = compactText(str(record.Title), 300);
  const text = body ? compactText([
    meta.join('\n'),
    qualifications.length ? `Qualifications:\n${qualifications.join('\n')}` : '',
    body,
  ].filter(Boolean).join('\n\n'), textCap) : '';
  if (record.OpportunityIsClosed === true) return closedPosting(postingUrl, title, 'UKG OpportunityIsClosed: true', text);
  if (!body) return null;

  return { url: postingUrl, title, text };
}

/**
 * HiBob. `jobDescription` names each field by a path that ends in `/jobDescription/{field}`. A company can give the
 * sections names of its own.
 *
 * @param {any} json - parsed application-form response body
 * @param {string} postingUrl
 * @param {number} [textCap]
 */
export function normalizeHibobJob(json, postingUrl, textCap = JD_TEXT_CAP) {
  const ad = json?.data?.jobAd;
  if (!ad || typeof ad !== 'object') return null;
  const str = (v) => (typeof v === 'string' && v.trim() ? v.trim() : '');
  const fields = ad.jobDescription && typeof ad.jobDescription === 'object' ? ad.jobDescription : {};
  const field = (name) => {
    const key = Object.keys(fields).find((k) => k.endsWith(`/jobDescription/${name}`));
    return key ? fields[key]?.value : undefined;
  };
  const labels = field('sectionLabels') && typeof field('sectionLabels') === 'object' ? field('sectionLabels') : {};
  const blocks = [];
  for (const [key, label] of [['description', 'Description'], ['responsibilities', 'Responsibilities'], ['requirements', 'Requirements'], ['benefits', 'Benefits']]) {
    const body = jdHtmlToText(typeof field(key) === 'string' ? field(key) : '');
    if (body) blocks.push(`${str(labels[key]) || label}:\n${body}`);
  }
  if (!blocks.length) return null;

  const meta = [];
  if (str(ad.site)) meta.push(`Location: ${str(ad.site)}`);
  if (str(ad.workspaceType)) meta.push(`Work model: ${str(ad.workspaceType)}`);
  if (str(ad.employmentType)) meta.push(`Type: ${str(ad.employmentType)}`);
  const min = field('payTransparencyMinSalary');
  const max = field('payTransparencyMaxSalary');
  const range = [min, max].filter((v) => Number.isFinite(v) && v > 0).map((v) => v.toLocaleString('en-US')).join(' – ');
  if (range) meta.push(`Salary: ${[range, str(field('payTransparencySalaryCurrency')), str(field('payTransparencySalaryPayPeriod'))].filter(Boolean).join(' ')}`);

  return {
    url: postingUrl,
    title: compactText(str(ad.title), 300),
    text: compactText([meta.join('\n'), ...blocks].filter(Boolean).join('\n\n'), textCap),
  };
}

export function normalizeWorkableJob(json, shortcode, postingUrl, textCap = JD_TEXT_CAP) {
  if (!json || typeof json !== 'object' || json.shortcode !== shortcode ||
      typeof json.title !== 'string' || !json.title.trim()) return null;
  const title = compactText(jdHtmlToText(json.title), 300);
  if (!title) return null;
  const blocks = [];
  for (const [key, label] of [['description', 'Description'], ['requirements', 'Requirements'], ['benefits', 'Benefits']]) {
    const html = typeof json[key] === 'string' ? json[key] : '';
    // Decoded first: the API can escape its tags.
    const body = jdHtmlToText(decodeEntities(visibleMarkup(html)).replace(/<(nav|header|footer)\b[^>]*>[\s\S]*?<\/\1>/gi, ' '));
    if (/[\p{L}\p{N}]/u.test(body)) blocks.push(`${label}:\n${body}`);
  }
  if (!blocks.length) return null;
  return {
    url: postingUrl,
    title,
    text: compactText(blocks.join('\n\n'), textCap),
  };
}

/**
 * 4 Day Week, whose text is Markdown.
 * @param {any} json
 * @param {string} slug
 * @param {string} postingUrl
 * @param {number} [textCap]
 */
export function normalizeFourDayWeekJob(json, slug, postingUrl, textCap = JD_TEXT_CAP) {
  const text = typeof json?.description === 'string' ? json.description.trim() : '';
  return json?.slug === slug && text ? { url: postingUrl, title: compactText(String(json.title ?? ''), 300), text: compactText(text, textCap) } : null;
}

/**
 * Platsbanken, the job board of the Swedish employment service.
 * @param {any} json
 * @param {string} id
 * @param {string} postingUrl
 * @param {number} [textCap]
 */
export function normalizeJobtechJob(json, id, postingUrl, textCap = JD_TEXT_CAP) {
  const text = typeof json?.description?.text === 'string' ? json.description.text.trim() : '';
  if (String(json?.id) !== id || (!text && json.removed !== true)) return null;
  const title = compactText(String(json.headline ?? ''), 300);
  if (json.removed === true) return closedPosting(postingUrl, title, 'Platsbanken says the ad was taken down', text);
  const how = json.application_details ?? {};
  const meta = [['Work model', json.workplace_model?.label], ['Last day to apply', String(json.application_deadline ?? '').slice(0, 10)], ['Apply at', how.url || how.email]];
  return { url: postingUrl, title, text: compactText([meta.filter(([, said]) => said).map((line) => line.join(': ')).join('\n'), text].filter(Boolean).join('\n\n'), textCap) };
}

/** The address of a posting's text. Two sites have it at an address that nothing else needs. */
export function resolveJdApi(url) {
  const himalayas = resolveHimalayasPosting(url);
  if (himalayas) return { ats: 'himalayas', apiUrl: himalayas.apiUrl };

  let parsed;
  try { parsed = new URL(url); } catch { return null; }
  const bambooHost = /^[a-z0-9][a-z0-9-]*\.bamboohr\.com$/.test(parsed.hostname);
  if (bambooHost && parsed.protocol === 'https:' && !parsed.port && !parsed.username && !parsed.password) {
    const posting = /^\/careers\/(\d+)\/?$/.exec(parsed.pathname);
    if (posting) {
      const postingPath = parsed.origin + '/careers/' + posting[1];
      return { ats: 'bamboohr', apiUrl: postingPath + '/detail', postingPath };
    }
  }

  return resolveAtsApi(url);
}

async function fetchBambooHrJd(resolved, url, textCap, timeoutMs) {
  try {
    const data = await fetchJson(resolved.apiUrl, {
      headers: { accept: 'application/json' },
      redirect: 'error',
      timeoutMs,
      maxBytes: 1024 * 1024,
    });
    const job = data?.result?.jobOpening;
    if (job?.jobOpeningStatus !== 'Open' || typeof job.jobOpeningShareUrl !== 'string') return null;
    const shareUrl = new URL(job.jobOpeningShareUrl);
    const postingPath = shareUrl.origin + shareUrl.pathname.replace(/\/$/, '');
    if (shareUrl.username || shareUrl.password || postingPath !== resolved.postingPath) return null;
    const text = jdHtmlToText(job.description);
    if (!text) return null;
    return { url, title: compactText(jdHtmlToText(job.jobOpeningName), 300), text: compactText(text, textCap) };
  } catch {
    return null;
  }
}

async function fetchHimalayasJd(_resolved, url, textCap, timeoutMs) {
  const result = await retrieveHimalayasPosting(url, { timeoutMs });
  // Only the documented 410 means closed.
  if (result.publisherStatus === 'closed') return closedPosting(url, '', 'Himalayas API 410: posting expired');
  if (result.publisherStatus !== 'open') return isRefusal({ status: result.httpStatus }) ? { refused: result.httpStatus } : null;
  const text = jdHtmlToText(result.job.description);
  if (!text) return null;
  return { url, title: compactText(result.job.title, 300), text: compactText(text, textCap) };
}

function isJobicyPosting(url) {
  const parsed = new URL(url); // jd mode has already validated the URL.
  return parsed.protocol === 'https:' && !parsed.port && !parsed.username && !parsed.password
    && /^(?:www\.)?jobicy\.com$/.test(parsed.hostname) && /^\/jobs\/[a-z0-9-]+\/?$/.test(parsed.pathname);
}

const workable = (resolved, url, textCap, timeoutMs) => askApi(resolved, timeoutMs, (json) => normalizeWorkableJob(json, resolved.parts.shortcode, url, textCap));
// Without `content=true` Greenhouse leaves the text out.
const greenhouse = (resolved, url, textCap, timeoutMs) => askApi(resolved, timeoutMs, (json) => normalizeGreenhouseJob(json, url, textCap), { query: '?content=true' });

/** A site that answers 404 for a job it took down. */
const goneAt = (postingUrl, site) => async (res) => {
  const refused = await discard(res);
  return res.status === 404 ? closedPosting(postingUrl, '', `${site} answers 404: the job is gone`) : refused;
};
// The terms of 4 Day Week keep software off its pages. null would open the page, so no clear answer is an error here.
const fourDayWeek = async (resolved, url, textCap, timeoutMs) => {
  const job = await askApi(resolved, timeoutMs, (json) => normalizeFourDayWeekJob(json, resolved.parts.slug, url, textCap), { onError: goneAt(url, '4 Day Week') });
  if (!job) throw new Error('4 Day Week gave no clear answer');
  return job;
};

/** How each system's posting is read. A test holds its keys to JD_TEXT_API_ATS. */
export const JD_FETCHERS = {
  bamboohr: fetchBambooHrJd,
  himalayas: fetchHimalayasJd,
  workable,
  'workable-short': workable,
  greenhouse,
  'greenhouse-embedded': greenhouse,
  workday: (resolved, url, textCap, timeoutMs) => askApi(resolved, Math.max(timeoutMs, WORKDAY_TIMEOUT_MS), (json) => normalizeWorkdayJob(json, url, textCap), { onError: withdrawnAtWorkday(url) }),
  ashby: (resolved, url, textCap, timeoutMs) => askApi(resolved, timeoutMs, (json) => normalizeAshbyJob(json, resolved.parts.jobId, url, textCap)),
  lever: (resolved, url, textCap, timeoutMs) => askApi(resolved, timeoutMs, (json) => normalizeLeverJob(json, url, textCap)),
  smartrecruiters: (resolved, url, textCap, timeoutMs) => askApi(resolved, timeoutMs, (json) => normalizeSmartRecruitersJob(json, url, textCap)),
  'zoho-recruit': (resolved, url, textCap, timeoutMs) => askApi(resolved, timeoutMs, (html) => normalizeZohoJob(html, resolved.parts.id, url, textCap)),
  ultipro: (resolved, url, textCap, timeoutMs) => askApi(resolved, timeoutMs, (html) => normalizeUltiproJob(html, resolved.parts.id, url, textCap)),
  hirehive: (resolved, url, textCap, timeoutMs) => askApi(resolved, timeoutMs, (json) => normalizeHireHiveJob(json, resolved.parts.id, url, textCap)),
  hibob: (resolved, url, textCap, timeoutMs) => askApi(resolved, timeoutMs, (json) => normalizeHibobJob(json, url, textCap)),
  '4dayweek': fourDayWeek,
  jobtech: (resolved, url, textCap, timeoutMs) => askApi(resolved, timeoutMs, (json) => normalizeJobtechJob(json, resolved.parts.id, url, textCap), { onError: goneAt(url, 'Platsbanken') }),
};

/**
 * Asks the known hiring systems for the text of a posting, before anybody opens a browser. fetch-jd.mjs calls it too.
 *
 * @param {string} url
 * @param {number} [textCap]
 * @param {number} [timeoutMs]
 * @returns {Promise<{url: string, title: string, text: string, ats: string, closed?: true, evidence?: string, closedPostingText?: string, refused?: number}|null>}
 *   null: no known system, or no clear answer, so the caller opens the page. `refused`: the site said no, so the caller
 *   stops. `closed`: `text` is empty, `evidence` says why, and the caller must not open the page.
 */
export async function fetchJdViaKnownApi(url, textCap = JD_TEXT_CAP, timeoutMs = WORKDAY_TIMEOUT_MS) {
  const resolved = resolveJdApi(url);
  if (!resolved || !JD_TEXT_API_ATS.has(resolved.ats)) return null;
  const fetcher = JD_FETCHERS[resolved.ats];
  if (!fetcher) return null;

  // A slow system has a time limit of its own (Ashby: 20 s), which wins over the caller's.
  const budgetMs = resolved.timeoutMs || timeoutMs;
  const result = await fetcher(resolved, url, textCap, budgetMs);
  return result ? { ...withApiTextClosure(result, url, resolved.ats), ats: resolved.ats } : null;
}

/**
 * The text of a posting can say that it is closed ("This role is closed.") with no flag set. Only isClosureEvidence()
 * counts: a live description can look like a page of search results.
 * @template {{text?: string, title?: string, closed?: true}} R
 * @param {R|null} result a normalizer's result
 * @param {string} url the posting URL
 * @param {string} ats
 * @returns {R|null}
 */
export function withApiTextClosure(result, url, ats) {
  if (!result || result.closed || !result.text) return result;
  const verdict = classifyLiveness({ status: 200, requestedUrl: url, finalUrl: url, bodyText: result.text, expectedTitle: result.title });
  if (!isClosureEvidence(verdict)) return result;
  return { ...result, ...closedPosting(url, result.title ?? '', `closure text in the ${ats} API description: ${verdict.code}`, result.text) };
}

/** The site said no, or asked for a bot check. `access_blocked` is the code liveness gives the same answer. */
const refusalFailure = (status, url) => ({ error: `HTTP ${status}: the site does not let software read this page`, code: 'access_blocked', url });

/**
 * A Cloudflare page in place of the posting, as a failure, or null. Its text can be long enough to pass for a posting,
 * so its title decides.
 *
 * @param {{ status?: number, pageTitle?: string, url?: string }} page
 */
export function challengeFailure({ status = 0, pageTitle = '', url = '' } = {}) {
  if (!(status >= 400)) return null;
  const kind = cloudflareInterstitial(pageTitle);
  if (!kind) return null;
  return { error: `HTTP ${status} Cloudflare ${kind} ("${String(pageTitle).trim()}"), not the posting`, code: 'bot_challenge', url };
}

/**
 * Why a jd answer cannot be given, or null. Only a short text is judged: a full posting may quote a closure phrase. The
 * closure note often stands in a header or footer, so the whole body is read for it.
 *
 * `status` is only for a page that the posting's page went to by itself. Then 403, 429 and 5xx stay `empty_text`, and
 * 404 and 410 mean gone. 0: judged by the text alone.
 */
export function jdFailure(result, maxChars, status = 0) {
  const floor = Math.min(MIN_JD_TEXT_CHARS, maxChars);
  if (result.text.length >= floor) return null;
  // `insufficient_content` is no closure: a page that did not render yet looks like that, and is worth another try.
  const verdict = classifyLiveness({
    status,
    requestedUrl: result.url,
    finalUrl: result.url,
    bodyText: `${result.text}\n${result.bodyText || ''}`,
  });
  if (isClosureEvidence(verdict)) {
    return { error: `posting is no longer available (${verdict.reason})`, code: 'unavailable', url: result.url };
  }
  return {
    error: `extracted ${result.text.length} chars of JD text (minimum ${floor}) — the page most likely renders its content client-side`,
    code: 'empty_text',
    url: result.url,
    body_text: String(result.bodyText || '').slice(0, 4000),
  };
}

function emitJd(result, maxChars, status = 0) {
  const failure = jdFailure(result, maxChars, status);
  if (failure) {
    console.error(JSON.stringify(failure));
    process.exitCode = 1;
    return;
  }
  const { bodyText: _bodyText, closed: _closed, evidence: _evidence, ...emitted } = result;
  process.stdout.write(JSON.stringify(emitted));
}

export function sameDocumentUrl(a, b) {
  try {
    const x = new URL(a);
    const y = new URL(b);
    x.hash = '';
    y.hash = '';
    return x.href === y.href;
  } catch {
    return false;
  }
}

// Parameters that track a click. Their long numbers would read as the id of a posting.
const TRACKING_PARAM_RE = /^(?:utm_.*|gclid|gbraid|wbraid|dclid|fbclid|msclkid|yclid|igshid|mc_cid|mc_eid|_hsenc|_hsmi)$/i;

/**
 * Did the page leave the posting? Only when the path changed and no id of the posting (a UUID, or 5 digits and more)
 * is in the new address. A posting without such an id never counts as left.
 */
export function leftPosting(fromUrl, toUrl) {
  let from;
  let to;
  try {
    from = new URL(fromUrl);
    to = new URL(toUrl);
  } catch {
    return false;
  }
  if (from.origin === to.origin && from.pathname === to.pathname) return false;
  for (const key of [...from.searchParams.keys()]) {
    if (TRACKING_PARAM_RE.test(key)) from.searchParams.delete(key);
  }
  // Not the host: a port or a name can hold such a number too.
  const ids = `${from.pathname}${from.search}`.match(new RegExp(JOB_ID_PATTERN, 'gi')) ?? [];
  const landed = `${to.pathname}${to.search}`.toLowerCase();
  return ids.length > 0 && ids.every((id) => !landed.includes(id.toLowerCase()));
}

/**
 * Why a page that the posting went to by itself cannot be its text, or null. A closed posting can redirect to a page
 * long enough for jdFailure() to accept (careers.ibm.com), so here the length does not matter. Only when the page left
 * the posting: a live posting may quote a closure phrase.
 */
function landedPageFailure(postingUrl, result, status = 0, documentUrl = result.url) {
  // The address the document was loaded from: replaceState() can change the one it shows.
  if (!leftPosting(postingUrl, documentUrl)) return null;
  const verdict = classifyLiveness({
    status,
    requestedUrl: postingUrl,
    finalUrl: documentUrl,
    bodyText: `${result.text}\n${result.bodyText || ''}`,
  });
  if (isClosureEvidence(verdict)) {
    return { error: `posting is no longer available (${verdict.reason})`, code: 'unavailable', url: result.url };
  }
  return null;
}

/**
 * The links of a page that look like jobs, each address once.
 * @param {Array<{ href?: string, label?: string }>} anchors
 * @param {string} finalUrl - the page URL, used as the base to resolve relatives
 * @param {number} [max]
 */
export function normalizeListing(anchors, finalUrl, max = DEFAULT_LISTING_MAX) {
  const jobs = [];
  if (!(max > 0)) return { url: finalUrl, jobs };
  const seen = new Set();
  for (const a of Array.isArray(anchors) ? anchors : []) {
    const label = String(a?.label ?? '').replace(/\s+/g, ' ').trim();
    if (label.length < 3 || NAV_LABEL_STOPWORDS.has(label.toLowerCase())) continue;

    let url;
    try {
      url = new URL(String(a?.href ?? ''), finalUrl).href;
    } catch {
      continue;
    }
    if (!/^https?:$/.test(new URL(url).protocol)) continue;
    if (seen.has(url)) continue;
    seen.add(url);
    jobs.push({ title: label, url });
    if (jobs.length >= max) break;
  }
  return { url: finalUrl, jobs };
}

const VALUE_FLAGS = ['--mode', '--max', '--max-chars', '--timeout'];
const KNOWN_FLAGS = [...VALUE_FLAGS, '--help', '-h'];

const USAGE_SYNOPSIS = 'browser-extract.mjs <url> [--mode jd|listing] [--max N] [--max-chars N] [--timeout MS]';

const USAGE = `Usage:
  node ${USAGE_SYNOPSIS}

  --mode jd|listing   jd (default) returns { url, title, text }; listing returns { url, jobs }
  --max N             listing: maximum postings to return (default ${DEFAULT_LISTING_MAX})
  --max-chars N       jd: text cap (default ${JD_TEXT_CAP}); raise it for a long JD
  --timeout MS        navigation timeout (default ${DEFAULT_TIMEOUT_MS})
  --help, -h          Show this help`;

/**
 * @param {string[]} argv - process.argv.slice(2)
 */
export function parseArgs(argv) {
  const args = Array.isArray(argv) ? argv : [];

  // The value of a flag is not the URL. A word that starts with `--` is no value, so a flag without one is reported.
  const consumed = new Set();
  args.forEach((a, i) => {
    if (VALUE_FLAGS.includes(a) && args[i + 1] !== undefined && !args[i + 1].startsWith('--')) {
      consumed.add(i + 1);
    }
  });

  let url;
  for (let i = 0; i < args.length; i++) {
    const tok = args[i];
    if (typeof tok !== 'string' || consumed.has(i)) continue;
    if (!tok.startsWith('-') && url === undefined) url = tok;
  }

  // 0 is a real value for --max.
  const num = (flag, ok, fallback) => {
    if (!hasFlag(args, flag)) return fallback;
    const raw = flagValue(args, flag);
    if (raw == null || typeof raw === 'boolean' || String(raw).trim() === '') return fallback;
    const n = Number(raw);
    return Number.isInteger(n) && ok(n) ? n : fallback;
  };

  const modeVal = hasFlag(args, '--mode') ? flagValue(args, '--mode') : undefined;

  return {
    url,
    mode: modeVal == null ? 'jd' : modeVal,
    max: num('--max', (n) => n >= 0, DEFAULT_LISTING_MAX),
    maxChars: num('--max-chars', (n) => n > 0, JD_TEXT_CAP),
    timeout: num('--timeout', (n) => n > 0, DEFAULT_TIMEOUT_MS),
  };
}

export async function readDom(page) {
  return page.evaluate((minChars) => {
    const title = (document.querySelector('h1')?.innerText || document.title || '').trim();

    // innerText leaves out what is not drawn, but keeps text that is drawn and that nobody can see: with no size,
    // see-through, left of the page, or in the colour of what is behind it. That text is emptied for the read, then put back.
    // Colour alone empties only what is less than the rest: something else can draw the dark ground of a whole page.
    // Opacity is left alone: many pages fade a part in only when it is scrolled to.
    const colour = (value) => (/^rgba?\(/.test(value) ? value.match(/[\d.]+/g).map(Number) : null);
    /** Whether nobody can see it, or 'colour' when only its colour says so. */
    const unseen = (text) => {
      const el = text.parentElement;
      const range = text.ownerDocument.createRange();
      range.selectNodeContents(text);
      const style = getComputedStyle(el);
      if (parseFloat(style.fontSize) <= 2 || range.getBoundingClientRect().right + scrollX <= 0) return true;
      const ink = style.backgroundClip === 'text' ? null : colour(style.color);
      if (!ink || ink[3] <= 0.05) return Boolean(ink);
      // Only a colour written into the text itself: a page's own white title often stands on a picture I cannot tell from here.
      let own = el;
      while (own && !own.style?.color && !own.matches('font[color]')) own = own.parentElement;
      if (!own) return false;
      for (let at = el; at; at = at.parentElement) {
        const { backgroundImage, backgroundColor } = getComputedStyle(at);
        const ground = colour(backgroundColor);
        if (backgroundImage !== 'none' || !ground) return false;
        if (ground[3] !== 0) return ground.length === 3 && ground.every((part, i) => Math.abs(part - ink[i]) <= 8) && 'colour';
      }
      return ink.slice(0, 3).every((part) => part >= 247) && 'colour';
    };
    const emptied = [];
    const emptyUnseen = (root) => {
      const texts = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      const found = [];
      const letters = { true: 0, false: 0, colour: 0 };
      while (texts.nextNode()) {
        const { currentNode: node } = texts;
        if (!node.data.trim() || !node.parentElement?.getClientRects().length) continue;
        const why = unseen(node);
        letters[why] += node.data.trim().length;
        if (why) found.push([node, node.data, why]);
      }
      const gone = found.filter(([, , why]) => why === true || letters.colour < letters.false);
      for (const [node] of gone) node.data = '';
      emptied.push(...gone);
    };
    if (document.body) emptyUnseen(document.body);

    // The part with the most text wins, not the first: a short <article> or a <main> full of menus can stand before it.
    // Read from the live page: in a copy, innerText also gives what the page hides.
    const strippedText = (el) => {
      if (el.getClientRects().length === 0 && getComputedStyle(el).display !== 'contents') return '';
      const chrome = Array.from(el.querySelectorAll('nav, header, footer'));
      const saved = chrome.map((n) => n.getAttribute('style'));
      // Only the attribute is written: n.style leaves style="" behind. cssText and not the raw attribute, because an
      // open comment in that would swallow the display:none.
      chrome.forEach((n) => n.setAttribute('style', `${n.style.cssText} display: none !important;`));
      try {
        return el.innerText || '';
      } finally {
        chrome.forEach((n, i) => (saved[i] == null ? n.removeAttribute('style') : n.setAttribute('style', saved[i])));
      }
    };
    const candidates = Array.from(document.querySelectorAll('main, [role="main"], article'));
    let text = '';
    for (const el of candidates) {
      const t = strippedText(el);
      if (t.length > text.length) text = t;
    }
    if (candidates.length === 0 && document.body) text = strippedText(document.body);
    // A short page may show the posting in a frame of its own site (MyNextHire). Another site's frame cannot be read.
    if (text.trim().length < minChars) {
      for (const frame of document.querySelectorAll('iframe')) {
        const body = frame.contentDocument?.body;
        if (body) emptyUnseen(body);
        const t = body ? strippedText(body) : '';
        if (t.length > text.length) text = t;
      }
    }

    const anchors = Array.from(document.querySelectorAll('a[href]'))
      .filter((el) => {
        if (el.closest('nav, header, footer')) return false;
        const style = window.getComputedStyle(el);
        if (style.display === 'none' || style.visibility === 'hidden') return false;
        return el.getClientRects().length > 0;
      })
      .map((el) => ({ href: el.getAttribute('href') || '', label: (el.innerText || '').trim() }));

    // The raw markup: jdHtmlToText() reads it later.
    let jsonLdDescription = '';
    let jsonLdTitle = '';
    for (const el of document.querySelectorAll('script[type="application/ld+json"]')) {
      let parsed;
      try {
        parsed = JSON.parse(el.textContent || 'null');
      } catch {
        continue;
      }
      // One object, a list, or an @graph around them.
      const candidates = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed?.['@graph'])
          ? parsed['@graph']
          : [parsed];
      const isJobPostingType = (t) =>
        t === 'JobPosting' || t === 'http://schema.org/JobPosting' || t === 'https://schema.org/JobPosting';
      for (const node of candidates) {
        const type = node?.['@type'];
        const isJobPosting = Array.isArray(type) ? type.some(isJobPostingType) : isJobPostingType(type);
        if (!isJobPosting) continue;
        const desc = typeof node.description === 'string' ? node.description : '';
        if (desc.length > jsonLdDescription.length) {
          jsonLdDescription = desc;
          // Always set, or the title of a stub would stay with the text of a later posting.
          jsonLdTitle = typeof node.title === 'string' ? node.title : '';
        }
      }
    }

    // The start and the end: the note that a posting has expired often stands in the footer.
    const fullBody = document.body?.innerText || '';
    const bodyText = fullBody.length > 4000 ? `${fullBody.slice(0, 2000)}\n…\n${fullBody.slice(-2000)}` : fullBody;
    for (const [node, words] of emptied) node.data = words;

    // Read together with the text, so it describes this document, also when it replaced the posting's page.
    let documentInfo = null;
    try {
      const entry = performance.getEntriesByType('navigation')[0];
      if (entry && typeof entry.name === 'string') {
        documentInfo = { url: entry.name, status: Number(entry.responseStatus) || 0, type: String(entry.type || ''), timeOrigin: performance.timeOrigin };
      }
    } catch { /* no Navigation Timing */ }

    return { title, text, anchors, jsonLdDescription, jsonLdTitle, bodyText, pageTitle: document.title || '', document: documentInfo };
  }, MIN_JD_TEXT_CHARS);
}

async function main() {
  const args = process.argv.slice(2);

  validateFlags(args, KNOWN_FLAGS, USAGE, { valueFlags: VALUE_FLAGS, requireOperand: true });

  const { url, mode, max, maxChars, timeout } = parseArgs(args);

  if (!url) {
    console.error(JSON.stringify({ error: `usage: ${USAGE_SYNOPSIS}`, code: 'no_url' }));
    process.exit(1);
  }
  if (mode !== 'jd' && mode !== 'listing') {
    console.error(JSON.stringify({ error: `unknown mode "${mode}" (expected jd|listing)`, code: 'bad_mode' }));
    process.exit(1);
  }

  const guard = rejectUnreadable(url);
  if (guard) {
    console.error(JSON.stringify({ error: guard.reason, code: guard.code }));
    process.exit(1);
  }

  // The systems with a public address first. For Workday it is the only way: readDom() cannot see its text.
  if (mode === 'jd') {
    const apiResult = await fetchJdViaKnownApi(url, maxChars, timeout);
    // Jobicy has the description as structured data on the page.
    const result = apiResult ?? (isJobicyPosting(url) ? await fetchJdFromPage(url, maxChars, timeout) : null);
    // Closed is final: no browser may bring it back as live.
    if (result?.closed) {
      console.error(JSON.stringify({ error: result.evidence, code: 'unavailable', url }));
      process.exitCode = 1;
      return;
    }
    if (result?.refused) {
      console.error(JSON.stringify(refusalFailure(result.refused, url)));
      process.exitCode = 1;
      return;
    }
    if (result?.text.length >= Math.min(SHORT_POST, maxChars)) {
      emitJd(apiResult ?? { url, title: result.title, text: result.text }, maxChars);
      return;
    }
  }

  let chromium;
  try {
    ({ chromium } = await import('./lib/hardened-chromium.mjs'));
  } catch {
    console.error(JSON.stringify({ error: 'playwright not installed', code: 'no_playwright' }));
    process.exit(1);
  }

  let browser;
  try {
    browser = await chromium.launch(browserLaunchOptions({ headless: true }));
    const context = await browser.newContext(LIVENESS_CONTEXT_OPTIONS);
    // Every request, not only the first: a redirect could lead the browser into the person's own network.
    await context.route('**/*', (route) => {
      if (rejectUnreadable(route.request().url())) return route.abort('blockedbyclient');
      return route.continue();
    });
    const page = await context.newPage();
    const response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout });
    if (turnedAway(response)) {
      console.error(JSON.stringify(refusalFailure(response.status(), response.url())));
      process.exitCode = 1;
      return;
    }
    // Not page.url(): a script can have moved the page on before goto() returned.
    const postingUrl = response?.url() || page.url();
    // Every new document has a new time origin, so a page that reloads itself shows too.
    const postingTimeOrigin = await page.evaluate(() => performance.timeOrigin).catch(() => null);
    await page.waitForTimeout(HYDRATION_WAIT_MS); // let SPAs hydrate

    const cannotRead = (finalUrl) => {
      // Chromium's own error page: the navigation failed, and can be tried again.
      if (/^chrome-error:/i.test(finalUrl)) {
        console.error(JSON.stringify({ error: `navigation error: the page navigated to ${finalUrl}, which failed to load`, code: 'navigation_error' }));
        process.exitCode = 1;
        return true;
      }
      const finalGuard = rejectUnreadable(finalUrl);
      if (!finalGuard) return false;
      console.error(JSON.stringify({ error: `blocked final URL: ${finalGuard.reason}`, code: finalGuard.code }));
      process.exitCode = 1;
      return true;
    };
    let finalUrl = page.url();
    if (cannotRead(finalUrl)) return;
    let raw;
    try {
      raw = await readDom(page);
      // Too short to be a posting: a slow page gets one longer look before it counts as empty.
      if (mode === 'jd' && response?.status() === 200 && !raw.jsonLdDescription && raw.text.trim().length < MIN_JD_TEXT_CHARS) {
        await page.waitForTimeout(2 * HYDRATION_WAIT_MS);
        raw = await readDom(page);
      }
    } catch (err) {
      // The page navigated while we read it, so the page it landed on is read, once.
      if (!NAVIGATED_DURING_READ_RE.test(String(err?.message))) throw err;
      await page.waitForTimeout(HYDRATION_WAIT_MS);
      finalUrl = page.url();
      if (cannotRead(finalUrl)) return;
      raw = await readDom(page);
    }
    // Did the page replace itself? Another address, another time origin, or a reload says so. Not noticed: a page that
    // opens its own address again before the time origin was read.
    const readDocument = raw.document;
    const documentStatus = readDocument?.status || (response?.status() ?? 0);
    const reloaded = typeof postingTimeOrigin === 'number' && typeof readDocument?.timeOrigin === 'number'
      && readDocument.timeOrigin !== postingTimeOrigin;
    const loadedAnotherDocument = Boolean(readDocument?.url)
      && (!sameDocumentUrl(readDocument.url, postingUrl) || reloaded || readDocument.type === 'reload');

    if (mode === 'listing') {
      process.stdout.write(JSON.stringify(normalizeListing(raw.anchors, finalUrl, max)));
    } else {
      const wall = challengeFailure({ status: documentStatus, pageTitle: raw.pageTitle, url: finalUrl });
      const result = wall ? null : normalizeJd(raw, finalUrl, maxChars);
      const closed = result && loadedAnotherDocument ? landedPageFailure(postingUrl, result, documentStatus, readDocument.url) : null;
      if (wall || closed) {
        console.error(JSON.stringify(wall || closed));
        process.exitCode = 1;
      } else {
        emitJd(result, maxChars, loadedAnotherDocument ? documentStatus : 0);
      }
    }
  } catch (err) {
    console.error(JSON.stringify({ error: `navigation error: ${String(err.message).split('\n')[0]}`, code: 'navigation_error' }));
    process.exitCode = 1;
  } finally {
    if (browser) await browser.close().catch(() => {});
  }
}

if (isMainModule(import.meta.url)) {
  main();
}
