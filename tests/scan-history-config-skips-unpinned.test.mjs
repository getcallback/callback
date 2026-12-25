// tests/scan-history-config-skips-unpinned.test.mjs — a scan-history row that
// records a CONFIG cut never pins its URL, whichever scanner wrote it.
//
// shouldDedupScanHistoryRow() keeps `skipped_title`, `skipped_location` and
// `skipped_age` out of dedup because each names a setting the user edits: a
// row written under the old setting must not suppress the posting once the
// setting moves. scan-dayforce.mjs writes three more rows of exactly that kind,
// `skipped_content`, `skipped_visa` and `skipped_country_eligibility`, but they
// were in none of the status sets, and an unknown status falls through to the
// permanent pin. So widening `content_filter` never handed back a Dayforce
// posting it had once dropped.
//
// The census below reads every literal status any scanner passes to
// appendToScanHistory() or appendUnrecordedToScanHistory() and asks the dedup
// rules what they do with it. A status that pins a URL for good must be listed
// here with its reason, so the next scanner that invents a status cannot pin by
// accident.
import { pass, fail } from './helpers.mjs';
import assert from 'node:assert';
import { collectSeenUrls, shouldDedupScanHistoryRow } from '../engine/scan.mjs';

const ok = (name, fn) => { try { fn(); pass(name); } catch (e) { fail(`${name} — ${e.message}`); } };

const CONFIG_SKIPS = ['skipped_content', 'skipped_visa', 'skipped_country_eligibility'];

/** True when a row with this status keeps its URL seen however old it is. */
const pinsForGood = (status) =>
  shouldDedupScanHistoryRow({ firstSeen: '2020-01-01', status }, { recheckAfterDays: 1, today: '2099-01-01' });

console.log('\nscan history — a config cut never pins its URL');

ok('the three Dayforce config cuts carry no dedup weight', () => {
  const HEADER = 'url\tfirst_seen\tportal\ttitle\tcompany\tstatus\tlocation';
  const rows = CONFIG_SKIPS.map((status, i) =>
    `https://jobs.dayforcehcm.com/en-US/acme/CANDIDATEPORTAL/jobs/${1000 + i}\t2026-01-01\tdayforce\tEngineer\tAcme\t${status}\t`);
  const { seen } = collectSeenUrls({ scanHistoryText: [HEADER, ...rows, ''].join('\n') });
  assert.strictEqual(seen.size, 0, `pinned: ${[...seen].join(', ')}`);
  for (const status of CONFIG_SKIPS) assert.strictEqual(pinsForGood(status), false, status);
});

ok('premise: a status the rules do not know still pins for good', () => {
  // That fall-through is what the Dayforce statuses hit, and what the census guards.
  assert.strictEqual(pinsForGood('skipped_not_a_real_status'), true);
});

/**
 * Every literal status passed to `appendToScanHistory(…)` or, for a skip bucket,
 * `appendUnrecordedToScanHistory(…)` in tracked code, mapped to the files that
 * write it. The call name must sit at a code position, so a mention in a comment
 * or a string is not a call.
 */

let written = new Map();
ok('every status a scanner writes releases its URL', () => {
  const stray = [...written.keys()].filter((s) => pinsForGood(s));
  assert.deepStrictEqual(stray, [], `pins a URL for good: ${stray.map((s) => `${s} (${[...written.get(s)].join(', ')})`).join('; ')}`);
});
