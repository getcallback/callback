/**
 * What every script that writes data/applications.md shares: its paths, its lock, the write in one step, the states,
 * and the names of companies.
 */

import { readFileSync, writeFileSync, rmSync, statSync, lstatSync, existsSync, realpathSync, readlinkSync, chmodSync, appendFileSync, openSync, fstatSync, readSync, closeSync, copyFileSync, truncateSync } from 'fs';
import { join, dirname, basename, resolve, relative, isAbsolute, sep } from 'path';
import { createHash, randomUUID } from 'crypto';
import { tmpdir } from 'os';
import { loadYaml } from './lib/yaml-document.mjs';
import { acquireDirLock } from './lib/dir-lock.mjs';
import { renameSyncWithRetry } from './lib/rename-retry.mjs';
export { renameSyncWithRetry } from './lib/rename-retry.mjs';
import { looksLikeScoreCell, normalizeTextKey, firstLinkTarget, unwrapReportUrlToken, stripStatusDecoration } from './tracker-parse.mjs';

/**
 * A row from its cells. The first is the empty text before the first pipe. The last one goes only when it is empty: a
 * row without a closing pipe ends with its notes.
 */
export function rebuildRow(parts) {
  const cells = parts.slice(1);
  if (cells.length > 0 && cells[cells.length - 1] === '') cells.pop();
  return '| ' + cells.join(' | ') + ' |';
}

/**
 * The path that the link in a Report cell names under `reportsRoot`, or null. A person can edit the cell, and
 * `reports/../../..` would lead out of the root. It does not look at the disk: merge-tracker.mjs asks it for every
 * row of the tracker, once for each new one.
 */
export function reportLinkPath(reportField, reportsRoot) {
  const linkTarget = firstLinkTarget(reportField);
  if (linkTarget == null) return null;
  const reportPath = resolve(reportsRoot, linkTarget.trim().replace(/^(\.\.\/)+/, ''));
  return reportPath.startsWith(reportsRoot + sep) ? reportPath : null;
}

/**
 * reportLinkPath(), and null also when a linked folder leads out of the root: for callers that open the file. The
 * path of a report that does not exist still comes back, so that two cells can be compared.
 */
export function containedReportTarget(reportField, reportsRoot) {
  const reportPath = reportLinkPath(reportField, reportsRoot);
  if (reportPath == null) return null;
  // The limit is the first folder under the root, not the root: `reports/` itself may be a link to another disk.
  const [topLevel, ...rest] = relative(reportsRoot, reportPath).split(sep);
  const boundary = rest.length > 0 ? join(reportsRoot, topLevel) : reportsRoot;
  // Without that folder there is no link to follow, and the check below would turn every path into null.
  if (!existsSync(boundary)) return reportPath;
  return pathIsInsideCanonical(reportPath, boundary) ? reportPath : null;
}

/**
 * containedReportTarget(), and null when no file is there. Two cells that name one folder do not name one report.
 */
export function containedReportFile(reportField, reportsRoot) {
  const reportPath = containedReportTarget(reportField, reportsRoot);
  if (!reportPath) return null;
  if (!existsSync(reportPath) || !statSync(reportPath).isFile()) return null;
  return reportPath;
}

/**
 * The address after `**URL:**` in a report, or ''. A placeholder such as `N/A` comes back as it is: url-key.mjs
 * judges it. `[ \t]*` and not `\s*`, which would go on to the next line when the address is empty. No `^`: it can
 * stand inside a line. A report that cannot be read throws. Taken for "no address", it could cost a row in
 * merge-tracker.mjs.
 */
export function reportUrlToken(reportPath) {
  if (!reportPath) return '';
  const m = readFileSync(reportPath, 'utf-8').match(/\*\*URL:\*\*[ \t]*(\S+)/);
  return m ? unwrapReportUrlToken(m[1]) : '';
}

/**
 * The link in a Report cell when it leads to no file, else null. A cell without a link is fine: `—` means no report.
 * A link counts from the folder of the tracker, as Markdown has it, or from the data root, as in old rows.
 *
 * @param {string|string[]} trackerDir - From trackerLinkDirsFor(): a tracker that is itself a link has two folders.
 */
export function findDeadReportLink(reportCell, trackerDir, dataRoot) {
  const link = firstLinkTarget(reportCell);
  if (link == null) return null;
  let unsure = false;
  const trackerDirs = Array.isArray(trackerDir) ? trackerDir : [trackerDir];
  const candidates = [...new Set([...trackerDirs.map((dir) => join(dir, link)), join(dataRoot, link)])];
  for (const path of candidates) {
    try {
      if (statSync(path).isFile()) return null;
    } catch (err) {
      // Only these two prove that nothing is there. After any other error nobody knows, so the link does not count as
      // dead.
      if (err?.code !== 'ENOENT' && err?.code !== 'ENOTDIR') unsure = true;
    }
  }
  return unsure ? null : link;
}

/**
 * The key to compare companies by, the same in every script. It keeps the letters of every script: with [a-z0-9]
 * alone, all Japanese names were one company, and one application was written over another. `?` gives ''.
 */
export function normalizeCompany(name) {
  return normalizeTextKey(foldCompanyText(name));
}

const NATIONAL_ASSOCIATION_RE = /(?<=\b(?:bank|trust))[,\s]+(?:n\.\s?a\.?|na)[,\s]*$/i;

/** Without a last "N.A." or "NA", but only after "bank" or "trust": "Groupe NA" and "Groupe" are two employers. */
export function stripNationalAssociation(name) {
  return String(name ?? '').replace(NATIONAL_ASSOCIATION_RE, '');
}

export function foldLatin1Accents(name) {
  return String(name ?? '')
    .normalize('NFKC')
    .replace(/[\u00C0-\u00FF]/g, (ch) => {
      const base = ch.normalize('NFD');
      return base.length > 1 ? base[0] : ch;
    })
    .trim();
}

/**
 * One employer can be written with "The" in front, with an accent ("Café"), with "N.A." after a bank, or with "and" for
 * its "&". Only the accents of Latin-1 go: ż, ė, ġ and š are letters of their own.
 */
export function foldCompanyText(name) {
  return foldLatin1Accents(name)
    .replace(NATIONAL_ASSOCIATION_RE, '')
    .replace(/\s+(?:and|und|et|y)(?=\s+\S)/giu, ' &')
    .replace(/^the(?:\s+|[^\p{L}\p{N}\p{Ps}]+)(?=\S)/iu, '');
}

// Legal forms. A name can end in more than one ("GmbH & Co. KG"), and it is safe to take off all of them. Each is one
// word of plain letters: names are compared word by word, and scan.mjs and invite-match.mjs put them into a pattern
// as they are.
export const LEGAL_SUFFIXES = [
  // US / UK
  'incorporated', 'inc', 'corporation', 'corp', 'company', 'co',
  'limited', 'ltd', 'llc', 'llp', 'lp', 'plc', 'pc', 'apc',
  // DE / AT / CH: the KG and OHG partnerships too ("GmbH & Co. KG").
  'gmbh', 'ag', 'kgaa', 'mbh', 'ug', 'kg', 'ohg',
  // FR / BE / CH / LU
  'sas', 'sasu', 'sarl', 'eurl', 'snc', 'scs', 'sca', 'sa',
  // OHADA (West and Central Africa): the single-member SARL.
  'suarl',
  // IT / ES / PT / LATAM: Lda is the Portuguese Ltda.
  'spa', 'srl', 'ltda', 'lda', 'saa', 'sl', 'sll', 'slu',
  // NL / BE
  'bv', 'nv', 'cv',
  // Nordics / Baltics: ASA is the Norwegian public AS.
  'ab', 'as', 'asa', 'oy', 'oyj', 'kf', 'sf', 'aps', 'se',
  // Central / Eastern Europe: s.r.o. is the Czech and Slovak limited company.
  'jsc', 'pjsc', 'zao', 'ooo', 'doo', 'kft', 'rt', 'zrt', 'sro',
  // Commonwealth / Asia: K.K. and G.K. are the romanized 株式会社 and 合同会社.
  'pty', 'pte', 'pvt', 'sdn', 'bhd', 'kk', 'gk',
];

// These stand at a name without a space ("株式会社ABC"), so they are no words for the list above. （株）needs no entry:
// invite-match.mjs takes out what is in brackets.
export const CJK_LEGAL_FORMS = [
  '\u682A\u5F0F\u4F1A\u793E',   // 株式会社 (kabushiki-gaisha)
  '\u5408\u540C\u4F1A\u793E',   // 合同会社 (godo-gaisha)
  '\u6709\u9650\u4F1A\u793E',   // 有限会社 (yugen-gaisha)
  '\u5408\u8CC7\u4F1A\u793E',   // 合資会社 (goshi-gaisha)
  '\u5408\u540D\u4F1A\u793E',   // 合名会社 (gomei-gaisha)
];

// Words that one employer can have or leave out, but that also tell two apart ("Data Solutions", "Data Corp"). So
// invite-match.mjs takes off one at most, after the legal forms.
export const GENERIC_DESCRIPTORS = [
  'group', 'holdings', 'technologies', 'technology', 'solutions',
  'canada', 'international',
];

/** "Private" is a legal form only before "Limited" ("Acme Private Limited" is "Acme Pvt Ltd"). Alone it can be part of a name. */
export const foldPrivateLimited = (name) => String(name ?? '').replace(/\bprivate\s+(?=(?:limited|ltd)\b)/gi, 'Pvt ');

// One form in its long and its short spelling.
const SHORT_FORM = { limited: 'ltd', incorporated: 'inc', corporation: 'corp', company: 'co' };

// Both lists together are safe here, because companiesMatchIgnoringCorporateForm() takes nothing off.
const CORPORATE_FORM_WORDS = new Set([...LEGAL_SUFFIXES, ...GENERIC_DESCRIPTORS]);

// Two letters say too little: many employers share them.
const MIN_STEM_CHARS = 3;

/**
 * Is it one employer with another legal form ("Acme", "Acme Technologies Inc.")? The shorter name must begin the
 * longer one, and the rest must be forms. Taking the forms off first would make "Acme Solutions" and "Acme
 * Technologies" one employer, and a wrong match loses a row for good, while a missed one leaves a double row that the
 * person can see. Two equal names give false: callers compare normalizeCompany() as well. Two spellings of one form
 * ("Acme Pvt. Ltd.", "Acme Private Limited") give true.
 *
 * @param {Set<string>} [formWords] - The words that may differ. Give LEGAL_SUFFIXES alone when "Canada" must count.
 */
export function companiesMatchIgnoringCorporateForm(a, b, formWords = CORPORATE_FORM_WORDS) {
  const [ta, tb] = [a, b].map((name) => normalizeTextKey(foldCompanyText(foldPrivateLimited(name)), ' ').split(' ').filter(Boolean));
  const [one, other] = [ta, tb].map((tokens) => tokens.map((token, i) => (i ? SHORT_FORM[token] ?? token : token)).join(' '));
  return (one === other && normalizeCompany(a) !== normalizeCompany(b)) || corporateFormTokensMatch(ta, tb, formWords);
}

// A name without words is the `?` of an unnamed employer. It never matches.
function corporateFormTokensMatch(ta, tb, formWords = CORPORATE_FORM_WORDS) {
  const [stem, full] = ta.length <= tb.length ? [ta, tb] : [tb, ta];
  if (stem.length === 0 || stem.length === full.length) return false;
  if (stem.join('').length < MIN_STEM_CHARS) return false;
  if (stem.some((token, i) => token !== full[i])) return false;
  return collapseInitialisms(full.slice(stem.length)).every(token => formWords.has(token));
}

// "L.L.C." arrives as three words of one letter: ['l', 'l', 'c'] becomes ['llc'].
function collapseInitialisms(tokens) {
  const out = [];
  let run = '';
  for (const token of tokens) {
    if ([...token].length === 1) {
      run += token;
      continue;
    }
    if (run) out.push(run);
    run = '';
    out.push(token);
  }
  if (run) out.push(run);
  return out;
}

// Characters that no view of the table shows. Without tab, \r and \n, which separate words.
const CONTROL_CHARS = /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F-\x9F]/g;

/**
 * A text made safe for a cell: a pipe or a new line in it would move every cell after it. A pipe becomes "/", because
 * older versions split at `\|` too. Invisible characters go without a space in their place, so the text still reads
 * as it did.
 */
export function cell(v) {
  return String(v ?? '')
    .replace(/[\r\n]+/g, ' ')
    .replace(CONTROL_CHARS, '')
    .replace(/\s*\|\s*/g, ' / ')
    .trim();
}

export { resolveTrackerPath } from './path-resolver.mjs';

/**
 * The folder with the `reports/` and `data/` of a tracker. Take paths beside the tracker from here and never from the
 * place of a script: CALLBACK_TRACKER can name another folder, and a script would then read in one and write in the
 * other.
 */
export function resolveWorkspaceRoot(trackerPath) {
  const trackerDir = dirname(trackerPath);
  return basename(trackerDir) === 'data' ? dirname(trackerDir) : trackerDir;
}

/**
 * The same, from the path of the tracker as it is given: the real path of a linked `data/` would lead out of the
 * folder.
 */
export function resolveWorkspaceRootFor(rootDir) {
  return resolveWorkspaceRoot(resolve(rawTrackerPath(rootDir)));
}

/**
 * The folders that a link in the tracker can count from. They are two when the tracker is itself a link: the folder
 * of the real file, and the folder of the link, which an editor uses.
 */
export function trackerLinkDirsFor(rootDir) {
  const raw = resolve(rawTrackerPath(rootDir));
  return [...new Set([dirname(canonicalizeTrackerPath(raw)), dirname(raw)])];
}

/**
 * The list of finished PDFs that belongs to this tracker. Every reader asks here, or it takes the list of another
 * folder.
 */
export function resolvePdfIndexPath(trackerPath) {
  return process.env.CALLBACK_PDF_INDEX
    || join(resolveWorkspaceRoot(trackerPath), 'data', 'pdf-index.tsv');
}

import { canonicalizeTrackerPath, rawTrackerPath } from './path-resolver.mjs';
export { canonicalizeTrackerPath };

/**
 * Compares the text of the paths only. A link on the disk can still lead out: see pathIsInsideCanonical().
 *
 * @param {object} [pathMod] - `path.win32` or `path.posix`, so that a test can try the rules of the other system.
 */
export function pathIsInside(childPath, parentDir, pathMod = { relative, isAbsolute, sep }) {
  const relativePath = pathMod.relative(parentDir, childPath);
  return relativePath === '' || (relativePath !== '..' && !relativePath.startsWith(`..${pathMod.sep}`) && !pathMod.isAbsolute(relativePath));
}

/**
 * The path, or the nearest folder above it that exists. lstat, because a link that leads nowhere counts as well.
 */
export function nearestExistingPath(pathValue) {
  let candidate = pathValue;
  while (true) {
    try {
      lstatSync(candidate);
      return candidate;
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error;
      const parent = dirname(candidate);
      if (parent === candidate) throw error;
      candidate = parent;
    }
  }
}

/** Is it inside by its text, and also when every link is followed? false when nobody can tell. */
export function pathIsInsideCanonical(childPath, parentDir) {
  const parent = resolve(parentDir);
  const child = resolve(childPath);
  if (!pathIsInside(child, parent)) return false;

  try {
    const canonicalParent = realpathSync(parent);
    const canonicalChild = realpathSync(nearestExistingPath(child));
    return pathIsInside(canonicalChild, canonicalParent);
  } catch {
    return false;
  }
}

/**
 * The lock of a tracker, named after its real path, so that all who write one file meet at one lock.
 * CALLBACK_TRACKER_LOCK is for tests. A lock is deleted with all that is in it, so only a path in the temporary
 * folder with our name counts.
 */
export function trackerLockDirFor(appsFile) {
  const lockKey = createHash('sha256').update(appsFile).digest('hex').slice(0, 16);
  const tmpRoot = realpathSync(tmpdir());
  const fallback = join(tmpRoot, `callback-merge-tracker-${lockKey}.lock`);
  const envValue = process.env.CALLBACK_TRACKER_LOCK;
  if (!envValue || !isAbsolute(envValue)) return fallback;

  const candidate = resolve(envValue);
  const parentDir = dirname(candidate);
  // A parent that does not exist yet is taken as written.
  const canonicalParent = existsSync(parentDir) ? realpathSync(parentDir) : resolve(parentDir);
  if (!pathIsInside(canonicalParent, tmpRoot)) return fallback;
  if (!basename(candidate).startsWith('callback-merge-tracker-')) return fallback;
  return candidate;
}

/**
 * The lock for one change of the tracker. Hold it from the read to the write: a row that another program writes in
 * between would be lost.
 *
 * @param {object} [options] - Times in ms, as in lib/dir-lock.mjs. `tracker` is noted in the lock. `removeLock` is
 * for tests.
 */
export async function acquireTrackerLock(lockDir, options = {}) {
  // For tests only: the file stays, and proves that this writer found the lock taken.
  const testWaitingMarker = process.env.NODE_ENV === 'test'
    ? process.env.CALLBACK_TRACKER_TEST_LOCK_WAIT_MARKER
    : undefined;
  return acquireDirLock(lockDir, {
    timeoutMs: options.timeoutMs ?? 60_000,
    retryMs: options.retryMs ?? 75,
    staleMs: options.staleMs ?? 10 * 60_000,
    owner: { tracker: options.tracker ?? '' },
    removeLock: typeof options.removeLock === 'function' ? options.removeLock : undefined,
    onRecoverGuard: testWaitingMarker
      ? () => writeFileSync(testWaitingMarker, JSON.stringify({
        pid: process.pid, ppid: process.ppid, lockDir, guardCreated: true,
      }), { flag: 'wx' })
      : undefined,
    // The code tells "busy, try again later" from a real failure.
    timeoutError: () => Object.assign(
      new Error(`Timed out waiting for tracker lock at ${lockDir}`),
      { code: 'LOCK_TIMEOUT' },
    ),
  });
}

/** One change of the tracker, under its lock until close(). */
export async function openTrackerTransaction(appsFile, options = {}) {
  const trackerPath = canonicalizeTrackerPath(appsFile);
  const { lockDir = trackerLockDirFor(trackerPath), ...lockOptions } = options;
  const lock = await acquireTrackerLock(lockDir, {
    timeoutMs: Number(process.env.CALLBACK_TRACKER_LOCK_TIMEOUT_MS) || 60_000,
    retryMs: Number(process.env.CALLBACK_TRACKER_LOCK_RETRY_MS) || 75,
    staleMs: Number(process.env.CALLBACK_TRACKER_LOCK_STALE_MS) || 10 * 60_000,
    tracker: trackerPath,
    ...lockOptions,
  });
  let closed = false;
  let closeError = null;
  const assertOpen = () => {
    if (closed) throw new Error('Tracker transaction is already closed');
  };
  return {
    path: trackerPath,
    read() {
      assertOpen();
      return readFileSync(trackerPath, 'utf-8');
    },
    replace(content) {
      assertOpen();
      writeFileAtomic(trackerPath, content);
    },
    close() {
      if (closed) return closeError;
      try {
        lock.release();
      } catch (err) {
        closeError = err;
        console.error(`Warning: tracker transaction closed but lock cleanup failed at ${lockDir}: ${err.message}`);
      } finally {
        closed = true;
      }
      return closeError;
    },
  };
}

/**
 * Replaces a file in one step, so that nobody reads half of it. The temporary file is in the same folder, because a
 * rename is one step only inside one file system.
 *
 * @param {{mode?: number}} [options] - The permissions of the file. By default they stay as they were.
 */
export function writeFileAtomic(path, content, { mode: requestedMode } = {}) {
  const tmpPath = join(dirname(path), `.${basename(path)}.${process.pid}.${Date.now()}.${randomUUID()}.tmp`);
  try {
    // A new file would get the usual permissions. The person can have closed this one to others: it can hold phone
    // numbers.
    const mode = requestedMode ?? existingFileMode(path);
    // flush: a full disk can show itself only here, and after a crash the rename could be there without the text.
    if (mode === undefined) {
      writeFileSync(tmpPath, content, { flush: true });
    } else {
      // The umask can only take away from `mode`, so chmod sets it exactly.
      writeFileSync(tmpPath, content, { mode, flush: true });
      chmodSync(tmpPath, mode);
    }
    renameSyncWithRetry(tmpPath, path);
  } catch (err) {
    rmSync(tmpPath, { force: true });
    throw err;
  }
}

// undefined for a link as well: the rename replaces the link, and the file behind it can be in a more private folder.
function existingFileMode(path) {
  try {
    const stat = lstatSync(path);
    return stat.isFile() ? stat.mode & 0o777 : undefined;
  } catch {
    return undefined;
  }
}

/** Copies a file to `<file>.bak`. When the copy fails halfway, the backup from before is still whole. */
export function backupFileAtomically(filePath) {
  const bak = `${filePath}.bak`;
  const tmpPath = join(dirname(bak), `.${basename(bak)}.${process.pid}.${Date.now()}.${randomUUID()}.tmp`);
  try {
    copyFileSync(filePath, tmpPath);
    renameSyncWithRetry(tmpPath, bak);
  } catch (err) {
    rmSync(tmpPath, { force: true });
    throw err;
  }
}

/**
 * Replaces a file that the person edits, such as portals.yml, in one step. A link stays a link, and the permissions stay.
 * A read-only file is replaced too, as in the app and the agent: they asked for the change. What is locked in Finder is not.
 */
export function replaceUserFile(path, content) {
  const target = userFileWriteTarget(path);
  writeFileAtomic(target, content, { mode: existsSync(target) ? statSync(target).mode & 0o777 : undefined });
}

// The file behind a link, also when it does not exist yet: realpath fails there.
function userFileWriteTarget(path) {
  let current = canonicalizeTrackerPath(path);
  for (let hops = 0; hops < 40; hops++) {
    let stat;
    try { stat = lstatSync(current); } catch { return current; }
    if (!stat.isSymbolicLink()) return current;
    current = resolve(dirname(current), readlinkSync(current));
  }
  throw new Error(`${path}: too many levels of symbolic links`);
}

/** The log is beside the tracker, so CALLBACK_TRACKER moves both. */
export function statusLogPath(trackerPath) {
  return join(dirname(trackerPath), 'status-log.tsv');
}

/**
 * Adds whole rows to a log such as status-log.tsv. An editor can drop the last line end, and the new row would then
 * be glued to the row before it: both are lost, and no reader says so.
 *
 * @param {{rollback?: boolean}} [options] - false when the writers share no lock: cutting back could take another
 * one's row.
 */
export function appendLedgerRows(path, text, { rollback = true } = {}) {
  let lead = '';
  let before = 0;
  let existed = false;
  let fd;
  try {
    fd = openSync(path, 'r');
    existed = true;
  } catch (err) {
    // Only a missing file starts at 0. For one that cannot be read, a failed append would cut it to nothing.
    if (err?.code !== 'ENOENT') throw err;
    fd = null;
  }
  if (fd !== null) {
    try {
      const { size } = fstatSync(fd);
      before = size;
      if (size > 0) {
        const last = Buffer.alloc(1);
        readSync(fd, last, 0, 1, size - 1);
        if (last[0] !== 0x0a) lead = '\n';
      }
    } finally {
      closeSync(fd);
    }
  }
  // This can throw with the text already in the file, and a second try would write the row twice. So the file goes
  // back to the length it had, and the caller hears when that fails too.
  try {
    appendFileSync(path, lead + text, 'utf-8');
  } catch (err) {
    if (!rollback) throw err;
    try {
      truncateSync(path, before);
    } catch (undoErr) {
      if (undoErr?.code === 'ENOENT' && !existed) throw err;
      const failure = new Error(
        `${path}: the append failed (${err.code || err.message}) and the ledger could not be put back (${undoErr.code || undoErr.message})`,
        { cause: err },
      );
      failure.code = undoErr.code;
      throw failure;
    }
    throw err;
  }
}

export function loadCanonicalStates(statesPath) {
  const doc = loadYaml(readFileSync(statesPath, 'utf-8'));
  if (!doc || !Array.isArray(doc.states)) {
    throw new Error(`Malformed states file at ${statesPath}: expected a top-level "states" list`);
  }
  return doc.states.map(s => ({
    id: String(s.id ?? ''),
    label: String(s.label ?? ''),
    aliases: Array.isArray(s.aliases) ? s.aliases.map(String) : [],
    description: String(s.description ?? ''),
    terminal: s.terminal === true,
  }));
}

/**
 * A status in the form that is compared. In lower case the Turkish `İ` is `i` and a combining dot (U+0307). The dot
 * goes, or `TEKLİF` would match no alias. No NFD before it: that would also take the dots of ż, ė and ġ.
 */
export function foldStatusInput(input) {
  return String(input ?? '')
    .replace(/\*\*/g, '')
    .trim()
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\u0307/gu, '');
}

/** The label of a state, found by its label, id or alias in any case, or null for a word that is none of them. */
export function resolveCanonicalState(input, states) {
  const clean = foldStatusInput(input);
  if (!clean) return null;
  for (const s of states) {
    if (s.label.toLowerCase() === clean) return s.label;
    if (s.id.toLowerCase() === clean) return s.label;
    if (s.aliases.some(a => a.toLowerCase() === clean)) return s.label;
  }
  return null;
}

export { stripStatusDecoration, statusTextAfterDate, statusDateInCell } from './tracker-parse.mjs';

/** The state that a Status cell names, in the one word everybody compares, or the cell as it is when it names none. */
export const readStatus = (cell, states) => resolveCanonicalState(stripStatusDecoration(cell), states) ?? String(cell ?? '').trim();

/**
 * What to tell the person about a row that is not safe to write to, or null. A "|" in the company or the title moves
 * every cell after it, and a new status or score would then be written over something else. A status that nobody
 * knows is no reason: the row is safe when nothing shows that its cells moved.
 */
export function unclearRow(row, states, file) {
  const isState = (cell) => resolveCanonicalState(stripStatusDecoration(cell), states) !== null;
  const isScore = (cell) => /\d/.test(cell) && looksLikeScoreCell(cell);
  const scoreStands = looksLikeScoreCell(row.score) || /^[\d.,/%\s*]*$/.test(row.score);
  const moved = isScore(row.status) || (!scoreStands && [row.score, row.pdf, row.report].some((cell) => isState(cell) || isScore(cell)));
  if (isState(row.status) || !moved) return null;
  return `Row #${row.num} has ${row.status ? `"${row.status}"` : 'nothing'} under Status, where a status should be. Look at that row in ${file}: `
    + 'a "|" in the company or the title moves every cell after it, so write "/" there. If there is none, give the row all its cells, with a status under Status.';
}

/**
 * Notes with `entry` in front. set-status.mjs reads Notes as entries with "; " between them. "—" and "-" are no
 * notes.
 */
export function prependNote(notes, entry) {
  const kept = String(notes ?? '').trim();
  return kept && kept !== '—' && kept !== '-' ? `${entry}; ${kept}` : entry;
}

/** Is `entry` one whole entry of Notes? "sent" in "sent CV" is not. */
export function hasNoteEntry(notes, entry) {
  const kept = String(notes ?? '').trim();
  return kept === entry || kept.startsWith(`${entry}; `) || kept.endsWith(`; ${entry}`) || kept.includes(`; ${entry}; `);
}

/** The same Notes without one whole entry. */
export const withoutNoteEntry = (notes, entry) => `; ${String(notes ?? '').trim()}; `.replace(`; ${entry}; `, () => '; ').slice(2, -2);

/** The id of a state (`interview`) for a Status cell, also with a date in it (`Rejected 2026-06-01`), or null. */
export function resolveCanonicalStateId(input, states) {
  const label = resolveCanonicalState(stripStatusDecoration(input), states);
  if (label === null) return null;
  return states.find(s => s.label === label).id.toLowerCase();
}

// Callers depend on these numbers.
export const CLI_EXIT = { OK: 0, USAGE: 1, NOT_FOUND: 2, AMBIGUOUS: 3, LOCK_TIMEOUT: 4 };

/** Ends a command with an error. With --json it is on stdout too, where a program reads. */
export function makeCliFailWith(json) {
  return function failWith(exitCode, code, message, extra = {}) {
    if (json) {
      console.log(JSON.stringify({ error: message, code, ...extra }));
    }
    console.error(`❌ ${message}`);
    process.exit(exitCode);
  };
}

/** Ends a command with its usage. It looks for --json in argv, because the flags may not be read yet. */
export function makeCliFailUsage({ argv, usage, defaultMessage }) {
  return function failUsage(message) {
    const msg = message ?? defaultMessage;
    if (argv.includes('--json')) {
      // Nothing else goes to stdout: a program reads all of it as one JSON document.
      console.log(JSON.stringify({ error: msg, code: 'usage' }));
      console.error(`❌ ${msg}`);
    } else {
      if (message) console.error(`❌ ${message}\n`);
      console.error(usage);
    }
    process.exit(CLI_EXIT.USAGE);
  };
}

/**
 * The lock of the tracker for a command. Also released on exit, because failWith() ends the program without a
 * `finally`.
 */
export async function acquireTrackerLockForCli(appsFile, { failWith }) {
  let lock;
  try {
    lock = await acquireTrackerLock(trackerLockDirFor(appsFile), {
      timeoutMs: Number(process.env.CALLBACK_TRACKER_LOCK_TIMEOUT_MS) || 60_000,
      retryMs: Number(process.env.CALLBACK_TRACKER_LOCK_RETRY_MS) || 75,
      staleMs: Number(process.env.CALLBACK_TRACKER_LOCK_STALE_MS) || 10 * 60_000,
      tracker: appsFile,
    });
  } catch (err) {
    // Exit code 4 means "busy, try again later", so any other failure gets another one.
    if (err?.code === 'LOCK_TIMEOUT') {
      failWith(CLI_EXIT.LOCK_TIMEOUT, 'lock-timeout', err.message);
    } else {
      failWith(CLI_EXIT.USAGE, 'lock-error', `Cannot acquire tracker lock: ${err.message}`);
    }
    // failWith() ends the program. Should one ever return, do not go on without a lock.
    throw err;
  }
  process.once('exit', () => lock.release());
  return lock;
}
