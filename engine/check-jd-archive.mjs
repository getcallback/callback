/**
 * check-jd-archive.mjs: does a report hold the words of the job post?
 *
 * A link to a post stops working when the job is filled, so a report keeps the
 * post in a `## Job Description` section. A heading alone, a placeholder, a
 * pointer to a file in jds/, a sign-in page, an error page or a summary in that
 * section does not count.
 */

import { JD_HEADING_RE, NEXT_REPORT_SECTION_RE } from './lib/jd-archive-section.mjs';

// Below this many non-whitespace characters, a "## Job Description" section
// is treated as an unfilled placeholder, not an archive — a bare heading
// with nothing under it (or a one-line "(see URL above)" stub) should not
// pass as verbatim JD text.
export const MIN_ARCHIVE_CHARS = 40;

// --- Archive-section detection ---
// JD_HEADING_RE and NEXT_REPORT_SECTION_RE are shared with the evaluators that
// write the section (engine/lib/jd-archive-section.mjs), so writer and reader agree on
// where it starts and ends. Content runs to the next KNOWN report-section
// heading or end of file, not to any "## " line, because a verbatim JD can
// carry its own sub-headings. HTML comments are
// stripped before the length check so a commented-out template stub does not
// count as archived text.

// The unfilled English template placeholder ("(the posting's full
// text, pasted verbatim — see requirement below)") is 66 characters — longer
// than MIN_ARCHIVE_CHARS, so a report where the evaluator copied the
// template heading but never filled it in would otherwise pass validation. Reject it explicitly rather than relying on length
// alone.
const UNFILLED_TEMPLATE_PLACEHOLDER =
  "(the posting's full text, pasted verbatim — see requirement below)";

// Whitespace-insensitive, so a placeholder re-wrapped or re-indented on paste
// is still recognized. Whitespace is removed, not collapsed to a space: a line
// break between two CJK characters has no space to collapse to.
const normalizePlaceholder = (text) => text.replace(/\s+/g, '');

// The section starts with a "Posted: ..." line, so an evaluator can fill that
// line in and leave the placeholder under it. The line is dropped before the comparison, as
// isPathOnlyPointer() does below.
//
// A report from an older batch run can carry a placeholder of its own, which
// clears MIN_ARCHIVE_CHARS too. It names the file it was read from, so it can
// only be matched by shape. The closing --- rule stays in the extracted section,
// so it is dropped first.
const BATCH_TEMPLATE_PLACEHOLDER_RE = /^\{the JD text from .+ pasted here verbatim\}$/i;
function isUnfilledTemplatePlaceholder(strippedSection) {
  const withoutPostedLine = strippedSection.replace(POSTED_LINE_RE, '');
  return normalizePlaceholder(withoutPostedLine) === normalizePlaceholder(UNFILLED_TEMPLATE_PLACEHOLDER)
    || BATCH_TEMPLATE_PLACEHOLDER_RE.test(withoutPostedLine.replace(/^-{3,}\s*$/gm, '').trim().replace(/\s+/g, ' '));
}

// There is a second legitimate shape for this section: a
// pointer to a jds/ capture in place of the verbatim text, for a JD too long
// to paste inline. A pointer sentence like "See jds/042-acme-2026-01-15.md
// for the full archive (archive-posting.mjs --report=042)." easily clears
// MIN_ARCHIVE_CHARS on length alone, which would let a WRONG or NONEXISTENT
// path pass validation without ever being resolved.
//
// A section counts as a path-only pointer — and is NOT credited as embedded
// text, so the caller has to look for the capture itself — only when the ENTIRE section (after an
// optional leading "Posted: ..." line) matches nothing but the canonical
// pointer sentence below. Substantive JD prose that merely mentions a jds/
// path in passing must still be credited directly — an earlier version of this check treated ANY jds/*.md
// reference anywhere in the section as pointer-only, which wrongly rejected
// real archived text alongside an incidental path mention.
const POSTED_LINE_RE = /^Posted:.*$/im;
const POINTER_SENTENCE_RE =
  /^See\s+jds\/[^\s()]+\.(?:md|pdf)\s+for the full archive(?:\s*\(archive-posting\.mjs\s+--report=\d+\))?\.?$/i;

function isPathOnlyPointer(strippedSection) {
  const withoutPostedLine = strippedSection.replace(POSTED_LINE_RE, '').trim();
  return POINTER_SENTENCE_RE.test(withoutPostedLine);
}

// A third rejection category, alongside the unfilled-template placeholder and
// the path-only pointer sentence above: content that clears MIN_ARCHIVE_CHARS
// on length alone but was never a job posting to begin with — a fetch that
// hit a login/auth wall, a 404 shell, a paywall interstitial, or a "please
// enable JavaScript" placeholder instead of the real page. Without
// this, a report archives e.g. "Sign in to view this job · Join LinkedIn to
// see who you know at Acme" (well past 40 chars) under a heading that
// promises "(archived verbatim)", and it counts as saved — worse than no
// archive at all, since the user believes the real posting is there.
//
// Each pattern is anchored to phrasing distinctive enough not to collide
// with real JD prose. Deliberately NOT included: generic "this posting has
// closed" / "no longer available" phrasing standing alone — an ATS that
// shows a genuine "this posting has closed" message for an EXPIRED listing
// is legitimate content worth keeping for the record (the report may still
// need the JD's substance for a later comparison). Only the specific
// login-wall/404-shell/paywall/JS-required shapes the issue calls out are
// rejected here, not every possible "closed" phrasing — over-rejecting a
// real archived-but-closed posting would be its own bug (analysis).
//
// The bot-wall vendors below are the same class as the Akamai denial in the
// access-denied entry: a fetch that a site's protection refuses gets
// back a page of chrome that clears MIN_ARCHIVE_CHARS, so the report says
// "(archived verbatim)" over a denial and the evaluator then reads the denial
// as the posting. Each one matches a SENTENCE of the interstitial, never the
// vendor's name alone: a security-engineering posting may legitimately name
// Cloudflare, DataDome, Imperva or Sucuri in its requirements.
const NON_CONTENT_MARKERS = [
  {
    category: 'service-unavailable',
    reason: 'looks like a service interruption, not a posting',
    re: /(?:Workday is currently unavailable|We are experiencing a service interruption|your service will be restored as quickly as possible)/i,
  },
  {
    category: 'login-wall',
    reason: 'looks like a sign-in/login wall, not a posting',
    re: /(sign in to view this job|join linkedin to see who you know at|please log in to continue|sign in to continue)/i,
  },
  {
    category: '404-shell',
    reason: 'looks like a 404 / page-not-found shell, not a posting',
    re: /(404\s*(?:error|not found)|page not found|this job posting is no longer available)/i,
  },
  {
    category: 'access-denied',
    reason: 'looks like an Access Denied bot-block page, not a posting',
    re: /(you don['’]t have permission to access\b[^\n]*\bon this server|reference\s*#([\w.]+)\s+https?:\/\/errors\.edgesuite\.net\/\2\b)/i,
  },
  {
    category: 'access-denied',
    // PerimeterX/HUMAN's denial, which is what a blocked fetch of a retail or
    // ATS page comes back with. The whole sentence is matched, not the bare
    // "Access to this page has been denied": a support or security posting can
    // quote the short form when describing user reports, and the automation
    // clause is what makes it the page rather than prose. The two clauses sit on
    // separate lines in the real page, and the audit path keeps line breaks, so
    // the span crosses them.
    reason: 'looks like a PerimeterX/HUMAN Access Denied page, not a posting',
    re: /access to this page has been denied[\s\S]{0,120}?\b(?:automation tools|press (?:&|and) hold)\b/i,
  },
  {
    category: 'access-denied',
    // Imperva/Incapsula answers a refused request with this pair and nothing
    // else. Both halves are required: "request unsuccessful" alone is what a
    // 500 shell says, and "incident ID" alone says nothing.
    reason: 'looks like an Imperva/Incapsula denial, not a posting',
    re: /request unsuccessful[\s\S]{0,120}?incapsula incident id/i,
  },
  {
    category: 'access-denied',
    // Sucuri's block page is titled with this line. Anchored to the separator
    // so a posting that names the product ("our stack runs behind the Sucuri
    // Website Firewall; you will tune rules") is not read as the block page.
    reason: 'looks like a Sucuri firewall denial, not a posting',
    re: /sucuri website firewall\s*(?:-|–|—|\|)\s*access denied/i,
  },
  {
    category: 'paywall',
    reason: 'looks like a paywall/subscription interstitial, not a posting',
    re: /(subscribe to continue reading|this content is for subscribers)/i,
  },
  {
    category: 'js-required',
    reason: 'looks like a "please enable JavaScript" shell, not a posting',
    // "Enable JavaScript and cookies to continue" is Cloudflare's own
    // interstitial sentence, which the phrase list in liveness-core.mjs also
    // matches; without it the page cleared the length gate and archived.
    re: /(please enable javascript|enable javascript and cookies to continue|this site requires javascript|<noscript)/i,
  },
  {
    category: 'paraphrase',
    // An evaluator that cannot quote the posting (fetch-tool copyright guard,
    // quote-length limit) writes a restatement and usually SAYS so in the
    // section. A restatement is not an archive: it carries the evaluator's
    // reading of the posting, not the posting. Matched on the
    // evaluator's own disclosure phrasing, deliberately not the bare words
    // "paraphrase" or "restate", which a real JD can use as a duty ("you will
    // paraphrase source material") or in finance prose ("restated financials").
    reason: 'says it is a paraphrase or restatement, not the verbatim posting',
    re: /(\(paraphras(?:e|ed)\b[^)\n]*\)\s*(?::|$)|\b(?:what follows|the following|(?:the )?(?:text|passages?|content) below|this(?: (?:description|section|posting|text|summary|document))?) (?:is|are) (?:a |an )?(?:(?:close|detailed|faithful|complete|non-fabricated|full|accurate)[ ,]+)*(?:paraphrase|paraphrased|restatement|restated)\b|\bthis section restates\b|\bthis (?:description|section|posting|text|summary|document) (?:was|has been|is) (?:paraphrased|restated)\b|^[\s*_>#-]*(?:paraphrased|restated) (?:from|version)\b|[—–-]\s*paraphras(?:e|ed)\s*$|\b(?:what follows|the following|(?:the )?(?:text|passages?|content) below|this (?:is|description|section|posting|text|summary|document))[^.\n]{0,60}?\bnot (?:a |the )?(?:literal|verbatim) (?:copy|quote|text|reproduction|archive|posting)\b|\bparaphrase,? not (?:a |the )?(?:literal|verbatim)\b|\b(?:tool|fetcher|evaluator|scraper)\b[^.\n]{0,30}?\b(?:could|would|did|can) ?not (?:be )?(?:reproduc|quot|return|captur|copi)\w*[^.\n]{0,40}\b(?:literal|verbatim)\b)/im,
  },
  {
    category: 'bot-challenge',
    // Matched on established challenge PHRASES, deliberately not the bare
    // word "captcha" — a real posting can legitimately mention CAPTCHA as a
    // technology (a security-engineering role's requirements, say), and that
    // single word alone is not distinctive enough to tell the two apart.
    // These phrases are how the actual interstitial page renders, not a
    // topic a JD would describe.
    reason: 'looks like a bot-verification/challenge page, not a posting',
    re: /(checking your browser before accessing|verify(?:ing)? (?:that )?you are (?:a )?human|please stand by,? while we (?:are )?check(?:ing)? your browser|cloudflare ray id|captcha verification required to continue|please enable js and disable any ad blocker|our systems have detected unusual traffic)/i,
  },
];

// Returns the first matching marker ({category, reason}) or null.
export function detectNonContentMarker(strippedSection) {
  for (const marker of NON_CONTENT_MARKERS) {
    if (marker.re.test(strippedSection)) return marker;
  }
  return null;
}

// The trimmed text of the "## Job Description" section, or null when there is
// no such heading at all.
export function extractStrippedJdSection(content) {
  const text = String(content ?? '');
  const m = JD_HEADING_RE.exec(text);
  if (!m) return null;
  const rest = text.slice(m.index + m[0].length);
  const nextHeadingOffset = rest.search(NEXT_REPORT_SECTION_RE);
  const section = nextHeadingOffset === -1 ? rest : rest.slice(0, nextHeadingOffset);
  // Loop the comment-strip to a fixed point rather than a single pass: a
  // single `.replace()` can leave a reconstructible `<!--...-->` behind when
  // the input has overlapping/nested comment-marker fragments (removing an
  // inner match splices the surrounding characters into a new valid match
  // the single pass never re-scans) — CodeQL "incomplete multi-character
  // sanitization".
  let stripped = section;
  let prev;
  do {
    prev = stripped;
    stripped = stripped.replace(/<!--[\s\S]*?-->/g, '');
  } while (stripped !== prev);
  return stripped.trim();
}

// Marker lookup over the whole section, heading line included. The heading is
// outside extractStrippedJdSection()'s text, and an honest evaluator may retitle
// it ("## Job Description (paraphrase, not verbatim)") without touching the body.
export function detectJdSectionMarker(content) {
  const stripped = extractStrippedJdSection(content);
  if (stripped === null) return null;
  const heading = JD_HEADING_RE.exec(String(content ?? ''))[0];
  // The heading is evaluator-written, never JD text, so a plain "not verbatim"
  // there is a disclosure ("(not verbatim)", ", not verbatim").
  const headingDisclosure = /\bnot (?:a |the )?(?:literal|verbatim)\b/i.test(heading)
    ? NON_CONTENT_MARKERS.find((m) => m.category === 'paraphrase')
    : null;
  return detectNonContentMarker(stripped) ?? detectNonContentMarker(heading) ?? headingDisclosure;
}

export function hasEmbeddedJdArchive(content) {
  const stripped = extractStrippedJdSection(content);
  if (stripped === null) return false;
  if (isUnfilledTemplatePlaceholder(stripped)) return false;
  if (isPathOnlyPointer(stripped)) return false;
  if (detectJdSectionMarker(content)) return false;
  return stripped.length >= MIN_ARCHIVE_CHARS;
}
