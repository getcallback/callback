import { existsSync, readdirSync, statSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { getCallbackRoot } from '../engine/path-resolver.mjs';
import { pass, fail, warn, run, runRejects, runAcrossLocalDay, lastRunFailure, formatRunFailure, NODE } from './helpers.mjs';

console.log('archive-posting.mjs');

for (const [url, expected] of [
  ['https://boards.greenhouse.io/openai/jobs/123', 'openai'],
  ['https://jobs.ashbyhq.com/ElevenLabs/abc',      'elevenlabs'],
  ['https://jobs.lever.co/retool/xyz',              'retool'],
  ['https://jobs.eu.lever.co/retool-eu/xyz',         'retool-eu'],
]) {
  const out = run(NODE, ['engine/archive-posting.mjs', '--dry-run', url]);
  const { hostname } = new URL(url);
  out?.toLowerCase().includes(expected)
    ? pass(`dry-run: company detected from ${hostname}`)
    : fail(`dry-run: company not detected from ${hostname}`);
}

const overrideOut = run(NODE, [
  'engine/archive-posting.mjs', '--dry-run',
  'https://jobs.lever.co/retool/xyz', '--company=Acme', '--role=Staff Engineer',
]);
overrideOut?.includes('Acme') && overrideOut?.includes('staff-engineer')
  ? pass('dry-run: --company and --role overrides respected')
  : fail('dry-run: --company / --role overrides not reflected in output');

// The local day, as archive-posting names the file, and across midnight if the run is.
const { out: refOut, days: refDays } = runAcrossLocalDay(NODE, ['engine/archive-posting.mjs', '--dry-run', 'https://boards.greenhouse.io/openai/jobs/123']);
refOut?.includes('local:jds/') && refDays.some((day) => refOut?.includes(day))
  ? pass('dry-run: local:jds/ reference and date emitted')
  : fail('dry-run: reference or date missing from output');

run(NODE, ['engine/archive-posting.mjs']) !== null
  ? pass('no-args: exits 0 (shows help)')
  : fail('no-args: should exit 0 and print help');

// A trailing --report must not be dropped, or the capture cannot be found again.
runRejects(NODE, ['engine/archive-posting.mjs', '--dry-run', 'https://boards.greenhouse.io/openai/jobs/123', '--report'], { stderr: '--report requires a value' })
  ? pass('trailing --report: exits non-zero instead of archiving unkeyed')
  : fail(`trailing --report: should exit 1 with "--report requires a value", not archive without a report prefix${formatRunFailure()}`);

for (const argv of [['--report', '4'], ['--report=4']]) {
  const keyed = run(NODE, ['engine/archive-posting.mjs', '--dry-run', 'https://boards.greenhouse.io/openai/jobs/123', ...argv]);
  keyed?.includes('jds/004-')
    ? pass(`${argv.join(' ')}: capture is keyed to the report`)
    : fail(`${argv.join(' ')}: capture missing the 004- report prefix`);
}

runRejects(NODE, ['engine/archive-posting.mjs', '--dry-run'], { stderr: 'No URL provided.' })
  ? pass('flag-without-url: exits non-zero (URL required)')
  : fail(`flag-without-url: should exit 1 with "No URL provided." when URL is missing${formatRunFailure()}`);

runRejects(NODE, ['engine/archive-posting.mjs', '--company=Acme'], { stderr: 'No URL provided.' })
  ? pass('--company without URL: exits non-zero')
  : fail(`--company without URL: should exit 1 with "No URL provided."${formatRunFailure()}`);

const reportEqOut = run(NODE, ['engine/archive-posting.mjs', '--dry-run', '--report=42', 'https://boards.greenhouse.io/openai/jobs/123']);
reportEqOut?.includes('jds/042-')
  ? pass('--report=N: filename carries the zero-padded report number')
  : fail('--report=N: report prefix missing from filename');

// The space form must consume its value, or it is taken as the URL.
const reportSpaceOut = run(NODE, ['engine/archive-posting.mjs', '--dry-run', '--report', '42', 'https://boards.greenhouse.io/openai/jobs/123']);
reportSpaceOut?.includes('jds/042-') && reportSpaceOut?.toLowerCase().includes('openai')
  ? pass('--report N: value consumed, URL still parsed')
  : fail('--report N: swallowed the URL or dropped the report number');

const { out: noReportOut, days: noReportDays } = runAcrossLocalDay(NODE, ['engine/archive-posting.mjs', '--dry-run', 'https://boards.greenhouse.io/openai/jobs/123']);
noReportDays.some((day) => noReportOut?.includes(`jds/${day}_`))
  ? pass('no --report: filename shape unchanged')
  : fail('no --report: filename shape regressed');

runRejects(NODE, ['engine/archive-posting.mjs', '--dry-run', '--report=abc', 'https://boards.greenhouse.io/openai/jobs/123'], { stderr: 'Invalid --report value: "abc"' })
  ? pass('--report with non-numeric value: exits non-zero')
  : fail(`--report with non-numeric value: should be rejected, not ignored${formatRunFailure()}`);

// Only the last line says why it failed: an earlier warning naming ENOTFOUND does not count.
const LIVE_TERMINAL_RE = /❌\s+(?:Failed|Fatal):\s*(.*)/g;
const LIVE_NETWORK_RE = /net::ERR_(?!BLOCKED_BY_CLIENT)|ENOTFOUND|ECONNRESET|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN|Timeout \d+ms exceeded/;
function isLiveNetworkDrop(stdout, stderr) {
  const lines = [...`${stdout}\n${stderr}`.matchAll(LIVE_TERMINAL_RE)].map(m => m[1]);
  return lines.length > 0 && lines.every(l => LIVE_NETWORK_RE.test(l));
}
const dnsWarn = 'Blocked request to restricted destination (DNS): https://cdn.example.test/x - getaddrinfo ENOTFOUND cdn.example.test';
isLiveNetworkDrop('', '   ❌  Failed: page.goto: net::ERR_CONNECTION_RESET at https://example.test')
  && isLiveNetworkDrop('', '   ❌  Failed: page.goto: Timeout 30000ms exceeded.')
  && isLiveNetworkDrop('', '❌  Fatal: getaddrinfo ENOTFOUND example.test')
  ? pass('live archive classifier: terminal connection failure warns')
  : fail('live archive classifier: terminal connection failure should warn');
!isLiveNetworkDrop(`${dnsWarn}\n`, '   ❌  Failed: refusing to archive: HTTP 404')
  && !isLiveNetworkDrop('', '   ❌  Failed: page.goto: net::ERR_BLOCKED_BY_CLIENT at https://example.test')
  && !isLiveNetworkDrop(dnsWarn, '')
  ? pass('live archive classifier: earlier network tokens and refused redirects stay failures')
  : fail('live archive classifier: only the terminal line may classify a network drop');

let hasBrowser = false;
try {
  const { chromium } = await import('playwright');
  hasBrowser = existsSync(chromium.executablePath());
} catch { /* playwright not installed */ }

if (!hasBrowser) {
  warn('archive render skipped — no Playwright browser in env');
} else {
  let liveJobUrl = null;
  try {
    const res = await fetch('https://boards-api.greenhouse.io/v1/boards/anthropic/jobs?content=false');
    const { jobs } = await res.json();
    const candidate = jobs?.[0]?.absolute_url ?? null;
    if (candidate) {
      const u = new URL(candidate);
      const allowed = new Set(['boards.greenhouse.io', 'job-boards.greenhouse.io']);
      if (u.protocol === 'https:' && allowed.has(u.hostname)) liveJobUrl = candidate;
    }
  } catch { /* offline */ }

  if (!liveJobUrl) {
    warn('archive render skipped — Greenhouse API unreachable');
  } else {
    // The suite's scratch root, not the developer's jds/.
    const JDS_DIR = join(getCallbackRoot(), 'jds');
    const startedAt = Date.now();
    const archiveOut = run('node', ['engine/archive-posting.mjs', liveJobUrl], { timeout: 60000 });

    const archiveFailure = archiveOut === null ? lastRunFailure() : null;
    // A dropped connection to a third-party site must not fail the suite.
    const networkDrop = archiveFailure && isLiveNetworkDrop(archiveFailure.stdout, archiveFailure.stderr);
    if (networkDrop) {
      warn('live archive skipped — network error reaching the live URL');
    } else if (archiveOut === null) {
      fail('live archive: script exited non-zero on live URL');
    } else {
      pass('live archive: exited 0');

      const recent = existsSync(JDS_DIR)
        ? readdirSync(JDS_DIR)
            .filter(f => f.endsWith('.pdf'))
            .filter(f => statSync(join(JDS_DIR, f)).mtimeMs >= startedAt)
        : [];

      if (recent.length === 0) {
        fail('live archive: no PDF written to jds/ during test run');
      } else {
        const pdf = join(JDS_DIR, recent[0]);
        const { size } = statSync(pdf);
        size > 50 * 1024
          ? pass(`live archive: PDF has real content (${(size / 1024).toFixed(0)} KB)`)
          : fail(`live archive: PDF suspiciously small — likely empty page (${size} bytes)`);
        unlinkSync(pdf);
      }
    }
  }
}
