/**
 * Reads a job out of the page itself, when no known address of a hiring system covers it. Many career sites draw the text
 * by script, and the page holds it only as a schema.org JobPosting in `application/ld+json`.
 *
 * The one request is guarded: rejectUnreadable and validateUrlSecurity check the address of every step of a forward, and
 * the lookup guard of providerFetchContext checks the address that the connection really uses. A name can answer with
 * a public address first and a private one after it.
 *
 * A wrong job is worse than none, because what is found here is scored without another look. So a page with several
 * postings gives nothing, and a posting past its `validThrough` or behind a 404 or 410 is closed.
 */

import { refusesSoftware } from '../../agent/refused.mjs';
import { rejectPrivateOrInvalid, validateUrlSecurity } from '../liveness-browser.mjs';
import { DEFAULT_USER_AGENT } from '../user-agent.mjs';
import { asciiLower, fromLdJson, fromEmbeddedDescription, embeddedDescriptionStrings, jobPostingNodes, wordCount } from './jd-parse.mjs';
import { decodeEntities } from '../providers/_html-entities.mjs';
import { isRefusal } from './refusal.mjs';
import { classifyLiveness, isClosureEvidence } from '../liveness-core.mjs';
// _dns-cache.mjs also installs the lookup guard that providerFetchContext switches on.
import { dnsLookupPatched } from '../providers/_dns-cache.mjs';
import { providerFetchContext } from '../providers/_ip-guard.mjs';

const MAX_REDIRECTS = 5;
const MAX_BODY_BYTES = 3 * 1024 * 1024;
// Below it the "JD" is a stub, not a posting.
export const MIN_PAGE_JD_WORDS = 80;

async function readCapped(res, maxBytes) {
  const reader = res.body?.getReader();
  if (!reader) return '';
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) { await reader.cancel().catch(() => {}); return null; }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/**
 * Why a page must not be opened, or null: an address inside this computer or its network, or a site that keeps software
 * out. For every page read here and every step of a forward.
 */
export function rejectUnreadable(url) {
  const unsafe = rejectPrivateOrInvalid(url);
  if (unsafe) return unsafe;
  const site = refusesSoftware(url);
  return site ? { code: 'access_blocked', reason: `${site} does not let software read its pages` } : null;
}

/**
 * Gets one HTML page. null on any failure, so the caller tries its next source. Forwards are followed by hand, so that
 * each step is checked.
 *
 * @param {string} url
 * @param {number} timeoutMs
 * @returns {Promise<{html: string, finalUrl: string}|{gone: number, finalUrl: string}|{refused: number}|null>}
 */
async function fetchHtml(url, timeoutMs) {
  // With the lookup guard switched off (CALLBACK_NO_DNS_CACHE=1), a name could still lead to a private address.
  if (!dnsLookupPatched()) return null;
  // Behind a proxy the check of the address does not see where the request goes. The proxy must be known to block
  // private addresses (CALLBACK_TRUST_PROXY_EGRESS=1), as for the providers.
  if (/^(1|true)$/i.test(process.env.NODE_USE_ENV_PROXY ?? '') && process.env.CALLBACK_TRUST_PROXY_EGRESS !== '1') return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    let current = url;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      if (rejectUnreadable(current)) return null;
      await validateUrlSecurity(current);
      const targetHost = new URL(current).hostname.replace(/^\[|\]$/g, '');
      // The whole step, with its body: the lookup happens inside fetch(), after its first part returned.
      const outcome = await providerFetchContext.run({ url: current, targetHost }, async () => {
        const res = await fetch(current, {
          headers: { accept: 'text/html,application/xhtml+xml', 'user-agent': DEFAULT_USER_AGENT },
          redirect: 'manual',
          signal: controller.signal,
        });
        if (res.status >= 300 && res.status < 400) {
          const location = res.headers.get('location');
          await res.body?.cancel().catch(() => {});
          return location ? { redirect: new URL(location, current).href } : null;
        }
        // 404 and 410 say that the posting is gone. Any other error can be an outage, so it is a miss.
        if (res.status === 404 || res.status === 410) { await res.body?.cancel().catch(() => {}); return { gone: res.status, finalUrl: current }; }
        if (!res.ok) { await res.body?.cancel().catch(() => {}); return isRefusal(res) ? { refused: res.status } : null; }
        const type = res.headers.get('content-type') || '';
        if (type && !/html|xml/i.test(type)) { await res.body?.cancel().catch(() => {}); return null; }
        const html = await readCapped(res, MAX_BODY_BYTES);
        return html == null ? null : { html, finalUrl: current };
      });
      if (!outcome) return null;
      if (outcome.redirect) { current = outcome.redirect; continue; }
      return outcome;
    }
    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** A missing or odd date is no sign that the posting is closed. */
function isPastValidThrough(node, now) {
  const raw = node?.validThrough;
  if (typeof raw !== 'string' || !raw.trim()) return false;
  let when = Date.parse(raw);
  // A date alone means "through that day".
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw.trim())) when += 24 * 60 * 60 * 1000;
  return Number.isFinite(when) && when < now;
}

/** How many different long descriptions the page's data holds. */
function embeddedDescriptionCount(html) {
  const seen = new Set();
  for (const raw of embeddedDescriptionStrings(html, { lenient: true })) {
    if (wordCount(String(raw).replace(/<([^>]*)(>?)/g, (tag, body, close) => (close && body ? ' ' : tag))) >= MIN_PAGE_JD_WORDS) seen.add(String(raw).replace(/\s+/g, ' ').trim());
  }
  return seen.size;
}

const collapseWs = (v) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : v);

/** The same JSON value always gives the same text. */
function canon(v) {
  if (Array.isArray(v)) return v.map(canon);
  if (v && typeof v === 'object') return Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon(v[k])]));
  return collapseWs(v);
}

// Keys that track a click. They never name a job (utm_id is a campaign).
const TRACKING_PARAM_RE = /^(utm_|gclid$|fbclid$)/i;

// What names a job in an address: a part of the path with a digit, or a value such as ?jobId=1.
function jobIdTokens(u) {
  try {
    const x = new URL(u);
    // Some sites keep the job in the fragment (/careers#/job/2).
    const toks = `${x.pathname}/${x.hash.replace(/^#/, '').split('?')[0]}`.split('/').filter((seg) => /\d/.test(seg)).map((seg) => seg.toLowerCase());
    const fragQuery = x.hash.includes('?') ? x.hash.slice(x.hash.indexOf('?') + 1) : '';
    for (const params of [x.searchParams, new URLSearchParams(fragQuery)]) {
      for (const [k, val] of params) if (/(^|_)(id|jid|jobid|job_id|reqid|req)$/i.test(k) && !TRACKING_PARAM_RE.test(k) && val) toks.push(val.toLowerCase());
    }
    return toks;
  } catch { return []; }
}

// A year or a version (/2024/, /v2/) is no job id.
const STRUCTURAL_TOKEN_RE = /^(?:(?:19|20)\d\d|v\d+(?:\.\d+)*)$/;

/**
 * Does the address in this posting clearly name another job? Only on the same host, when both addresses hold an id and
 * share none.
 */
function postingNamesOtherJob(node, requestedUrl) {
  if (!requestedUrl) return false;
  const own = typeof node?.url === 'string' ? node.url : (typeof node?.['@id'] === 'string' ? node['@id'] : '');
  if (!own) return false;
  try {
    const a = new URL(requestedUrl); const b = new URL(own);
    if (a.hostname.replace(/^www\./, '').toLowerCase() !== b.hostname.replace(/^www\./, '').toLowerCase()) return false;
  } catch { return false; }
  let want = jobIdTokens(requestedUrl); let got = jobIdTokens(own);
  // Years and versions count only when nothing else names the job.
  const wantStrong = want.filter((t) => !STRUCTURAL_TOKEN_RE.test(t));
  const gotStrong = got.filter((t) => !STRUCTURAL_TOKEN_RE.test(t));
  if (wantStrong.length && gotStrong.length) { want = wantStrong; got = gotStrong; }
  if (!want.length || !got.length) return false;
  return !want.some((t) => got.includes(t));
}

/**
 * Finds the job in a page. `found` is null without one posting of at least MIN_PAGE_JD_WORDS words. A closed posting says
 * so, or the next source would give it back as live. `ambiguous`: several postings, so nothing belongs to this address.
 *
 * @param {string} html
 * @param {number} [now] epoch ms, injectable for tests
 * @param {string} [requestedUrl]
 * @returns {{found: {text: string, method: string, title?: string, closed?: boolean, evidence?: string}|null, ambiguous: boolean}}
 */
export function inspectPage(html, now = Date.now(), requestedUrl = '') {
  const postings = jobPostingNodes(html);
  // The same posting twice counts once.
  const distinctLd = new Set(postings.map((node) => JSON.stringify(canon([node.title ?? '', node.description ?? '', node.url ?? '', node['@id'] ?? '', node.identifier ?? '', node.hiringOrganization ?? '', node.jobLocation ?? ''])))).size;
  if (distinctLd > 1) return { found: null, ambiguous: true };
  if (postings.length && postingNamesOtherJob(postings[0], requestedUrl)) return { found: null, ambiguous: true };

  const expired = postings.find((node) => isPastValidThrough(node, now));
  if (expired) return { found: { closed: true, evidence: `JobPosting validThrough ${String(expired.validThrough).slice(0, 40)}`, text: '', method: 'ld-json-expired' }, ambiguous: false };

  let ld = null;
  try { ld = fromLdJson(html); } catch { /* broken JSON-LD: the checks below still run */ }
  if (ld && wordCount(ld.text) >= MIN_PAGE_JD_WORDS) {
    const rawTitle = postings[0]?.title;
    const title = typeof rawTitle === 'string' ? rawTitle.trim().slice(0, 300) : '';
    return { found: { ...ld, title }, ambiguous: false };
  }

  // This takes the longest description of the page, so there may be only one.
  if (embeddedDescriptionCount(html) > 1) return { found: null, ambiguous: true };
  const embedded = fromEmbeddedDescription(html);
  return { found: embedded && wordCount(embedded.text) >= MIN_PAGE_JD_WORDS ? embedded : null, ambiguous: false };
}

export const TRUNCATION_NOTICE = (cap) =>
  `[Job description truncated here: the posting is longer than ${cap} characters. This text is NOT the complete job description.]`;

/**
 * Cuts a long posting and says so in the text, or a part would be scored as the whole.
 */
export function capJdText(text, cap) {
  if (text.length <= cap) return text;
  let cut = text.slice(0, cap);
  // Not between the two halves of one character.
  if (/[\ud800-\udbff]$/.test(cut)) cut = cut.slice(0, -1);
  // At the end of a paragraph, when one is near.
  const para = cut.lastIndexOf('\n\n');
  if (para > cap * 0.6) cut = cut.slice(0, para);
  return `${cut.trimEnd()}\n\n${TRUNCATION_NOTICE(cap)}`;
}

const SKIP_ELEMENTS = new Set(['script', 'style', 'noscript', 'template']);
const VISIBLE_SCAN_CAP = 1_000_000;

/**
 * The text that a reader of the page sees. One pass with indexOf, because a lazy pattern takes far too long on a hostile
 * page (millions of `<`, or a `<script` that never ends).
 */
function visibleText(html) {
  const src = String(html).slice(0, VISIBLE_SCAN_CAP);
  const lower = asciiLower(src);
  const out = [];
  const scan = newScan(src);
  let i = 0;
  let nextGt = -2;
  while (i < src.length) {
    const lt = src.indexOf('<', i);
    if (lt === -1) { out.push(src.slice(i)); break; }
    out.push(src.slice(i, lt));
    if (src.startsWith('<!--', lt)) {
      const end = src.indexOf('-->', lt + 4);
      i = end === -1 ? src.length : end + 3;
      out.push(' ');
      continue;
    }
    const m = /^<(\/?)([a-z][^\s/>]*)/.exec(lower.slice(lt, lt + 24));
    // The next '>' is kept, so a run of '<' without one costs a single scan. The other scans here do the same.
    if (nextGt !== -1 && nextGt <= lt) nextGt = src.indexOf('>', lt + 1);
    const gt = m && !m[1] ? openerEnd(src, lt, nextGt) : nextGt;
    if (!m || gt === -1) { out.push(' '); i = lt + 1; continue; }
    if (!m[1] && SKIP_ELEMENTS.has(m[2])) {
      i = skipElement(src, lower, m[2], lt, gt + 1, scan);
      out.push(' ');
      continue;
    }
    if (!m[1] && isHiddenOpen(lower, lt, gt, m[2])) {
      // An element that never closes hides only its own tag, not the rest of the page.
      const end = skipSubtree(src, lower, m[2], lt, gt + 1, scan);
      i = end === -1 ? gt + 1 : end;
      out.push(' ');
      continue;
    }
    out.push(/^(br|p|div|li|h[1-6]|tr|section|article|ul|ol|table|header|footer|main)$/.test(m[2]) ? '\n' : ' ');
    i = gt + 1;
  }
  return decodeEntities(out.join('')).replace(/[ \t]+/g, ' ');
}

// A longer opening tag is not searched for hidden attributes, so many `<a ` with one far `>` stay cheap.
const MAX_TAG_LEN = 4096;
// Only SVG and MathML close with `/>`. HTML ignores the slash: `<div hidden/>` stays open.
const FOREIGN_ELEMENTS = new Set(['svg', 'g', 'path', 'circle', 'rect', 'line', 'polyline', 'polygon', 'ellipse', 'use', 'defs', 'symbol', 'text', 'tspan', 'image', 'stop', 'lineargradient', 'radialgradient', 'clippath', 'mask', 'pattern', 'filter', 'marker', 'desc', 'foreignobject', 'animate', 'set', 'math', 'mi', 'mo', 'mn', 'ms', 'mtext', 'mrow', 'msup', 'msub', 'mfrac', 'msqrt', 'mspace']);
const ATTR_RE = /\s([^\s=>/"']+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;

/**
 * The `>` that ends the opening tag at `lt`. A `>` in a quoted value (`<div title="a > b" hidden>`) does not. When the
 * quote never ends, or the tag is too long, it is the first `>`.
 */
function openerEnd(src, lt, plainGt) {
  if (plainGt === -1 || plainGt - lt >= MAX_TAG_LEN) return plainGt;
  if (!/["']/.test(src.slice(lt, plainGt))) return plainGt;
  const limit = Math.min(src.length, lt + MAX_TAG_LEN);
  let quote = '';
  for (let k = lt + 1; k < limit; k++) {
    const ch = src[k];
    if (quote) { if (ch === quote) quote = ''; }
    else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '>') return k;
  }
  return plainGt;
}

/**
 * Is the tag hidden, by `hidden` or by `display:none`? Not by a class or a label with that word, and not by
 * `aria-hidden`: people still see that text.
 */
function hasHiddenAttr(tag, name) {
  ATTR_RE.lastIndex = 0;
  const rest = tag.slice(1 + name.length);
  let a;
  while ((a = ATTR_RE.exec(rest))) {
    const value = (a[2] ?? a[3] ?? a[4] ?? '').trim();
    if (a[1] === 'hidden') return true;
    // The whole value: `display:none-ish` hides nothing.
    if (a[1] === 'style' && /(?:^|;)\s*display\s*:\s*none\s*(?:!\s*important\s*)?(?:;|$)/.test(value)) return true;
  }
  return false;
}

/**
 * Does the tag end in a `/>` that closes it? In `<g data-x=x/>` the slash belongs to the value.
 */
function endsSelfClosing(src, lt, gt) {
  if (src[gt - 1] !== '/') return false;
  let i = lt + 1;
  while (i < gt && !/[\s/]/.test(src[i])) i++;
  while (i < gt) {
    const c = src[i];
    if (c === '/') return i === gt - 1;
    if (/\s/.test(c)) { i++; continue; }
    while (i < gt && !/[\s=/]/.test(src[i])) i++;
    while (i < gt && /\s/.test(src[i])) i++;
    if (src[i] !== '=') continue;
    i++;
    while (i < gt && /\s/.test(src[i])) i++;
    if (src[i] === '"' || src[i] === "'") { const q = src.indexOf(src[i], i + 1); i = q === -1 || q >= gt ? gt : q + 1; }
    else while (i < gt && !/\s/.test(src[i])) i++;
  }
  return false;
}

function isHiddenOpen(lower, lt, gt, name) {
  const selfClosed = FOREIGN_ELEMENTS.has(name) && endsSelfClosing(lower, lt, gt);
  return !VOID_ELEMENTS.has(name) && !selfClosed && gt - lt < MAX_TAG_LEN && hasHiddenAttr(lower.slice(lt, gt + 1), name);
}

/** What one walk over a page remembers, with a limit for all its scans together. */
function newScan(src) {
  return { names: new Map(), spent: 0, cap: 8 * src.length + 100_000 };
}

// The start tags that end an open `<p>`, from the HTML standard.
const P_CLOSING_BLOCKS = 'address|article|aside|blockquote|details|dialog|div|dl|fieldset|figcaption|figure|footer|form|h[1-6]|header|hgroup|hr|main|menu|nav|ol|pre|search|section|table|ul';

/**
 * Where a scan goes on after the start tag at `lt`: after its `>`, or at `fallback` when there is none.
 */
function tagResume(src, st, lt, fallback) {
  if (st.tg !== -1 && st.tg <= lt) st.tg = src.indexOf('>', lt);
  const end = openerEnd(src, lt, st.tg);
  return end === -1 ? fallback : Math.max(fallback, end + 1);
}

/**
 * The place after the `</name>` that closes the element at `open`, or -1 when nothing closes it. The openers come in page
 * order, so each name keeps one place it has reached and the pairs it has found: many open tags cost one scan. When the
 * limit is used up the answer is -1, and the caller hides only the opening tag.
 */
function skipSubtree(src, lower, name, open, from, scan) {
  let st = scan.names.get(name);
  if (!st) {
    // `<main-nav>` is no `<main>`. The name comes from the page, so it is escaped.
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // A `<p>` ends at the next `<p>` or block.
    const impliedEnd = name === 'p' ? `|<(?<blk>${P_CLOSING_BLOCKS})(?![^\\s/>])` : '';
    // A `<template>` is a world of its own: a tag inside it cannot end the `<p>`.
    const raw = name === 'p' ? 'script|style|noscript|template' : 'script|style|noscript';
    // Other start tags are matched only to step over them: a quoted value can hold a `</name>`.
    scan.names.set(name, st = { pos: 0, pairs: new Map(), gt: -2, tg: -2, re: new RegExp(`<!--|<(?:${raw})(?![^\\s/>])|<(/?)${escaped}(?![^\\s/>])${impliedEnd}|<[a-z][^\\s/>]*`, 'g') });
  }
  if (st.pairs.has(open)) return st.pairs.get(open);
  if (open < st.pos || scan.spent > scan.cap) return -1;
  const stack = [open];
  const re = st.re;
  re.lastIndex = from;
  let m;
  while ((m = re.exec(lower))) {
    if (name === 'p' && (m.groups?.blk !== undefined || m[1] === '')) {
      st.pairs.set(open, m.index);
      st.pos = m.index;
      scan.spent += m.index - from;
      return m.index;
    }
    if (m[1] === undefined && m[0] !== '<!--' && !/^<(?:script|style|noscript|template)$/.test(m[0])) {
      re.lastIndex = tagResume(src, st, m.index, re.lastIndex);
      continue;
    }
    if (m[1] === undefined && m[0] === '<template') {
      const tplGt = src.indexOf('>', m.index);
      re.lastIndex = tplGt === -1 ? src.length : skipElement(src, lower, 'template', m.index, tplGt + 1, scan);
      continue;
    }
    if (m[1] === undefined) {
      // A comment, script or style: go to its end, or to the end of the page.
      const raw = m[0] === '<!--' ? '-->' : `</${m[0].slice(1)}`;
      const at = lower.indexOf(raw, re.lastIndex);
      if (at === -1) { re.lastIndex = src.length; continue; }
      const end = raw === '-->' ? at + 3 : src.indexOf('>', at);
      re.lastIndex = end === -1 ? src.length : (raw === '-->' ? end : end + 1);
      continue;
    }
    if (!m[1]) {
      const next = tagResume(src, st, m.index, re.lastIndex);
      const selfClosed = FOREIGN_ELEMENTS.has(name) && next > m.index + 2 && src[next - 1] === '>' && endsSelfClosing(src, m.index, next - 1);
      if (!selfClosed) stack.push(m.index);
      re.lastIndex = next;
      continue;
    }
    const o = stack.pop();
    if (o === undefined) continue;
    if (st.gt !== -1 && st.gt <= m.index) st.gt = src.indexOf('>', m.index);
    const end = st.gt === -1 ? -1 : st.gt + 1;
    st.pairs.set(o, end);
    if (o === open) { st.pos = re.lastIndex; scan.spent += re.lastIndex - from; return end; }
  }
  st.pos = src.length;
  scan.spent += src.length - from;
  return -1;
}

/**
 * The place after a script, style, noscript or template. As in a browser, only `template` nests.
 */
function skipElement(src, lower, name, open, from, scan) {
  if (name === 'template') {
    // The limit is used up: take the first closing tag. The text of a template never shows.
    if (scan.spent > scan.cap) {
      const close = lower.indexOf('</template', from);
      const closeEnd = close === -1 ? -1 : src.indexOf('>', close);
      return closeEnd === -1 ? src.length : closeEnd + 1;
    }
    const end = skipSubtree(src, lower, name, open, from, scan);
    return end === -1 ? src.length : end;
  }
  const close = lower.indexOf(`</${name}`, from);
  const closeEnd = close === -1 ? -1 : src.indexOf('>', close);
  return closeEnd === -1 ? src.length : closeEnd + 1;
}

/**
 * Calls `onTag(name, isClose, lt, gt)` for each tag that a reader could see, until it returns `true`.
 */
function walkVisibleTags(src, lower, onTag) {
  const scan = newScan(src);
  let i = 0;
  let nextGt = -2;
  while (i < src.length) {
    const lt = src.indexOf('<', i);
    if (lt === -1) return;
    if (src.startsWith('<!--', lt)) {
      const end = src.indexOf('-->', lt + 4);
      i = end === -1 ? src.length : end + 3;
      continue;
    }
    const m = /^<(\/?)([a-z][^\s/>]*)/.exec(lower.slice(lt, lt + 24));
    if (nextGt !== -1 && nextGt <= lt) nextGt = src.indexOf('>', lt + 1);
    const gt = m && !m[1] ? openerEnd(src, lt, nextGt) : nextGt;
    if (!m || gt === -1) { i = lt + 1; continue; }
    const name = m[2];
    if (!m[1] && SKIP_ELEMENTS.has(name)) { i = skipElement(src, lower, name, lt, gt + 1, scan); continue; }
    if (!m[1] && isHiddenOpen(lower, lt, gt, name)) {
      const end = skipSubtree(src, lower, name, lt, gt + 1, scan);
      i = end === -1 ? gt + 1 : end;
      continue;
    }
    if (onTag(name, Boolean(m[1]), lt, gt)) return;
    i = gt + 1;
  }
}

/**
 * The visible `<tag>` elements, as offsets. `close` is -1 when nothing closes it.
 */
function visibleElements(src, lower, tag) {
  const found = [];
  const stack = [];
  walkVisibleTags(src, lower, (name, isClose, lt) => {
    if (name !== tag) return false;
    if (!isClose) { const el = { open: lt, close: -1 }; found.push(el); stack.push(el); return false; }
    const el = stack.pop();
    if (el) el.close = lt;
    return false;
  });
  return found;
}

/**
 * The one visible <main> or <article>, to leave out menus and footers. Without exactly one it is the whole page. `capped`:
 * the page was longer than what is read.
 */
function mainRegion(html) {
  const full = String(html);
  const capped = full.length > VISIBLE_SCAN_CAP;
  const src = full.slice(0, VISIBLE_SCAN_CAP).replace(/^\s*<!doctype[^>]*>/i, '');
  const lower = asciiLower(src);
  for (const tag of ['main', 'article']) {
    const els = visibleElements(src, lower, tag);
    if (els.length !== 1 || els[0].close === -1) continue;
    return { region: src.slice(els[0].open, els[0].close), capped };
  }
  return { region: src, capped };
}

/**
 * Did the request end on the page that was asked for? If not, another job would lend its text to this one.
 *
 * A forward that only puts something before the path is the same page (/jobs/<id> to /careers-home/jobs/<id>, or /en_US),
 * when the path or the query names a job and the new part names none. An id in the fragment does not count: the server
 * never sees it.
 */
export function sameDocument(requested, final) {
  try {
    const parts = (u) => {
      const x = new URL(u);
      x.hash = '';
      for (const k of [...x.searchParams.keys()]) if (TRACKING_PARAM_RE.test(k)) x.searchParams.delete(k);
      const path = x.pathname.replace(/\/+$/, '').toLowerCase();
      return {
        href: x.href,
        host: x.hostname.toLowerCase().replace(/^www\./, ''),
        path,
        segs: path.split('/').slice(1),
        // Encoded, so that a & in a value does not look like the next parameter.
        q: [...x.searchParams].map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).sort().join('&'),
      };
    };
    const a = parts(requested);
    const b = parts(final);
    if (a.host !== b.host || a.q !== b.q) return false;
    if (a.path === b.path) return true;
    const isId = (t) => !STRUCTURAL_TOKEN_RE.test(t);
    if (!jobIdTokens(a.href).some(isId) || !a.path || b.segs.length <= a.segs.length) return false;
    const cut = b.segs.length - a.segs.length;
    const prefix = b.segs.slice(0, cut);
    if (prefix.some((seg) => !seg || (/\d/.test(seg) && isId(seg)))) return false;
    return b.segs.slice(cut).every((seg, i) => seg === a.segs[i]);
  } catch { return false; }
}

// Phenom ships the "this job is gone" view in every page, and a script shows or hides it.
const EXPIRE_TEMPLATE_RE = /\b(?:job-expire-view|expire-job-view|job-expire-block)\b/i;
// A real banner can have this name too, so it counts only on a tag that a script switches.
const EXPIRED_VIEW_RE = /\bjob-expired-view\b/i;
const SCRIPT_TOGGLED_RE = /\bph-page-state\s*=|\bphw-d-none\b/i;

function isExpiryViewTag(tag) {
  return EXPIRE_TEMPLATE_RE.test(tag) || (EXPIRED_VIEW_RE.test(tag) && SCRIPT_TOGGLED_RE.test(tag));
}

function withoutScripts(html) {
  const src = String(html).slice(0, VISIBLE_SCAN_CAP);
  const lower = asciiLower(src);
  const out = [];
  let i = 0;
  while (i < src.length) {
    const lt = src.indexOf('<', i);
    if (lt === -1) { out.push(src.slice(i)); break; }
    out.push(src.slice(i, lt));
    if (src.startsWith('<!--', lt)) {
      const end = src.indexOf('-->', lt + 4);
      i = end === -1 ? src.length : end + 3;
      continue;
    }
    const m = /^<(script|style)\b/.exec(lower.slice(lt, lt + 10));
    if (m) {
      const close = lower.indexOf(`</${m[1]}`, lt + 1);
      const closeEnd = close === -1 ? -1 : src.indexOf('>', close);
      i = closeEnd === -1 ? src.length : closeEnd + 1;
      continue;
    }
    out.push('<');
    i = lt + 1;
  }
  return out.join('');
}

const VOID_ELEMENTS = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);

/**
 * Takes out the views that only a script would show. One pass, so a hostile page stays cheap.
 */
function withoutExpiryViews(html) {
  const src = String(html);
  const lower = asciiLower(src);
  const out = [];
  let i = 0; let nextGt = -2; let skipName = ''; let depth = 0;
  while (i < src.length) {
    const lt = src.indexOf('<', i);
    if (lt === -1) { if (!skipName) out.push(src.slice(i)); break; }
    if (!skipName) out.push(src.slice(i, lt));
    if (nextGt !== -1 && nextGt <= lt) nextGt = src.indexOf('>', lt + 1);
    const gt = nextGt;
    const m = /^<(\/?)([a-z][^\s/>]*)/.exec(lower.slice(lt, lt + 24));
    if (!m || gt === -1) { if (!skipName) out.push('<'); i = lt + 1; continue; }
    if (skipName) {
      if (m[2] === skipName) {
        if (m[1]) { if (--depth === 0) skipName = ''; } else depth++;
      }
      i = gt + 1;
      continue;
    }
    if (!m[1] && isExpiryViewTag(src.slice(lt, Math.min(gt, lt + 4096)))) {
      out.push(' ');
      // An element without an end tag: only the tag goes.
      if (!VOID_ELEMENTS.has(m[2]) && lower[gt - 1] !== '/') { skipName = m[2]; depth = 1; }
    } else out.push(src.slice(lt, gt + 1));
    i = gt + 1;
  }
  return out.join('');
}

/**
 * Does the page say that the posting is closed? JSON-LD often does not know it.
 *
 * @param {{title?: string}|null} [post] the post that this page holds. "Job expired" is then a word on another job, or an alert that waits.
 * @returns {string|null} evidence, or null when the page does not say so
 */
export function visibleClosureEvidence(html, url, finalUrl = url, now = new Date(), post = null) {
  // The hidden Phenom view proves nothing, so it is taken out first. A real banner still counts.
  const markup = withoutExpiryViews(withoutScripts(html));
  const verdict = classifyLiveness({ status: 200, requestedUrl: url, finalUrl, bodyText: visibleText(markup), expectedTitle: post?.title, now });
  return isClosureEvidence(verdict) && !(post && verdict.code === 'expired_body_soft')
    ? `page text: ${verdict.reason}`.slice(0, 200)
    : null;
}

/**
 * browser-extract marks a cut with a single `…`, which nothing after it notices. This puts the clear notice there.
 *
 * @param {string} text
 * @param {number} cap the cap the text was compacted to
 */
export function markCappedAtsText(text, cap) {
  if (text.length !== cap + 1 || !text.endsWith('\u2026')) return text;
  return `${text.slice(0, -1).trimEnd()}\n\n${TRUNCATION_NOTICE(cap)}`;
}

/**
 * @param {string} url
 * @param {number} [textCap]
 * @param {number} [timeoutMs]
 * @param {{visibleFallback?: boolean}} [opts] visibleFallback: without structured data, return the visible text when it is
 *   long enough. Off by default, because an unknown page can be a list or an empty shell.
 * @returns {Promise<{url: string, title: string, text: string, method: string, closed?: boolean, evidence?: string, ambiguous?: boolean}|{refused: number}|null>}
 */
export async function fetchJdFromPage(url, textCap = 20_000, timeoutMs = 15_000, opts = {}) {
  const page = await fetchHtml(url, timeoutMs);
  if (!page || page.refused) return page;
  if (page.finalUrl && !sameDocument(url, page.finalUrl)) return null;
  if (page.gone) return { url, title: '', text: '', method: 'http-gone', closed: true, evidence: `HTTP ${page.gone}` };
  const { found, ambiguous } = inspectPage(page.html, Date.now(), url);
  if (!found) {
    // On a page with several postings the banner may belong to another one.
    const only = ambiguous ? null : visibleClosureEvidence(page.html, url, page.finalUrl);
    if (only) return { url, title: '', text: '', method: 'visible-closure', closed: true, evidence: only };
    // Said as such, or the caller would read the same page in a browser and score the list as one job.
    if (opts.visibleFallback && ambiguous) return { url, title: '', text: '', method: 'ambiguous-page', ambiguous: true };
    if (opts.visibleFallback) {
      const { region, capped } = mainRegion(page.html);
      const text = visibleText(region).replace(/[ \t]*\n[ \t\n]*/g, '\n').trim();
      if (wordCount(text) >= MIN_PAGE_JD_WORDS) {
        // Only a part was read, so the text says so.
        const body = capJdText(text, textCap);
        const partial = capped && !body.endsWith(TRUNCATION_NOTICE(textCap));
        return { url, title: '', text: partial ? `${body}\n\n${TRUNCATION_NOTICE(VISIBLE_SCAN_CAP)}` : body, method: 'visible-text' };
      }
    }
    return null;
  }
  if (found.closed) return { url, title: '', text: '', method: found.method, closed: true, evidence: found.evidence };
  const visibleClosure = visibleClosureEvidence(page.html, url, page.finalUrl, new Date(), found);
  if (visibleClosure) return { url, title: '', text: '', method: 'visible-closure', closed: true, evidence: visibleClosure };
  return { url, title: found.title ?? '', text: capJdText(found.text, textCap), method: found.method };
}
