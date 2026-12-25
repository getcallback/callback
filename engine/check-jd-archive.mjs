#!/usr/bin/env node
/**
 * check-jd-archive.mjs — JD Archival Validator for Callback
 *
 * A report's `**URL:**` header is a live pointer, not an archive — it rots
 * the day a posting closes or gets taken down, which reliably happens
 * somewhere in the weeks between applying and a later interview round. This is
 * the watchdog: zero LLM, zero network,
 * zero writes.
 *
 * A report counts as archived when EITHER holds:
 *   (a) it carries a `## Job Description` section (the primary mechanism —
 *       `## Job Description (archived verbatim)`) with substantive content, not an empty placeholder, or
 *   (b) a corresponding jds/ capture exists for it.
 *
 * A gambit report (`**Mode:** gambit`) is out of scope: it has
 * no posting (`**URL:** N/A (no posting)`), and the synthetic role it evaluates
 * is written in the report itself, so there is nothing to archive.
 *
 * (b) reuses jd-capture.mjs's findCaptureForReport — the same report-number
 * lookup outcome.mjs already relies on — rather than inventing a new slug
 * matcher. That function only resolves captures written with a numeric
 * report-number prefix (archive-posting.mjs --report=N), which AGENTS.md's
 * "JD captures (jds/)" section already documents as the recommended writer;
 * the other jds/ naming conventions in play (date-prefixed, sha1-suffixed,
 * bare company-role slugs) have no report number to key on and are not
 * reliably resolvable back to a specific report, so they cannot be credited
 * here. The report's own filename ({###}-{company-slug}-{YYYY-MM-DD}.md)
 * already carries the canonical company slug used to disambiguate captures —
 * no separate slugify pass is needed.
 *
 * Reports missing BOTH are flagged. The severity of that flag depends on the
 * report's OWN tracker row (2026-08-14 to 2026-08-17):
 *
 *   - No tracker available to join against (fresh install, no
 *     data/applications.md yet, or a caller testing reports/jds/ in
 *     isolation): the legacy hard `missing-jd-archive` finding — there is no
 *     retroactive corpus to reason about, so every report is presumptively
 *     the "going forward" case and gets full enforcement.
 *   - Tracker row resolves to a TERMINAL state (Rejected, Discarded, SKIP,
 *     Hired): no finding at all, not even a warning. The application is
 *     done; a dead JD carries no further risk.
 *   - Tracker row resolves to a LIVE state (Evaluated, Applied, Responded, Assessment,
 *     Interview, Offer), OR the join cannot resolve the row (no match,
 *     ambiguous match, or an unreadable/unparseable tracker) — a soft
 *     `jd-archive-review-due` finding: visible, never blocking CI.
 *     A report-age/creation-date
 *     cutoff is wrong here — the risk this validator exists for (a posting dying
 *     before the JD is needed again) tracks whether the APPLICATION is
 *     still live, not when the REPORT was written, so an old-but-live row
 *     gets the same soft-warning treatment as a report written yesterday.
 *
 * Terminal/live classification joins report numbers against
 * data/applications.md via tracker-parse.mjs's own extractTrackerReportNumbers
 * (the same report<->row lookup set-status.mjs already relies on) and
 * templates/states.yml via tracker-utils.mjs's loadCanonicalStates /
 * resolveCanonicalState — no second tracker parser, read-only, fail-soft.
 *
 * Run: node engine/check-jd-archive.mjs                        (JSON to stdout)
 *      node engine/check-jd-archive.mjs --summary               (human-readable table)
 *      node engine/check-jd-archive.mjs --reports-dir path/to    (override, for testing)
 *      node engine/check-jd-archive.mjs --jds-dir path/to        (override, for testing)
 *      node engine/check-jd-archive.mjs --tracker path/to        (override, for testing)
 *      node engine/check-jd-archive.mjs --no-tracker             (skip the tracker join; legacy hard behavior)
 *      node engine/check-jd-archive.mjs --help
 *
 * Exit codes: 1 if any hard `missing-jd-archive` finding, 0 otherwise —
 * `jd-archive-review-due` alone never fails the run.
 */

import { readFileSync, readdirSync, existsSync } from 'fs';
import { join, dirname, basename, relative, isAbsolute } from 'path';
import { fileURLToPath } from 'url';
import { flagValue, validateFlags } from './lib/cli-flags.mjs';
import { findCaptureForReport } from './jd-capture.mjs';
import { getCallbackRoot } from './path-resolver.mjs';
import { resolveColumns, parseTrackerRow, extractTrackerReportNumbers } from './tracker-parse.mjs';
import {
  loadCanonicalStates, resolveCanonicalState, resolveTrackerPath, stripStatusDecoration,
} from './tracker-utils.mjs';
import { isMainModule } from './lib/is-main-module.mjs';
import { JD_HEADING_RE, NEXT_REPORT_SECTION_RE } from './lib/jd-archive-section.mjs';

const CALLBACK = dirname(dirname(fileURLToPath(import.meta.url)));
const DATA_ROOT = getCallbackRoot();
const DEFAULT_REPORTS_DIR = join(DATA_ROOT, 'reports');
const DEFAULT_JDS_DIR = join(DATA_ROOT, 'jds');
const DEFAULT_TRACKER_PATH = resolveTrackerPath(DATA_ROOT);
const STATES_FILE = join(CALLBACK, 'templates/states.yml');

// The retroactive-enforcement terminal set.
// Confirmed against templates/states.yml's own canonical labels. "Offer" is
// deliberately EXCLUDED even though states.yml marks it `terminal: true` for
// lifecycle-ordering purposes — an offer in hand is
// still an active, undecided application, not a closed file, and the JD may
// still be needed for negotiation or comparison.
const RETROACTIVE_TERMINAL_LABELS = new Set(['Rejected', 'Discarded', 'SKIP', 'Hired']);

// Below this many non-whitespace characters, a "## Job Description" section
// is treated as an unfilled placeholder, not an archive — a bare heading
// with nothing under it (or a one-line "(see URL above)" stub) should not
// pass as verbatim JD text.
export const MIN_ARCHIVE_CHARS = 40;

const USAGE = `Usage:
  node engine/check-jd-archive.mjs                      # full JSON findings to stdout
  node engine/check-jd-archive.mjs --summary             # human-readable table
  node engine/check-jd-archive.mjs --reports-dir <path>  # override reports/ (testing)
  node engine/check-jd-archive.mjs --jds-dir <path>      # override jds/ (testing)
  node engine/check-jd-archive.mjs --tracker <path>      # override data/applications.md (testing)
  node engine/check-jd-archive.mjs --no-tracker          # skip the tracker join (legacy hard-only behavior)
  node engine/check-jd-archive.mjs --help                # print this usage block and exit`;

const PATH_FLAGS = ['--reports-dir', '--jds-dir', '--tracker'];
const KNOWN_FLAGS = [...PATH_FLAGS, '--summary', '--no-tracker', '--help', '-h'];

// --- Report filename parsing ---
// reports/{###}-{company-slug}-{YYYY-MM-DD}.md (AGENTS.md "Save report .md").
// The company slug may itself contain hyphens (e.g. confidential-hays for
// agency-mediated postings), so the match is anchored on the fixed
// numeric-prefix and trailing-date shapes and everything between is the slug.
const REPORT_FILENAME_RE = /^(\d+)-(.+)-(\d{4}-\d{2}-\d{2})\.md$/;

export function parseReportFilename(filename) {
  const m = REPORT_FILENAME_RE.exec(filename);
  if (!m) return null;
  return { reportNum: parseInt(m[1], 10), companySlug: m[2], date: m[3] };
}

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
// text, forcing checkJdArchive()'s findCaptureForReport() resolution to
// actually verify the capture — only when the ENTIRE section (after an
// optional leading "Posted: ..." line) matches nothing but the canonical
// pointer sentence below. Substantive JD prose that merely mentions a jds/
// path in passing must still be credited directly — an earlier version of this check treated ANY jds/*.md
// reference anywhere in the section as pointer-only, which wrongly rejected
// real archived text alongside an incidental path mention.
// Tracker links also name PDF captures from archive-posting and plain text
// captures. The embedded pointer sentence below accepts .md and .pdf.
const JDS_PATH_RE = /jds\/[^\s()<>]+?\.(?:pdf|txt|md)(?=$|[\s)\]`>]|[.,;:!?](?=\s|$))/i;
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
// promises "(archived verbatim)", and the validator reports green — a false
// positive worse than no archive at all, since the user believes the real
// posting is saved.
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

// Returns the first matching marker ({category, reason}) or null. Exported
// so checkJdArchive() can surface the specific reason in a finding's detail
// ("`--summary` should name the reason so a user reads 'looks
// like a sign-in wall, not a posting' rather than a generic miss") — a
// separate lookup from the boolean hasEmbeddedJdArchive() below so the two
// stay independently testable while sharing the exact same stripped-section
// input.
export function detectNonContentMarker(strippedSection) {
  for (const marker of NON_CONTENT_MARKERS) {
    if (marker.re.test(strippedSection)) return marker;
  }
  return null;
}

// Shared section extraction, used by both hasEmbeddedJdArchive() and the
// non-content-marker lookup in checkJdArchive() so the two never drift on
// what counts as "the stripped section text" (heading match, next-heading
// truncation, and the fixed-point comment strip all applied identically).
// Returns the trimmed section text, or null when there is no
// "## Job Description" heading at all.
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

// --- Tracker join (retroactive-enforcement classification) ---
/**
 * Classify every report number the tracker links to as 'terminal' or 'live',
 * for the retroactive-enforcement severity split. Read-only
 * — never writes, never touches applications.md's own lock.
 *
 * Reuses tracker-parse.mjs's own row parsing and report<->row lookup
 * (extractTrackerReportNumbers, the same one set-status.mjs's `--report N`
 * selector calls) and tracker-utils.mjs's loadCanonicalStates /
 * resolveCanonicalState for states.yml — no second tracker parser, no second
 * alias table.
 *
 * Returns null when there is nothing to join against at all (no tracker
 * file, unreadable tracker, or an unparseable/missing states.yml) — the
 * caller's contract is that null means "fall back to legacy hard
 * enforcement," NOT "treat every report as live." A report number simply
 * absent from the returned map (no linking row, or 2+ rows linking it) is
 * the fail-soft case instead: the caller treats a missing map entry as
 * 'live', so a row the join cannot resolve gets the
 * warning, not an error.
 *
 * @param {string|null} trackerPath - Path to applications.md, or null/absent to skip the join.
 * @param {string} statesPath - Path to templates/states.yml.
 * @returns {Map<number,'terminal'|'live'>|null}
 */
export function classifyReportsByTrackerState(trackerPath, statesPath) {
  if (!trackerPath || !existsSync(trackerPath)) return null;

  let lines;
  try {
    lines = readFileSync(trackerPath, 'utf-8').split('\n');
  } catch {
    return null; // unreadable tracker — fall back to legacy hard enforcement, not a crash
  }

  let states;
  try {
    states = loadCanonicalStates(statesPath);
  } catch {
    return null; // unreadable/malformed states.yml — same fallback
  }

  const colmap = resolveColumns(lines);
  const byReport = new Map(); // reportNum -> matching tracker rows

  for (const line of lines) {
    const row = parseTrackerRow(line, colmap);
    if (!row) continue;
    for (const num of extractTrackerReportNumbers(row.report, row.notes)) {
      if (!byReport.has(num)) byReport.set(num, []);
      byReport.get(num).push(row);
    }
  }

  const classification = new Map();
  for (const [num, matches] of byReport) {
    // Ambiguous — 2+ rows link the same report number — is the fail-soft
    // case, same as "no row at all": leave it OUT of the map so the caller
    // defaults it to 'live' rather than guessing which row is authoritative.
    if (matches.length !== 1) continue;
    // A legacy cell keeps a date beside its state (`Rejected 2026-06-01`).
    // Every other reader strips that decoration first; without it a closed
    // application read as unresolved and its report as still live.
    const canonicalLabel = resolveCanonicalState(stripStatusDecoration(matches[0].status), states);
    if (canonicalLabel && RETROACTIVE_TERMINAL_LABELS.has(canonicalLabel)) {
      classification.set(num, 'terminal');
    }
    // An unrecognized/unresolvable status cell also stays out of the map —
    // fail-soft to 'live', not an error.
  }

  return classification;
}

/**
 * Map reportNum -> an existing `jds/` capture named by a tracker row.
 *
 * `findCaptureForReport` resolves a capture only by its FILENAME — a report-number
 * prefix (`276-…`) or the report's company slug. A capture named freely
 * (`xr-bug-triage-sunnyvale-agency-2026-08-19.md`) is invisible to it even when a
 * tracker row links it explicitly, so a genuinely archived application read as
 * unarchived. The tracker's own link is the authoritative statement that THIS
 * capture belongs to THIS application, so consult it before reporting a miss.
 *
 * Only captures that exist on disk are mapped: a dangling link is not an archive.
 * Paths are resolved against the data root (the parent of `jdsDir`) because the
 * link is written root-relative (`jds/foo.md`).
 *
 * @param {string|null} trackerPath
 * @param {string} jdsDir
 * @returns {Map<number, string>} reportNum -> absolute capture path
 */
export function mapTrackerCaptureLinks(trackerPath, jdsDir) {
  const map = new Map();
  if (!trackerPath || !existsSync(trackerPath)) return map;

  let lines;
  try {
    lines = readFileSync(trackerPath, 'utf-8').split('\n');
  } catch {
    return map; // unreadable tracker — fail soft, exactly like classifyReportsByTrackerState
  }

  const dataRoot = dirname(jdsDir);
  const colmap = resolveColumns(lines);

  for (const line of lines) {
    const row = parseTrackerRow(line, colmap);
    if (!row) continue;
    const cell = `${row.report ?? ''} ${row.notes ?? ''}`;
    const match = cell.match(JDS_PATH_RE);
    if (!match) continue;
    if (match[0].split(/[\\/]/).includes('..')) continue;
    // The link is written root-relative (`jds/foo.md`), but the captures
    // directory is overridable with --jds-dir, so the literal `jds/` segment is
    // not guaranteed to be where they live. Try the root-relative path first,
    // then the same basename inside the directory actually in use.
    // A link such as `jds/../../x.pdf` must not reach a file outside the data
    // root, or the capture directory in use.
    const within = (base, candidate) => {
      const rel = relative(base, candidate);
      return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel);
    };
    // Reject an escaping link outright, so the basename fallback cannot credit
    // an unrelated in-root file that happens to share its name.
    if (!within(dataRoot, join(dataRoot, match[0]))) continue;
    const abs = [join(dataRoot, match[0]), join(jdsDir, basename(match[0]))]
      .find((candidate) => existsSync(candidate));
    if (!abs) continue; // dangling link is not an archive
    // extractTrackerReportNumbers only recognizes `reports/` links, so a row
    // whose Report cell points straight at a capture — `[276](jds/foo.md)` —
    // yields no number at all. Fall back to the row's own id so such a row is
    // still keyed; without this the capture is found and then dropped.
    const keys = extractTrackerReportNumbers(row.report, row.notes);
    if (!keys.length && Number.isInteger(row.num)) keys.push(row.num);
    for (const num of keys) {
      if (!map.has(num)) map.set(num, abs);
    }
  }

  return map;
}

// --- Core check ---
// A gambit (create-a-role) report has no posting: its header says
// `**URL:** N/A (no posting)` and the role it evaluates is the synthetic JD the
// report itself carries in `## G1) The Synthetic Role`. There
// is no third-party text to archive and nothing that can go stale, so it is out
// of scope for this check. Only the `**Mode:** gambit` line in the report header
// counts: the header ends at the first `## ` heading, so a standard report that
// quotes that line further down (a fenced example, say) is still checked.
export function isGambitReport(content) {
  const header = content.split(/^## /m)[0];
  return /^\*\*Mode:\*\*[ \t]*gambit\b/im.test(header);
}

// Pure function over an already-resolved reports/jds directory pair, so the
// tests run entirely on their own fixtures. `trackerPath`/`statesPath` are
// optional — omitting trackerPath (or pointing it at a file that does not
// exist) checks every report alike.
export function checkJdArchive(reportsDir, jdsDir, { trackerPath = null, statesPath = STATES_FILE } = {}) {
  const findings = [];
  const warnings = [];
  let reportsScanned = 0;

  if (!existsSync(reportsDir)) {
    return { reportsScanned, findings, warnings };
  }

  const classification = classifyReportsByTrackerState(trackerPath, statesPath);
  const trackerCaptures = mapTrackerCaptureLinks(trackerPath, jdsDir);

  const files = readdirSync(reportsDir)
    .filter((f) => f.endsWith('.md') && !/^\d+-RESERVED\.md$/.test(f))
    .sort();

  for (const file of files) {
    reportsScanned += 1;

    let content;
    try {
      content = readFileSync(join(reportsDir, file), 'utf-8');
    } catch (e) {
      warnings.push({ type: 'warning', file, detail: `could not read file: ${e.message.split('\n')[0]}` });
      continue;
    }

    if (hasEmbeddedJdArchive(content)) continue;
    if (isGambitReport(content)) continue; // no posting exists to archive

    const meta = parseReportFilename(file);
    let capture = null;
    if (meta && existsSync(jdsDir)) {
      capture = findCaptureForReport(jdsDir, meta.reportNum, { companySlug: meta.companySlug });
    }
    if (capture !== null) continue;

    const reportNum = meta ? meta.reportNum : null;
    // The tracker may name a capture this report's own filename cannot resolve
    // (freely-named capture, no number prefix, different slug). That link is an
    // explicit statement of ownership, so honor it before reporting a miss.
    if (reportNum !== null && trackerCaptures.has(reportNum)) continue;
    // No tracker joined at all -> legacy hard behavior (going-forward /
    // fresh-install case: nothing to classify against, so full enforcement).
    // Tracker joined -> 'terminal' skips entirely; anything else (explicit
    // 'live', or absent from the map at all — no row, ambiguous rows, or an
    // unresolvable status) is the soft review-due finding.
    const state = classification === null
      ? null
      : (reportNum !== null && classification.get(reportNum) === 'terminal' ? 'terminal' : 'live');

    if (state === 'terminal') continue; // done deal, zero retroactive risk — not even a warning

    // A rejected section may carry a specific reason (fetch-failure/
    // non-content marker) rather than just being absent or too
    // short — surface it so a user reads "looks like a sign-in wall, not a
    // posting" instead of a generic miss.
    const marker = detectJdSectionMarker(content);

    const detail = marker
      ? `"## Job Description" section ${marker.reason} — not credited as an archive, and no jds/ capture found${meta ? ` for report ${meta.reportNum} (company slug "${meta.companySlug}")` : ''}`
      : meta
        ? `no "## Job Description" section with archived JD text, and no jds/ capture found for report ${meta.reportNum} (company slug "${meta.companySlug}")`
        : `no "## Job Description" section with archived JD text, and the filename does not match the {###}-{company-slug}-{YYYY-MM-DD}.md convention so no jds/ capture could be resolved`;

    findings.push(state === 'live'
      ? {
        type: 'jd-archive-review-due',
        file,
        report: reportNum,
        companySlug: meta ? meta.companySlug : null,
        detail: `${detail} — tracker row is still live (or unresolved), so this is a soft warning, not a blocker`,
      }
      : {
        type: 'missing-jd-archive',
        file,
        report: reportNum,
        companySlug: meta ? meta.companySlug : null,
        detail,
      });
  }

  return { reportsScanned, findings, warnings };
}

export const hasMissingArchive = (findings) => findings.some((f) => f.type === 'missing-jd-archive');

// States that mean an application was actually SENT. A row in one of these has
// a real counterparty and a real history, so having no record of what the role
// asked for is a hole in the candidate's own archive — distinct from `SKIP` /
// `Evaluated`, which were never applied to and are out of scope here.
// Assessment sits between Responded and Interview: the application is
// out, and the employer has answered with a test.
const SUBMITTED_LABELS = new Set(['Applied', 'Responded', 'Assessment', 'Interview', 'Offer', 'Hired', 'Rejected']);

/**
 * Applications that were SENT but have no archive of any kind.
 *
 * `checkJdArchive` iterates `reports/*.md`, so an application recorded as a
 * tracker row with no report file is invisible to it — never flagged, never
 * counted, even though it is the case where the record is *most* incomplete.
 * Agency-sourced roles land here routinely: they arrive as a pasted description
 * with no posting URL, so no report is ever written.
 *
 * Soft by design — these are returned separately and never set a non-zero exit,
 * matching how `jd-archive-review-due` behaves.
 *
 * @returns {Array<{type: string, row: string, company: string, role: string, status: string, detail: string}>}
 */
export function findUnarchivedApplications(trackerPath, reportsDir, jdsDir, statesPath = STATES_FILE) {
  if (!trackerPath || !existsSync(trackerPath)) return [];

  let lines;
  let states;
  try {
    lines = readFileSync(trackerPath, 'utf-8').split('\n');
    states = loadCanonicalStates(statesPath);
  } catch {
    return []; // unreadable tracker or states.yml — fail soft, never crash a health check
  }

  const trackerCaptures = mapTrackerCaptureLinks(trackerPath, jdsDir);
  const reportFiles = existsSync(reportsDir)
    ? readdirSync(reportsDir).filter((f) => f.endsWith('.md'))
    : [];
  const reportsByNum = new Map();
  for (const f of reportFiles) {
    const meta = parseReportFilename(f);
    if (meta) reportsByNum.set(meta.reportNum, f);
  }

  const colmap = resolveColumns(lines);
  const out = [];

  for (const line of lines) {
    const row = parseTrackerRow(line, colmap);
    if (!row) continue;
    const label = resolveCanonicalState(stripStatusDecoration(row.status), states);
    if (!label || !SUBMITTED_LABELS.has(label)) continue;

    // Same fallback as mapTrackerCaptureLinks: a Report cell pointing straight
    // at a capture carries no `reports/` link to extract a number from.
    const nums = extractTrackerReportNumbers(row.report, row.notes);
    const keys = nums.length ? nums : (Number.isInteger(row.num) ? [row.num] : []);
    // Any linked capture, or any report file that exists, counts as a record.
    const hasCapture = keys.some((n) => trackerCaptures.has(n));
    const hasReport = keys.some((n) => reportsByNum.has(n));
    if (hasCapture || hasReport) continue;

    out.push({
      type: 'application-no-archive',
      row: row.num ?? '?',
      company: row.company ?? '?',
      role: row.role ?? '?',
      status: label,
      detail: 'application was sent but has no report file and no jds/ capture — '
        + 'nothing records what the role asked for',
    });
  }

  return out;
}

// --- Summary mode ---
function printSummary(result) {
  const { reportsScanned, findings, warnings } = result;
  console.log(`\n${'='.repeat(78)}`);
  console.log('  JD Archive Coverage — Callback');
  console.log(`  reports scanned: ${reportsScanned}`);
  console.log(`${'='.repeat(78)}\n`);

  if (findings.length === 0) {
    console.log(reportsScanned === 0
      ? '  No report files found under reports/.\n'
      : '  Every report has an archived JD (embedded section or jds/ capture).\n');
  } else {
    const header = '  ' + 'Type'.padEnd(22) + 'Report'.padEnd(10) + 'File'.padEnd(30) + 'Detail';
    console.log(header);
    console.log('  ' + '-'.repeat(90));
    for (const f of findings) {
      const typeCol = f.type.padEnd(22);
      const reportCol = (f.report !== null ? String(f.report) : '?').padEnd(10);
      const fileCol = f.file.substring(0, 28).padEnd(30);
      console.log('  ' + typeCol + reportCol + fileCol + f.detail);
    }
    console.log('');
  }

  if (warnings.length) {
    console.log(`  ${warnings.length} warning${warnings.length === 1 ? '' : 's'} (files skipped, never fatal):`);
    for (const w of warnings) {
      console.log(`    ${w.file}: ${w.detail}`);
    }
    console.log('');
  }
}

function printUnarchivedApplications(rows) {
  if (!rows.length) return;
  console.log('  Applications sent with no archive at all (soft — never blocks):');
  console.log('  ' + 'Row'.padEnd(8) + 'Status'.padEnd(12) + 'Company'.padEnd(28) + 'Role');
  console.log('  ' + '-'.repeat(90));
  for (const r of rows) {
    console.log('  '
      + String(r.row).padEnd(8)
      + r.status.padEnd(12)
      + String(r.company).substring(0, 26).padEnd(28)
      + String(r.role).substring(0, 44));
  }
  console.log('\n  These were applied to, so the posting had real consequences, but nothing');
  console.log('  on disk records what the role asked for. Capture one with:');
  console.log('    node engine/archive-posting.mjs --report=<N>   (live posting)');
  console.log('  or save the original description to jds/ and link it from the tracker row.\n');
}

// --- Run (CLI only; guarded so the module is safely importable for tests) ---
if (isMainModule(import.meta.url)) {
  const args = process.argv.slice(2);
  validateFlags(args, KNOWN_FLAGS, USAGE, {
    valueFlags: PATH_FLAGS,
    requireOperand: true,
    usageExitCode: 2,
  });

  for (const flag of PATH_FLAGS) {
    if (flagValue(args, flag) === '') {
      console.error(`check-jd-archive: ${flag} requires a path`);
      process.exit(2);
    }
  }

  const reportsDirArg = flagValue(args, '--reports-dir');
  const jdsDirArg = flagValue(args, '--jds-dir');
  const trackerArg = args.includes('--no-tracker') ? null : flagValue(args, '--tracker');

  // Missing explicit report or tracker paths would silently skip selected data.
  // A missing capture directory is allowed because reports may embed their JDs.
  for (const [flag, value] of [['--reports-dir', reportsDirArg], ['--tracker', trackerArg]]) {
    if (value && !existsSync(value)) {
      console.error(`check-jd-archive: ${flag} not found: ${value}`);
      process.exit(2);
    }
  }

  if (reportsDirArg) {
    try {
      readdirSync(reportsDirArg);
    } catch (error) {
      const message = error.code === 'ENOTDIR'
        ? `--reports-dir is not a directory: ${reportsDirArg}`
        : `cannot read --reports-dir ${reportsDirArg}: ${error.message}`;
      console.error(`check-jd-archive: ${message}`);
      process.exit(2);
    }
  }

  const reportsDir = reportsDirArg || DEFAULT_REPORTS_DIR;
  const jdsDir = jdsDirArg || DEFAULT_JDS_DIR;
  const trackerPath = trackerArg === null ? null : (trackerArg ?? DEFAULT_TRACKER_PATH);

  const result = checkJdArchive(reportsDir, jdsDir, { trackerPath });
  const unarchivedApplications = findUnarchivedApplications(trackerPath, reportsDir, jdsDir);

  if (args.includes('--summary')) {
    printSummary(result);
    printUnarchivedApplications(unarchivedApplications);
  } else {
    console.log(JSON.stringify({
      generatedAt: new Date().toISOString(),
      reportsScanned: result.reportsScanned,
      findings: result.findings,
      warnings: result.warnings,
      unarchivedApplications,
    }, null, 2));
  }

  // process.exitCode, not process.exit(): a write to a pipe can still be
  // queued here (it is on macOS), and process.exit() drops it, so a result
  // over the 64 KiB pipe buffer reached an agent's shell cut off mid-JSON.
  process.exitCode = hasMissingArchive(result.findings) ? 1 : 0;
}
