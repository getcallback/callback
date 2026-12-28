// CALLBACK_PIPELINE and CALLBACK_SCAN_HISTORY give a second search lane its own outputs. Each
// check spawns the real scan.mjs on the local parser fixture, because paths resolve at import.
import { pass, fail, ROOT, NODE } from './helpers.mjs';
import { mkdtempSync, writeFileSync, readFileSync, existsSync, rmSync, mkdirSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { pathToFileURL } from 'url';
import { execFileSync } from 'child_process';

console.log('\nscan.mjs - pipeline and scan-history paths are env-overridable');

const TRACKER = `# Applications Tracker

| # | Date | Company | Role | Score | Status | PDF | Report | Notes |
|---|------|---------|------|-------|--------|-----|--------|-------|
`;

const PORTALS = `title_filter:
  positive:
    - "Strategic Finance"
tracked_companies:
  - name: Fixture Defense
    careers_url: https://boards.example.com/fixture
    parser:
      command: node
      script: tests/fixtures/three-city-board.mjs
`;

function makeLane() {
  const dir = mkdtempSync(join(tmpdir(), 'scan-outpaths-'));
  mkdirSync(join(dir, 'data'), { recursive: true });
  writeFileSync(join(dir, 'data', 'applications.md'), TRACKER);
  const portals = join(dir, 'portals.yml');
  writeFileSync(portals, PORTALS);
  return { dir, portals };
}

// Cleared before each spawn: a run with these exported would write fixture postings into real data.
const SCANNER_PATH_VARS = [
  'CALLBACK_PORTALS',
  'CALLBACK_PROFILE',
  'CALLBACK_PIPELINE',
  'CALLBACK_SCAN_HISTORY',
  'CALLBACK_ROOT',
  'CALLBACK_DATA_DIR',
];

const runScan = (dir, env) => {
  const childEnv = { ...process.env };
  for (const name of SCANNER_PATH_VARS) delete childEnv[name];
  // The sandbox is the data root, so this is the default behavior.
  return execFileSync(NODE, [join(ROOT, 'engine/scan.mjs')], {
    cwd: dir,
    env: { ...childEnv, CALLBACK_ROOT: dir, ...env },
    encoding: 'utf-8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
};

function entries(pipelinePath) {
  if (!existsSync(pipelinePath)) return [];
  return readFileSync(pipelinePath, 'utf-8')
    .split('\n')
    .filter((l) => /^- \[[ x]\]\s+https?:\/\//.test(l));
}

{
  const { dir, portals } = makeLane();
  try {
    runScan(dir, { CALLBACK_PORTALS: portals });
    const defaultEntries = entries(join(dir, 'data', 'pipeline.md')).length;
    const defaultHistory = existsSync(join(dir, 'data', 'scan-history.tsv'));
    if (defaultEntries > 0 && defaultHistory) {
      pass('with no override, scan still writes data/pipeline.md and data/scan-history.tsv');
    } else {
      fail(`default output paths regressed: ${defaultEntries} pipeline entr(y/ies), history file ${defaultHistory ? 'present' : 'MISSING'}`);
    }
  } catch (err) {
    fail(`default-path scan failed: ${err.message}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

{
  const { dir, portals } = makeLane();
  try {
    const lanePipeline = join(dir, 'data', 'pipeline.bridge.md');
    const laneHistory = join(dir, 'data', 'scan-history.bridge.tsv');
    runScan(dir, {
      CALLBACK_PORTALS: portals,
      CALLBACK_PIPELINE: lanePipeline,
      CALLBACK_SCAN_HISTORY: laneHistory,
    });

    const laneEntries = entries(lanePipeline).length;
    const defaultTouched = existsSync(join(dir, 'data', 'pipeline.md'))
      || existsSync(join(dir, 'data', 'scan-history.tsv'));

    if (laneEntries > 0 && existsSync(laneHistory) && !defaultTouched) {
      pass('CALLBACK_PIPELINE / CALLBACK_SCAN_HISTORY redirect both outputs, leaving the defaults untouched');
    } else {
      fail(`override did not fully redirect: ${laneEntries} lane entr(y/ies), lane history ${existsSync(laneHistory) ? 'present' : 'MISSING'}, default files ${defaultTouched ? 'WRITTEN' : 'untouched'}`);
    }
  } catch (err) {
    fail(`overridden-path scan failed: ${err.message}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// A shared history makes the second lane silently skip what the first one saw.
{
  const { dir, portals } = makeLane();
  try {
    const laneA = { pipeline: join(dir, 'data', 'pipeline.a.md'), history: join(dir, 'data', 'scan-history.a.tsv') };
    const laneB = { pipeline: join(dir, 'data', 'pipeline.b.md'), history: join(dir, 'data', 'scan-history.b.tsv') };

    runScan(dir, { CALLBACK_PORTALS: portals, CALLBACK_PIPELINE: laneA.pipeline, CALLBACK_SCAN_HISTORY: laneA.history });
    runScan(dir, { CALLBACK_PORTALS: portals, CALLBACK_PIPELINE: laneB.pipeline, CALLBACK_SCAN_HISTORY: laneB.history });

    const aCount = entries(laneA.pipeline).length;
    const bCount = entries(laneB.pipeline).length;

    const shared = join(dir, 'data', 'pipeline.shared.md');
    runScan(dir, { CALLBACK_PORTALS: portals, CALLBACK_PIPELINE: shared, CALLBACK_SCAN_HISTORY: laneA.history });
    const sharedCount = entries(shared).length;

    if (aCount > 0 && bCount === aCount && sharedCount === 0) {
      pass('separate histories let both lanes surface the same posting; a shared history suppresses it');
    } else {
      fail(`cross-lane dedup behavior unexpected: lane A ${aCount}, lane B ${bCount} (want equal and non-zero), shared-history lane ${sharedCount} (want 0)`);
    }
  } catch (err) {
    fail(`two-lane scan failed: ${err.message}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// An override outside data/ must not fail with ENOENT on its first write.
{
  const { dir, portals } = makeLane();
  try {
    const lanePipeline = join(dir, 'lanes', 'bridge', 'pipeline.md');
    const laneHistory = join(dir, 'lanes', 'bridge', 'scan-history.tsv');
    runScan(dir, {
      CALLBACK_PORTALS: portals,
      CALLBACK_PIPELINE: lanePipeline,
      CALLBACK_SCAN_HISTORY: laneHistory,
    });
    if (entries(lanePipeline).length > 0 && existsSync(laneHistory)) {
      pass('an override into a not-yet-existing directory creates it instead of failing');
    } else {
      fail('override into a new directory did not produce both outputs');
    }
  } catch (err) {
    fail(`scan into a new directory failed: ${err.message}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// The suite's own isolation. It goes through runScan(), so that dropping the clearing would fail here.
{
  const { dir, portals } = makeLane();
  const ambientRoot = mkdtempSync(join(tmpdir(), 'scan-outpaths-ambient-'));
  const ambientPipeline = join(ambientRoot, 'pipeline.md');
  const ambientHistory = join(ambientRoot, 'scan-history.tsv');
  const saved = SCANNER_PATH_VARS.map((name) => [name, process.env[name]]);
  try {
    process.env.CALLBACK_PIPELINE = ambientPipeline;
    process.env.CALLBACK_SCAN_HISTORY = ambientHistory;
    runScan(dir, { CALLBACK_PORTALS: portals });
    const laneEntries = entries(join(dir, 'data', 'pipeline.md')).length;
    const leaked = existsSync(ambientPipeline) || existsSync(ambientHistory);
    if (laneEntries > 0 && !leaked) {
      pass('an ambient CALLBACK_PIPELINE / CALLBACK_SCAN_HISTORY cannot redirect this suite');
    } else {
      fail(`suite is not isolated from the ambient environment: ${laneEntries} lane entr(y/ies), ambient files ${leaked ? 'WRITTEN': 'untouched'}`);
    }
  } catch (err) {
    fail(`ambient-environment isolation check failed: ${err.message}`);
  } finally {
    for (const [name, value] of saved) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    rmSync(dir, { recursive: true, force: true });
    rmSync(ambientRoot, { recursive: true, force: true });
  }
}


// Importing scan.mjs must not create data/. CALLBACK_ROOT must be pinned: paths anchor to it, not
// to the cwd, so without it this check would pass while the fault is live.
{
  const dir = mkdtempSync(join(tmpdir(), 'scan-outpaths-import-'));
  try {
    const scanUrl = pathToFileURL(join(ROOT, 'engine/scan.mjs')).href;
    const env = { ...process.env, CALLBACK_ROOT: dir };
    delete env.CALLBACK_SCAN_HISTORY;
    delete env.CALLBACK_PIPELINE;
    execFileSync(NODE, ['--input-type=module', '-e', `import(${JSON.stringify(scanUrl)})`], {
      cwd: dir,
      env,
      encoding: 'utf-8',
    });
    if (!existsSync(join(dir, 'data'))) {
      pass('importing scan.mjs does not create data/ as a side effect');
    } else {
      fail('importing scan.mjs created a data/ directory with no write ever requested');
    }
  } catch (err) {
    fail(`import-only spawn failed: ${err.message}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
