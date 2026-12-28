#!/usr/bin/env node
/**
 * merge-tracker.mjs: merge the pending additions into applications.md.
 *
 * An addition is a row of column labels, then one data row, separated by tabs or
 * written as Markdown table rows. Fields resolve by label, so their order is free.
 * A duplicate is updated in place, whether its new score is higher or lower. An
 * addition the row already holds, or one older than the row's evaluation, leaves
 * the row's score, date and report as they are.
 *
 * Run: node engine/merge-tracker.mjs [--dry-run]
 */

import { copyFileSync, constants as fsConstants, linkSync, lstatSync, readFileSync, readdirSync, mkdirSync, existsSync, unlinkSync } from 'fs';
import { join, basename, dirname } from 'path';
import { fileURLToPath } from 'url';
import { normalizeReportLink as normalizeLink } from './tracker-links.mjs';
import { getCallbackRoot, resolveTrackerPathForWrite, canonicalizeTrackerPath } from './path-resolver.mjs';
import { renameSyncWithRetry } from './lib/rename-retry.mjs';
import { roleFuzzyMatch, senioritiesAgree } from './role-matcher.mjs';
import { parsePdfIndex, livePdfIndex, normNum } from './find.mjs';
import { LEGACY_COLMAP, TSV_REQUIRED_FIELDS, detectColumns, isHeaderRow, isUnsetUrlCell, looksLikeTsvHeaderRow, resolveTsvColumns, looksLikeScoreCell, parseScore, normalizeVia, SEPARATOR_ROW_RE, extractReqNumber, REQ_NUMBER_RE, extractCellUrl, parseMarkdownLinks, soleMarkdownLink, unwrapReportUrlToken, extractTrackerReportLinks, NEW_TRACKER_CONTENT, parseTrackerRow, splitTrackerCells, trackerRowCells, trackerRowSeparator } from './tracker-parse.mjs';
import { atsVendorOf } from './ats-vendor.mjs';
import { resolveTrackerPath, resolveWorkspaceRoot, resolvePdfIndexPath, trackerLockDirFor, acquireTrackerLock, writeFileAtomic, backupFileAtomically, normalizeCompany, companiesMatchIgnoringCorporateForm, cell, loadCanonicalStates, findDeadReportLink, trackerLinkDirsFor, reportLinkPath, containedReportFile, reportUrlToken, resolveCanonicalStateId, stripStatusDecoration, unclearRow } from './tracker-utils.mjs';
import { normalizeUrl, isLossyPostingKey, isAggregatorUrl, aggregatorDomain, aggregatorPostingId, postingUrlRelation } from './url-key.mjs';
import { linkedInCanonicalKey } from './lib/linkedin-url.mjs';
import { validateFlags } from './lib/cli-flags.mjs';
import { isMainModule } from './lib/is-main-module.mjs';
import { loadMachineSummary } from './lib/machine-summary.mjs';
import { syncTrackerPdfFlags } from './sync-pdf-flags.mjs';
import { withPipelineLock } from './pipeline-lock.mjs';
import { titleKey } from '../agent/same-job.mjs';
import { occupiedTrackerNumbersFromLedgers } from './reserve-report-num.mjs';

/**
 * The index a new row goes in at: right after the separator of the TRACKER header. The person
 * can have another table above it, and a row put there is never read.
 *
 * @param {string[]} lines - applications.md split into lines.
 * @returns {number} Insert index, or -1 when there is no readable tracker table.
 */
export function mergeInsertIndex(lines) {
  const headerIdx = lines.findIndex((line) => isHeaderRow(line));
  if (headerIdx < 0) return -1;
  return SEPARATOR_ROW_RE.test(lines[headerIdx + 1] || '') ? headerIdx + 2 : -1;
}

const MERGE_TRACKER_USAGE = `Usage: node engine/merge-tracker.mjs [options]

Options:
  --dry-run        Preview the merge without writing files
  -h, --help       Show this help and exit`;
const MERGE_TRACKER_KNOWN_FLAGS = ['--dry-run', '--help', '-h'];

// Callers join lines with '\n', which would leave a CRLF file mixed. A row the old file did not
// hold takes the file's own ending; a line it held keeps its bytes.
function matchTrackerEol(file, nextText) {
  if (!existsSync(file)) return nextText;
  const prev = readFileSync(file, 'utf-8');
  if (!prev.includes('\r\n')) return nextText;
  const prevLines = prev.split('\n');
  const crlf = prevLines.filter(l => l.endsWith('\r')).length;
  const lf = prevLines.length - 1 - crlf;
  if (crlf < lf) return nextText;
  // A last row with no line break needs its CR once a row follows it.
  const had = new Set(prev.endsWith('\n') ? prevLines : prevLines.slice(0, -1));
  const lines = nextText.split('\n');
  return lines.map((l, i) => (i === lines.length - 1 || had.has(l) ? l : `${l.replace(/\r$/, '')}\r`)).join('\n');
}

// set-status, followup-cadence and reserve-report-num also read an indented row, or one with tabs
// between its cells. Every pass here needs plain pipe rows, so these are rewritten first, header
// and separator too: unseen, such a row would get a second one at its next evaluation.
function canonicalizeLegacyTrackerRows(lines) {
  const options = { allowTabs: true, allowIndentation: true };
  const colmap = detectColumns(lines, options) || LEGACY_COLMAP;
  const isHeader = (line) => !!line && !!detectColumns([line.replace(/\r$/, '')], options);
  return lines.map((line, i) => {
    const eol = line.endsWith('\r') ? '\r' : '';
    const body = eol ? line.slice(0, -1) : line;
    if (body.startsWith('|') && trackerRowSeparator(body) === '|') return line;
    const row = body.trimStart();
    const closed = row.trimEnd().endsWith('|');
    const cells = splitTrackerCells(row).map(c => c.trim());
    const inner = cells.slice(1, closed ? -1 : undefined);
    // Only the separator under a tracker header: the one of another table stays as it is.
    const isSeparator = row.startsWith('|') && inner.length > 0 && inner.every(c => /^:?-+:?$/.test(c))
      && isHeader(lines[i - 1]);
    if (!parseTrackerRow(body, colmap, options) && !detectColumns([body], options) && !isSeparator) return line;
    return `|${inner.map(c => (c ? ` ${c} ` : ' ')).join('|')}${closed ? '|' : ''}${eol}`;
  });
}

// applications.md is not in git: the file as it was stays beside it, so a bad merge can be put back.
function writeTrackerReplacing(file, nextText) {
  let backedUp = false;
  nextText = matchTrackerEol(file, nextText);
  if (existsSync(file)) {
    const prev = readFileSync(file, 'utf-8');
    if (prev !== nextText) {
      backupFileAtomically(file);
      backedUp = true;
    }
  }
  writeFileAtomic(file, nextText);
  return backedUp;
}

function fileIdentity(file) {
  const stats = lstatSync(file, { bigint: true });
  return { dev: stats.dev, ino: stats.ino, isLink: stats.isSymbolicLink() };
}

// Give `from` the name `to` as well, never replacing a file that is already there.
// False when there was one.
function putBackUnlessNewer(from, to) {
  try {
    try {
      linkSync(from, to);
    } catch (err) {
      if (err.code === 'EEXIST') throw err;
      // No hard links here (exFAT, some network drives).
      copyFileSync(from, to, fsConstants.COPYFILE_EXCL);
    }
    return true;
  } catch (err) {
    if (err.code !== 'EEXIST') throw err;
    return false;
  }
}

// A Date cell that the update path can put in order.
const ISO_DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

// The end of the marker mergeNotes() puts before an addition's notes: `Re-eval {date} ({old}→{new})`,
// a superseded report if any, then `: `. The date is the addition's own cell, so it need not be ISO.
const REEVAL_MARKER_END_RE = /Re-eval\s[^();]*\([^()→]*→[^()]*\)(?: — Superseded report \[\d+\] \(was [^)]*\))?:\s+$/;

/**
 * @param {number} ms
 * @returns {Promise<void>}
 */
function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

/**
 * The label of a posting link: the job board's name, else the host. It is derived, never free
 * text, so it holds no `|`, `[` or `]` that could shift a column.
 *
 * @param {string} href - An http(s) posting URL.
 * @returns {string} Label text, or '' when href is not a usable URL.
 */
function trackerUrlLabel(href) {
  return (atsVendorOf(href) ?? '').replace(/^www\./, '');
}

/** @param {string} value @returns {boolean} whether the cell already links an http(s) URL. */
function isLinkedUrlCell(value) {
  return parseMarkdownLinks(value).some(l => /^<?https?:\/\//i.test(String(l.target).trim()));
}

/**
 * Encode whitespace, and nothing else. A Markdown link ends at the first space, and the shorter
 * URL read back would be a wrong key. Encoding `|` or `(` would change the key as well.
 *
 * @param {string} href
 * @returns {string} The same URL, safe to sit between `](` and `)`.
 */
function urlForCellDestination(href) {
  return href.replace(/\s/g, (ch) => encodeURIComponent(ch));
}

/**
 * Whether a URL comes back unchanged from a Markdown link. An unmatched parenthesis cuts it short
 * (`https://x.com/a)b` is read as `https://x.com/a`), and readers undo backslash escapes.
 *
 * @param {string} href
 * @returns {boolean}
 */
function isLinkableDestination(href) {
  if (href.includes('\\')) return false;
  let depth = 0;
  for (const ch of href) {
    if (ch === '(') depth++;
    else if (ch === ')' && depth-- === 0) return false;
  }
  return depth === 0;
}

/**
 * The `local:jds/…` reference that the report of a pasted job description leaves in Notes, or null.
 *
 * @param {string} notes
 * @returns {string|null}
 */
function jdReferenceNote(notes) {
  // A period after the name is mergeNotes() closing the clause, not part of the name.
  const m = String(notes ?? '').match(/(?:^|[;\s])JD:\s*(local:jds\/[^\s;|]+?\.(?:md|txt))(?=\.?(?:[\s;|]|$))/);
  return m ? m[1] : null;
}

/**
 * Render the tracker's URL cell as a link. The URL is the key for duplicates, so it is wrapped,
 * never changed: one that a link or the table cannot hold is written bare.
 *
 * @param {*} raw - The row's URL value (an href, a bare URL, or a whole cell).
 * @param {string} [previousCell] - The cell being rebuilt. The same posting keeps it, with a label the person wrote.
 * @returns {string} The cell text to write.
 */
function formatUrlCell(raw, previousCell = '') {
  // The URL is read from the raw value: cell() turns `|` into ` / `, and a link made from that is
  // cut at the space.
  const rawValue = String(raw ?? '').replace(/[\r\n]+/g, ' ').trim();
  const value = cell(rawValue);
  if (!value) return '';
  const href = extractCellUrl(rawValue);

  // Not a posting URL (empty, `N/A`, `—`, `local:jds/…`): written as it is.
  if (!normalizeUrl(href)) return value;

  // Before the check for a link below: a value that arrives as a link can hold a `|` too.
  if (href.includes('|')) return cell(href);

  if (!isLinkableDestination(href)) return cell(href);

  // A value that is already a link keeps its label.
  if (isLinkedUrlCell(value)) return value;

  const destination = urlForCellDestination(href);
  const previous = String(previousCell ?? '').trim();
  // Normalized URLs are compared: a tracking parameter or a trailing slash is not another posting,
  // so the person's label stays.
  if (previous && isLinkedUrlCell(previous)
      && normalizeUrl(extractCellUrl(previous)) === normalizeUrl(href)) return previous;

  const label = trackerUrlLabel(href);
  const rendered = label ? `[${label}](${destination})` : destination;
  // Read the cell back to be sure of the key: the URL parser drops a tab, for one, but keeps `%09`.
  if (normalizeUrl(extractCellUrl(rendered)) !== normalizeUrl(href)) return cell(href);
  return rendered;
}

/**
 * Merge the pending additions into one tracker. The paths come from the options, never from the
 * environment: Node caches a module, so a second caller would get the first caller's paths.
 *
 * @param {object} options
 * @param {string} options.appsFile - Tracker to merge into (canonical path, see resolveTrackerPath).
 * @param {string} [options.dataRoot] - Data root; defaults to the tracker's workspace root.
 * @param {string[]} [options.trackerLinkDirs] - Folders the missing-report check resolves links from; defaults to the tracker's own.
 * @param {string} [options.additionsDir] - Pending TSVs; defaults to `<dataRoot>/batch/tracker-additions`.
 * @param {string} [options.pdfIndexFile] - PDF manifest; defaults to `<workspace>/data/pdf-index.tsv`.
 * @param {string} [options.lockDir] - Tracker lock directory; defaults to trackerLockDirFor(appsFile).
 * @param {{timeoutMs?: number, retryMs?: number, staleMs?: number}} [options.lock] - Lock timing.
 * @param {{dryRun?: boolean}} [options.flags]
 * @param {number} [options.holdMs=0] - Test hook: hold the lock this long after reading the tracker.
 * @param {boolean} [options.readyIpc=false] - Test hook: tell the IPC parent once the tracker is read.
 * @param {{log: Function, warn: Function, error: Function}} [options.logger=console]
 * @returns {Promise<number>} The exit code the CLI exits with.
 */
export async function mergeTracker(options = {}) {
  const { appsFile, flags = {}, logger = globalThis.console } = options;
  if (!appsFile) throw new TypeError('mergeTracker: options.appsFile is required');
  // Shadows the global, so every message below reaches the caller's logger.
  const console = logger;

  const APPS_FILE = appsFile;
  const DATA_ROOT = options.dataRoot ?? resolveWorkspaceRoot(APPS_FILE);
  const TRACKER_DIR = dirname(APPS_FILE);
  const TRACKER_LINK_DIRS = options.trackerLinkDirs ?? [TRACKER_DIR];
  const ADDITIONS_DIR = options.additionsDir ?? join(DATA_ROOT, 'batch/tracker-additions');
  const MERGED_DIR = join(ADDITIONS_DIR, 'merged');
  const DRY_RUN = Boolean(flags.dryRun);
  const MERGE_HOLD_MS = options.holdMs || 0;
  const MERGE_READY_IPC = Boolean(options.readyIpc);

  const TRACKER_LOCK_DIR = options.lockDir ?? trackerLockDirFor(APPS_FILE);

  // reports/ sits beside data/, or beside the tracker when that is at the root.
  const REPORTS_ROOT = resolveWorkspaceRoot(APPS_FILE);
  const PDF_INDEX_FILE = options.pdfIndexFile ?? join(REPORTS_ROOT, 'data', 'pdf-index.tsv');

  /**
   * An addition links its report from the root, the tracker from its own folder.
   *
   * @param {string} reportField - Raw report cell from a TSV addition.
   * @returns {string} Markdown report link relative to the tracker file.
   */
  const normalizeReportLink = (reportField) => normalizeLink(reportField, TRACKER_DIR, REPORTS_ROOT);

  mkdirSync(join(DATA_ROOT, 'data'), { recursive: true });
  mkdirSync(ADDITIONS_DIR, { recursive: true });
  // A new state or alias needs a line in templates/states.yml, no code.
  const _CODE_ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
  const _STATES_FILE = existsSync(join(_CODE_ROOT, 'templates/states.yml'))
    ? join(_CODE_ROOT, 'templates/states.yml')
    : join(_CODE_ROOT, 'states.yml');
  // Without the list (a broken install) each status is merged as written. With it, an unknown status
  // is refused, never stored as Evaluated.
  let _canonicalStates = [];
  try {
    _canonicalStates = loadCanonicalStates(_STATES_FILE);
  } catch (err) {
    console.warn(`⚠️  Cannot read canonical states (${err.message}): statuses are merged as written. Restore templates/states.yml`);
  }
  const _aliasMap = Object.fromEntries(
    _canonicalStates.flatMap(s => s.aliases.map(a => [a.toLowerCase(), s.label]))
  );
  // Applied and everything after it in the funnel.
  const SUBMITTED_STATUS_IDS = new Set(['applied', 'responded', 'assessment', 'interview', 'offer', 'hired']);
  const submittedStatus = (status) => {
    // Without the list there are no ids, and an Applied row could be pointed at another posting.
    // These English labels can still be read.
    if (!_canonicalStates.length) {
      return SUBMITTED_STATUS_IDS.has(stripStatusDecoration(status).toLowerCase());
    }
    const id = resolveCanonicalStateId(status, _canonicalStates);
    return id !== null && SUBMITTED_STATUS_IDS.has(id);
  };

  /**
   * The tracker state for an addition's status text, without bold and a trailing date.
   *
   * @param {string} status - Raw status string from a TSV or pipe-delimited row.
   * @returns {string|null} Null when the list is loaded and this text is not on it: the addition stays pending.
   */
  function validateStatus(status) {
    const clean = status.replace(/\*\*/g, '').replace(/\s+\d{4}-\d{2}-\d{2}.*$/, '').trim();
    const lower = clean.toLowerCase();

    for (const s of _canonicalStates) {
      if (s.label.toLowerCase() === lower) return s.label;
    }

    if (_aliasMap[lower]) return _aliasMap[lower];

    if (/^(duplicado|dup|repost(?:ed)?(?![\p{L}\p{M}\p{N}_]))/iu.test(lower)) return 'Discarded';

    // No list: keep the row's own status, not an "Evaluated" it never claimed.
    if (!_canonicalStates.length && clean) return clean;

    // A dash stands for Discarded, and states.yml does not list it.
    if (clean === '—' || clean === '–' || clean === '-') return 'Discarded';

    return null;
  }

  function refuseUnknownStatus(filename, status) {
    console.warn(`⚠️  Skipping ${filename}: status "${status}" is not a tracker state. The addition was left pending.`);
    return null;
  }

  /**
   * The number in a Markdown report link. A tracker without a Report column has the link in Notes,
   * so those are read next, only for links into reports/: a posting URL there must not match.
   *
   * @param {string} reportStr - Raw report cell from applications.md or TSV input.
   * @param {string} [notesStr] - Notes cell, scanned when the report cell has none.
   * @returns {number|null} Parsed report number, or null when absent.
   */
  function extractReportNum(reportStr, notesStr = '') {
    const m = String(reportStr ?? '').match(/\[(\d+)\]/);
    if (m) return parseInt(m[1]);
    // The active report can follow earlier references retained in Notes.
    const active = extractTrackerReportLinks(markedNotesReportField(notesStr))[0];
    if (active) return active.target;
    const n = String(notesStr ?? '').match(/\[(\d+)\]\([^)]*reports\/[^)]+\)/);
    return n ? parseInt(n[1]) : null;
  }

  /**
   * The path a report cell's link names, or null without a link or outside REPORTS_ROOT. It does not
   * look at the disk, because it runs for every row and every addition, under the lock. Where a
   * report is read, resolveReportPath() is the guard.
   *
   * @param {string} reportField - Report cell, e.g. `[42](reports/042-acme.md)`.
   * @returns {string|null}
   */
  function resolveReportTarget(reportField) {
    return reportLinkPath(reportField, REPORTS_ROOT);
  }

  /**
   * The report file a cell links to, or null when there is no link, it leaves REPORTS_ROOT, or the
   * file is not there.
   *
   * @param {string} reportField - Report cell, e.g. `[42](reports/042-acme.md)`.
   * @returns {string|null} The resolved absolute path, or null.
   */
  function resolveReportPath(reportField) {
    return containedReportFile(reportField, REPORTS_ROOT);
  }

  /**
   * The posting URL the linked report names (`**URL:**`), or ''. An addition need not carry a URL,
   * so many rows get their key for duplicates from here.
   *
   * @param {string} reportField - Report cell, e.g. `[42](reports/042-acme.md)`.
   * @returns {string}
   */
  function resolveReportUrl(reportField) {
    const reportPath = resolveReportPath(reportField);
    if (!reportPath) return '';
    // `**URL:** N/A` is allowed, and stored as a URL it would give all such rows the same key.
    const raw = reportUrlToken(reportPath);
    return normalizeUrl(raw) ? raw : '';
  }

  /**
   * The place in the linked report's Machine Summary (`posting_location`), or ''. Evaluations write
   * it there and not in the addition.
   *
   * @param {string} reportField - Report cell, e.g. `[42](reports/042-acme.md)`.
   * @returns {string}
   */
  function reportPostingLocation(reportField) {
    const reportPath = resolveReportPath(reportField);
    if (!reportPath) return '';
    // A missing or malformed summary does not stop the merge.
    const location = loadMachineSummary(readFileSync(reportPath, 'utf-8'))?.posting_location;
    return typeof location === 'string' ? location.trim() : '';
  }

  // A row's posting URL: its cell, else the one its report names. Many trackers have no URL column,
  // and without a URL two postings with the same title look like one. A placeholder cell counts as
  // no URL. Each report is read once.
  const reportUrls = new Map();
  function postingUrl(app) {
    if (!isUnsetUrlCell(app.url)) return app.url;
    const reportField = reportFieldForMetadata(app);
    if (!reportUrls.has(reportField)) reportUrls.set(reportField, resolveReportUrl(reportField));
    return reportUrls.get(reportField);
  }

  // The employer's own posting, as the top of the report declares it, can only keep two rows apart:
  // another requisition on the same job board must not overwrite this one. Links in the text of the
  // job post are never read.
  const declaredEmployerUrls = new Map();
  let resolvePostingApi = null;
  let workdayPostingKey = null;
  async function loadAtsIdentityParsers() {
    resolvePostingApi = (await import('./liveness-api.mjs')).resolveAtsApi;
    workdayPostingKey = (await import('./providers/workday.mjs')).workdayDedupKey;
  }
  function reportFieldForMetadata(app) {
    const direct = String(app.report ?? '').trim();
    return direct && !PLACEHOLDER_CELL.test(direct) ? direct : markedNotesReportField(app.notes);
  }
  function markedNotesReportField(notesCell) {
    // Without a Report column buildRow adds "Report: <link>." to Notes. The last valid one counts.
    const notes = String(notesCell ?? '');
    const markers = [...notes.matchAll(/(?:^|\s)Report:\s*(?=\[)/gi)];
    for (const marker of markers.reverse()) {
      const tail = notes.slice(marker.index + marker[0].length);
      // A file name can hold parentheses, and "; Location: ..." can follow the link, so each possible
      // end is tried. A broken marked link must not hand over to a later link without the marker.
      const endings = [...tail.matchAll(/\)\.(?=;?(?:\s|$))/g)].map(match => match.index + 1);
      endings.push(tail.trimEnd().length);
      for (const end of endings) {
        const field = tail.slice(0, end);
        if (soleMarkdownLink(field)) return field;
      }
    }
    return '';
  }
  function declaredEmployerUrl(app) {
    const reportField = reportFieldForMetadata(app);
    if (declaredEmployerUrls.has(reportField)) return declaredEmployerUrls.get(reportField);
    let url = '';
    const reportPath = resolveReportPath(reportField);
    if (reportPath) {
      for (const line of readFileSync(reportPath, 'utf-8').replace(/\r\n?/g, '\n').split('\n')) {
        // Only the top of the report is metadata.
        if (/^[ \t]*(?:#{2,}(?:\s|$)|`{3,}|~{3,}|<!--)/.test(line)) break;
        const match = line.match(/^[ ]{0,3}\*\*Official employer posting:\*\*[ \t]*(\S+)/i);
        if (!match) continue;
        const raw = unwrapReportUrlToken(match[1]);
        if (normalizeUrl(raw) && !isAggregatorUrl(raw)) url = raw;
        break;
      }
    }
    declaredEmployerUrls.set(reportField, url);
    return url;
  }

  function atsPostingIdentity(url) {
    const linkedIn = linkedInCanonicalKey(url);
    if (linkedIn) return { scope: 'linkedin.com', id: linkedIn };
    const resolved = resolvePostingApi?.(url);
    if (!resolved) return null;
    const idField = resolved.ats === 'workday' ? 'jobPath'
      : ['jobId', 'id', 'shortcode'].find(key => resolved.parts[key]);
    if (!idField) return null;
    const scope = Object.entries(resolved.parts).filter(([key]) => key !== idField)
      .sort(([a], [b]) => a.localeCompare(b));
    // Workday: the requisition number at the end, not the title or the place in the address.
    const rawId = resolved.ats === 'workday'
      ? workdayPostingKey?.({ url })?.split(':').pop() : resolved.parts[idField];
    if (!rawId) return null;
    // A UUID ignores case. Other ids are compared as they are.
    const id = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(rawId)
      ? rawId.toLowerCase() : rawId;
    return { scope: JSON.stringify([resolved.ats, scope]), id };
  }

  function declaredEmployerConflict(a, b) {
    const declaredA = declaredEmployerUrl(a);
    const declaredB = declaredEmployerUrl(b);
    if (!declaredA && !declaredB) return false;
    const identities = app => [postingUrl(app), declaredEmployerUrl(app)].map(atsPostingIdentity).filter(Boolean);
    return identities(a).some(left => identities(b).some(right => left.scope === right.scope && left.id !== right.id));
  }

  /**
   * Company equality for duplicates. normalizeCompany() leaves nothing of a name in Japanese,
   * Cyrillic or Arabic script, so those compare by their raw text: else they would all be one company.
   *
   * @param {string} a - Company cell from one side of the comparison.
   * @param {string} b - Company cell from the other side.
   * @returns {boolean} True when the two cells name the same company.
   */
  function companiesMatch(a, b) {
    const key = normalizeCompany(String(a));
    if (key !== normalizeCompany(String(b))) return false;
    return key !== '' || String(a).trim() === String(b).trim();
  }


  /**
   * Add a re-evaluation to a row's Notes. The old text stays, and stays first: it holds the
   * `Applied YYYY-MM-DD` date, the req number and the person's own words, and the readers of the
   * first two take the first match.
   *
   * @param {string} existingNotes - Notes cell currently on the tracker row.
   * @param {object} addition - Parsed TSV addition (uses `notes` and `date`).
   * @param {number} oldScore - Score currently on the row.
   * @param {number} newScore - Score from the addition.
   * @param {string} [extraMarker] - The superseded report. Part of the marker, so the repeat check below compares only the notes themselves.
   * @returns {string} Combined Notes cell.
   */
  function mergeNotes(existingNotes, addition, oldScore, newScore, extraMarker = '') {
    // Without its last period, so that the join does not give '..'. A placeholder counts as empty.
    const prevRaw = String(existingNotes ?? '').trim();
    const prev = ['—', '-', 'N/A'].includes(prevRaw)
      ? ''
      : prevRaw.replace(/\s*\.\s*$/, '');
    const incoming = String(addition.notes ?? '').trim();
    const marker = extraMarker
      ? `Re-eval ${addition.date} (${oldScore}→${newScore}) — ${extraMarker}`
      : `Re-eval ${addition.date} (${oldScore}→${newScore})`;
    // The same evaluation run again does not repeat its text. Whole clauses are compared: as a
    // substring, "Remote" would get lost in "Remote OK".
    const clause = (s) => s.replace(/\.+$/, '').trim();
    const incomingClause = clause(incoming);
    const isRepeat = incoming !== '' && prev.split(/\.\s+/).map(clause)
      .some(c => c === incomingClause
        || (c.endsWith(`: ${incomingClause}`)
          && REEVAL_MARKER_END_RE.test(c.slice(0, c.length - incomingClause.length))));
    const tail = incoming && !isRepeat ? `${marker}: ${incoming}` : marker;
    // A Location label runs to the next semicolon, so a name such as "D.C." keeps its period.
    if (/\blocation:[^;]*$/i.test(prevRaw)) return `${prevRaw}; ${tail}`;
    return prev ? `${prev}. ${tail}` : tail;
  }

  /**
   * Whether a row's Notes already hold an addition's notes as whole clauses, bare or after a
   * `Re-eval …: ` marker. Empty notes are always held. If not, they are compared again without the
   * `Report:` and `Location:` that buildRow() adds, and only then: the addition can carry its own.
   *
   * @param {string} existingNotes - Notes cell on the tracker row.
   * @param {string} incomingNotes - The addition's notes.
   * @returns {boolean}
   */
  function notesAlreadyHold(existingNotes, incomingNotes) {
    const incoming = cell(String(incomingNotes ?? '')).trim().replace(/\.+$/, '').trim();
    if (!incoming || ['—', '-', 'N/A'].includes(incoming)) return true;
    // indexOf, so the notes never become a pattern.
    const holds = (prev) => {
      for (let at = prev.indexOf(incoming); at !== -1; at = prev.indexOf(incoming, at + 1)) {
        const before = prev.slice(0, at);
        const startsClause = at === 0 || /[.;]\s+$/.test(before) || REEVAL_MARKER_END_RE.test(before);
        const rest = prev.slice(at + incoming.length);
        // set-status writes `Remote.; user note` after a note that ended in a period.
        if (startsClause && (/^\.*$/.test(rest) || /^\.*[.;]\s/.test(rest))) return true;
      }
      return false;
    };
    const asStored = String(existingNotes ?? '').trim();
    return holds(asStored) || holds(withoutReportLinks(asStored.replace(/;\s*Location:[^;]*/gi, '')).trim());
  }

  /**
   * Notes without the `Report: [N](…)` links buildRow() adds. A file name can hold parentheses, so
   * they are counted. A link that never closes stays, and the search goes on after it.
   *
   * @param {string} notes
   * @returns {string}
   */
  function withoutReportLinks(notes) {
    let kept = '';
    let rest = String(notes ?? '');
    for (;;) {
      const m = rest.match(/\s*Report:\s*\[\d+\]\(/i);
      if (!m) return kept + rest;
      let depth = 1;
      let i = m.index + m[0].length;
      for (; i < rest.length && depth > 0; i++) {
        if (rest[i] === '\\') i++;
        else if (rest[i] === '(') depth++;
        else if (rest[i] === ')') depth--;
      }
      if (depth > 0) {
        const opener = m.index + m[0].length;
        kept += rest.slice(0, opener);
        rest = rest.slice(opener);
        continue;
      }
      kept += rest.slice(0, m.index);
      rest = rest.slice(i);
    }
  }

  /**
   * The note for an aggregator URL that an update kept out of the URL column, or '' when the row has it.
   *
   * `/jobs/view/jr-data-analyst-at-acme-4001`, or the host `jobg8.com`, reads as a req number and
   * would stop later matches. The note then names the board alone, or no board.
   * Whole clauses are compared: `…/jobs/view/4001` is inside `…/jobs/view/40010`.
   *
   * @param {string} notes - The row's Notes cell, after mergeNotes() for this update.
   * @param {string} url - The aggregator URL the addition carried.
   * @returns {string}
   */
  function aggregatorSightingNote(notes, url) {
    const note = [`Also listed at ${url}`, `Also listed at ${new URL(url).hostname}`]
      .find((candidate) => !extractReqNumber(candidate)) ?? 'Also listed on an aggregator board';
    const recorded = String(notes ?? '').split(/[.;]\s+/).map((c) => c.replace(/\.+$/, '').trim())
      .some((c) => c === note || c.endsWith(`: ${note}`));
    return recorded ? '' : note;
  }

  /**
   * Whether a Score cell says "no score". parseScore() gives 0 for it, the same as for a real zero.
   *
   * @param {string} s - Raw score cell.
   * @returns {boolean}
   */
  function isUnscoreable(s) {
    return ['—', '-', 'N/A'].includes(String(s).replace(/\*\*/g, '').trim());
  }

  /**
   * The PDFs that are still on disk: a line in the index outlives its file, and every reader of this
   * map turns a hit into a ✅.
   *
   * @returns {Map<string,string>} Normalized report# → PDF path.
   */
  function loadPdfIndex() {
    if (!existsSync(PDF_INDEX_FILE)) return new Map();
    return livePdfIndex(
      parsePdfIndex(readFileSync(PDF_INDEX_FILE, 'utf-8')),
      DATA_ROOT,
      (message) => console.warn(`⚠️  ${message}`),
    );
  }

  // generate-pdf.mjs owns the rules for these rows. It is imported here only, because it loads Playwright.
  async function rekeyLivePdf(pdfIndex, oldReportNum, newReportNum) {
    const oldKey = normNum(oldReportNum);
    const newKey = normNum(newReportNum);
    if (!oldKey || !newKey || oldKey === newKey) return;
    if (!pdfIndex.has(oldKey) || pdfIndex.has(newKey)) return;
    const pdfPath = pdfIndex.get(oldKey);

    if (!DRY_RUN) {
      const { applyManifestRow } = await import('./generate-pdf.mjs');
      const moved = await withPipelineLock(PDF_INDEX_FILE, () => {
        if (!existsSync(PDF_INDEX_FILE)) return false;
        const contents = readFileSync(PDF_INDEX_FILE, 'utf-8');
        const currentPdf = parsePdfIndex(contents).get(newKey);
        // A render can add the new report's CV after the first read of the index.
        if (currentPdf && livePdfIndex(new Map([[newKey, currentPdf]]), DATA_ROOT).has(newKey)) {
          pdfIndex.set(newKey, currentPdf);
          return false;
        }
        const lines = contents.split(/\r?\n/);
        const row = lines
          .filter((line) => line.trim() && !line.startsWith('#'))
          .map((line) => line.split('\t'))
          .find((fields) => normNum(fields[0]) === oldKey && fields[1] === pdfPath);
        if (!row) return false;
        const kept = applyManifestRow(lines, {
          reportNum: newKey, pdf: row[1], html: row[2], format: row[3], date: row[4],
          kind: (row[5] ?? '').trim() === 'cover' ? 'cover' : 'cv',
        });
        const header = lines.filter((line) => line.startsWith('#'));
        writeFileAtomic(PDF_INDEX_FILE, `${[...header, ...kept].join('\n')}\n`);
        return true;
      });
      if (!moved) return;
    }

    pdfIndex.delete(oldKey);
    pdfIndex.set(newKey, pdfPath);
  }

  /**
   * Turn ❌ into ✅ in the rows whose report has a PDF by now.
   *
   * @param {Array<object>} existingApps - Parsed tracker rows.
   * @param {string[]} appLines - Mutable tracker file lines.
   * @param {Map<string,string>} pdfIndex - Normalized report# → PDF path.
   * @returns {number} Number of tracker rows updated.
   */
  function syncPdfFlags(existingApps, appLines, pdfIndex) {
    let changed = 0;
    if (pdfIndex.size === 0) return changed;

    for (const app of existingApps) {
      const reportNum = extractReportNum(app.report, app.notes);
      if (!reportNum || !pdfIndex.has(String(reportNum)) || app.pdf !== '❌') continue;

      const lineIdx = appLines.indexOf(app.raw);
      if (lineIdx < 0) continue;

      console.log(`${DRY_RUN ? '🔄 PDF sync (dry-run)' : '🔄 PDF sync'}: #${app.num} ${app.company} — report ${reportNum} now has a generated PDF`);
      if (!DRY_RUN) {
        const updatedLine = buildRow({ ...app, pdf: '✅' });
        appLines[lineIdx] = updatedLine;
        app.pdf = '✅';
        app.raw = updatedLine;
      }
      changed++;
    }

    return changed;
  }

  // Columns are found by the name in the header: the person can add or move one. Set once the table is read.
  let COLMAP = LEGACY_COLMAP;

  // How many cells the real header has, so a row also keeps the columns Callback does not know.
  // Null until the table is read.
  let HEADER_WIDTH = null;

  // A row in the shape of the header: each known field at its own place, '—' in the other columns.
  // set-status.mjs cannot read a row that is narrower than the header.
  function buildRow(o) {
    const width = HEADER_WIDTH ?? (Math.max(...Object.values(COLMAP)) + 2);
    // Without the two empty strings outside the outer pipes.
    const cells = new Array(Math.max(0, width - 2)).fill('—');
    // An existing row starts from its own cells, so what the person wrote in a column Callback does
    // not know stays.
    if (o.raw) {
      const prev = (trackerRowCells(o.raw, COLMAP) ?? splitTrackerCells(o.raw)).map(s => s.trim());
      for (let i = 0; i < cells.length; i++) {
        if (prev[i + 1] !== undefined) cells[i] = prev[i + 1];
      }
      // Cells past the last header column are the person's too.
      const wider = prev.slice(cells.length + 1);
      if (wider.at(-1) === '') wider.pop();
      cells.push(...wider);
    }
    const put = (key, value) => {
      const idx = COLMAP[key];
      if (idx == null) return false;
      const at = idx - 1; // shift past the pre-pipe empty cell
      if (at < 0 || at >= cells.length) return false;
      cells[at] = value;
      return true;
    };

    put('num', o.num);
    put('date', o.date);
    put('company', cell(o.company));
    put('via', cell(o.via) || '—');
    put('role', cell(o.role));
    const location = cell(o.location);
    const locationWritten = put('location', location || '—');
    put('score', o.score);
    put('status', o.status);
    put('pdf', o.pdf);
    // With the cell it replaces, so that the same posting keeps it.
    const prevUrlCell = COLMAP.url != null ? (cells[COLMAP.url - 1] ?? '') : '';
    put('url', formatUrlCell(o.url, prevUrlCell));

    // No Report column: the link goes into Notes, where extractReportNum reads it back.
    let notes = cell(o.notes);
    const prevReportCell = COLMAP.report != null ? (cells[COLMAP.report - 1] ?? '') : '';
    if (!put('report', o.report) && o.report && String(o.report).trim() !== '—') {
      const link = String(o.report).trim();
      if (markedNotesReportField(notes) !== link) {
        notes = notes ? `${notes.trimEnd()} Report: ${link}.` : `Report: ${link}.`;
      }
    }
    // A link now stands where a person wrote other words, so the words go to the note.
    for (const [key, words, isLink] of [
      ['report', prevReportCell, extractReportNum(prevReportCell) != null || extractTrackerReportLinks(prevReportCell).length > 0],
      ['url', prevUrlCell, /^\S*[.:]\S*$/.test(prevUrlCell) || extractCellUrl(prevUrlCell) !== prevUrlCell],
    ]) {
      if (isLink || !/[\p{L}\p{N}]/u.test(words) || PLACEHOLDER_CELL.test(words) || cells[COLMAP[key] - 1] === words) continue;
      notes = notes ? `${notes} / ${words}` : words;
    }
    // No Location column: the place goes into Notes, last and without a period, because its reader
    // takes everything up to the next `;`.
    if (!locationWritten && location && location !== '—' && !/\blocation:/i.test(notes)) {
      notes = notes ? `${notes.replace(/[\s;]*$/, '')}; Location: ${location}` : `Location: ${location}`;
    }
    put('notes', notes);

    return `| ${cells.join(' | ')} |`;
  }

  // The header this tracker has, with its Via or Location column: the stop below prints it for the
  // person to put back.
  function buildHeaderRows() {
    const labels = ['#', 'Date', 'Company'];
    if (COLMAP.via != null) labels.push('Via');
    labels.push('Role');
    if (COLMAP.location != null) labels.push('Location');
    labels.push('Score', 'Status', 'PDF', 'Report', 'Notes');
    return {
      header: `| ${labels.join(' | ')} |`,
      separator: `|${labels.map((l) => '-'.repeat(Math.max(3, l.length + 2))).join('|')}|`,
    };
  }

  /**
   * Read one row of applications.md. `raw` keeps the line as it is, to find and replace it later.
   *
   * @param {string} line - One line from applications.md.
   * @returns {object|null} Parsed tracker row, or null for non-data rows.
   */
  function parseAppLine(line) {
    // A row without its last cell is read too: not seen, its job would get a second row.
    const row = parseTrackerRow(line, COLMAP) ?? parseTrackerRow(`${line} |`, COLMAP);
    if (!row || row.num === 0) return null;
    return { via: '', location: '', ...row, raw: line };
  }

  // What a generator writes for a value it does not have. It counts as empty, never as content.
  const PLACEHOLDER_CELL = /^(n\/?a|tbd|none|null|-|—|–)$/i;

  /**
   * Split one row of an addition: at its tabs, or at its pipes for a pasted Markdown row.
   *
   * @param {string} line - One line of an addition file.
   * @returns {string[]} Trimmed cells.
   */
  function splitAdditionCells(line) {
    if (line.startsWith('|')) {
      const parts = line.split('|').map(s => s.trim());
      if (parts[0] === '') parts.shift();
      if (parts.length && parts[parts.length - 1] === '') parts.pop();
      return parts;
    }
    return line.split('\t').map(s => s.trim());
  }

  /**
   * A whole positive number, or null. parseInt would read `17oops` and `17.5` as 17. Leading zeros
   * are normal: reserve-report-num.mjs hands out `035`.
   *
   * @param {string} text - Raw cell contents.
   * @returns {number|null} The tracker number, or null when the cell is not one.
   */
  function parseTrackerNum(text) {
    const t = String(text ?? '').trim();
    if (!/^0*[1-9]\d*$/.test(t)) return null;
    const n = Number(t);
    return Number.isSafeInteger(n) ? n : null;
  }

  /**
   * Read a row of labels and its one data row. Without labels, `—` could be the score or the status.
   *
   * @param {string[]} lines - Non-empty lines of the addition file.
   * @param {string} filename - Source filename used in warning messages.
   * @returns {object|null} Parsed tracker addition, or null when malformed.
   */
  function parseHeadedAddition(lines, filename) {
    const { map, missing, duplicates, unknown } = resolveTsvColumns(splitAdditionCells(lines[0]));
    if (duplicates.length) {
      console.warn(`⚠️  Skipping ${filename}: header labels the same column twice (${[...new Set(duplicates)].join(', ')}) — refusing to guess which one carries the value`);
      return null;
    }
    if (missing.length) {
      console.warn(`⚠️  Skipping ${filename}: header is missing required column(s): ${missing.join(', ')}`);
      return null;
    }
    if (unknown.length) {
      // Not fatal, but said: it is usually a mistyped label.
      console.warn(`⚠️  ${filename}: ignoring unrecognized header column(s): ${unknown.join(', ')}`);
    }

    const dataLines = lines.slice(1);
    if (dataLines.length === 0) {
      console.warn(`⚠️  Skipping ${filename}: header row with no data row`);
      return null;
    }
    if (dataLines.length > 1) {
      // Refused: merging the first row would lose the other evaluations silently.
      console.warn(`⚠️  Skipping ${filename}: ${dataLines.length} data rows — one addition per file`);
      return null;
    }

    const parts = splitAdditionCells(dataLines[0]);
    // Only the required cells must be there: a writer often leaves out the last tab when the last
    // field is empty. A row shifted by a missing cell in the middle is caught by the score check below.
    const shortLabels = Object.entries(map).filter(([, i]) => i >= parts.length).map(([k]) => k);
    const missingRequiredCells = shortLabels.filter(k => TSV_REQUIRED_FIELDS.includes(k));
    if (missingRequiredCells.length) {
      console.warn(`⚠️  Skipping ${filename}: data row has ${parts.length} field(s), missing the required cell(s): ${missingRequiredCells.join(', ')}`);
      return null;
    }

    const at = (k) => (map[k] != null ? String(parts[map[k]] ?? '').trim() : '');
    const optional = (k) => {
      const v = at(k);
      return PLACEHOLDER_CELL.test(v) ? '' : v;
    };

    // A blank required cell is a mistake: "no data" has its own signs (`—`, `N/A`, `❌`).
    const blankRequiredCells = TSV_REQUIRED_FIELDS.filter(k => at(k) === '');
    if (blankRequiredCells.length) {
      console.warn(`⚠️  Skipping ${filename}: required cell(s) present but empty: ${blankRequiredCells.join(', ')} — use the documented sentinel (— / N/A) rather than a blank cell`);
      return null;
    }

    // A URL under another label while `url` has no cell: the optional cells are shifted, and the
    // address would be stored as notes, without a key for duplicates.
    if (map.url != null && shortLabels.includes('url')) {
      const misplacedUrl = Object.entries(map)
        .filter(([k, i]) => k !== 'url' && i < parts.length && /^https?:\/\/\S*$/i.test(String(parts[i] ?? '').trim()))
        .map(([k]) => k);
      if (misplacedUrl.length) {
        console.warn(`⚠️  Skipping ${filename}: a URL sits under "${misplacedUrl.join('", "')}" while the "url" cell is absent — the optional cells are shifted; write an empty cell for each optional value you omit`);
        return null;
      }
    }

    // The tracker stores scores without bold.
    const score = at('score').replace(/\*\*/g, '').trim();
    if (!looksLikeScoreCell(score)) {
      // The labels can be in another order than the values, which would swap score and status.
      console.warn(`⚠️  Skipping ${filename}: the column labelled "score" reads "${score}", which is not a score or a documented sentinel (X.X/5, N/A, —, -) — check the header labels match the value order`);
      return null;
    }

    const status = validateStatus(at('status'));
    if (status == null) return refuseUnknownStatus(filename, at('status'));

    return {
      num: parseTrackerNum(at('num')),
      date: at('date'),
      company: at('company'),
      role: at('role'),
      status,
      score,
      pdf: at('pdf'),
      report: at('report'),
      notes: optional('notes'),
      via: optional('via'),
      location: optional('location'),
      url: optional('url'),
    };
  }

  /**
   * Read one addition file. Without labels or a usable number it is refused, so that it cannot
   * damage applications.md.
   *
   * @param {string} content - Raw file content from batch/tracker-additions.
   * @param {string} filename - Source filename used in warning messages.
   * @returns {object|null} Parsed tracker addition, or null when malformed.
   */
  function parseTsvContent(content, filename) {
    // Not trimmed as a whole: the tab at the end is the last cell, left empty.
    const rawLines = String(content ?? '').split(/\r?\n/).filter(l => l.trim() !== '');
    if (rawLines.length === 0) {
      console.warn(`⚠️  Skipping ${filename}: the file is empty`);
      return null;
    }

    if (!looksLikeTsvHeaderRow(splitAdditionCells(rawLines[0]))) {
      // The optional columns are named too: a cell without a label is dropped while the file is archived.
      console.warn(`⚠️  Skipping ${filename}: headerless tracker-addition refused — a file without column labels cannot say which cell is the score and which is the status. Add a header row with one matching label for every populated field — num, date, company, role, status, score, pdf, report, notes, plus via, location or url when the row carries them — in the same order as the data cells, so every field resolves by name`);
      return null;
    }

    const addition = parseHeadedAddition(rawLines, filename);
    if (!addition) return null;
    // Not isNaN: the number can be null, and isNaN(null) is false.
    if (!Number.isSafeInteger(addition.num) || addition.num <= 0) {
      console.warn(`⚠️  Skipping ${filename}: invalid entry number`);
      return null;
    }
    return addition;
  }

  let trackerLock;
  try {
    trackerLock = await acquireTrackerLock(TRACKER_LOCK_DIR, {
      timeoutMs: options.lock?.timeoutMs || 60_000,
      retryMs: options.lock?.retryMs || 75,
      staleMs: options.lock?.staleMs || 10 * 60_000,
      tracker: APPS_FILE,
    });
    if (trackerLock.waitMs > 0 || trackerLock.staleRecovered) {
      console.log(`🔒 Tracker merge lock acquired (wait_ms=${trackerLock.waitMs} | attempts=${trackerLock.attempts} | stale_recovered=${trackerLock.staleRecovered})`);
    }
  } catch (err) {
    console.error(`❌ ${err.message}`);
    return 1;
  }
  // Released on every way out, a throw included. A second release() does nothing.
  try {
    return await mergeUnderLock();
  } finally {
    trackerLock.release();
  }

  /**
   * The first merge creates the tracker. Returns its content (written unless --dry-run), or null
   * when nothing is pending.
   */
  function createMissingTracker() {
    const pending = existsSync(ADDITIONS_DIR)
      ? readdirSync(ADDITIONS_DIR).filter(f => f.endsWith('.tsv')).length
      : 0;
    if (pending === 0) {
      console.log('No applications.md found and no pending additions. Nothing to merge.');
      return null;
    }
    const content = NEW_TRACKER_CONTENT;
    if (DRY_RUN) {
      console.log(`🔎 Dry-run: no tracker yet; would create ${APPS_FILE} for ${pending} pending addition(s).`);
      return content;
    }
    mkdirSync(dirname(APPS_FILE), { recursive: true });
    writeFileAtomic(APPS_FILE, content);
    console.log(`🆕 Created ${APPS_FILE} (no tracker existed; ${pending} pending addition(s)).`);
    return content;
  }

  async function mergeUnderLock() {
    // A missing tracker with pending additions is created: ending with 0 and nothing merged would
    // read as success in the app.
    const appContent = existsSync(APPS_FILE)
      ? readFileSync(APPS_FILE, 'utf-8')
      : createMissingTracker();
    if (appContent === null) return 0;
    // Test hook: a second merge starts while this one holds the lock.
    if (MERGE_READY_IPC && typeof process.send === 'function') {
      process.send({ type: 'merge-tracker-ready' });
    }
    if (MERGE_HOLD_MS > 0) {
      await sleep(MERGE_HOLD_MS);
    }

    // Order the rows by `#` on every write, and return how many moved. Rows without a number (`N/A`,
    // `—`, or broken) go to the end in their old order, never dropped. Only the rows right under the
    // separator are touched: text or another table further down stays.
    function sortTrackerRowsInPlace(lines) {
      const start = mergeInsertIndex(lines);
      if (start < 0) return 0;
      let end = start;
      while (end < lines.length && lines[end].startsWith('|')) end++;
      const block = lines.slice(start, end);
      if (block.length < 2) return 0;
      // parseInt, as in parseAppLine and usedNumbers: `12draft` is #12 to them, so it belongs at 12 here.
      const numOf = (line) => {
        const n = parseInt(splitTrackerCells(line)[COLMAP.num], 10);
        return Number.isNaN(n) ? null : n;
      };
      const decorated = block.map((line, i) => ({ line, i, num: numOf(line) }));
      decorated.sort((a, b) => {
        // Rows without a number go last. A tie keeps the old order.
        if (a.num === null || b.num === null) {
          if (a.num === b.num) return a.i - b.i;
          return a.num === null ? 1 : -1;
        }
        return a.num === b.num ? a.i - b.i : a.num - b.num;
      });
      const sorted = decorated.map(d => d.line);
      let moved = 0;
      for (let i = 0; i < sorted.length; i++) if (sorted[i] !== block[i]) moved++;
      lines.splice(start, block.length, ...sorted);
      return moved;
    }

    const appLines = canonicalizeLegacyTrackerRows(appContent.split('\n'));
    COLMAP = detectColumns(appLines) || LEGACY_COLMAP;
    HEADER_WIDTH = (() => {
      for (const line of appLines) {
        if (!line.startsWith('|') || !isHeaderRow(line)) continue;
        // A header without its last pipe counts as if it had one: one cell too few would lose the
        // notes of every row that is written.
        const width = splitTrackerCells(line).length;
        return line.trimEnd().endsWith('|') ? width : width + 1;
      }
      return null;
    })();
    if (COLMAP.location != null) console.log('🧭 Detected Location column.');
    if (COLMAP.via != null) console.log('🧭 Detected Via column.');
    if (COLMAP.url != null) console.log('🧭 Detected URL column (deterministic dedup active).');
    if (HEADER_WIDTH != null && HEADER_WIDTH - 2 > Object.keys(COLMAP).length) {
      console.log(
        `🧭 Header has ${HEADER_WIDTH - 2} columns; ${HEADER_WIDTH - 2 - Object.keys(COLMAP).length} ` +
        'not mapped to a Callback field — those cells are written as "—".',
      );
    }
    const existingApps = [];
    let maxNum = 0;

    for (const line of appLines) {
      // parseAppLine alone decides what a row is. A test on the text (such as `---`) would skip real
      // rows, and their re-evaluations would be added as second rows.
      if (!line.startsWith('|')) continue;
      const app = parseAppLine(line);
      if (app) {
        existingApps.push(app);
        if (app.num > maxNum) maxNum = app.num;
      }
    }

    // Every number that is taken, also by a row too broken to parse and by a removed row whose
    // history is still in the ledgers. None of them is handed out again.
    const usedNumbers = occupiedTrackerNumbersFromLedgers(APPS_FILE, { rootDir: DATA_ROOT });
    const MAX_COL_IDX = Math.max(...Object.values(COLMAP));
    for (const line of appLines) {
      if (!line.startsWith('|')) continue;
      const parts = splitTrackerCells(line);
      if (parts.length <= MAX_COL_IDX) continue;
      const n = parseInt(parts[COLMAP.num]);
      if (!isNaN(n) && n !== 0) {
        usedNumbers.add(n);
        if (n > maxNum) maxNum = n;
      }
    }

    console.log(`📊 Existing: ${existingApps.length} entries, max #${maxNum}`);
    let added = 0;
    let updated = 0;
    let skipped = 0;
    let missingReports = 0;
    let unwrittenNotes = 0;
    // An evaluation is more than its note, so without a Notes column the merge goes ahead and says
    // what it left out.
    const warnNoteUnwritten = (file, addition, notes) => {
      const text = String(notes ?? '').trim();
      if (COLMAP.notes != null || !text) return;
      console.warn(`⚠️  ${file}: ${addition.company} — ${addition.role}: this tracker has no Notes column, so its note was not written: ${text}`);
      unwrittenNotes++;
    };
    const pdfIndex = loadPdfIndex();
    const pdfSynced = syncPdfFlags(existingApps, appLines, pdfIndex);
    updated += pdfSynced;

    if (!existsSync(ADDITIONS_DIR)) {
      console.log('No tracker-additions directory found.');
      // Nothing to merge, but a table that is out of order is still put right.
      const moved = DRY_RUN ? 0 : sortTrackerRowsInPlace(appLines);
      if (moved > 0) console.log(`🔢 Sorted tracker by # ascending (${moved} row(s) repositioned).`);
      if ((pdfSynced > 0 || moved > 0) && !DRY_RUN) writeTrackerReplacing(APPS_FILE, appLines.join('\n'));
      if (DRY_RUN) console.log('(dry-run — no changes written)');
      trackerLock.release();
      return 0;
    }

    const tsvFiles = readdirSync(ADDITIONS_DIR).filter(f => f.endsWith('.tsv'));
    if (tsvFiles.length === 0) {
      console.log('✅ No pending additions to merge.');
      const moved = DRY_RUN ? 0 : sortTrackerRowsInPlace(appLines);
      if (moved > 0) console.log(`🔢 Sorted tracker by # ascending (${moved} row(s) repositioned).`);
      if ((pdfSynced > 0 || moved > 0) && !DRY_RUN) writeTrackerReplacing(APPS_FILE, appLines.join('\n'));
      if (DRY_RUN) console.log('(dry-run — no changes written)');
      trackerLock.release();
      return 0;
    }

    // By number, so that every run takes them in the same order.
    tsvFiles.sort((a, b) => {
      const numA = parseInt(/^(\d+)/.exec(a)?.[1] ?? '', 10) || 0;
      const numB = parseInt(/^(\d+)/.exec(b)?.[1] ?? '', 10) || 0;
      return numA - numB;
    });

    console.log(`📥 Found ${tsvFiles.length} pending additions`);

    let warnedNoUrlCol = false;
    const newLines = [];
    // Additions that could not be applied. They stay out of merged/, so another run takes them, and
    // this run does not end as a success.
    const failedAdditions = [];
    // Additions refused with a warning. They stay as well, for the person to fix, but do not fail the run.
    const refusedAdditions = [];
    // What each addition said when it was read, checked again as it is archived.
    const readContents = new Map();

    /**
     * Replace a row's line wherever it is now: a row added in this run still waits in `newLines`.
     *
     * @param {string} oldLine - The row line as it currently stands.
     * @param {string} updatedLine - Replacement row line.
     * @returns {boolean} True when the line was found and replaced.
     */
    function replaceTrackerLine(oldLine, updatedLine) {
      const idx = appLines.indexOf(oldLine);
      if (idx >= 0) {
        appLines[idx] = updatedLine;
        return true;
      }
      const pendingIdx = newLines.indexOf(oldLine);
      if (pendingIdx >= 0) {
        newLines[pendingIdx] = updatedLine;
        return true;
      }
      return false;
    }

    for (const file of tsvFiles) {
      // Not trimmed: parseTsvContent needs the tab at the end.
      const content = readFileSync(join(ADDITIONS_DIR, file), 'utf-8');
      readContents.set(file, content);
      const addition = parseTsvContent(content, file);
      if (!addition) { skipped++; refusedAdditions.push(file); continue; }

      // Without a Via column the agency is dropped, with a warning. Left set, it would differ from
      // every row and add a second `?` row for the same agency.
      if (addition.via && COLMAP.via == null) {
        console.warn(`⚠️  ${file}: carries via=${addition.via} but the tracker has no Via column — value dropped. Add a \`Via\` header column to keep it.`);
        addition.via = '';
      }

      // Said once a run: without a URL column, most duplicates are found by title only.
      if (addition.url && COLMAP.url == null && !warnedNoUrlCol) {
        console.warn('⚠️  Additions carry a URL but this tracker has no URL column — URL dedup is INACTIVE (fuzzy fallback). Add a `URL` header column to enable it.');
        warnedNoUrlCol = true;
      }

      addition.report = normalizeReportLink(addition.report);

      // Before the search for duplicates, which needs this key.
      addition.url = postingUrl(addition);

      // Duplicates, in this order: the same posting URL, the same report file, report number and
      // company, entry number and title, company and title.
      const reportNum = extractReportNum(addition.report, addition.notes);

      // A dead report link gives a warning, but the row still goes in: it is the person's record.
      // resolveReportPath() will not do here: it drops a leading `../` and accepts a link that leads nowhere.
      const deadLink = findDeadReportLink(addition.report, TRACKER_LINK_DIRS, DATA_ROOT);
      if (deadLink !== null) {
        const linked = deadLink.trim();
        console.warn(`⚠️  ${file}: ${addition.company} — ${addition.role}: report link "${linked}" does not resolve to a file (checked from ${[...TRACKER_LINK_DIRS, DATA_ROOT].join(', ')}) — the row is not rewritten`);
        missingReports++;
      }

      const incomingReportTargets = new Set(extractTrackerReportLinks(addition.report, addition.notes).map(link => link.target));
      // This loads the job board readers, so only when a declared employer posting needs them.
      if (!resolvePostingApi && (declaredEmployerUrl(addition) || existingApps.some(app =>
        (companiesMatch(app.company, addition.company)
          || companiesMatchIgnoringCorporateForm(app.company, addition.company)
          || extractTrackerReportLinks(app.report, app.notes).some(link => incomingReportTargets.has(link.target))) && declaredEmployerUrl(app)))) {
        await loadAtsIdentityParsers();
      }

      // One report number for two employer postings. PDFs are filed by that number, so a second row
      // would be wrong too: reports and addition stay as they are.
      const conflictingReportTarget = [...incomingReportTargets].find(target => existingApps.some(app =>
        extractTrackerReportLinks(app.report, app.notes).some(link => link.target === target)
        && declaredEmployerConflict(app, addition)));
      if (conflictingReportTarget !== undefined) {
        console.error(`❌ ${file}: report #${conflictingReportTarget} names conflicting employer postings; nothing merged for this addition. Keep the reports and correct the report-number collision before re-running.`);
        failedAdditions.push(file);
        continue;
      }

      let duplicate = null;
      // The addition is provably the row's own evaluation, so its title may replace the row's. Entry
      // number and title are guesses: a wrong one that also rewrote the title would hide the mistake.
      let reportNumMatched = false;

      // The same posting URL decides alone. The row's URL can come from its report: with the cell
      // only, the search by title would add a second row for this posting.
      //
      // A URL that lost its fragment, or is an index page, can stand for two postings. There the
      // title must agree too, or an Applied row is pointed at another job.
      const addUrl = normalizeUrl(addition.url);
      const addKeyLossy = isLossyPostingKey(addition.url);
      let dupReason = null;
      if (addUrl) {
        for (const app of existingApps) {
          const appPostingUrl = postingUrl(app);
          if (normalizeUrl(appPostingUrl) !== addUrl) continue;
          if ((addKeyLossy || isLossyPostingKey(appPostingUrl)) && !roleFuzzyMatch(addition.role, app.role)) continue;
          // Exact URL matches can cross company labels and report numbers.
          if (!resolvePostingApi && declaredEmployerUrl(app)) await loadAtsIdentityParsers();
          if (declaredEmployerConflict(app, addition)) continue;
          duplicate = app;
          dupReason = 'url';
          break;
        }
      }

      // Only two URLs that are both there and differ prove two postings. A missing one proves
      // nothing: taken as different, every re-evaluation without a URL would add a second row.
      // An aggregator lists again what the employer lists elsewhere, so its URL proves nothing
      // either, except two different ids on the same board. Nor does a language parameter on one side.
      const urlDiffers = (cand) => {
        if (!addUrl) return false;
        const candPostingUrl = postingUrl(cand);
        if (!normalizeUrl(candPostingUrl)) return false;   // unknown → not evidence
        if (isAggregatorUrl(candPostingUrl) || isAggregatorUrl(addition.url)) {
          const candId = aggregatorPostingId(candPostingUrl);
          const addId = aggregatorPostingId(addition.url);
          return Boolean(candId && addId && candId.domain === addId.domain && candId.id !== addId.id);
        }
        return postingUrlRelation(candPostingUrl, addition.url) === 'distinct';
      };

      // Entry number and title are guesses, so more stops them. An addition without a URL does not
      // claim a row whose posting is known. A language parameter on one side stops them as well: a
      // row skipped for its German text must not swallow the English version.
      const additionReqNum = extractReqNumber(addition.notes);
      const urlBlocksHeuristic = (cand) => {
        if (declaredEmployerConflict(cand, addition)) return true;
        if (urlDiffers(cand)) return true;
        const candPostingUrl = postingUrl(cand);
        // A skipped or discarded row with no URL, req number or report could be any opening. Its
        // number or title does not make it this one.
        if ((addUrl || additionReqNum) && !normalizeUrl(candPostingUrl)
          && !extractReqNumber(cand.notes)
          && extractReportNum(cand.report, cand.notes) === null
          && !resolveReportTarget(cand.report)) {
          const state = resolveCanonicalStateId(cand.status, _canonicalStates);
          if (state === 'skip' || state === 'discarded') return true;
        }
        if (!isAggregatorUrl(candPostingUrl) && !isAggregatorUrl(addition.url)
          && postingUrlRelation(candPostingUrl, addition.url) === 'one-sided-language') return true;
        return Boolean(normalizeUrl(candPostingUrl)) && !addUrl;
      };

      // Two different req numbers prove two postings. A missing one says nothing here.
      const reqNumDiffers = (cand) => {
        const appReqNum = extractReqNumber(cand.notes);
        return Boolean(additionReqNum && appReqNum && additionReqNum !== appReqNum);
      };

      // A pasted job description has no URL. Its `JD: local:jds/…` note tells postings apart instead.
      const additionJdRef = jdReferenceNote(addition.notes);
      const jdRefDiffers = (cand) => {
        const appJdRef = jdReferenceNote(cand.notes);
        return Boolean(additionJdRef && appJdRef && additionJdRef !== appJdRef);
      };

      // The same report file is the same evaluation, however the company is spelled: a report is
      // written once, for one posting. So the company need not match here.
      if (!duplicate) {
        const addPath = resolveReportPath(addition.report);
        if (addPath) {
          // By path only: addPath is known to be a file, and looking at the disk for every row
          // would hold the lock longer.
          duplicate = existingApps.find(app => resolveReportTarget(app.report) === addPath && !urlDiffers(app));
          if (duplicate) { dupReason = 'report-file'; reportNumMatched = true; }
        }
      }

      if (!duplicate && reportNum) {
        // The company must match too: report numbers and row numbers drift apart, and a bare number
        // would overwrite the row of another company.
        duplicate = existingApps.find(app => {
          const existingReportNum = extractReportNum(app.report, app.notes);
          // Only a conflict stops this match, never a missing URL.
          return existingReportNum === reportNum && companiesMatch(app.company, addition.company)
            && !urlDiffers(app) && !declaredEmployerConflict(app, addition);
        });
        if (duplicate) reportNumMatched = true;
      }

      // Whether this match would point a submitted row at a posting that its URL does not show to
      // be the same one.
      const wouldRetargetSubmittedRow = (row) => {
        if (dupReason === 'url' || dupReason === 'report-file' || reportNumMatched) return false;
        if (!addUrl) return false;
        const rowUrl = postingUrl(row);
        // No URL on the row to compare: the title decides.
        if (!normalizeUrl(rowUrl)) return false;
        if (normalizeUrl(rowUrl) === addUrl) return false;
        if (isAggregatorUrl(rowUrl) && isAggregatorUrl(addition.url)) {
          const rowId = aggregatorPostingId(rowUrl);
          const addId = aggregatorPostingId(addition.url);
          if (rowId && addId && rowId.domain === addId.domain && rowId.id === addId.id) return false;
        }
        if (normalizeUrl(rowUrl) && !isAggregatorUrl(rowUrl) && isAggregatorUrl(addition.url)) return false;
        if (!isAggregatorUrl(rowUrl) && !isAggregatorUrl(addition.url)
            && postingUrlRelation(rowUrl, addition.url) === 'same') return false;
        return true;
      };

      // Two URLs on two boards, at least one an aggregator: only the title is left as evidence. Two
      // on one aggregator do not count: Dice, for one, writes a posting with and without `src`.
      const crossBoardUnknown = (cand) => {
        const candPostingUrl = postingUrl(cand);
        const candUrl = normalizeUrl(candPostingUrl);
        if (!addUrl || !candUrl || candUrl === addUrl) return false;
        const candBoard = aggregatorDomain(candPostingUrl);
        const addBoard = aggregatorDomain(addition.url);
        if (!candBoard && !addBoard) return false;
        return candBoard !== addBoard;
      };

      // The first submitted row this posting must not take over. The search goes on past it, and the
      // warning comes once, only when nothing else matches.
      let protectedSubmitted = null;
      const skipProtectedSubmitted = (app) => {
        if (!(submittedStatus(app.status) && wouldRetargetSubmittedRow(app))) return false;
        if (!protectedSubmitted) protectedSubmitted = app;
        return true;
      };

      // The test by company and title. The search by entry number uses it too.
      const fuzzyTierMatch = (app, widenToCorporateForm) => {
        // "Acme Technologies" for "Acme" counts in the second pass by title only: with an entry number
        // that drifted, it could write to the row of another employer.
        if (!companiesMatch(app.company, addition.company)
            && !(widenToCorporateForm && companiesMatchIgnoringCorporateForm(app.company, addition.company))) return false;
        if (!roleFuzzyMatch(addition.role, app.role)) return false;
        // With no link, req number or pasted post on both sides, the title is the only evidence, so only equal
        // titles are one job: "Senior" on one side alone can be a second opening.
        const comparable = (addUrl && normalizeUrl(postingUrl(app)))
          || (additionReqNum && extractReqNumber(app.notes) === additionReqNum)
          || (additionJdRef && jdReferenceNote(app.notes) === additionJdRef);
        if (!comparable && titleKey(addition.role) !== titleKey(app.role)) return false;
        if (urlBlocksHeuristic(app)) return false;
        // Across two boards the title is the only evidence, so "Senior" on one side alone keeps them
        // apart. A second row is the safer mistake.
        if (crossBoardUnknown(app) && !senioritiesAgree(addition.role, app.role)) return false;
        // `?` is an employer that nobody named, so the company proves nothing, and one role through
        // two agencies is two submissions. With a Via column both agencies must be there and equal:
        // two empty ones would merge unrelated rows, and a second row is easier to mend.
        if (COLMAP.via != null
            && (String(addition.company).trim() === '?' || String(app.company).trim() === '?')) {
          const additionVia = normalizeVia(addition.via || '');
          const appVia = normalizeVia(app.via || '');
          if (!additionVia || !appVia || additionVia !== appVia) return false;
        }
        // Without a Via column there is no more than this to compare.
        if (COLMAP.via == null
            && (String(addition.company).trim() === '?' || String(app.company).trim() === '?')
            && normalizeVia(addition.via || '') !== normalizeVia(app.via || '')) return false;
        // An unnamed employer is no evidence, so two addresses that differ are two jobs. A pasted post has
        // its file as its address.
        if ((String(addition.company).trim() === '?' || String(app.company).trim() === '?')
            && !isUnsetUrlCell(addition.url) && !isUnsetUrlCell(app.url)
            && (addUrl || addition.url.trim()) !== (normalizeUrl(postingUrl(app)) || app.url.trim())) return false;
        // A req number the row does not have can be another opening, so the addition stays apart. The
        // other way round is a normal re-evaluation, which seldom repeats the number, and merges.
        const appReqNum = extractReqNumber(app.notes);
        if (reqNumDiffers(app)) return false;
        if (jdRefDiffers(app)) return false;
        if (additionReqNum && !appReqNum) return false;
        return true;
      };

      if (!duplicate) {
        // The same entry number, and the whole test by title too. Numbers drift and are handed out
        // again, so a number alone would overwrite the row of another posting: it only picks one of
        // the rows that pass.
        duplicate = existingApps.find(app =>
          app.num === addition.num && fuzzyTierMatch(app, false) && !skipProtectedSubmitted(app)
        );
      }

      if (!duplicate) {
        // The exact company first: in one pass, an "Acme Technologies" row further up would take an
        // addition for "Acme" from the row of that name.
        const fuzzyCandidate = (app, widenToCorporateForm) => {
          if (!fuzzyTierMatch(app, widenToCorporateForm)) return false;
          return !skipProtectedSubmitted(app);
        };
        duplicate = existingApps.find(app => fuzzyCandidate(app, false))
          || existingApps.find(app => fuzzyCandidate(app, true));
      }

      if (!duplicate && protectedSubmitted) {
        console.warn(
          `⚠️  ${file}: #${protectedSubmitted.num} is ${protectedSubmitted.status} and this posting is not the same URL. Left that row unchanged and added a new one.`,
        );
      }

      // A last check: a submitted row that was matched after all is let go.
      if (duplicate && submittedStatus(duplicate.status) && wouldRetargetSubmittedRow(duplicate)) {
        console.warn(
          `⚠️  ${file}: #${duplicate.num} is ${duplicate.status} and this posting is not the same URL. Left that row unchanged and added a new one.`,
        );
        duplicate = null;
      }

      const unclear = duplicate && unclearRow(duplicate, _canonicalStates, APPS_FILE);
      if (unclear) {
        console.warn(`⚠️  Skipping ${file}: ${unclear}`);
        skipped++;
        refusedAdditions.push(file);
        continue;
      }

      if (duplicate) {
        // No score (N/A, —, -) reads as 0 and would replace a real score. A page that could not be
        // read is not a low score, so the row stays. A row without a score has nothing to lose.
        if (isUnscoreable(addition.score) && !isUnscoreable(duplicate.score)) {
          console.log(
            `⏭️  Skipping ${file}: re-eval of #${duplicate.num} ${addition.company} — `
            + `${addition.role} produced no score (${String(addition.score).trim()}); `
            + `keeping ${duplicate.score}`,
          );
          skipped++;
          continue;
        }
        const newScore = parseScore(addition.score);
        const oldScore = parseScore(duplicate.score);
        const oldReportNum = extractReportNum(duplicate.report, duplicate.notes);

        // The same addition a second time, after a run that stopped between the tracker and moving
        // the files. It is no re-evaluation, so Notes get no marker. The rest is written again, so a
        // corrected URL, title or place still lands.
        const replay = reportNum != null && reportNum === oldReportNum
          && String(addition.date).trim() === String(duplicate.date).trim()
          && newScore === oldScore
          && notesAlreadyHold(duplicate.notes, addition.notes);

        // The row has a newer evaluation. Files merge by name, not by date, so a late one must not put
        // an older score back. The same day has no order, so that one is written.
        //
        // What identifies the posting still goes in when the row lacks it (URL, `JD:` note, req
        // number), so that a later opening with the same title is not taken for this row.
        const additionDay = String(addition.date).trim();
        const rowDay = String(duplicate.date).trim();
        if (oldReportNum != null
            && !isUnscoreable(duplicate.score)
            && ISO_DAY_RE.test(additionDay) && ISO_DAY_RE.test(rowDay) && additionDay < rowDay) {
          const recorded = reportNum != null
            && [...String(duplicate.notes ?? '').matchAll(/Superseded report \[(\d+)\]/gi)]
              .some((m) => parseInt(m[1], 10) === reportNum);
          console.log(
            `⏭️  ${file}: #${duplicate.num} holds a newer evaluation (report ${oldReportNum}, ${rowDay}) `
            + `than this one (${reportNum != null ? `report ${reportNum}, ` : ''}${additionDay}); kept the row's evaluation`,
          );
          const recordsReport = reportNum != null && reportNum !== oldReportNum;
          const provenMatch = reportNumMatched || dupReason === 'url';
          // Without a report link, and matched by a guess, this file can be the only record of another
          // opening. It stays for the person to decide.
          if (reportNum == null && !provenMatch) {
            console.warn(
              `⚠️  ${file}: left in place for review. It is older than #${duplicate.num}'s evaluation, has no `
              + 'report link, and did not match by URL, so it may be a different opening. Delete it if it is '
              + `#${duplicate.num}'s posting; otherwise add its URL or report link and run merge-tracker again`,
            );
            skipped++;
            refusedAdditions.push(file);
            continue;
          }
          // cell() turns a `|` in a URL into ` / `. A key that changes on the way in is worse than the
          // one the row has.
          const urlRoundTrips = Boolean(normalizeUrl(addition.url))
            && normalizeUrl(extractCellUrl(formatUrlCell(addition.url))) === normalizeUrl(addition.url);
          const fillUrl = COLMAP.url != null && provenMatch
            && (isUnsetUrlCell(duplicate.url) || isAggregatorUrl(duplicate.url))
            && urlRoundTrips && !isAggregatorUrl(addition.url);
          // A file name such as `acme-job-1234.md` reads as a req number, so both sides are read
          // without file names.
          const withoutFileNames = (text) => withoutReportLinks(String(text ?? '').replace(/JD:\s*local:jds\/[^\s;|]+/g, ''));
          let reqClause = '';
          let jdClause = '';
          if (provenMatch) {
            const req = withoutFileNames(addition.notes).match(REQ_NUMBER_RE);
            if (req && !extractReqNumber(withoutFileNames(duplicate.notes))) reqClause = req[0].trim();
            const jdRef = jdReferenceNote(addition.notes);
            if (jdRef && !jdReferenceNote(duplicate.notes)) jdClause = `JD: ${jdRef}`;
          }
          const keepsIdentity = Boolean(reqClause || jdClause);
          if (fillUrl) {
            console.log(`   ↳ ${isUnsetUrlCell(duplicate.url) ? 'filled' : 'replaced'} #${duplicate.num}'s `
              + `${isUnsetUrlCell(duplicate.url) ? 'empty' : 'aggregator'} URL cell with ${addition.url}`);
          } else if (normalizeUrl(addition.url)
              && normalizeUrl(addition.url) !== normalizeUrl(postingUrl(duplicate))) {
            console.warn(
              `⚠️  ${file}: its URL ${addition.url} was not applied to #${duplicate.num}, `
              + `which keeps ${normalizeUrl(postingUrl(duplicate)) ? postingUrl(duplicate) : 'no URL'}`,
            );
          }
          if (!recordsReport && !notesAlreadyHold(duplicate.notes, addition.notes)) {
            console.warn(
              `⚠️  ${file}: its notes${keepsIdentity ? ', other than what identifies the posting,' : ''} `
              + `were not written to #${duplicate.num} (an older evaluation `
              + `${reportNum == null ? 'with no report link' : 'of the report already on the row'}); `
              + 'add them with set-status --note if they still apply',
            );
          }
          // Only a match by URL, with another report file, proves that this report is the posting's
          // history. The same file can carry two numbers.
          const additionTarget = resolveReportTarget(reportFieldForMetadata(addition));
          const sameReportFile = Boolean(additionTarget)
            && additionTarget === resolveReportTarget(reportFieldForMetadata(duplicate));
          const writeNote = recordsReport && !recorded && dupReason === 'url' && !sameReportFile;
          if (recordsReport && !recorded && !provenMatch) {
            console.warn(
              `⚠️  ${file}: report ${reportNum} was not linked to #${duplicate.num}: the match is not by its URL `
              + 'or report, so it may be a different posting '
              + '(the TSV is kept in merged/)',
            );
          }
          if (writeNote || fillUrl || keepsIdentity) {
            // After a Location label with `; `, as in mergeNotes().
            const appendClause = (notes, clause) => {
              const prevNotes = String(notes ?? '').trim();
              const base = ['—', '-', 'N/A'].includes(prevNotes) ? '' : prevNotes.replace(/\s*\.\s*$/, '');
              return !base ? clause
                : (/\blocation:[^;]*$/i.test(prevNotes) ? `${prevNotes}; ${clause}` : `${base}. ${clause}`);
            };
            let notes = duplicate.notes;
            if (reqClause) {
              // It goes first when a file name before it would be read as the number.
              const appended = appendClause(notes, reqClause);
              notes = extractReqNumber(appended) === extractReqNumber(reqClause)
                ? appended : `${reqClause}. ${String(notes ?? '').trim()}`;
            }
            if (jdClause) notes = appendClause(notes, jdClause);
            if (writeNote) {
              notes = appendClause(notes, `Superseded report [${reportNum}] (older evaluation, ${additionDay}, ${newScore}/5)`);
            }
            if (writeNote || keepsIdentity) warnNoteUnwritten(file, addition, notes);
            const keptLine = buildRow({ ...duplicate, notes, ...(fillUrl ? { url: addition.url } : {}) });
            if (replaceTrackerLine(duplicate.raw, keptLine)) {
              const refreshed = parseAppLine(keptLine);
              if (refreshed) Object.assign(duplicate, refreshed);
              else duplicate.raw = keptLine;
            } else {
              console.error(
                `❌ ${file}: could not locate tracker row #${duplicate.num} `
                + `(${duplicate.company} — ${duplicate.role}) to record `
                + `${writeNote ? `report ${reportNum}` : 'what identifies its posting'}; this addition was NOT merged.`,
              );
              failedAdditions.push(file);
              continue;
            }
          }
          skipped++;
          continue;
        }

        // A lower score is written too: it is newer, and often the news that matters. The match can be
        // wrong, so Notes then name the report that was replaced.
        const downgrade = newScore < oldScore;
        const supersededNote = downgrade && oldReportNum && oldReportNum !== reportNum
          ? `Superseded report [${oldReportNum}] (was ${oldScore}/5)`
          : '';

        if (replay) {
          console.log(
            `🔄 Update: #${duplicate.num} ${addition.company} — ${addition.role}: already holds this evaluation `
            + `(report ${reportNum}, ${String(addition.date).trim()}); no re-evaluation recorded`,
          );
        } else {
          console.log(
            `${downgrade ? '🔽' : '🔄'} Update: #${duplicate.num} ${addition.company} — ${addition.role} (${oldScore}→${newScore})`
            + (downgrade ? ' — DOWNGRADE, re-eval scored lower' : ''),
          );
        }
        // The ✅ belongs to the report, so another report does not inherit it. A live PDF is filed under
        // the new number first; without one the flag turns ❌. No report before counts as changed.
        const reportChanged = String(reportNum ?? '') !== String(oldReportNum ?? '');
        if (reportChanged) await rekeyLivePdf(pdfIndex, oldReportNum, reportNum);
        const pdf = reportNum && pdfIndex.has(String(reportNum))
          ? '✅'
          : (reportChanged ? '❌' : duplicate.pdf);
        // The new URL wins, except an aggregator's over the employer's own: that is a weaker key, so it
        // goes into Notes. The row's URL can come from the report this update replaces, so it is then
        // written into the cell.
        const rowUrl = postingUrl(duplicate);
        const keepRowUrl = COLMAP.url != null
          && Boolean(normalizeUrl(rowUrl)) && !isAggregatorUrl(rowUrl)
          && isAggregatorUrl(addition.url);
        if (keepRowUrl) {
          console.log(`   ↳ kept employer URL ${rowUrl}; aggregator URL ${addition.url} not used as the key`);
        }
        const mergedNotes = replay
          ? String(duplicate.notes ?? '')
          : mergeNotes(duplicate.notes, addition, oldScore, newScore, supersededNote);
        // The merged Notes are checked: the addition can name the listing itself.
        const sightingNote = keepRowUrl ? aggregatorSightingNote(mergedNotes, addition.url) : '';
        // After a Location label with `; `, as in mergeNotes().
        const updatedNotes = !sightingNote ? mergedNotes
          : /\blocation:[^;]*$/i.test(mergedNotes) ? `${mergedNotes}; ${sightingNote}`
            : `${mergedNotes.replace(/\s*\.\s*$/, '')}. ${sightingNote}`;
        warnNoteUnwritten(file, addition, updatedNotes);
        const updatedLine = buildRow({
          num: duplicate.num, date: addition.date,
          // Matched by another form of the company's name: the row keeps its own, because the block
          // list, the follow-ups and linkedin-join find it by that name.
          company: (reportNumMatched || dupReason === 'url' || companiesMatch(duplicate.company, addition.company))
            ? addition.company : duplicate.company,
          // Employers edit the title of a live posting. Where the match is a guess, the row keeps its title.
          role: (reportNumMatched || dupReason === 'url') ? addition.role : duplicate.role,
          via: addition.via || duplicate.via || '—',
          // A place on the row wins over the one in the report.
          location: addition.location
            || (duplicate.location && duplicate.location !== '—' ? duplicate.location : '')
            || reportPostingLocation(addition.report) || '—',
          score: addition.score, status: duplicate.status, pdf,
          report: addition.report,
          notes: updatedNotes,
          // For the cells of the person's own columns.
          raw: duplicate.raw,
          // Without this the row would lose the key that just matched it.
          url: keepRowUrl ? rowUrl : (addition.url || duplicate.url || ''),
        });
        if (replaceTrackerLine(duplicate.raw, updatedLine)) {
          // The cached row must be the line just written. A second addition for it in this run finds it
          // by `raw` and compares with its score: with old values that evaluation would be lost.
          const refreshed = parseAppLine(updatedLine);
          if (refreshed) Object.assign(duplicate, refreshed);
          else duplicate.raw = updatedLine;
          updated++;
        } else {
          // Should not happen, and must not be silent: the addition was not applied, so its file stays
          // and the run fails.
          console.error(
            `❌ ${file}: could not locate tracker row #${duplicate.num} ` +
            `(${duplicate.company} — ${duplicate.role}) to update; this evaluation was NOT merged.`,
          );
          failedAdditions.push(file);
        }
      } else {
        // The number the addition reserved, when it is free: workers finish out of order, so it can be
        // lower than the highest one. A number that is taken gets the next free one, with a warning.
        let entryNum;
        if (!usedNumbers.has(addition.num)) {
          entryNum = addition.num;
        } else {
          entryNum = maxNum + 1;
          while (usedNumbers.has(entryNum)) entryNum++;
          console.warn(
            `⚠️  Tracker #${addition.num} already used; assigning #${entryNum} to ` +
            `${addition.company} — ${addition.role}. Report link remains ${addition.report}.`,
          );
        }
        usedNumbers.add(entryNum);
        if (entryNum > maxNum) maxNum = entryNum;

        const pdf = reportNum && pdfIndex.has(String(reportNum)) ? '✅' : addition.pdf;
        warnNoteUnwritten(file, addition, addition.notes);
        const newLine = buildRow({
          num: entryNum, date: addition.date, company: addition.company, role: addition.role,
          via: addition.via || '—',
          location: addition.location || reportPostingLocation(addition.report) || '—',
          score: addition.score, status: addition.status, pdf,
          report: addition.report, notes: addition.notes,
          // With its key, so that the next merge finds it by URL.
          url: addition.url || '',
        });
        newLines.push(newLine);
        // Known from now on, so that a second addition for this job in the same run updates it.
        const parsedNew = parseAppLine(newLine);
        if (parsedNew) {
          parsedNew.addedThisRun = true;
          existingApps.push(parsedNew);
        }
        added++;
        console.log(`➕ Add #${entryNum}: ${addition.company} — ${addition.role} (${addition.score})`);
      }
    }

    if (newLines.length > 0) {
      const insertIdx = mergeInsertIndex(appLines);
      if (insertIdx < 0) {
        // No separator, no place for the rows. Stop before anything is written, so that the same run
        // works once the table is repaired.
        console.error(`❌ Aborting merge: ${basename(APPS_FILE)} has no table separator row ("|---|------|...").`);
        console.error(`   There is no insert point for ${newLines.length} new row(s), so NOTHING was written and no TSV was archived.`);
        console.error('   Repair the tracker table header, then re-run — the pending additions in');
        console.error(`   ${ADDITIONS_DIR} will merge then. Expected header:`);
        const { header, separator } = buildHeaderRows();
        console.error(`     ${header}`);
        console.error(`     ${separator}`);
        for (const line of newLines) console.error(`   not merged: ${line}`);
        trackerLock.release();
        return 1;
      }
      appLines.splice(insertIdx, 0, ...newLines);
    }

    // The PDF sync below must not replace the backup this write saves. It checks the text under its own
    // lock, because another merge can come in between.
    let keptEarlierBackup = false;
    let postMergeText = null;
    if (!DRY_RUN) {
      const moved = sortTrackerRowsInPlace(appLines);
      if (moved > 0) console.log(`\n🔢 Sorted tracker by # ascending (${moved} row(s) repositioned).`);
      // The text written, so the PDF sync compares like with like.
      postMergeText = matchTrackerEol(APPS_FILE, appLines.join('\n'));
      keptEarlierBackup = writeTrackerReplacing(APPS_FILE, postMergeText);

      // Only files that were applied go to merged/: a row that never reached the tracker would be lost there.
      if (!existsSync(MERGED_DIR)) mkdirSync(MERGED_DIR, { recursive: true });
      const archivable = tsvFiles.filter(f => !failedAdditions.includes(f) && !refusedAdditions.includes(f));
      const rewrittenAdditions = [];
      let strandedAdditions = 0;
      for (const file of archivable) {
        const pending = join(ADDITIONS_DIR, file);
        const archived = join(MERGED_DIR, file);
        const { dev, ino, isLink } = fileIdentity(pending);
        // After a merge that stopped, both names can be one file. A rename then does nothing and leaves
        // it pending.
        const earlier = existsSync(archived) ? fileIdentity(archived) : null;
        if (earlier && earlier.ino === ino && earlier.dev === dev) unlinkSync(archived);
        renameSyncWithRetry(pending, archived);
        // A link may point elsewhere from merged/, so it is archived unread.
        if (isLink) continue;
        // Writers take no lock here, so a file can change after it was read, and that version is not in
        // the tracker. It is compared after the move, when a new write lands on a new pending file. A
        // changed version goes back, unless a newer one is there, and merged/ gets the one applied.
        let changed = false;
        let putBack = false;
        try {
          changed = readFileSync(archived, 'utf-8') !== readContents.get(file);
          if (!changed) continue;
          putBack = putBackUnlessNewer(archived, pending);
        } catch (err) {
          console.warn(`⚠️  ${file} ${changed ? 'changed' : 'may have changed'} while this merge ran, and the new version could not go back to ${ADDITIONS_DIR} (${err.message}). It is at ${archived}: move it back, then run merge-tracker again`);
          strandedAdditions += 1;
          continue;
        }
        if (!putBack) {
          console.warn(`⚠️  ${file} changed twice while this merge ran. The last version is in ${ADDITIONS_DIR}. The one before it is at ${archived}, where the next merge replaces it`);
          strandedAdditions += 1;
          continue;
        }
        rewrittenAdditions.push(file);
        try {
          // A rename, not a write in place: both names are the same file here.
          writeFileAtomic(archived, readContents.get(file));
        } catch (err) {
          console.warn(`⚠️  ${archived} has the new version of ${file}, not the one that was applied (${err.message})`);
        }
      }
      console.log(`\n✅ Moved ${archivable.length - rewrittenAdditions.length - strandedAdditions} TSVs to merged/`);
      if (rewrittenAdditions.length > 0) {
        console.warn(
          `⚠️  ${rewrittenAdditions.length} addition(s) changed while this merge ran: ${rewrittenAdditions.join(', ')}. `
          + `The tracker has the earlier version; the new one is still in ${ADDITIONS_DIR}. Run merge-tracker again to apply it`,
        );
      }
    }

    console.log(`\n📊 Summary: +${added} added, 🔄${updated} updated, ⏭️${skipped} skipped${failedAdditions.length ? `, ❌${failedAdditions.length} NOT merged` : ''}`);
    if (missingReports > 0) console.log(`⚠️  ${missingReports} row(s) link to a report that is not on disk (see warnings above)`);
    if (unwrittenNotes > 0) console.log(`⚠️  ${unwrittenNotes} note(s) not written: this tracker has no Notes column (see warnings above)`);
    if (refusedAdditions.length > 0 && !DRY_RUN) {
      console.warn(
        `⚠️  ${refusedAdditions.length} skipped addition(s) left in ${ADDITIONS_DIR} for a re-run: ` +
        `${refusedAdditions.join(', ')} — fix each as its warning above says (or delete it), then run merge-tracker again`,
      );
    }
    if (DRY_RUN) console.log('(dry-run — no changes written)');
    trackerLock.release();

    // It takes the tracker lock itself, so it comes after the release.
    if (!DRY_RUN) {
      try {
        const code = await syncTrackerPdfFlags({
          appsFile: APPS_FILE,
          pdfManifest: PDF_INDEX_FILE,
          dataRoot: DATA_ROOT,
          lockDir: TRACKER_LOCK_DIR,
          lock: options.lock,
          logger: console,
          keepExistingBackup: keptEarlierBackup,
          expectedText: postMergeText,
        });
        if (code !== 0) console.warn(`⚠️  Failed to sync PDF flags: sync-pdf-flags exited with ${code}`);
      } catch (e) {
        console.warn(`⚠️  Failed to sync PDF flags: ${e.message}`);
      }
    }

    // The files stay where they are, so a run after the repair merges them once.
    if (failedAdditions.length > 0) {
      console.error(
        `\n❌ ${failedAdditions.length} addition(s) were NOT merged and were left in ${ADDITIONS_DIR}: ` +
        failedAdditions.join(', '),
      );
      return 1;
    }

    return 0;
  }
}

// The only place that reads the environment.
if (isMainModule(import.meta.url)) {
  // An unknown flag stops here: a mistyped `--dryrun` would run the real merge.
  const argv = process.argv.slice(2);
  validateFlags(argv, MERGE_TRACKER_KNOWN_FLAGS, MERGE_TRACKER_USAGE);

  const DATA_ROOT = getCallbackRoot();
  // Reading falls back to an applications.md at the root. With no tracker at all, the first merge
  // creates it in data/.
  const readPath = resolveTrackerPath(DATA_ROOT);
  const appsFile = existsSync(readPath)
    ? readPath
    : canonicalizeTrackerPath(resolveTrackerPathForWrite(DATA_ROOT));
  const code = await mergeTracker({
    appsFile,
    dataRoot: DATA_ROOT,
    // When the merge writes elsewhere than it reads, links resolve from there, as written and with symlinks resolved.
    trackerLinkDirs: appsFile === readPath
      ? trackerLinkDirsFor(DATA_ROOT)
      : [...new Set([dirname(appsFile), dirname(resolveTrackerPathForWrite(DATA_ROOT))])],
    // CALLBACK_ADDITIONS is for the tests.
    additionsDir: process.env.CALLBACK_ADDITIONS || join(DATA_ROOT, 'batch/tracker-additions'),
    pdfIndexFile: resolvePdfIndexPath(appsFile),
    lockDir: trackerLockDirFor(appsFile),
    lock: {
      timeoutMs: Number(process.env.CALLBACK_TRACKER_LOCK_TIMEOUT_MS) || 60_000,
      retryMs: Number(process.env.CALLBACK_TRACKER_LOCK_RETRY_MS) || 75,
      staleMs: Number(process.env.CALLBACK_TRACKER_LOCK_STALE_MS) || 10 * 60_000,
    },
    flags: { dryRun: argv.includes('--dry-run') },
    holdMs: Number(process.env.CALLBACK_MERGE_HOLD_MS) || 0,
    readyIpc: process.env.CALLBACK_MERGE_READY_IPC === '1',
  });
  // Not exit(): that would cut off piped output.
  process.exitCode = code;
}
