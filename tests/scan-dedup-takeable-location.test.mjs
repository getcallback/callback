// One company and title in several cities: a city outside the person's places
// must not stand in for one inside them, in this scan or a later one.
import { pass, fail, ROOT, NODE, rmSync } from './helpers.mjs';
import { mkdtempSync, writeFileSync, readFileSync, existsSync, mkdirSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { execFileSync } from 'child_process';

console.log('\nscan.mjs — keep a takeable city for one company and role');

const EMPTY_TRACKER = `# Applications Tracker

| # | Date | Company | Role | Score | Status | PDF | Report | Notes |
|---|------|---------|------|-------|--------|-----|--------|-------|
`;

const PLACES = `location_filter:
  allow: ["Harbor Bay", "Remote", "United States"]
  always_allow: ["Harbor Bay"]
`;

const HISTORY_HEADER = 'url\tfirst_seen\tportal\ttitle\tcompany\tstatus\tlocation';
const SEEDED_UNTAKEABLE = `${HISTORY_HEADER}
https://boards.example.com/fixture/pebbleford\t2026-11-01\tlocal-parser\tAutomation Analyst\tLumenfield\tadded\tPebbleford, TX
`;

function pipelineUrls(dir) {
  const file = join(dir, 'data', 'pipeline.md');
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8')
    .split('\n')
    .filter((line) => /^- \[[ x]\]\s+https?:\/\//.test(line))
    .map((line) => line.match(/https?:\/\/[^\s|]+/)?.[0])
    .filter(Boolean);
}

function runScan(dir, portalsPath) {
  const env = { ...process.env, CALLBACK_ROOT: dir, CALLBACK_PORTALS: portalsPath };
  for (const key of Object.keys(env)) {
    if (key.startsWith('CALLBACK_') && key !== 'CALLBACK_ROOT' && key !== 'CALLBACK_PORTALS') delete env[key];
  }
  execFileSync(NODE, [join(ROOT, 'engine/scan.mjs'), '--quiet'], {
    cwd: ROOT,
    env,
    encoding: 'utf8',
    timeout: 30000,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function sandbox({ portalsBlock, history = '' }) {
  const dir = mkdtempSync(join(tmpdir(), 'scan-takeable-'));
  mkdirSync(join(dir, 'data'), { recursive: true });
  writeFileSync(join(dir, 'data', 'applications.md'), EMPTY_TRACKER);
  writeFileSync(join(dir, 'data', 'pipeline.md'), '# Pipeline\n\n');
  if (history) writeFileSync(join(dir, 'data', 'scan-history.tsv'), history);
  const portals = join(dir, 'portals.yml');
  writeFileSync(portals, `${portalsBlock}title_filter:
  positive:
    - "Automation Analyst"
tracked_companies:
  - name: Lumenfield
    careers_url: https://boards.example.com/fixture
    parser:
      command: node
      script: tests/fixtures/takeable-city-board.mjs
`);
  return { dir, portals };
}

function urlsOf(label, dir) {
  try {
    return pipelineUrls(dir);
  } catch (err) {
    fail(`${label} could not be read: ${err.message}`);
    return null;
  }
}

function sameHref(url, raw) {
  try {
    return new URL(url).href === new URL(raw).href;
  } catch {
    return false;
  }
}

function expectTakeable(label, urls) {
  if (!urls) return;
  const remote = urls.some((url) => sameHref(url, 'https://boards.example.com/fixture/remote'));
  const harbor = urls.filter((url) => url.includes('/harbor'));
  const pebbleford = urls.some((url) => sameHref(url, 'https://boards.example.com/fixture/pebbleford'));
  if (remote && harbor.length === 1 && !pebbleford) {
    pass(label);
  } else {
    fail(`${label}: got ${JSON.stringify(urls)}`);
  }
}

{
  const { dir, portals } = sandbox({ portalsBlock: PLACES });
  try {
    runScan(dir, portals);
    const afterFirst = urlsOf('first scan', dir);
    expectTakeable('an earlier untakeable city loses to the later allowed cities', afterFirst);
    runScan(dir, portals);
    const afterSecond = urlsOf('second scan', dir);
    expectTakeable('a later scan keeps the allowed cities and does not put the untakeable city back', afterSecond);
  } catch (err) {
    fail(`scan failed: ${err.stderr || err.message}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

{
  const { dir, portals } = sandbox({ portalsBlock: PLACES, history: SEEDED_UNTAKEABLE });
  try {
    runScan(dir, portals);
    expectTakeable('a stored untakeable city does not block a later allowed city', urlsOf('stored city scan', dir));
  } catch (err) {
    fail(`stored-city scan failed: ${err.stderr || err.message}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
