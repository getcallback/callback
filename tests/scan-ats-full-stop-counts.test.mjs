// A stop inside a source reports the boards it really asked: its whole list is
// counted up front, so the unfinished tail and the retired boards come off.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { stoppedScanCounts } from '../engine/scan-ats-full.mjs';

test('a stop inside a source removes the unfinished tail and the retired boards, and adds its errors', () => {
  assert.deepEqual(stoppedScanCounts({
    totalCompaniesScanned: 100, totalErrors: 1, totalRateLimitedBoards: 1,
    entries: 100, lastDone: 40, deadBoardsSkipped: 5, errors: 2, rateLimitedBoards: 1,
  }), { totalCompaniesScanned: 35, totalErrors: 3, totalRateLimitedBoards: 2 });
});
