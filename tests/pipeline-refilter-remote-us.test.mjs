// A remote posting located only in "United States" passes the scan's location
// filter. The pending-row refilter must keep it: the row itself carries no work
// mode, so the scan records it in scan-history's work_mode column and the
// refilter reads it back from there.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatScanHistoryRow } from '../engine/scan.mjs';
import { parseScanHistoryLine } from '../engine/lib/scan-history-columns.mjs';


test('scan-history records the offer work mode when the location text names none', () => {
  const offer = { url: 'https://jobs.example.test/1', title: 'Analyst', company: 'Example Company', location: 'United States', workplaceType: 'remote' };
  assert.equal(parseScanHistoryLine(formatScanHistoryRow(offer, '2026-12-18')).work_mode, 'remote');
  const flagged = { ...offer, workplaceType: undefined, isRemote: true };
  assert.equal(parseScanHistoryLine(formatScanHistoryRow(flagged, '2026-12-18')).work_mode, 'remote');
  const unknown = { ...offer, workplaceType: undefined };
  assert.equal(parseScanHistoryLine(formatScanHistoryRow(unknown, '2026-12-18')).work_mode, '');
});

