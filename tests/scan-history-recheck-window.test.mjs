// tests/scan-history-recheck-window.test.mjs — a closed posting can be listed
// again. `scan_history.recheck_after_days` says when a scan may look at it once
// more; without it the row keeps the posting out for good.
//
// Run:  node --test tests/scan-history-recheck-window.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shouldDedupScanHistoryRow } from '../engine/scan.mjs';

test('a recorded expired row is pinned until the configured recheck window passes', () => {
  const row = { firstSeen: '2026-07-01', status: 'skipped_expired' };

  // No TTL configured: pinned, exactly as before.
  assert.equal(shouldDedupScanHistoryRow(row, { today: '2026-08-07' }), true);

  // Inside the window: still pinned.
  assert.equal(shouldDedupScanHistoryRow(row, { recheckAfterDays: 90, today: '2026-08-07' }), true);

  // Past the window: released, so the user's recheck can reach it.
  assert.equal(shouldDedupScanHistoryRow(row, { recheckAfterDays: 30, today: '2026-08-07' }), false);
});

test('a status that describes the URL rather than the posting stays pinned', () => {
  // The recheck window says "look at this posting again". It does not say an
  // invalid URL became valid or a blocked host became reachable, so those keep
  // their permanent pin whatever the TTL is.
  for (const status of ['skipped_invalid_url', 'skipped_blocked_host']) {
    assert.equal(
      shouldDedupScanHistoryRow({ firstSeen: '2026-01-01', status }, { recheckAfterDays: 30, today: '2026-08-07' }),
      true,
      `${status} must stay pinned`,
    );
  }
});
