// tests/scan-history-config-skips-unpinned.test.mjs — a scan-history row that
// records a CONFIG cut never pins its URL, whichever scanner wrote it.
//
// `skipped_title`, `skipped_location` and `skipped_age` stay out of dedup because
// each names a setting the user edits: a row written under the old setting must
// not suppress the posting once the setting moves. An older version wrote three
// more rows of that kind, and they are still in people's files.
import { pass, fail } from './helpers.mjs';
import assert from 'node:assert';
import { collectSeenUrls } from '../engine/scan.mjs';

const ok = (name, fn) => { try { fn(); pass(name); } catch (e) { fail(`${name} — ${e.message}`); } };

const CONFIG_SKIPS = ['skipped_content', 'skipped_visa', 'skipped_country_eligibility'];

const seenWith = (...statuses) => collectSeenUrls({ scanHistoryText: ['url\tfirst_seen\tportal\ttitle\tcompany\tstatus\tlocation', ...statuses.map((status, i) =>
  `https://jobs.example.com/${i}\t2020-01-01\tx\tEngineer\tAcme\t${status}\t`), ''].join('\n') }).seen;

console.log('\nscan history — a config cut never pins its URL');

ok('the three config cuts carry no dedup weight', () => {
  assert.strictEqual(seenWith(...CONFIG_SKIPS).size, 0);
});

ok('premise: a status the rules do not know still pins for good', () => {
  assert.strictEqual(seenWith('skipped_not_a_real_status').size, 1);
});
