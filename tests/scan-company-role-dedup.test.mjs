// tests/scan-company-role-dedup.test.mjs — the company+role dedupe key must
// survive between scan runs.
//
// `loadSeenUrls` reads all three dedupe sources (scan-history.tsv, pipeline.md,
// applications.md). Its company+role counterpart read applications.md alone, so
// the role key was effectively intra-run: a role surfaced by a prior scan lives
// in scan-history and pipeline, and does not reach applications.md until the
// user evaluates and applies it.
//
// The unit checks exercise `loadDedupSnapshot`, which reads the files,
// rather than the pure collector, because the defect was in which sources get
// wired in, not in how any one source is parsed. The last check is end-to-end —
// two real `scan.mjs` runs over a fixture board — because the defect is in the
// wiring between the loader and main(), which no unit test observes.
import { pass, fail, ROOT, NODE } from './helpers.mjs';
import { mkdtempSync, writeFileSync, readFileSync, existsSync, rmSync, mkdirSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { execFileSync } from 'child_process';
import { loadDedupSnapshot, companyRoleDedupKey } from '../engine/scan.mjs';

console.log('\nscan.mjs — company+role dedupe survives between runs');

const EMPTY_TRACKER = `# Applications Tracker

| # | Date | Company | Role | Score | Status | PDF | Report | Notes |
|---|------|---------|------|-------|--------|-----|--------|-------|
`;

const HISTORY_HEADER = 'url\tfirst_seen\tportal\ttitle\tcompany\tstatus\tlocation';

// Build a sandbox and return the paths, so nothing reads the developer's real
// data/ (the module-level paths are relative to process.cwd()).
function sandbox({ tracker = EMPTY_TRACKER, history = '', pipeline = '' } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'co-roledash-'));
  mkdirSync(dir, { recursive: true });
  const paths = {
    dir,
    appsPath: join(dir, 'applications.md'),
    scanHistoryPath: join(dir, 'scan-history.tsv'),
    pipelinePath: join(dir, 'pipeline.md'),
  };
  writeFileSync(paths.appsPath, tracker);
  if (history) writeFileSync(paths.scanHistoryPath, history);
  if (pipeline) writeFileSync(paths.pipelinePath, pipeline);
  return paths;
}

function seenFor(paths, policy = {}) {
  return loadDedupSnapshot(policy, undefined, {
    scanHistoryPath: paths.scanHistoryPath,
    pipelinePath: paths.pipelinePath,
    applicationsPath: paths.appsPath,
  }).seenCompanyRoles;
}

const KEY = companyRoleDedupKey('Anduril', 'Strategic Finance', undefined, 'Costa Mesa');

// ── 1. The cross-run leak ───────────────────────────────────────────────────
// The regression itself: a role recorded as `added` in scan-history seeds the
// key even though it has not reached the tracker yet.
{
  const sb = sandbox({
    history: `${HISTORY_HEADER}\nhttps://ex.com/a/1\t2026-07-18\tgreenhouse\tStrategic Finance\tAnduril\tadded\tCosta Mesa\n`,
  });
  const seen = seenFor(sb);
  if (seen.has(KEY)) pass('scan-history `added` row seeds the role key (cross-run leak closed)');
  else fail(`scan-history \`added\` row did not seed the role key — got [${[...seen].join(', ')}]`);
  rmSync(sb.dir, { recursive: true, force: true });
}

// ── 2. pipeline.md seeds the key ────────────────────────────────────────────
// Both the pending form and the processed strikethrough form, with and without
// the optional trailing columns.
{
  const sb = sandbox({
    pipeline: [
      '- [ ] https://ex.com/a/1 | Anduril | Strategic Finance | Costa Mesa',
      '- [ ] https://ex.com/b/2 | Brex | BizOps Manager',
      '- [x] https://ex.com/c/3 | Harvey | GTM Finance Lead | NY | $200k | posted: 2026-07-01',
    ].join('\n') + '\n',
  });
  const seen = seenFor(sb);
  const want = [
    ['Anduril', 'Strategic Finance', 'with location column', 'Costa Mesa'],
    ['Brex', 'BizOps Manager', 'bare 3-column form'],
    ['Harvey', 'GTM Finance Lead', 'checked row with trailing segments', 'NY'],
  ];
  let ok = true;
  for (const [co, role, label, place] of want) {
    if (!seen.has(companyRoleDedupKey(co, role, undefined, place))) { ok = false; fail(`pipeline.md ${label} did not seed the key`); }
  }
  if (ok) pass('pipeline.md seeds the role key (3-col, location column, trailing segments)');
  rmSync(sb.dir, { recursive: true, force: true });
}

// ── 3. Every documented pipeline.md line shape ──────────────────────────────
// The gate above only ever exercised the shape `appendToPipeline` writes — the
// one line that leads with the URL. Five other shapes are documented across the
// modes, and the old positional regex read `\S+` as the URL cell on all of them,
// shifting both captures one column left and seeding a *wrong* key rather than
// merely missing one. Cases are transcribed from the docs that specify them, so
// this fails if the documented format changes.
//
// Seeding is deliberately asymmetric, mirroring the `status !== 'added'` rule
// the scan-history source applies above: live entries seed a pair, expired
// (`~~…~~`) and pre-screen-discard entries seed none.
{
  const SHAPES = [
    // modes/pipeline.md → "Format of pipeline.md" (what appendToPipeline writes).
    ['- [ ] https://boards.greenhouse.io/acme/jobs/1 | Acme Corp | Staff Engineer',
      ['Acme Corp', 'Staff Engineer'], 'pending entry (URL first)'],
    // modes/pipeline.md → workflow step 2f and the "Processed" example.
    ['- [x] #143 | https://jobs.example.com/posting/2 | Acme Corp | AI PM | 4.2/5 | PDF ✅',
      ['Acme Corp', 'AI PM'], 'processed entry led by a report number'],
    // reconcile-pipeline.mjs → the line it writes when moving an entry to Processed.
    ['- [x] [144](reports/144-acme-2026-01-01.md) | https://jobs.example.com/posting/3 | Acme Corp | Solutions Architect | 3.1/5 | PDF ❌',
      ['Acme Corp', 'Solutions Architect'], 'processed entry led by a report link'],
    // modes/pipeline.md → pre-screen gate. One cell follows the URL, and it is a
    // discard reason; the old regex keyed on `{url}::skipped (pre-screen…)`.
    ['- [x] #-- | https://jobs.example.com/posting/4 | skipped (pre-screen mismatch: not a North Star archetype)',
      null, 'pre-screen discard seeds no pair'],
    // modes/pipeline.md → liveness sweep step 3.
    ['- [x] ~~https://jobs.example.com/posting/5 | Acme Corp | Backend Engineer~~ — posting expired (liveness sweep)',
      null, 'expired entry with a URL seeds no pair'],
    // modes/oferta.md → liveness gate; modes/auto-pipeline.md → Step 0.5 / 0.6.
    ['- [x] ~~Acme Corp | Data Engineer~~ — oferta nieaktywna',
      null, 'expired entry without a URL seeds no pair'],
  ];

  const sb = sandbox({ pipeline: SHAPES.map(([line]) => line).join('\n') + '\n' });
  const seen = seenFor(sb);

  for (const [, expected, label] of SHAPES) {
    if (expected) {
      if (seen.has(companyRoleDedupKey(...expected))) pass(`pipeline.md: ${label}`);
      else fail(`pipeline.md: ${label} — expected key ${companyRoleDedupKey(...expected)}`);
    }
  }

  // Strikethrough is read at the entry boundary, not line-wide. A documented
  // `note:` column may carry its own `~~…~~`, and a whole-line check would strip
  // that live entry of its pair — re-opening the duplicate-resurfacing this PR
  // exists to close.
  {
    const noted = sandbox({
      pipeline: '- [ ] https://ex.com/n/1 | Anduril | Data Engineer | note: replaces ~~old req~~\n',
    });
    if (seenFor(noted).has(companyRoleDedupKey('Anduril', 'Data Engineer'))) {
      pass('pipeline.md: a `note:` column containing ~~strikethrough~~ still seeds a live pair');
    } else {
      fail('a live entry lost its pair because a trailing note contained ~~strikethrough~~');
    }
    rmSync(noted.dir, { recursive: true, force: true });
  }

  // The negative half matters as much as the positive one: a fix that parsed all
  // six shapes uniformly would let a dead posting bury a live req.
  const live = SHAPES.filter(([, e]) => e).map(([, e]) => companyRoleDedupKey(...e));
  const extra = [...seen].filter(k => !live.includes(k));
  if (extra.length === 0) pass('pipeline.md: expired and pre-screen shapes seed no company/role key');
  else fail(`pipeline.md: unexpected keys seeded — [${extra.join(', ')}]`);

  rmSync(sb.dir, { recursive: true, force: true });
}

// ── 4. URL-level failures must NOT seed ─────────────────────────────────────
// skipped_expired is not evidence the role was surfaced. Seeding from it would
// let a dead Costa Mesa URL permanently bury a live DC req; because an expired
// posting is recorded as skipped_expired rather than added, this self-heals.
{
  for (const status of ['skipped_expired', 'skipped_invalid_url', 'skipped_blocked_host']) {
    const sb = sandbox({
      history: `${HISTORY_HEADER}\nhttps://ex.com/a/1\t2026-07-18\tgreenhouse\tStrategic Finance\tAnduril\t${status}\tCosta Mesa\n`,
    });
    const seen = seenFor(sb);
    if (!seen.has(KEY)) pass(`\`${status}\` does not seed the role key (variant can resurface)`);
    else fail(`\`${status}\` seeded the role key — a dead URL would bury a live req`);
    rmSync(sb.dir, { recursive: true, force: true });
  }
}

// ── 5. Seeding honours the recheck TTL ──────────────────────────────────────
// The role key mirrors the URL key, so it must not outlive it.
{
  const sb = sandbox({
    history: `${HISTORY_HEADER}\nhttps://ex.com/a/1\t2026-01-01\tgreenhouse\tStrategic Finance\tAnduril\tadded\tCosta Mesa\n`,
  });
  const fresh = seenFor(sb, { recheckAfterDays: 30, today: '2026-01-10' });
  const stale = seenFor(sb, { recheckAfterDays: 30, today: '2026-06-01' });
  if (fresh.has(KEY) && !stale.has(KEY)) {
    pass('role key honours scan_history.recheck_after_days (cannot outlive the URL key)');
  } else {
    fail(`recheck TTL not honoured — inside window: ${fresh.has(KEY)}, past window: ${stale.has(KEY)}`);
  }
  rmSync(sb.dir, { recursive: true, force: true });
}

// ── 6. applications.md still seeds (no regression) ──────────────────────────
// Header-aware parse must keep working, including a customized layout
// with an extra column that no consumer recognizes.
{
  const sb = sandbox({
    tracker: `# Applications Tracker

| # | Date | Company | Priority | Role | Score | Status | PDF | Report | Notes |
|---|------|---------|----------|------|-------|--------|-----|--------|-------|
| 1 | 2026-01-01 | Anduril | high | Strategic Finance | 4.0/5 | Applied | ✅ | — | seed row |
`,
  });
  const seen = seenFor(sb);
  if (seen.has(companyRoleDedupKey('Anduril', 'Strategic Finance')) && seen.size === 1) {
    pass('applications.md still seeds the key, unknown extra column skipped');
  } else {
    fail(`applications.md seeding regressed — [${[...seen].join(', ')}]`);
  }
  rmSync(sb.dir, { recursive: true, force: true });
}

// ── 7. Header and separator cells are not roles ─────────────────────────────
{
  const sb = sandbox({
    history: `${HISTORY_HEADER}\nhttps://ex.com/a/1\t2026-07-18\tgreenhouse\tStrategic Finance\tAnduril\tadded\tCosta Mesa\n`,
    pipeline: '- [ ] https://ex.com/z/9 | --- | :---:\n',
  });
  const seen = seenFor(sb);
  const garbage = [...seen].filter(k => /^[-:]+::|::[-:]+$|^company::/.test(k));
  if (garbage.length === 0) pass('header and markdown-separator cells never become keys');
  else fail(`garbage keys seeded: [${garbage.join(', ')}]`);
  rmSync(sb.dir, { recursive: true, force: true });
}

// ── 8. Absent sources are not an error ──────────────────────────────────────
// A fresh install has no scan-history or pipeline yet.
{
  const sb = sandbox();
  try {
    const seen = seenFor(sb);
    if (seen.size === 0) pass('absent scan-history/pipeline degrade to an empty set');
    else fail(`expected an empty set on a fresh install — got [${[...seen].join(', ')}]`);
  } catch (err) {
    fail(`absent sources threw: ${err.message}`);
  }
  rmSync(sb.dir, { recursive: true, force: true });
}

// ── 9. END-TO-END: two real scan runs over a three-city board ───────────────
// The only check here that would have caught the original bug. Every unit above
// passes against a build where main() simply never passes the extra sources —
// the defect lived in the wiring, so it has to be observed through the CLI.
//
// scan.mjs resolves data/ relative to process.cwd(), so the child runs with cwd
// pinned to a sandbox. The fixture board is reached through local-parser, which
// requires an in-repo script (realpath-guarded) and runs it with cwd at the repo
// root — hence the repo-relative `script:` against an absolute portals path.
// No network is involved.
{
  const dir = mkdtempSync(join(tmpdir(), 'scan-e2e-'));
  try {
    mkdirSync(join(dir, 'data'), { recursive: true });
    writeFileSync(join(dir, 'data', 'applications.md'), `# Applications Tracker

| # | Date | Company | Role | Score | Status | PDF | Report | Notes |
|---|------|---------|------|-------|--------|-----|--------|-------|
`);
    writeFileSync(join(dir, 'data', 'pipeline.md'), '# Pipeline\n\n');

    const portals = join(dir, 'portals.yml');
    writeFileSync(portals, `title_filter:
  positive:
    - "Strategic Finance"
tracked_companies:
  - name: Fixture Defense
    careers_url: https://boards.example.com/fixture
    parser:
      command: node
      script: tests/fixtures/three-city-board.mjs
`);

    const scan = () => execFileSync(NODE, [join(ROOT, 'engine/scan.mjs')], {
      cwd: dir,
      // The sandbox is the lane's data root: scan's output defaults are
      // anchored to CALLBACK_ROOT, not to the child's cwd.
      env: { ...process.env, CALLBACK_ROOT: dir, CALLBACK_PORTALS: portals },
      encoding: 'utf-8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const entries = () => {
      const p = join(dir, 'data', 'pipeline.md');
      if (!existsSync(p)) return [];
      return readFileSync(p, 'utf-8').split('\n').filter(l => /^- \[[ x]\]\s+https?:\/\//.test(l));
    };

    scan();
    const afterFirst = entries().length;
    scan();
    const afterSecond = entries().length;

    if (afterFirst === 3 && afterSecond === 3) {
      pass('one title in three cities is three jobs, and a second scan adds none');
    } else {
      fail(`one title in three cities: ${afterFirst} entries after run 1, ${afterSecond} after run 2 (want 3 and 3)`);
    }
  } catch (err) {
    fail(`e2e scan run failed: ${err.message}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// ── 10. END-TO-END: a job posted again long after ───────────────────────────
// A board gives no number, so the company and the title are all there is. After
// 90 days a new URL is a new opening, but not when the person applied to that
// job. The company's no, or the person's, ends with the job it was about.
{
  const OLD = 'https://boards.example.com/fixture/900';
  const daysAgo = (n) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);
  const tracked = (role, { url = '', age = 400, status = 'Applied' } = {}) => `| # | Date | Company | Role | Score | Status | PDF | Report | Notes | URL |
|---|------|---------|------|-------|--------|-----|--------|-------|-----|
| 1 | ${daysAgo(age)} | Fixture Defense | ${role} | 4.0/5 | ${status} | ✅ | — | | ${url} |\n`;
  const CASES = [
    ['still waiting after 400 days, so the new post is shown', { age: 400, box: ' ' }, true],
    ['first seen 60 days ago, so it is the same job', { age: 60, box: ' ' }, false],
    ['turned down 400 days ago, so it stays known', { age: 400, box: 'x' }, false],
    ['applied to 400 days ago, so it stays known', { age: 400, tracker: tracked('Strategic Finance Manager') }, false],
    ['prepared 400 days ago and never sent, so the new post is shown', { age: 400, box: ' ', tracker: tracked('Strategic Finance Manager', { url: OLD, status: 'Evaluated' }) }, true],
    ['prepared 60 days ago, so it is the same job', { age: 400, box: ' ', tracker: tracked('Strategic Finance Manager', { age: 60, status: 'Evaluated' }) }, false],
    ['answered 60 days ago, so it is the same job', { age: 400, box: ' ', tracker: tracked('Strategic Finance Manager', { age: 60, status: 'Rejected' }) }, false],
    ...['Rejected', 'Discarded', 'SKIP', 'Hired'].map((status) => [`${status} 400 days ago, so the new post is shown`, { age: 400, box: ' ', tracker: tracked('Strategic Finance Manager', { url: OLD, status }) }, true]),
    ...['Responded', 'Interview', 'Offer'].map((status) => [`${status} 400 days ago, so it stays known`, { age: 400, box: ' ', tracker: tracked('Strategic Finance Manager', { status }) }, false]),
    ['applied to under another title, so its link keeps it known', { age: 400, box: ' ', tracker: tracked('Finance Manager', { url: OLD }) }, false],
  ];
  for (const [label, { age, box, tracker = EMPTY_TRACKER }, wanted] of CASES) {
    const dir = mkdtempSync(join(tmpdir(), 'scan-again-'));
    try {
      mkdirSync(join(dir, 'data'));
      writeFileSync(join(dir, 'data', 'applications.md'), tracker);
      writeFileSync(join(dir, 'data', 'pipeline.md'), `# Pipeline\n\n## Pending\n\n${box ? `- [${box}] ${OLD} | Fixture Defense | Strategic Finance Manager\n` : ''}`);
      writeFileSync(join(dir, 'data', 'scan-history.tsv'), `${HISTORY_HEADER}\n${OLD}\t${daysAgo(age)}\tlocal-parser\tStrategic Finance Manager\tFixture Defense\tadded\tCosta Mesa, CA\n`);
      const portals = join(dir, 'portals.yml');
      writeFileSync(portals, `title_filter:
  positive:
    - "Strategic Finance"
tracked_companies:
  - name: Fixture Defense
    careers_url: https://boards.example.com/fixture
    parser:
      command: node
      script: tests/fixtures/three-city-board.mjs
`);
      execFileSync(NODE, [join(ROOT, 'engine/scan.mjs')], { cwd: dir, env: { ...process.env, CALLBACK_ROOT: dir, CALLBACK_PORTALS: portals }, stdio: ['ignore', 'pipe', 'pipe'] });
      const shown = /fixture\/100\d/.test(readFileSync(join(dir, 'data', 'pipeline.md'), 'utf-8'));
      if (shown === wanted) pass(`posted again: ${label}`);
      else fail(`posted again: ${label} — the new post was ${shown ? '' : 'not '}added`);
    } catch (err) {
      fail(`posted again: ${label} — ${err.message}`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
}
