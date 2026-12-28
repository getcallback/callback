// A CALLBACK_TRACKER in the developer's shell outranks CALLBACK_ROOT and must not reach the
// suite, or a test writer changes their real tracker.
import { pass, fail, ROOT, NODE, rmSync } from './helpers.mjs';
import { execFileSync } from 'child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

console.log('\ntest suite — an inherited CALLBACK_TRACKER does not reach it');

const HEADER = '# Applications Tracker\n\n| # | Date | Company | Role | Score | Status | PDF | Report | Notes |\n|---|------|---------|------|-------|--------|-----|--------|-------|\n';
const ROW = '| 1 | 2026-01-01 | Acme Widgets | Coordinator | 4.0/5 | **Applied** | ❌ | — | note |\n';

const dir = mkdtempSync(join(tmpdir(), 'co-inherited-tracker-'));
try {
  // A cell the writer would rewrite.
  const outside = join(dir, 'theirs');
  mkdirSync(outside);
  const inherited = join(outside, 'applications.md');
  writeFileSync(inherited, HEADER + ROW);

  const fixtureRoot = join(dir, 'fixture');
  mkdirSync(join(fixtureRoot, 'data'), { recursive: true });
  const fixtureTracker = join(fixtureRoot, 'data', 'applications.md');
  writeFileSync(fixtureTracker, HEADER + ROW);

  const env = { ...process.env, CALLBACK_TRACKER: inherited };
  delete env.CALLBACK_ROOT;
  delete env.CALLBACK_DATA_DIR;
  const out = execFileSync(NODE, [join(ROOT, 'tests', 'fixtures', 'writer-under-fixture-root.mjs'), fixtureRoot], {
    cwd: ROOT,
    env,
    encoding: 'utf-8',
  });

  const resolved = (out.match(/^RESOLVED=(.*)$/m) || [])[1] || '';
  if (resolved === join(fixtureRoot, 'data', 'applications.md')) {
    pass('with the helpers loaded, a fixture root resolves to its own tracker');
  } else {
    fail(`the inherited override still decides the tracker: resolved ${resolved}`);
  }

  if (readFileSync(inherited, 'utf-8') === HEADER + ROW) {
    pass('a writer run against the fixture root leaves the inherited tracker untouched');
  } else {
    fail(`the inherited tracker was rewritten: ${JSON.stringify(readFileSync(inherited, 'utf-8').split('\n')[4])}`);
  }

  // Or a writer that did nothing would pass.
  const fixtureAfter = readFileSync(fixtureTracker, 'utf-8');
  if (fixtureAfter.includes('| Responded |') && !fixtureAfter.includes('**Applied**')) {
    pass('the writer changed the fixture tracker instead (control)');
  } else {
    fail(`the writer did not touch the fixture tracker: ${JSON.stringify(fixtureAfter.split('\n')[4])}`);
  }
} catch (err) {
  fail(`inherited-tracker test could not run: ${err.message}`);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
