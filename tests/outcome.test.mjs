// tests/outcome.test.mjs — Unit test suite for outcome.mjs.
import { pass, fail, NODE, ROOT } from './helpers.mjs';
import { readFileSync, writeFileSync, mkdirSync, rmSync, existsSync, mkdtempSync, realpathSync, symlinkSync, utimesSync } from 'fs';
import { join, win32 as win32Path, posix as posixPath } from 'path';
import { tmpdir } from 'os';
import { execFileSync } from 'child_process';
import { pathIsInside } from '../engine/tracker-utils.mjs';

const OUTCOME_SCRIPT = join(ROOT, 'engine/outcome.mjs');

console.log('\noutcome.mjs — outcome recording & archiving');

function check(desc, condition, details = '') {
  if (condition) pass(desc);
  else fail(`${desc}${details ? ` (${details})` : ''}`);
}

const testDir = mkdtempSync(join(tmpdir(), 'cops-outcome-test-'));

function setupTestEnvironment() {
  rmSync(testDir, { recursive: true, force: true });
  mkdirSync(join(testDir, 'data'), { recursive: true });

  const mockTracker = `# Applications Tracker

| # | Date | Company | Role | Score | Status | PDF | Report | Notes |
|---|------|---------|------|-------|--------|-----|--------|-------|
| 1 | 2026-07-01 | Acme Corp | Senior Backend Engineer | 4.5/5 | Applied | local:output/acme.pdf | local:reports/1-acme.md | Applied online |
| 2 | 2026-07-02 | Beta Systems | Lead AI Architect | 4.8/5 | Interview | local:output/beta.pdf | local:reports/2-beta.md | Screen passed |
| 3 | 2026-07-03 | Gamma Labs | Director of Data | 4.2/5 | Applied | local:output/gamma.pdf | local:reports/3-gamma.md | Applied online |
`;
  writeFileSync(join(testDir, 'data', 'applications.md'), mockTracker);
  writeFileSync(join(testDir, 'cv.md'), '# Candidate CV\n\nSenior Engineer with 10 years experience.\n');
}

try {
  setupTestEnvironment();

  const helpOut = execFileSync(NODE, [OUTCOME_SCRIPT, '--help'], { encoding: 'utf-8' });
  check('outcome.mjs --help returns usage info', helpOut.includes('Usage: node engine/outcome.mjs'));

  try {
    execFileSync(NODE, [OUTCOME_SCRIPT, '1', 'invalid_outcome_type'], {
      cwd: testDir,
      env: { ...process.env, CALLBACK_TRACKER: join(testDir, 'data', 'applications.md') },
      encoding: 'utf-8',
      stdio: 'pipe',
    });
    fail('Invalid outcome type should fail');
  } catch (err) {
    check('Invalid outcome type rejects with exit status', err.status === 1);
  }

  try {
    execFileSync(NODE, [OUTCOME_SCRIPT, '999', 'rejected'], {
      cwd: testDir,
      env: { ...process.env, CALLBACK_TRACKER: join(testDir, 'data', 'applications.md') },
      encoding: 'utf-8',
      stdio: 'pipe',
    });
    fail('Non-existent row selector should fail');
  } catch (err) {
    check('Non-existent row selector exits with code 2', err.status === 2);
  }

  try {
    execFileSync(NODE, [OUTCOME_SCRIPT, 'Acme Corp', 'rejected'], {
      cwd: testDir,
      env: { ...process.env, CALLBACK_TRACKER: join(testDir, 'data', 'applications.md') },
      encoding: 'utf-8',
      stdio: 'pipe',
    });
    fail('A company name should be refused');
  } catch (err) {
    check('A company name is refused and nothing is written', err.status === 1 && /not a row number/.test(err.stderr) && !existsSync(join(testDir, 'data', 'outcomes')));
  }

  const outcome1Out = execFileSync(NODE, [
    OUTCOME_SCRIPT,
    '1',
    'interview_progress',
    '--stage', 'Tech Screen',
    '--feedback', 'Great feedback on system design and architecture.',
    '--json',
  ], {
    cwd: testDir,
    env: { ...process.env, CALLBACK_TRACKER: join(testDir, 'data', 'applications.md') },
    encoding: 'utf-8',
  });
  const res1 = JSON.parse(outcome1Out);
  check('Outcome execution succeeds', res1.success === true && res1.canonicalState === 'Interview');

  const outcomeDir1 = res1.outcomeDir;
  check('Creates application outcome directory', existsSync(outcomeDir1));
  check('Creates submitted_cv.md', existsSync(join(outcomeDir1, 'submitted_cv.md')));
  check('Creates posting_missing.md stub when URL absent', existsSync(join(outcomeDir1, 'posting_missing.md')));

  const log1 = readFileSync(join(outcomeDir1, 'outcome.md'), 'utf-8');
  check('Logs verbatim feedback in outcome.md', log1.includes('Great feedback on system design and architecture.'));
  check('Logs stage reached in outcome.md', log1.includes('Tech Screen'));

  const trackerContent1 = readFileSync(join(testDir, 'data', 'applications.md'), 'utf-8');
  check('Tracker row #1 status updated to Interview', trackerContent1.includes('| 1 | 2026-07-01 | Acme Corp | Senior Backend Engineer | 4.5/5 | Interview |'));

  const outcome2Out = execFileSync(NODE, [
    OUTCOME_SCRIPT,
    '1',
    'offer_received',
    '--stage', 'Final Offer',
    '--feedback', 'Received formal offer letter with comp package.',
    '--json',
  ], {
    cwd: testDir,
    env: { ...process.env, CALLBACK_TRACKER: join(testDir, 'data', 'applications.md') },
    encoding: 'utf-8',
  });
  const res2 = JSON.parse(outcome2Out);
  check('Second outcome execution succeeds', res2.canonicalState === 'Offer');

  const log2 = readFileSync(join(outcomeDir1, 'outcome.md'), 'utf-8');
  check('outcome.md preserves first entry (append-only)', log2.includes('Tech Screen'));
  check('outcome.md contains second entry', log2.includes('Final Offer') && log2.includes('Received formal offer letter'));

  const trackerContent2 = readFileSync(join(testDir, 'data', 'applications.md'), 'utf-8');
  check('Tracker row #1 status updated to Offer', trackerContent2.includes('| 1 | 2026-07-01 | Acme Corp | Senior Backend Engineer | 4.5/5 | Offer |'));

  const testMappings = [
    { type: 'hired', expectedState: 'Hired' },
    { type: 'rejected', expectedState: 'Rejected' },
    { type: 'no_response', expectedState: 'Discarded' },
    { type: 'offer_declined', expectedState: 'Discarded' },
  ];

  for (const { type, expectedState } of testMappings) {
    const out = execFileSync(NODE, [
      OUTCOME_SCRIPT,
      '2',
      type,
      '--json',
    ], {
      cwd: testDir,
      env: { ...process.env, CALLBACK_TRACKER: join(testDir, 'data', 'applications.md') },
      encoding: 'utf-8',
    });
    const parsed = JSON.parse(out);
    check(`Outcome "${type}" maps to state "${expectedState}"`, parsed.canonicalState === expectedState);
  }

  mkdirSync(join(testDir, 'output'), { recursive: true });
  writeFileSync(join(testDir, 'output', 'acme.pdf'), 'PDF-CV-CONTENT');
  const outWithPdf = execFileSync(NODE, [
    OUTCOME_SCRIPT,
    '1',
    'interview_progress',
    '--json',
  ], {
    cwd: testDir,
    env: { ...process.env, CALLBACK_TRACKER: join(testDir, 'data', 'applications.md') },
    encoding: 'utf-8',
  });
  const resWithPdf = JSON.parse(outWithPdf);
  check('Copies canonical PDF CV if present', existsSync(join(resWithPdf.outcomeDir, 'submitted_cv.pdf')));
  check('PDF CV content matches', readFileSync(join(resWithPdf.outcomeDir, 'submitted_cv.pdf'), 'utf-8') === 'PDF-CV-CONTENT');

  // Row 3 has no URL and no other use, so the live archive fallback cannot run.
  mkdirSync(join(testDir, 'jds'), { recursive: true });
  const capture = join(testDir, 'jds', '003-gamma-labs-director-of-data.txt');
  writeFileSync(capture, 'ARCHIVED-JD-BODY');
  const lastMonth = Date.now() / 1000 - 30 * 24 * 60 * 60;
  utimesSync(capture, lastMonth, lastMonth);

  const resKeyed = JSON.parse(execFileSync(NODE, [OUTCOME_SCRIPT, '3', 'rejected', '--json'], {
    cwd: testDir,
    env: { ...process.env, CALLBACK_TRACKER: join(testDir, 'data', 'applications.md') },
    encoding: 'utf-8',
  }));
  const keyedPosting = join(resKeyed.outcomeDir, 'posting.txt');
  check('Resolves a report-keyed capture from an earlier day', existsSync(keyedPosting));
  check('Copied capture keeps its own extension, not .pdf', !existsSync(join(resKeyed.outcomeDir, 'posting.pdf')));
  check('Capture content is copied verbatim', existsSync(keyedPosting) && readFileSync(keyedPosting, 'utf-8') === 'ARCHIVED-JD-BODY');
  check('No missing-posting stub when a capture resolved', !existsSync(join(resKeyed.outcomeDir, 'posting_missing.md')));
  check('Original capture is left in place', existsSync(capture));

  // A tracker at the root owns its folder as a data/ tracker does. realpath: macOS spells /var as /private/var.
  const rootLayoutDir = realpathSync(mkdtempSync(join(tmpdir(), 'cops-outcome-root-layout-')));
  try {
    const rootTracker = join(rootLayoutDir, 'applications.md');
    const customManifest = join(rootLayoutDir, 'custom', 'pdf-index.tsv');
    const indexedPdf = join(rootLayoutDir, 'output', 'root-layout.pdf');
    mkdirSync(join(rootLayoutDir, 'custom'), { recursive: true });
    mkdirSync(join(rootLayoutDir, 'output'), { recursive: true });
    writeFileSync(rootTracker, `# Applications Tracker

| # | Date | Company | Role | Score | Status | PDF | Report | Notes |
|---|------|---------|------|-------|--------|-----|--------|-------|
| 7 | 2026-07-07 | Root Corp | Platform Engineer | 4.6/5 | Applied | - | [7](reports/7-root.md) | Root layout |
`);
    writeFileSync(indexedPdf, 'ROOT-LAYOUT-PDF');
    writeFileSync(customManifest, '# report\tpdf\thtml\tformat\tdate\n7\toutput/root-layout.pdf\t\ta4\t2026-07-07\n');

    const rootResult = JSON.parse(execFileSync(NODE, [OUTCOME_SCRIPT, '7', 'rejected', '--json'], {
      cwd: rootLayoutDir,
      env: {
        ...process.env,
        CALLBACK_TRACKER: rootTracker,
        CALLBACK_PDF_INDEX: customManifest,
      },
      encoding: 'utf-8',
    }));
    const expectedDir = join(rootLayoutDir, 'data', 'outcomes', '7_root-corp_platform-engineer');
    check('Root-layout outcome directory stays under workspace/data', rootResult.outcomeDir === expectedDir);
    check('Outcome honors CALLBACK_PDF_INDEX', readFileSync(join(expectedDir, 'submitted_cv.pdf'), 'utf8') === 'ROOT-LAYOUT-PDF');
  } finally {
    rmSync(rootLayoutDir, { recursive: true, force: true });
  }

  {
    const parent = realpathSync(mkdtempSync(join(tmpdir(), 'cops-outcome-linked-data-')));
    try {
      const root = join(parent, 'workspace');
      const external = join(parent, 'external');
      mkdirSync(join(root, 'output'), { recursive: true });
      mkdirSync(join(external, 'data'), { recursive: true });
      mkdirSync(join(external, 'output'));
      symlinkSync(join(external, 'data'), join(root, 'data'), process.platform === 'win32' ? 'junction' : 'dir');
      writeFileSync(join(external, 'data', 'applications.md'), `# Applications Tracker

| # | Date | Company | Role | Score | Status | PDF | Report | Notes |
|---|------|---------|------|-------|--------|-----|--------|-------|
| 7 | 2026-07-07 | Acme | Platform Engineer | 4.6/5 | Applied | ✅ | [7](../reports/7-acme.md) | Seeded |
`);
      writeFileSync(join(external, 'data', 'pdf-index.tsv'), [
        '# report\tpdf\thtml\tformat\tdate',
        '7\toutput/acme.pdf\toutput/acme.html\ta4\t2026-07-07',
        '',
      ].join('\n'));
      writeFileSync(join(root, 'output', 'acme.pdf'), 'current pdf');
      writeFileSync(join(external, 'output', 'acme.pdf'), 'older pdf');

      const env = { ...process.env, CALLBACK_ROOT: root };
      delete env.CALLBACK_TRACKER;
      delete env.CALLBACK_PDF_INDEX;
      const archived = JSON.parse(execFileSync(NODE, [OUTCOME_SCRIPT, '7', 'rejected', '--json'], {
        cwd: root, env, encoding: 'utf-8',
      }));
      const content = readFileSync(join(archived.outcomeDir, 'submitted_cv.pdf'), 'utf8');
      check('a linked data/ archives the generated pdf from the workspace output/', content === 'current pdf', content);
    } finally {
      rmSync(parent, { recursive: true, force: true });
    }
  }

  // pathIsInside() gets path.win32 and path.posix, so both run on any system. A UNC path has no drive
  // letter and its relative() does not start with '..'.
  check('Windows UNC path is correctly rejected as outside output/',
    pathIsInside('\\\\server\\share\\cv.pdf', 'C:\\callback\\output', win32Path) === false);

  check('A UNC path actually inside a UNC output/ is still correctly accepted',
    pathIsInside('\\\\server\\share\\output\\cv.pdf', '\\\\server\\share\\output', win32Path) === true);

  check('POSIX path traversal outside output/ is still correctly rejected',
    pathIsInside('/repo/output/../etc/passwd', '/repo/output', posixPath) === false);

  check('A real POSIX path inside output/ is still correctly accepted',
    pathIsInside('/repo/output/acme.pdf', '/repo/output', posixPath) === true);

} finally {
  rmSync(testDir, { recursive: true, force: true });
}
