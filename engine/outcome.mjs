#!/usr/bin/env node

/**
 * outcome.mjs: record what came of an application, keep its files, and set its status.
 *
 * Usage:
 *   node engine/outcome.mjs <tracker#> <outcome_type> [--stage "..."] [--feedback "..."] [--note "..."] [--cv "..."] [--expect-status STATE] [--json]
 *
 * It writes data/outcomes/{num}_{company}_{role}/: the submitted CV, the posting (or
 * posting_missing.md) and outcome.md, a journal that only grows. set-status.mjs changes the tracker.
 */

import { constants, statSync, openSync, fstatSync, closeSync, readFileSync, writeFileSync, existsSync, mkdirSync, mkdtempSync, linkSync, copyFileSync, rmSync, realpathSync } from 'fs';
import { join, dirname, resolve, extname } from 'path';
import { fileURLToPath } from 'url';
import { execFileSync } from 'child_process';
import { parseTrackerRow, resolveColumns, extractTrackerReportNumbers, linkedReportNumbers, trackerRowIdentity } from './tracker-parse.mjs';
// calibrate.mjs reads the same list and cannot import this file, which runs as soon as it is loaded.
import { OUTCOME_MAP } from './lib/outcome-types.mjs';
import { kebab } from './lib/output-names.mjs';
import {
  resolvePdfIndexPath,
  resolveTrackerPath,
  resolveWorkspaceRoot,
  resolveWorkspaceRootFor,
  writeFileAtomic,
} from './tracker-utils.mjs';
import { getCallbackRoot } from './path-resolver.mjs';
import { localToday } from './lib/local-today.mjs';
import { resolveOutcomeDir } from './lib/outcome-dir.mjs';
import { acquireDirLock, releaseOrWarn } from './lib/dir-lock.mjs';
import { parsePdfIndex } from './find.mjs';
import { captureSlug, findCaptureForReport } from './jd-capture.mjs';

// CODE_ROOT has the scripts this file runs, DATA_ROOT the person's tracker and journals.
const CODE_ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const DATA_ROOT = getCallbackRoot();
const NODE = process.execPath;
const SET_STATUS_SCRIPT = join(CODE_ROOT, 'engine/set-status.mjs');
const ARCHIVE_POSTING_SCRIPT = join(CODE_ROOT, 'engine/archive-posting.mjs');

const EXIT_OK = 0;
const EXIT_USAGE = 1;
const EXIT_NOT_FOUND = 2;
const EXIT_AMBIGUOUS = 3;

// kebab() folds accents as in the names of the CVs. A name without a Latin letter or digit keeps its
// own script through captureSlug().
function slugify(text) {
  return kebab(text).slice(0, 60).replace(/-+$/, '') || captureSlug(text) || 'unknown';
}

const USAGE = `Usage: node engine/outcome.mjs <tracker#> <outcome_type> [options]

  <tracker#>         The number of the row in the tracker
  <outcome_type>     interview_progress | offer_received | hired | offer_declined | rejected | no_response | interview_only
  --stage "..."      Stage reached (e.g. "Tech Screen", "Final Round")
  --feedback "..."   Verbatim candidate/recruiter feedback
  --note "..."       Custom note to append to tracker
  --cv "..."         Path to submitted CV (relative to the tracker workspace; defaults to cv.md)
  --expect-status STATE  Record nothing if the row no longer has this status
  --json             Machine-readable JSON output`;

const rawArgs = process.argv.slice(2);
const positional = [];
const flags = {
  stage: null,
  feedback: null,
  note: null,
  cv: null,
  json: rawArgs.includes('--json'),
};

function failExit(msg, code, exitCode) {
  if (flags.json) {
    console.log(JSON.stringify({ error: msg, code }));
  } else {
    console.error(`❌ ${msg}`);
  }
  process.exit(exitCode);
}

for (let i = 0; i < rawArgs.length; i++) {
  const a = rawArgs[i];
  if (['--stage', '--feedback', '--note', '--cv', '--expect-status'].includes(a)) {
    const val = rawArgs[i + 1];
    if (val === undefined || val.startsWith('--')) {
      failExit(`Missing value for ${a}`, 'usage', EXIT_USAGE);
    }
    const key = a.slice(2);
    flags[key] = val;
    i++;
  } else if (a === '--json') {
    flags.json = true;
  } else if (a === '--help' || a === '-h') {
    console.log(USAGE);
    process.exit(EXIT_OK);
  } else if (a.startsWith('--')) {
    failExit(`Unknown flag: ${a}`, 'usage', EXIT_USAGE);
  } else {
    positional.push(a);
  }
}

if (positional.length < 2) {
  failExit(`Expected 2 positional arguments: <tracker#> <outcome_type>\n\n${USAGE}`, 'usage', EXIT_USAGE);
}

const [selector, rawOutcomeType] = positional;
if (!/^\d+$/.test(selector)) {
  failExit(`"${selector}" is not a row number. Pass the number of the row in the tracker`, 'usage', EXIT_USAGE);
}
const normalizedOutcomeKey = rawOutcomeType.toLowerCase().replace(/-/g, '_');
const outcomeConfig = OUTCOME_MAP[normalizedOutcomeKey];

if (!outcomeConfig) {
  const validTypes = Object.keys(OUTCOME_MAP).join(' · ');
  failExit(`Invalid outcome_type "${rawOutcomeType}". Valid types: ${validTypes}`, 'invalid-outcome', EXIT_USAGE);
}

const appsFile = resolveTrackerPath(DATA_ROOT);
if (!existsSync(appsFile)) {
  failExit(`Tracker not found at ${appsFile}`, 'tracker-not-found', EXIT_NOT_FOUND);
}

const content = readFileSync(appsFile, 'utf-8');
const lines = content.split('\n');
// The layouts set-status.mjs can write back: without them such a row is never found.
const parseOptions = { allowTabs: true, allowIndentation: true };
const colmap = resolveColumns(lines, parseOptions);
const rows = [];

for (let i = 0; i < lines.length; i++) {
  const r = parseTrackerRow(lines[i], colmap, parseOptions);
  if (r) rows.push(r);
}

if (rows.length === 0) {
  failExit(`Tracker at ${appsFile} is empty`, 'tracker-empty', EXIT_NOT_FOUND);
}

const rowNum = parseInt(selector, 10);
const candidates = rows.filter(r => r.num === rowNum);
if (candidates.length === 0) {
  failExit(`No tracker row with #${rowNum}`, 'row-not-found', EXIT_NOT_FOUND);
}
if (candidates.length > 1) {
  const listMsg = candidates.map(c => `${c.company} (${c.role})`).join(', ');
  failExit(`Several rows are #${rowNum}: ${listMsg}. Give each row its own number in the tracker`, 'ambiguous-match', EXIT_AMBIGUOUS);
}
const [matchedRow] = candidates;

const companySlug = slugify(matchedRow.company);
const roleSlug = slugify(matchedRow.role);
const repoRoot = resolveWorkspaceRoot(appsFile);
// The row's NUMBER decides which journal it is: the names in the folder are only a label, and a role
// that was edited since must not start a second journal.
const outcomesRoot = join(repoRoot, 'data', 'outcomes');
const { name: outcomeDirName, existing: existingOutcomeDirs } =
  resolveOutcomeDir(outcomesRoot, matchedRow.num, `${matchedRow.num}_${companySlug}_${roleSlug}`);
const outcomeDir = join(outcomesRoot, outcomeDirName);
// Two folders for one row are named, not merged: moving the person's files is not the job here.
if (existingOutcomeDirs.length > 1) {
  console.error(
    `⚠ #${matchedRow.num} has ${existingOutcomeDirs.length} outcome directories, so its journal is split: ` +
    `${existingOutcomeDirs.join(', ')}. Appending to ${outcomeDirName} (most recently written). ` +
    'Merge the entries into one directory to get a single history.',
  );
}

const noteToAppend = flags.note || (flags.stage ? `${outcomeConfig.defaultNote}: ${flags.stage}` : outcomeConfig.defaultNote);

// As in generate-pdf.mjs: a symlinked data/ moves the journal and the PDF index, not output/.
const pdfWorkspaceRoot = realpathSync(resolveWorkspaceRootFor(DATA_ROOT));

// The CV is looked up before anything is written.
let cvResolvedPath = null;
let isPdf = false;
let explicitCvBytes = null;

// Throws when it is not a regular file with something in it.
function readSelectedFile(path) {
  if (!statSync(path).isFile()) throw new Error('not a file');
  // The file can become a FIFO after the check, and opening one would wait forever.
  const fd = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    if (!fstatSync(fd).isFile()) throw new Error('not a file');
    const bytes = readFileSync(fd);
    if (bytes.length === 0) throw new Error('empty file');
    return bytes;
  } finally {
    closeSync(fd);
  }
}

// A path the person gave
if (flags.cv !== null) {
  const selectedCv = resolve(repoRoot, flags.cv);
  try {
    explicitCvBytes = readSelectedFile(selectedCv);
  } catch (err) {
    failExit(`Selected CV is not a readable file: ${flags.cv} (${err.message})`, 'invalid-cv', 1);
  }
  cvResolvedPath = selectedCv;
  isPdf = selectedCv.toLowerCase().endsWith('.pdf');
} else {
  // The PDF cell of the row
  if (matchedRow.pdf && matchedRow.pdf !== '—' && matchedRow.pdf !== '-') {
    const rawPdfPath = matchedRow.pdf.replace(/^local:/, '');
    const fullPdfPath = join(pdfWorkspaceRoot, rawPdfPath);
    if (existsSync(fullPdfPath)) {
      cvResolvedPath = fullPdfPath;
      isPdf = true;
    }
  }

  // data/pdf-index.tsv, by the number of the linked report
  if (!cvResolvedPath) {
    const manifestPath = resolvePdfIndexPath(appsFile);
    if (existsSync(manifestPath)) {
      try {
        const manifestText = readFileSync(manifestPath, 'utf-8');
        const pdfMap = parsePdfIndex(manifestText);
        const reportNums = extractTrackerReportNumbers(matchedRow.report);
        for (const num of reportNums) {
          const mappedPdf = pdfMap.get(String(num).padStart(3, '0')) || pdfMap.get(String(num));
          if (mappedPdf) {
            const fullPdfPath = join(pdfWorkspaceRoot, mappedPdf.replace(/^local:/, ''));
            if (existsSync(fullPdfPath)) {
              cvResolvedPath = fullPdfPath;
              isPdf = true;
              break;
            }
          }
        }
      } catch (err) {
        // An index that cannot be read counts as no PDF
      }
    }
  }
}

mkdirSync(outcomeDir, { recursive: true });

// The submitted CV. A file that is there stays. Every writer takes the lock before it looks: without
// hard links a copy can be seen half written, and goes away again when it fails.
let cvLock;
try {
  cvLock = await acquireDirLock(join(outcomeDir, '.submitted-cv.lock'), {
    timeoutMs: 60_000, retryMs: 75, staleMs: 10 * 60_000, maxWaitMs: 60_000,
  });
} catch (err) {
  failExit(`CV archive lock unavailable in ${outcomeDir} (${err.message})`, 'cv-archive-locked', 1);
}
try {
  try {
    if (cvResolvedPath && (flags.cv !== null || existsSync(cvResolvedPath))) {
      const destName = isPdf ? 'submitted_cv.pdf' : 'submitted_cv.md';
      const cvDestPath = join(outcomeDir, destName);
      if (!existsSync(cvDestPath)) {
        if (flags.cv !== null) {
          const stagingDir = mkdtempSync(join(outcomeDir, '.submitted-cv-'));
          try {
            const stagedCv = join(stagingDir, destName);
            writeFileSync(stagedCv, explicitCvBytes);
            // Only a complete file gets the name, and never over one that is there.
            try {
              linkSync(stagedCv, cvDestPath);
            } catch (err) {
              if (['EPERM', 'ENOTSUP', 'ENOSYS', 'EXDEV'].includes(err.code)) {
                // No hard links on this disk.
                try {
                  copyFileSync(stagedCv, cvDestPath, constants.COPYFILE_EXCL);
                } catch (copyErr) {
                  if (copyErr.code !== 'EEXIST') throw copyErr;
                }
              } else if (err.code !== 'EEXIST') throw err;
            }
          } finally {
            rmSync(stagingDir, { recursive: true, force: true, maxRetries: 5 });
          }
        } else {
          copyFileSync(cvResolvedPath, cvDestPath);
        }
      }
    } else {
      // No CV for this row: the main cv.md.
      const masterCv = resolve(repoRoot, 'cv.md');
      const cvDestPath = join(outcomeDir, 'submitted_cv.md');
      if (!existsSync(cvDestPath)) {
        if (existsSync(masterCv)) {
          copyFileSync(masterCv, cvDestPath);
        } else {
          writeFileSync(cvDestPath, `# Submitted CV — #${matchedRow.num} ${matchedRow.company}\n\nNo CV source file found at ${masterCv} on ${localToday()}.\n`);
        }
      }
    }
  } finally {
    releaseOrWarn(cvLock);
  }
} catch (err) {
  if (flags.cv !== null) failExit(`Selected CV could not be archived: ${flags.cv} (${err.message})`, 'invalid-cv', 1);
  throw err;
}

// The posting, or a stub that says it is missing. A file that is there stays.
let postingArchived = false;
let resolvedPostingPath = null;
// The URL column comes before Notes: merge-tracker writes the posting there.
const cellUrl = /^https?:\/\//i.test(matchedRow.url || '') ? matchedRow.url : null;
const targetUrl = cellUrl || (matchedRow.notes && matchedRow.notes.match(/https?:\/\/[^\s|)]+/)?.[0]);
// A capture is filed by REPORT number, not by tracker number, and the two differ. Only a row without
// exactly one clear report link uses its tracker number.
const linkedReports = linkedReportNumbers(matchedRow.report, matchedRow.notes);
const captureKey = linkedReports.length === 1 ? linkedReports[0] : matchedRow.num;
// The company name as archive-posting.mjs writes it in a file name, not slugify() above: the two differ
// for names such as AT&T. 'unknown' is what it writes for a company it could not find.
const captureCompanySlug = captureSlug(matchedRow.company) || 'unknown';

// A posting that Notes already link
const notesLink = matchedRow.notes && matchedRow.notes.match(/local:(jds\/[^\s|)]+)/)?.[1];
if (notesLink) {
  const fullPath = resolve(repoRoot, notesLink);
  if (existsSync(fullPath)) {
    resolvedPostingPath = fullPath;
    postingArchived = true;
  }
}

// A capture made on an earlier day: the posting can be offline by now
if (!resolvedPostingPath) {
  const found = findCaptureForReport(resolve(repoRoot, 'jds'), captureKey, {
    companySlug: captureCompanySlug,
  });
  if (found) {
    resolvedPostingPath = found.path;
    postingArchived = true;
  }
}

// Else capture it now, under the report's number
if (!resolvedPostingPath && targetUrl) {
  try {
    execFileSync(NODE, [ARCHIVE_POSTING_SCRIPT, targetUrl, `--company=${matchedRow.company}`, `--role=${matchedRow.role}`, `--report=${captureKey}`], {
      cwd: CODE_ROOT,
      env: process.env,
      stdio: 'ignore',
      timeout: 45000,
    });
    const found = findCaptureForReport(resolve(repoRoot, 'jds'), captureKey, {
      companySlug: captureCompanySlug,
    });
    if (found) {
      resolvedPostingPath = found.path;
      postingArchived = true;
    }
  } catch {
    postingArchived = false;
  }
}

// The copy keeps the ending of the capture: a .txt named posting.pdf would not open.
if (postingArchived && resolvedPostingPath) {
  const postingDest = join(outcomeDir, `posting${extname(resolvedPostingPath) || '.pdf'}`);
  if (!existsSync(postingDest)) {
    copyFileSync(resolvedPostingPath, postingDest);
  }
} else {
  const stubContent = `# Job Posting Snapshot — Unavailable

- **Date**: ${localToday()}
- **Company**: ${matchedRow.company}
- **Role**: ${matchedRow.role}
- **Tracker #**: #${matchedRow.num}
- **URL**: ${targetUrl || 'None provided'}
- **Reason**: ${targetUrl ? 'No copy was saved. The page did not open, was no job post, or its site does not let software read it.' : 'The tracker has no link to this post.'}
`;
  const stubDest = join(outcomeDir, 'posting_missing.md');
  if (!existsSync(stubDest)) {
    writeFileSync(stubDest, stubContent);
  }
}

// The journal entry is written only after the tracker has changed.
const outcomeLogPath = join(outcomeDir, 'outcome.md');
// The person's own day: by UTC a Sunday evening in the Americas falls into the next week.
const entryHeader = `## Entry: ${localToday()}`;
const newEntry = `${entryHeader}
- **Outcome Type**: ${normalizedOutcomeKey}
- **Canonical State**: ${outcomeConfig.state}
- **Stage Reached**: ${flags.stage || 'N/A'}
- **Verbatim Feedback**:
> ${flags.feedback ? flags.feedback.replace(/\r?\n/g, '\n> ') : 'None recorded'}
- **Notes**: ${noteToAppend}
`;

const setStatusArgs = [
  SET_STATUS_SCRIPT,
  String(matchedRow.num),
  outcomeConfig.state,
  '--note', noteToAppend,
  '--force',
  '--json',
];

if (matchedRow.role) {
  setStatusArgs.push('--role', matchedRow.role);
}
if (flags['expect-status']) setStatusArgs.push('--expect-status', flags['expect-status']);

let setStatusResult = null;
// One lock around tracker and journal, so that two outcomes at once are not lost or written in the
// other order.
let journalLock;
try {
  journalLock = await acquireDirLock(`${outcomeLogPath}.lock`, {
    timeoutMs: 60_000, retryMs: 75, staleMs: 10 * 60_000, maxWaitMs: 60_000,
  });
} catch (err) {
  failExit(`Outcome journal lock unavailable (${err.message})`, 'journal-locked', 1);
}
const releaseJournal = () => releaseOrWarn(journalLock);
// failExit ends the process, so the lock is released on exit too.
process.once('exit', releaseJournal);
try {
  // Another outcome can add a note while this one waits for the lock. That is accepted, any other change
  // is not, and set-status then checks the whole row again under its own lock.
  const currentLines = readFileSync(appsFile, 'utf-8').split('\n');
  const currentColumns = resolveColumns(currentLines, parseOptions);
  const currentMatches = currentLines
    .map(line => parseTrackerRow(line, currentColumns, parseOptions))
    .filter(row => row?.num === matchedRow.num);
  const [currentRow] = currentMatches;
  const previousNotes = matchedRow.notes;
  const notesMatch = currentRow && (currentRow.notes === previousNotes
    || ['', '-', '—'].includes(previousNotes) || currentRow.notes.startsWith(`${previousNotes}; `));
  if (currentMatches.length !== 1 || !notesMatch
    || trackerRowIdentity({ ...currentRow, notes: null }) !== trackerRowIdentity({ ...matchedRow, notes: null })) {
    failExit(`Tracker #${matchedRow.num} changed while recording the outcome. Review the row before retrying.`, 'row-changed', EXIT_AMBIGUOUS);
  }
  setStatusArgs.push('--expect-row', trackerRowIdentity(currentRow));
  try {
    const statusOutput = execFileSync(NODE, setStatusArgs, { cwd: CODE_ROOT, env: process.env, encoding: 'utf-8' });
    setStatusResult = JSON.parse(statusOutput);
  } catch (err) {
    failExit(`Tracker update via set-status.mjs failed: ${err.message}`, 'tracker-update-failed', 1);
  }

  try {
    if (existsSync(outcomeLogPath)) {
      const existingLog = readFileSync(outcomeLogPath, 'utf-8');
      if (!existingLog.includes(newEntry.trim())) {
        writeFileAtomic(outcomeLogPath, existingLog.endsWith('\n') ? existingLog + '\n' + newEntry : existingLog + '\n\n' + newEntry, { mode: statSync(outcomeLogPath).mode & 0o777 });
      }
    } else {
      const initialLog = `# Application Outcome Log — ${matchedRow.company} — ${matchedRow.role} (#${matchedRow.num})

${newEntry}`;
      writeFileAtomic(outcomeLogPath, initialLog);
    }
  } catch (err) {
    failExit(`Tracker updated, but outcome journal could not be saved: ${err.message}`, 'journal-write-failed', 1);
  }
} finally {
  releaseJournal();
  process.off('exit', releaseJournal);
}

const result = {
  success: true,
  num: matchedRow.num,
  company: matchedRow.company,
  role: matchedRow.role,
  outcomeType: normalizedOutcomeKey,
  canonicalState: outcomeConfig.state,
  stage: flags.stage,
  feedback: flags.feedback,
  note: noteToAppend,
  outcomeDir,
  postingArchived,
  setStatusResult,
};

if (flags.json) {
  console.log(JSON.stringify(result, null, 2));
} else {
  console.log(`✅ Recorded outcome "${normalizedOutcomeKey}" for #${matchedRow.num} ${matchedRow.company} (${outcomeConfig.state}) in ${outcomeDir}`);
}

process.exit(EXIT_OK);
