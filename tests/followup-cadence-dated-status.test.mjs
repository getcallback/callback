// tests/followup-cadence-dated-status.test.mjs — a status cell with a date in
// it counts as its state in the follow-up cadence and the stats, however the
// date is written.
//
// followup-cadence's normalizeStatus() stripped a date only after a space, so
// `Applied 2026-01-02` was read and `Applied (2026-01-02)` was not. That row
// got no follow-ups, and stats.mjs counted it as "Unknown".
import { pass, fail, rmSync, ROOT } from './helpers.mjs';
import assert from 'node:assert';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { loadCanonicalStates } from '../engine/tracker-utils.mjs';
import { normalizeStatus, analyzeFromContent } from '../engine/followup-cadence.mjs';
import { seedFollowup } from '../engine/followup-seed.mjs';
import { computeTrackerStats } from '../engine/stats.mjs';

const ok = async (name, fn) => { try { await fn(); pass(name); } catch (e) { fail(`${name} — ${e.message}`); } };
const STATES = loadCanonicalStates(join(ROOT, 'templates', 'states.yml'));

const dated = (s) => [`${s} 2026-01-02`, `${s} (2026-01-02)`, `${s} - 2026-01-02`, `${s} – 2026-01-02`,
  `${s} — 2026-01-02`, `${s}, 2026-01-02`, `${s}: 2026-01-02`, `${s} / 2026-01-02`, `${s} on 2026-01-02`,
  `2026-01-02 ${s}`, `**${s}** (2026-01-02)`, `${s} (2026-01-02) via referral`];

const tracker = (...statuses) => [
  '# Applications Tracker', '',
  '| # | Date | Company | Role | Score | Status | PDF | Report | Notes |',
  '|---|---|---|---|---|---|---|---|---|',
  ...statuses.map((s, i) => `| ${i + 1} | 2026-01-01 | Company ${i + 1} | Engineer | 4.0/5 | ${s} | ❌ | — | |`),
  '',
].join('\n');

console.log('\nfollowup-cadence — a dated status cell counts as its state');

await ok('every states.yml spelling with a date resolves to its state id', () => {
  const wrong = [];
  let checked = 0;
  for (const state of STATES) {
    for (const spelling of [state.label, ...state.aliases]) {
      for (const cell of [spelling, ...dated(spelling)]) {
        checked++;
        if (normalizeStatus(cell) !== state.id.toLowerCase()) wrong.push(`${cell} → ${normalizeStatus(cell)}`);
      }
    }
  }
  assert.ok(checked >= 500, `expected the full states.yml vocabulary, checked ${checked} cells`);
  assert.deepStrictEqual(wrong, []);
});

await ok('a dated word that is no state is not turned into one', () => {
  const ids = new Set(STATES.map(s => s.id.toLowerCase()));
  for (const cell of ['Pending (2026-01-02)', 'Applied (referral)', '2026-01-02', '']) {
    assert.ok(!ids.has(normalizeStatus(cell)), `${JSON.stringify(cell)} → ${normalizeStatus(cell)}`);
  }
});

await ok('a dated Applied row gets the same follow-up as a plain one', () => {
  const cells = dated('Applied');
  const { entries } = analyzeFromContent(tracker('Applied', ...cells));
  assert.strictEqual(entries.length, cells.length + 1);
  const schedule = ({ status, urgency, nextFollowupDate }) => ({ status, urgency, nextFollowupDate });
  const plain = schedule(entries.find(e => e.num === 1));
  assert.strictEqual(plain.status, 'applied');
  for (const entry of entries) assert.deepStrictEqual(schedule(entry), plain, `row #${entry.num}`);
});

await ok('stats count dated rows like plain ones', () => {
  const plain = computeTrackerStats(tracker('Applied', 'Offer', 'Rejected', 'SKIP'));
  const withDates = computeTrackerStats(tracker('Applied (2026-01-02)', 'Offer - 2026-01-20', 'Rejected: 2026-01-09', 'SKIP (2026-01-02)'));
  assert.ok(!plain.byStatus.Unknown, 'the plain rows are all known');
  assert.strictEqual(plain.activeApps, 2);
  assert.deepStrictEqual(withDates, plain);
});

await ok('seedFollowup accepts a dated Applied row', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cadence-dated-test-'));
  const file = join(dir, 'applications.md');
  try {
    writeFileSync(file, tracker('Applied (2026-01-02)'));
    const seed = await seedFollowup(1, { trackerPath: file, followupsPath: join(dir, 'follow-ups.md'), profilePath: join(dir, 'profile.yml'), dryRun: true });
    assert.strictEqual(seed.seeded, true, JSON.stringify(seed));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
