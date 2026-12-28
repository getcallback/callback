// Outcomes and captures are dated by the local day, not the UTC day.
// Each command runs in two time zones 25 hours apart, which never share a date. So no clock is frozen.

import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, existsSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { execFileSync } from 'child_process';
import { pass, fail, ROOT, NODE } from './helpers.mjs';
console.log('\noutcome + archival path — dates follow the local calendar');

const EAST = 'Pacific/Kiritimati';   // UTC+14
const WEST = 'Pacific/Midway';       // UTC-11

/**
 * Uses formatToParts(), since the order a locale prints depends on the ICU build.
 *
 * @param {string} tz - IANA zone.
 * @param {Date} [at] - Instant to read; defaults to now.
 * @returns {string} YYYY-MM-DD in `tz`.
 */
function dayIn(tz, at = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(at);
  const get = (type) => parts.find((p) => p.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

/**
 * Both ends of the call are read, because a child can finish after local midnight.
 *
 * @template T
 * @param {string} tz
 * @param {() => T} fn
 * @returns {{value: T, days: string[]}}
 */
function spanningLocalDays(tz, fn) {
  const before = dayIn(tz);
  const value = fn();
  const after = dayIn(tz);
  return { value, days: before === after ? [before] : [before, after] };
}

const utcDay = new Date().toISOString().slice(0, 10);

// If the two zones agreed, everything below would pass for nothing.
if (dayIn(EAST) !== dayIn(WEST)) {
  pass(`${EAST} and ${WEST} are on different calendar days (${dayIn(EAST)} vs ${dayIn(WEST)})`);
} else {
  fail(`${EAST} and ${WEST} report the same day — the discriminator is broken, not the code`);
}

const TRACKER = [
  '# Applications Tracker',
  '',
  '| # | Date | Company | Role | Score | Status | PDF | Report | Notes |',
  '|---|------|---------|------|-------|--------|-----|--------|-------|',
  '| 1 | 2026-07-01 | Acme Corp | Senior Backend Engineer | 4.5/5 | Interview | local:output/acme.pdf | local:reports/1-acme.md | Screen passed |',
  '',
].join('\n');

const cleanup = [];

function makeWorkspace() {
  const dir = mkdtempSync(join(tmpdir(), 'outcome-local-dates-'));
  cleanup.push(dir);
  mkdirSync(join(dir, 'data'), { recursive: true });
  writeFileSync(join(dir, 'data', 'applications.md'), TRACKER);
  writeFileSync(join(dir, 'cv.md'), '# Candidate CV\n\nSenior Engineer.\n');
  return dir;
}

/** @returns {{journalDate: string|null, ledgerDate: string|null, days: string[]}} */
function recordHire(tz) {
  const dir = makeWorkspace();
  const before = dayIn(tz);
  execFileSync(NODE, [join(ROOT, 'engine/outcome.mjs'), '1', 'hired', '--json'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 30_000,
    env: {
      ...process.env,
      TZ: tz,
      CALLBACK_ROOT: dir,
      CALLBACK_DATA_DIR: '',
      CALLBACK_TRACKER: join(dir, 'data', 'applications.md'),
    },
  });

  const outcomesDir = join(dir, 'data', 'outcomes');
  const entryDir = readdirSync(outcomesDir)[0];
  const journal = readFileSync(join(outcomesDir, entryDir, 'outcome.md'), 'utf8');
  const journalDate = (journal.match(/^## Entry: (\d{4}-\d{2}-\d{2})/m) || [])[1] ?? null;

  const ledgerPath = join(dir, 'data', 'status-log.tsv');
  const ledgerDate = existsSync(ledgerPath)
    ? (readFileSync(ledgerPath, 'utf8').trim().split('\n').pop().split('\t')[1] ?? null)
    : null;

  const after = dayIn(tz);
  return { journalDate, ledgerDate, days: before === after ? [before] : [before, after] };
}

{
  const east = recordHire(EAST);
  const west = recordHire(WEST);

  // One run writes both the journal and the ledger.
  for (const [tz, r] of [[EAST, east], [WEST, west]]) {
    if (r.journalDate && r.ledgerDate && r.journalDate === r.ledgerDate) {
      pass(`${tz}: the journal and status-log agree on the hire date (${r.journalDate})`);
    } else {
      fail(`${tz}: one invocation wrote two dates — journal ${r.journalDate}, `
        + `status-log ${r.ledgerDate}`);
    }
  }

  for (const [tz, r] of [[EAST, east], [WEST, west]]) {
    if (r.journalDate && r.days.includes(r.journalDate)) {
      pass(`${tz}: the journal entry is dated ${r.journalDate}, the local day`);
    } else {
      fail(`${tz}: journal dated ${r.journalDate}, but the run spanned local day(s) ${r.days.join(' / ')}`);
    }
  }

  if (east.journalDate !== west.journalDate) {
    pass('the journal date moves with the timezone, so it is not the UTC day');
  } else {
    fail(`both zones wrote ${east.journalDate} — that is the UTC day (${utcDay}), not a local one`);
  }
}

// --dry-run prints the real file name before any browser or network work.
{
  const dateFromModule = (tz) => execFileSync(NODE, [
    '--input-type=module', '-e',
    `import { localToday } from ${JSON.stringify(new URL('../engine/lib/local-today.mjs', import.meta.url).href)};`
    + 'process.stdout.write(localToday());',
  ], { encoding: 'utf8', env: { ...process.env, TZ: tz }, timeout: 30_000 }).trim();

  const east = spanningLocalDays(EAST, () => dateFromModule(EAST));
  const west = spanningLocalDays(WEST, () => dateFromModule(WEST));
  if (east.days.includes(east.value) && west.days.includes(west.value) && east.value !== west.value) {
    pass('archive-posting/outcome share localToday(), which tracks the local day in both zones');
  } else {
    fail(`localToday() gave ${east.value} in ${EAST} and ${west.value} in ${WEST}; `
      + `the runs spanned ${east.days.join(' / ')} and ${west.days.join(' / ')}`);
  }

  const captureName = (tz) => {
    const out = execFileSync(
      NODE,
      [join(ROOT, 'engine/archive-posting.mjs'), '--dry-run', 'https://boards.greenhouse.io/openai/jobs/123'],
      { encoding: 'utf8', env: { ...process.env, TZ: tz }, timeout: 30_000 },
    );
    return (out.match(/local:jds\/(\d{4}-\d{2}-\d{2})_/) || [])[1] ?? null;
  };

  const eastName = spanningLocalDays(EAST, () => captureName(EAST));
  const westName = spanningLocalDays(WEST, () => captureName(WEST));

  for (const [tz, r] of [[EAST, eastName], [WEST, westName]]) {
    if (r.value && r.days.includes(r.value)) {
      pass(`${tz}: the capture is named for ${r.value}, the local day`);
    } else {
      fail(`${tz}: capture named for ${r.value}, but the run spanned local day(s) ${r.days.join(' / ')}`);
    }
  }

  if (eastName.value && westName.value && eastName.value !== westName.value) {
    pass('the capture filename moves with the timezone, so it is not the UTC day');
  } else {
    fail(`both zones named the capture ${eastName.value} — the UTC day (${utcDay}), not a local one`);
  }
}

for (const dir of cleanup) rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
