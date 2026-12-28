// The company and title key must last from one scan to the next. A job of an earlier scan is in scan-history and the
// pipeline, and in applications.md only later, so all three have to be read. The units go through loadDedupSnapshot, which
// reads the files, and the last checks run scan.mjs itself, because main() has to pass all three on.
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

// Every path is explicit, so nothing reads the developer's real data.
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

function seenFor(paths, today = '2026-07-20') {
  return loadDedupSnapshot({
    scanHistoryPath: paths.scanHistoryPath,
    pipelinePath: paths.pipelinePath,
    applicationsPath: paths.appsPath,
    today,
  }).seenCompanyRoles;
}

const KEY = companyRoleDedupKey('Anduril', 'Strategic Finance', 'Costa Mesa');

// A job of an earlier scan counts, although the tracker does not have it yet.
{
  const sb = sandbox({
    history: `${HISTORY_HEADER}\nhttps://ex.com/a/1\t2026-07-18\tgreenhouse\tStrategic Finance\tAnduril\tadded\tCosta Mesa\n`,
  });
  const seen = seenFor(sb);
  if (seen.has(KEY)) pass('scan-history `added` row seeds the role key (cross-run leak closed)');
  else fail(`scan-history \`added\` row did not seed the role key — got [${[...seen].join(', ')}]`);
  rmSync(sb.dir, { recursive: true, force: true });
}

// pipeline.md counts too: waiting and finished rows, with and without the optional columns.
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
    if (!seen.has(companyRoleDedupKey(co, role, place))) { ok = false; fail(`pipeline.md ${label} did not seed the key`); }
  }
  if (ok) pass('pipeline.md seeds the role key (3-col, location column, trailing segments)');
  rmSync(sb.dir, { recursive: true, force: true });
}

// Every shape of a pipeline.md line, also the older ones that a file can still hold. A closed or unsuitable job gives no
// key, or a dead posting would hide a live one.
{
  const SHAPES = [
    // What appendToPipeline writes.
    ['- [ ] https://boards.greenhouse.io/acme/jobs/1 | Acme Corp | Staff Engineer',
      ['Acme Corp', 'Staff Engineer'], 'pending entry (URL first)'],
    ['- [x] #143 | https://jobs.example.com/posting/2 | Acme Corp | AI PM | 4.2/5 | PDF ✅',
      ['Acme Corp', 'AI PM'], 'processed entry led by a report number'],
    ['- [x] [144](reports/144-acme-2026-01-01.md) | https://jobs.example.com/posting/3 | Acme Corp | Solutions Architect | 3.1/5 | PDF ❌',
      ['Acme Corp', 'Solutions Architect'], 'processed entry led by a report link'],
    // The one cell after the URL is a reason, not a company.
    ['- [x] #-- | https://jobs.example.com/posting/4 | skipped (pre-screen mismatch: not a North Star archetype)',
      null, 'pre-screen discard seeds no pair'],
    ['- [x] ~~https://jobs.example.com/posting/5 | Acme Corp | Backend Engineer~~ — posting expired (liveness sweep)',
      null, 'expired entry with a URL seeds no pair'],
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

  // A `~~…~~` inside a note does not strike out the row.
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

  const live = SHAPES.filter(([, e]) => e).map(([, e]) => companyRoleDedupKey(...e));
  const extra = [...seen].filter(k => !live.includes(k));
  if (extra.length === 0) pass('pipeline.md: expired and pre-screen shapes seed no company/role key');
  else fail(`pipeline.md: unexpected keys seeded — [${extra.join(', ')}]`);

  rmSync(sb.dir, { recursive: true, force: true });
}

// A dead URL in one city must not hide a live job in another.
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

{
  const sb = sandbox({
    history: `${HISTORY_HEADER}\nhttps://ex.com/a/1\t2026-01-01\tgreenhouse\tStrategic Finance\tAnduril\tadded\tCosta Mesa\n`,
  });
  const fresh = seenFor(sb, '2026-03-31');
  const stale = seenFor(sb, '2026-04-01');
  if (fresh.has(KEY) && !stale.has(KEY)) {
    pass('the role key holds for 89 days and not for 90');
  } else {
    fail(`90 days not honoured — on day 89: ${fresh.has(KEY)}, on day 90: ${stale.has(KEY)}`);
  }
  rmSync(sb.dir, { recursive: true, force: true });
}

// An extra column that nobody knows does not disturb the tracker.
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

// A fresh install has no scan-history and no pipeline yet.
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

// Two real scans over a board with three cities: only they show that main() passes all sources on. The board is a
// local-parser script, which must stand inside the repo, so its path starts there and the portals path is absolute.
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
      // The data root, because the output does not follow the child's cwd.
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

// A board gives no number, so there is only the company and the title. After 90 days a new URL is a new opening, but
// not when the person applied to that job. A no, from the company or from the person, ends with its job.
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
