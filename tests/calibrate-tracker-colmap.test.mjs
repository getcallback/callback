/**
 * The tracker loader of calibrate.mjs reads the optional Via column.
 * A wrong column map fails silently, as "not enough data".
 *
 * Run: node tests/calibrate-tracker-colmap.test.mjs
 */

import { loadTrackerRows } from '../engine/calibrate.mjs';
import { writeFileSync, mkdtempSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { pass, fail } from './helpers.mjs';

console.log('\ncalibrate.mjs — tracker column mapping');

function ok(label, cond) {
  if (cond) pass(label);
  else fail(label);
}

const dir = mkdtempSync(join(tmpdir(), 'calibrate-colmap-'));

const withVia = `# Applications Tracker

| # | Date | Company | Via | Role | Score | Status | PDF | Report | Notes |
|---|------|---------|-----|------|-------|--------|-----|--------|-------|
| 1 | 2026-01-02 | Acme | Hays | Backend Dev | 4.5/5 | Applied | ✅ | [1](reports/1.md) | note |
| 2 | 2026-01-03 | Globex | — | Eng Lead | 2.2/5 | Rejected | ❌ | [2](reports/2.md) | note |
`;
const viaFile = join(dir, 'applications-via.md');
writeFileSync(viaFile, withVia, 'utf-8');
const viaRows = loadTrackerRows(viaFile);

ok('Via tracker: both rows load', viaRows.length === 2);
ok('Via tracker: status reads the Status column, not the score cell',
  viaRows[0].status === 'Applied' && viaRows[1].status === 'Rejected');
ok('Via tracker: score reads the Score column',
  viaRows[0].score === 4.5 && viaRows[1].score === 2.2);
ok('Via tracker: company is not shifted into Via',
  viaRows[0].company === 'Acme' && viaRows[1].company === 'Globex');

const legacy = `# Applications Tracker

| # | Date | Company | Role | Score | Status | PDF | Report | Notes |
|---|------|---------|------|-------|--------|-----|--------|-------|
| 1 | 2026-01-02 | Acme | Backend Dev | 4.5/5 | Applied | ✅ | [1](reports/1.md) | note |
`;
const legacyFile = join(dir, 'applications-legacy.md');
writeFileSync(legacyFile, legacy, 'utf-8');
const legacyRows = loadTrackerRows(legacyFile);

ok('legacy tracker: row loads', legacyRows.length === 1);
ok('legacy tracker: status still correct', legacyRows[0].status === 'Applied');
writeFileSync(legacyFile, legacy.replace('| Applied |', '| **aplicado** 2026-01-05 |'), 'utf-8');
ok('a status with a date, in another language, is the one word for it', loadTrackerRows(legacyFile)[0].status === 'Applied');
ok('legacy tracker: score still correct', legacyRows[0].score === 4.5);
ok('legacy tracker: company still correct', legacyRows[0].company === 'Acme');
