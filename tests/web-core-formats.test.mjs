// The app reads these files. A change of their form must be made on both sides.
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { pass, fail, run, ROOT } from './helpers.mjs';

// The first-party web (web/) READS these exact core formats. This file
// freezes each surface's canonical shape: a PR that changes a surface must
// ALSO edit these assertions, which makes the change loud in the diff and
// forces the web-coordination step (prefer ADDITIVE — append new columns/
// statuses/blocks at the end; renaming, removing or reordering is BREAKING
// and needs the web updated in lockstep).
console.log('Core↔web contract freeze');
try {
  // The tracker URL CELL form. The header label stays `URL`; what
  // changed is the cell, which merge-tracker now writes as `[label](href)`.
  //
  // This belongs in this file for the reason the file exists: the
  // cell is read outside merge-tracker too — by the shared Node row parser and,
  // were the web ever to start reading it, the web. A reader that has not
  // learned the link form does not fail loudly; `normalizeUrl('[l](u)')` is '',
  // and '' means "no URL", so the row silently loses its exact-match dedup
  // tier. Freezing the writer AND both readers here makes any future change to
  // the form edit this assertion.
  const mergeSrc = readFileSync(join(ROOT, 'engine/merge-tracker.mjs'), 'utf-8');
  const parseSrc = readFileSync(join(ROOT, 'engine/tracker-parse.mjs'), 'utf-8');
  const urlCellReaders = [
    ["tracker-parse.mjs exports the shared extractor", /export function extractCellUrl\(/.test(parseSrc)],
    ["merge-tracker.mjs writes the cell through formatUrlCell", /put\('url', formatUrlCell\(/.test(mergeSrc)],
    ["merge-tracker.mjs reads the href before keying", /url: COLMAP\.url != null \? extractCellUrl\(/.test(mergeSrc)],
    ["tracker-parse.mjs returns the href on parsed rows", /url: extractCellUrl\(at\('url'\)\)/.test(parseSrc)],
  ];
  // The greps above prove the extraction is WRITTEN, not that it WINS. A later
  // `row.url = at('url')` in parseTrackerRow overwrote the href with the raw
  // cell after a merge from main, and every grep still passed. So also assert
  // the behaviour: the shared parser hands back the href for a linked cell.
  // scan.mjs's same-title requisition dedup reads row.url from here.
  {
    const { resolveColumns, parseTrackerRow } = await import(pathToFileURL(join(ROOT, 'engine/tracker-parse.mjs')).href);
    const href = 'https://jobs.ashbyhq.com/acme/8a65908d';
    const lines = [
      '| # | Date | Company | Role | Score | Status | PDF | Report | Notes | URL |',
      '|---|------|---------|------|-------|--------|-----|--------|-------|-----|',
      `| 1 | 2026-01-01 | Acme | Engineer | 4.0/5 | Applied | ❌ | — | n | [ashby](${href}) |`,
    ];
    const got = parseTrackerRow(lines[2], resolveColumns(lines))?.url;
    urlCellReaders.push([`parseTrackerRow returns the href for a linked cell (got ${JSON.stringify(got)})`, got === href]);
  }
  const brokenReaders = urlCellReaders.filter(([, ok]) => !ok).map(([label]) => label);
  if (brokenReaders.length === 0) {
    pass('tracker URL cell: written as a markdown link, and every reader extracts the href');
  } else {
    fail(`tracker URL cell contract broken — ${brokenReaders.join('; ')}. A reader that misses the link form reads the row as having NO url and silently drops it to fuzzy dedup`);
  }

  // scan-history.tsv header prefix (engine/lib/scan-history-columns.mjs, the
  // scanner's header and row order → the web's first_seen map)
  const { SCAN_HISTORY_COLUMNS: scanHistoryColumns } = await import(pathToFileURL(join(ROOT, 'engine/lib/scan-history-columns.mjs')).href);
  const SCAN_HISTORY_PREFIX = 'url\tfirst_seen\tportal\ttitle\tcompany\tstatus\tlocation';
  if (scanHistoryColumns.slice(0, 7).join('\t') === SCAN_HISTORY_PREFIX) {
    pass('scan-history.tsv columns keep the canonical 7-col prefix (append-only beyond it)');
  } else {
    fail('scan-history.tsv column prefix changed — BREAKING for web readers; appending new columns at the END is the additive path');
  }

  // canonical statuses (templates/states.yml → web status pills/actions)
  const statesSrc = readFileSync(join(ROOT, 'templates', 'states.yml'), 'utf-8');
  // Every id in states.yml, hardcoded ON PURPOSE — deriving this list from the
  // file it guards would make the check vacuous. It protected only 6 of the 9,
  // so `responded`, `skip` and `hired` could be deleted from states.yml and this
  // check still passed while claiming it "keeps every canonical status id".
  // The next check reads states.yml dynamically, so it inherits any such loss
  // instead of catching it: with `hired` removed both checks went green while
  // set-status.mjs would reject the terminal-success state as invalid.
  const CANONICAL_STATE_IDS = ['evaluated', 'speculative', 'applied', 'responded', 'assessment', 'interview', 'offer', 'hired', 'rejected', 'discarded', 'skip'];
  const missingStates = CANONICAL_STATE_IDS.filter((s) => !new RegExp(`^  - id: ${s}$`, 'm').test(statesSrc));
  if (missingStates.length === 0) {
    pass('templates/states.yml keeps every canonical status id (new ids may be appended)');
  } else {
    fail(`templates/states.yml lost canonical status id(s): ${missingStates.join(', ')} — BREAKING for the web status mapping`);
  }

  // The list the app falls back to when states.yml cannot be read must
  // carry every canonical state. `Hired` once drifted out of such a copy, and a
  // landed job could not be recorded.
  const aclPath = join(ROOT, 'web', 'src', 'lib', 'core', 'states.ts');
  if (existsSync(aclPath)) {
    const stateLabels = [...statesSrc.matchAll(/^\s+label:\s*"?([A-Za-z]+)"?\s*$/gm)].map((m) => m[1]);
    const aclSrc = readFileSync(aclPath, 'utf-8');
    const block = aclSrc.match(/const CANONICAL_STATES\s*=\s*\[([\s\S]*?)\]/)?.[1] ?? '';
    const present = new Set([...block.matchAll(/"([A-Za-z]+)"/g)].map((m) => m[1]));
    const missing = stateLabels.filter((label) => !present.has(label));
    if (stateLabels.length === 0) fail('templates/states.yml has no label to compare the app with');
    else if (missing.length > 0) fail(`web/src/lib/core/states.ts CANONICAL_STATES is missing: ${missing.join(', ')}`);
    else if (!/const FALLBACK[^=]*=\s*CANONICAL_STATES\b/.test(aclSrc)) fail('web/src/lib/core/states.ts FALLBACK no longer comes from CANONICAL_STATES, so nothing checks it');
    else pass('the app\'s fallback list of statuses covers every state in states.yml');
  }

  // the cadence copy is GONE — the web now derives its baseline from the
  // core. Two halves: the core must still EMIT the pure defaults that
  // the web's /api/followups/cadence reads, and the web must not quietly
  // reintroduce a local table (a fallback copy drifts exactly like the original
  // did — states.ts FALLBACK).
  {
    // Assert the EMITTED payload, not just the source text: a regex over the
    // source proves the literal is present, not that the contract the web
    // parses is intact. analyzeFromContent() is the same code path --json
    // prints, driven from strings so it needs no tracker on disk.
    const { analyzeFromContent, DEFAULT_CADENCE } = await import(pathToFileURL(join(ROOT, 'engine/followup-cadence.mjs')).href);
    const emitted = analyzeFromContent(
      '# Applications Tracker\n\n| # | Date | Company | Role | Score | Status | PDF | Report | Notes |\n' +
      '|---|------|---------|------|-------|--------|-----|--------|-------|\n' +
      '| 1 | 2026-06-01 | Acme | Engineer | 4.2/5 | Applied | ❌ | [1](../reports/001-acme.md) | t |\n',
      '',
    );
    const defaults = emitted?.cadenceDefaults;
    const cadKeys = Object.keys(DEFAULT_CADENCE);
    const schemaOk = defaults && typeof defaults === 'object'
      && cadKeys.length > 0
      && cadKeys.every((k) => k === 'interview_followups'
        ? defaults[k] === true
        : Number.isInteger(defaults[k]) && defaults[k] >= 0)
      && Object.keys(defaults).length === cadKeys.length;
    if (schemaOk) {
      pass('followup-cadence --json emits a complete cadenceDefaults for the web to derive from');
    } else {
      fail(`cadenceDefaults payload broken — the web cadence form loses its baseline: ${JSON.stringify(defaults)}`);
    }
    // Every key the web maps must exist under the core's un-suffixed spelling.
    const webKeys = ['applied_first_days', 'applied_subsequent_days', 'applied_max_followups', 'responded_initial_days', 'responded_subsequent_days', 'interview_thankyou_days'];
    const mapped = webKeys.every((k) => {
      const coreKey = k === 'applied_max_followups' ? k : k.replace(/_days$/, '');
      return Number.isInteger(defaults?.[coreKey]);
    });
    if (mapped) {
      pass('every web PROFILE_CADENCE_KEY maps onto a core cadenceDefaults key');
    } else {
      fail('the web _days key mapping no longer lines up with the core cadenceDefaults keys');
    }
    // The defaults are a CONSTANT, so an empty tracker must not withhold them.
    // That is the first-run state (onboarding creates a header-only tracker),
    // and it is precisely when the web form has no profile overrides to fall
    // back on, so a missing baseline leaves every field blank.
    const emptyEmitted = analyzeFromContent(
      '# Applications Tracker\n\n| # | Date | Company | Role | Score | Status | PDF | Report | Notes |\n' +
      '|---|------|---------|------|-------|--------|-----|--------|-------|\n',
      '',
    );
    const emptyDefaults = emptyEmitted?.cadenceDefaults;
    // Value equality, not just shape. Returning CADENCE here (defaults PLUS the
    // user's profile overrides) would satisfy every structural check while
    // handing the form one of the user's own overrides as the baseline they
    // would be reverting to, which is the mistake exactly.
    const emptyOk = emptyDefaults && typeof emptyDefaults === 'object'
      && Object.keys(emptyDefaults).length === cadKeys.length
      && cadKeys.every((k) => emptyDefaults[k] === DEFAULT_CADENCE[k]);
    if (emptyOk) {
      pass('followup-cadence emits cadenceDefaults even when the tracker is empty');
    } else {
      fail(`an empty tracker withholds cadenceDefaults, so a first-run web cadence form renders blank: ${JSON.stringify(emptyEmitted)}`);
    }
    // The error must SURVIVE alongside the defaults: a caller reads result.error
    // before it reads entries.
    if (emptyEmitted?.error === 'No applications found in tracker.') {
      pass('the empty-tracker payload still reports its error alongside the defaults');
    } else {
      fail(`the empty-tracker error was lost, so callers that branch on result.error now fall through: ${JSON.stringify(emptyEmitted)}`);
    }
    const webFollowups = join(ROOT, 'web', 'src', 'lib', 'followups.ts');
    if (existsSync(webFollowups)) {
      const webSrc = readFileSync(webFollowups, 'utf-8');
      if (!/export const CADENCE_DEFAULTS/.test(webSrc)) {
        pass('web/src/lib/followups.ts keeps no hand-copied cadence table');
      } else {
        fail('CADENCE_DEFAULTS was reintroduced in web/src/lib/followups.ts — derive from the core instead');
      }
    }
  }

  // The company/role matching key: casing artifacts fold, typed marks do not.
  {
    const { normalizeTextKey: key } = await import(pathToFileURL(join(ROOT, 'engine/tracker-parse.mjs')).href);
    const pairs = [
      // [a, b, mustMatch, why]
      ['İstanbul Tekstil', 'Istanbul Tekstil', true, 'Turkish dotted capital: the dot is an artifact of toLowerCase, not typed'],
      ['Türk İlaç', 'Türk Ilaç', true, 'same artifact mid-word'],
      ['Żubr', 'Zubr', false, 'Polish ż: the dot is a letter the user typed'],
      ['Ėmė', 'Eme', false, 'Lithuanian ė: same class as ż'],
      ['Ġenerali', 'Generali', false, 'Maltese ġ, and Generali is a different real company'],
      ['Škoda', 'Skoda', false, 'the original collision this key exists to prevent'],
      ['Nestlé', 'Nestle', false, 'accent typed by the user'],
      ['İŞ BANKASI', 'Is Bankasi', false, 'Ş is a different letter, not a casing artifact'],
    ];
    const wrong = [];
    for (const [a, b, mustMatch, why] of pairs) {
      const matched = key(a, '') === key(b, '');
      if (matched !== mustMatch) {
        wrong.push(`${JSON.stringify(a)} vs ${JSON.stringify(b)}: ${matched ? 'match' : 'differ'}, expected ${mustMatch ? 'match' : 'differ'} (${why})`);
      }
    }
    if (wrong.length === 0) {
      pass(`company-key pair semantics hold on all ${pairs.length} pairs (casing artifacts fold, typed marks do not)`);
    } else {
      fail(`company-key pair semantics BROKEN — ${wrong.length}: ${wrong.slice(0, 3).join(' | ')}`);
    }
    if (key('Škoda', ' ') !== key('Koda', ' ') && key('日本電産', ' ') !== '') pass('company keys keep Škoda apart from Koda, and Japanese names are not empty');
    else fail('the company-key rules regressed: Škoda collides with Koda, or Japanese names key to empty');
  }

} catch (e) {
  fail(`core↔web contract freeze crashed: ${e.message}`);
}
