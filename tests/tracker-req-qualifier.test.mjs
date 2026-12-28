// tests/tracker-req-qualifier.test.mjs: extractReqNumber reads past `gh_jid` in "job id gh_jid 1234567",
// or the guard for sibling roles is off for that row.
import { pass, fail } from './helpers.mjs';
import { extractReqNumber } from '../engine/tracker-parse.mjs';

console.log('\ntracker-parse — req id behind an id-parameter name');

const cases = [
  // [notes, expected id, label]
  ['job id gh_jid 1234567. see posting', '1234567', 'label + snake_case qualifier + id'],
  ['job id 1234567 (Greenhouse gh_jid)', '1234567', 'qualifier after the id (already worked)'],
  ['req JR-10423', 'JR-10423', 'documented form `req JR-10423`'],
  ['job id 88214', '88214', 'documented form `job id 88214`'],
  ['job board posting, no id here', null, 'no id → null'],
  ['job_posted_at 2026-10-01', null, 'label-prefixed snake_case word → null'],
  // Only id parameter names are skipped, so a date is never read as an id.
  ['job posted_at 2026-10-01', null, 'date behind posted_at → null'],
  ['req date_applied 2026-10-01', null, 'date behind date_applied → null'],
  ['posting first_seen: 2026-08-01', null, 'date behind first_seen → null'],
  ['req salary_min 120000', null, 'number behind a non-id word → null'],
  ['posting posting_id: 5340', '5340', 'generic id parameter name is skipped'],
];

for (const [notes, want, label] of cases) {
  const got = extractReqNumber(notes);
  got === want
    ? pass(`${label}: ${JSON.stringify(notes)} → ${JSON.stringify(got)}`)
    : fail(`${label}: ${JSON.stringify(notes)} → ${JSON.stringify(got)}, expected ${JSON.stringify(want)}`);
}
