// The columns of the tracker are found by their names.
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { pass, fail, ROOT } from './helpers.mjs';

// Mapping columns by header name lived only in merge-tracker; followup-cadence,
// analyze-patterns still parsed by fixed index, so an inserted
// Location column mis-parsed (Location read as Score, etc.). The logic is now shared
// in tracker-parse.mjs and all four readers use it.
console.log('shared tracker-parse column mapping...');
try {
  const { resolveColumns, parseTrackerRow, LEGACY_COLMAP } = await import(pathToFileURL(join(ROOT, 'engine/tracker-parse.mjs')).href);

  const withLocation = [
    '| # | Date | Company | Role | Location | Score | Status | PDF | Report | Notes |',
    '|---|------|---------|------|----------|-------|--------|-----|--------|-------|',
    '| 7 | 2026-06-28 | Acme | Eng | Berlin | 4.5/5 | Applied | ✅ | [7](r.md) | keep |',
  ];
  const cmLoc = resolveColumns(withLocation);
  const rowLoc = parseTrackerRow(withLocation[2], cmLoc);
  if (rowLoc && rowLoc.score === '4.5/5' && rowLoc.status === 'Applied' && rowLoc.location === 'Berlin') {
    pass('tracker-parse maps columns by header — inserted Location column does not shift Score/Status');
  } else {
    fail(`tracker-parse mis-parsed a Location-column row: ${JSON.stringify(rowLoc)}`);
  }

  const legacy = [
    '| # | Date | Company | Role | Score | Status | PDF | Report | Notes |',
    '|---|------|---------|------|-------|--------|-----|--------|-------|',
    '| 8 | 2026-06-28 | Beta | PM | 3.0/5 | Evaluated | ❌ | [8](r.md) | n |',
  ];
  const rowLeg = parseTrackerRow(legacy[2], resolveColumns(legacy));
  if (rowLeg && rowLeg.score === '3.0/5' && rowLeg.status === 'Evaluated' && rowLeg.location === undefined) {
    pass('tracker-parse still parses the legacy fixed layout correctly');
  } else {
    fail(`tracker-parse broke the legacy layout: ${JSON.stringify(rowLeg)}`);
  }

  // No header row → falls back to legacy map; header/separator/stray rows → null.
  if (resolveColumns(['| 9 | … |']) === LEGACY_COLMAP &&
      parseTrackerRow(legacy[0], LEGACY_COLMAP) === null &&
      parseTrackerRow(legacy[1], LEGACY_COLMAP) === null &&
      parseTrackerRow('not a table row', LEGACY_COLMAP) === null) {
    pass('tracker-parse falls back to legacy map and rejects header/separator/non-rows');
  } else {
    fail('tracker-parse fallback / non-row rejection wrong');
  }
} catch (e) {
  fail(`tracker-parse unit test crashed: ${e.message}`);
}
