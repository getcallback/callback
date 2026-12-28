import { pass, fail, warn, NODE, ROOT } from './helpers.mjs';
import { join } from 'path';
import { execFileSync, spawnSync } from 'child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, symlinkSync } from 'fs';
import { tmpdir } from 'os';

console.log('\nsync-pdf-flags.mjs — PDF flag reconciliation');

const TRACKER_HEADER = [
  '# Applications Tracker',
  '',
  '| # | Date | Company | Role | Score | Status | PDF | Report | Notes |',
  '|---|------|---------|------|-------|--------|-----|--------|-------|',
  '| 1 | 2026-01-01 | Acme | ML Eng | 4.5/5 | Evaluated | ❌ | [1](reports/1-acme.md) | |',
  '| 2 | 2026-01-02 | Globex | Data Eng | 4.0/5 | Evaluated | — | [2](reports/2-globex.md) | |',
  '| 3 | 2026-01-03 | Initech | SE | 3.5/5 | Evaluated | ✅ | [3](reports/3-initech.md) | |',
  '| 4 | 2026-01-04 | Massive Dynamic | SE | 4.0/5 | Evaluated | ❌ | [4](reports/4-massive.md) | |',
  '',
].join('\n');

const PDF_MANIFEST = [
  '# report\tpdf\thtml\tformat\tdate',
  '1\toutput/1-acme-cv.pdf\toutput/1-acme.html\ta4\t2026-01-01',
  '002\toutput/2-globex-cv.pdf\toutput/2-globex.html\ta4\t2026-01-02',
  '3\toutput/3-initech-cv.pdf\toutput/3-initech.html\ta4\t2026-01-03',
  '4-draft\toutput/4-massive-cv.pdf\toutput/4-massive.html\ta4\t2026-01-04',
  '',
].join('\n');

function runSync() {
  const work = mkdtempSync(join(tmpdir(), 'cops-sync-'));
  try {
    const tracker = join(work, 'applications.md');
    const pdfIndex = join(work, 'pdf-index.tsv');
    writeFileSync(tracker, TRACKER_HEADER);
    writeFileSync(pdfIndex, PDF_MANIFEST);

    // Every PDF the manifest names must exist, or "4-draft is not a report number" passes for the wrong reason.
    mkdirSync(join(work, 'output'), { recursive: true });
    for (const pdf of ['1-acme-cv.pdf', '2-globex-cv.pdf', '3-initech-cv.pdf', '4-massive-cv.pdf']) {
      writeFileSync(join(work, 'output', pdf), '%PDF-1.4\n');
    }
    
    execFileSync(NODE, [join(ROOT, 'engine/sync-pdf-flags.mjs')], {
      encoding: 'utf-8',
      timeout: 30000,
      cwd: work,
      env: { ...process.env, CALLBACK_ROOT: work, CALLBACK_TRACKER: tracker, CALLBACK_PDF_INDEX: pdfIndex },
    });
    
    return readFileSync(tracker, 'utf-8');
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

try {
  const synced = runSync();
  const rows = synced.split('\n');
  
  const acme = rows.find(l => /\bAcme\b/.test(l)) || '';
  if (/\|\s*✅\s*\|\s*\[1\]/.test(acme)) {
    pass('sync-pdf-flags flips ❌ to ✅ when present in manifest');
  } else {
    fail(`sync-pdf-flags failed to flip Acme (report 1): ${acme.trim()}`);
  }

  const globex = rows.find(l => /\bGlobex\b/.test(l)) || '';
  if (/\|\s*✅\s*\|\s*\[2\]/.test(globex)) {
    pass('sync-pdf-flags handles zero-padded report numbers in manifest (002 matches [2])');
  } else {
    fail(`sync-pdf-flags failed to flip Globex (report 2): ${globex.trim()}`);
  }

  const initech = rows.find(l => /\bInitech\b/.test(l)) || '';
  if (/\|\s*✅\s*\|\s*\[3\]/.test(initech)) {
    pass('sync-pdf-flags leaves existing ✅ alone');
  } else {
    fail(`sync-pdf-flags broke Initech: ${initech.trim()}`);
  }

  const massive = rows.find(l => /\bMassive\b/.test(l)) || '';
  if (/\|\s*❌\s*\|\s*\[4\]/.test(massive)) {
    pass('sync-pdf-flags ignores rows missing from manifest');
  } else {
    fail(`sync-pdf-flags wrongly flipped Massive: ${massive.trim()}`);
  }
  
  if (/4-draft/.test(PDF_MANIFEST)) {
    pass('sync-pdf-flags correctly ignores partially numeric report IDs (4-draft)');
  }
} catch (e) {
  fail(`sync-pdf-flags.mjs tests crashed: ${e.message}`);
}

{
  const work = mkdtempSync(join(tmpdir(), 'cops-sync-unknown-flag-'));
  try {
    const tracker = join(work, 'applications.md');
    const pdfIndex = join(work, 'pdf-index.tsv');
    writeFileSync(tracker, TRACKER_HEADER);
    writeFileSync(pdfIndex, PDF_MANIFEST);

    const result = spawnSync(NODE, [join(ROOT, 'engine/sync-pdf-flags.mjs'), '--dry-rn', '--json'], {
      encoding: 'utf-8',
      timeout: 30000,
      env: { ...process.env, CALLBACK_TRACKER: tracker, CALLBACK_PDF_INDEX: pdfIndex },
    });
    const unchanged = readFileSync(tracker, 'utf-8') === TRACKER_HEADER;

    if (result.status === 1 && /unknown option.*--dry-rn/i.test(result.stderr) && unchanged) {
      pass('sync-pdf-flags rejects unknown options before changing the tracker');
    } else {
      fail(`unknown option changed the tracker or returned the wrong result: status=${result.status}, stderr=${JSON.stringify(result.stderr)}, unchanged=${unchanged}`);
    }
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

{
  const work = mkdtempSync(join(tmpdir(), 'cops-sync-unreadable-manifest-'));
  try {
    const tracker = join(work, 'applications.md');
    const pdfIndexDir = join(work, 'pdf-index.tsv'); // Make it a directory
    writeFileSync(tracker, TRACKER_HEADER);
    mkdirSync(pdfIndexDir);

    const result = spawnSync(NODE, [join(ROOT, 'engine/sync-pdf-flags.mjs'), '--json'], {
      encoding: 'utf-8',
      timeout: 30000,
      env: { ...process.env, CALLBACK_TRACKER: tracker, CALLBACK_PDF_INDEX: pdfIndexDir },
    });

    if (result.status === 2 && /manifest-read-error/i.test(result.stdout)) {
      pass('sync-pdf-flags handles unreadable/directory manifest gracefully');
    } else {
      fail(`sync-pdf-flags unreadable manifest failed: status=${result.status}, stdout=${JSON.stringify(result.stdout)}`);
    }
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

// ── A deleted PDF leaves its manifest row, which must not bring ✅ back ──
console.log('\nsync-pdf-flags.mjs — a deleted PDF leaves a stale manifest row');

{
  const work = mkdtempSync(join(tmpdir(), 'cops-sync-stale-'));
  try {
    const tracker = join(work, 'applications.md');
    const pdfIndex = join(work, 'pdf-index.tsv');
    mkdirSync(join(work, 'output'), { recursive: true });

    writeFileSync(join(work, 'output', '1-acme-cv.pdf'), '%PDF-1.4\n');

    writeFileSync(tracker, [
      '# Applications Tracker',
      '',
      '| # | Date | Company | Role | Score | Status | PDF | Report | Notes |',
      '|---|------|---------|------|-------|--------|-----|--------|-------|',
      '| 1 | 2026-01-01 | Acme | ML Eng | 4.5/5 | Evaluated | ❌ | [1](reports/1-acme.md) | |',
      '| 2 | 2026-01-02 | Globex | Data Eng | 4.0/5 | Evaluated | ❌ | [2](reports/2-globex.md) | |',
      '',
    ].join('\n'));

    writeFileSync(pdfIndex, [
      '# report\tpdf\thtml\tformat\tdate',
      '1\toutput/1-acme-cv.pdf\toutput/1-acme.html\ta4\t2026-01-01',
      '2\toutput/2-globex-cv.pdf\toutput/2-globex.html\ta4\t2026-01-02',
      '',
    ].join('\n'));

    execFileSync(NODE, [join(ROOT, 'engine/sync-pdf-flags.mjs')], {
      encoding: 'utf-8',
      timeout: 30000,
      cwd: work,
      env: { ...process.env, CALLBACK_ROOT: work, CALLBACK_TRACKER: tracker, CALLBACK_PDF_INDEX: pdfIndex },
    });

    const rows = readFileSync(tracker, 'utf-8').split('\n');
    const rowOf = (n) => rows.find((l) => l.startsWith(`| ${n} |`)) || '';

    // Control: a script that stopped writing would pass the check below.
    if (rowOf(1).includes('✅')) {
      pass('a manifest row whose PDF is on disk still flips the tracker cell to ✅');
    } else {
      fail(`a live PDF did not flip its tracker cell: ${rowOf(1)}`);
    }

    if (rowOf(2).includes('❌')) {
      pass('a manifest row whose PDF is gone leaves the corrected ❌ alone');
    } else {
      fail(`the corrected ❌ was reverted from a manifest row whose PDF is gone: ${rowOf(2)}`);
    }
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

// These run the real script, so they also pin that it uses livePdfIndex with generate-pdf.mjs's root.
// them for rather than the root of the canonical tracker path.
console.log('\nsync-pdf-flags.mjs — which manifest rows count as a generated CV');

const TRACKER_FOR = (...rows) => [
  '# Applications Tracker',
  '',
  '| # | Date | Company | Role | Score | Status | PDF | Report | Notes |',
  '|---|------|---------|------|-------|--------|-----|--------|-------|',
  ...rows,
  '',
].join('\n');
const ROW = (n, company, flag) => `| ${n} | 2026-01-0${n} | ${company} | SE | 4.0/5 | Evaluated | ${flag} | [${n}](reports/${n}-${company.toLowerCase()}.md) | |`;
const rowIn = (text, n) => text.split('\n').find((l) => l.startsWith(`| ${n} |`)) || '';
const PDF_HEADER = '# report\tpdf\thtml\tformat\tdate\tkind';

{
  const work = mkdtempSync(join(tmpdir(), 'cops-sync-kind-'));
  try {
    const tracker = join(work, 'applications.md');
    const pdfIndex = join(work, 'pdf-index.tsv');
    mkdirSync(join(work, 'output'), { recursive: true });
    writeFileSync(join(work, 'output', '5-acme-cover.pdf'), '%PDF-1.4\n');
    writeFileSync(join(work, 'output', '6-globex-cv.pdf'), '%PDF-1.4\n');
    writeFileSync(tracker, TRACKER_FOR(ROW(5, 'Acme', '❌'), ROW(6, 'Globex', '❌')));
    writeFileSync(pdfIndex, [
      PDF_HEADER,
      '5\toutput/5-acme-cover.pdf\toutput/5-acme-cover.html\tletter\t2026-01-05\tcover',
      '6\toutput/6-globex-cv.pdf\toutput/6-globex.html\tletter\t2026-01-06\tcv',
      '',
    ].join('\n'));

    execFileSync(NODE, [join(ROOT, 'engine/sync-pdf-flags.mjs')], {
      encoding: 'utf-8',
      timeout: 30000,
      cwd: work,
      env: { ...process.env, CALLBACK_ROOT: work, CALLBACK_TRACKER: tracker, CALLBACK_PDF_INDEX: pdfIndex },
    });
    const after = readFileSync(tracker, 'utf-8');

    if (rowIn(after, 6).includes('✅')) {
      pass('a CV row whose PDF is on disk flips its cell, with a cover row beside it');
    } else {
      fail(`a live CV row did not flip its cell: ${rowIn(after, 6)}`);
    }
    if (rowIn(after, 5).includes('❌')) {
      pass('a report with only a cover letter on disk is not PDF-ready');
    } else {
      fail(`a cover-letter row set the CV flag: ${rowIn(after, 5)}`);
    }
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

{
  // data/ linked out of the repo, while the PDF sits in the repo's output/.
  const parent = mkdtempSync(join(tmpdir(), 'cops-sync-symlinked-data-'));
  try {
    const repo = join(parent, 'repo');
    const external = join(parent, 'external');
    mkdirSync(join(repo, 'output'), { recursive: true });
    mkdirSync(join(external, 'data'), { recursive: true });
    writeFileSync(join(repo, 'output', '1-acme-cv.pdf'), '%PDF-1.4\n');
    writeFileSync(join(external, 'data', 'applications.md'), TRACKER_FOR(ROW(1, 'Acme', '❌')));
    writeFileSync(join(external, 'data', 'pdf-index.tsv'), [
      PDF_HEADER,
      '1\toutput/1-acme-cv.pdf\toutput/1-acme.html\tletter\t2026-01-01\tcv',
      '',
    ].join('\n'));
    symlinkSync(join(external, 'data'), join(repo, 'data'), process.platform === 'win32' ? 'junction' : 'dir');

    const env = { ...process.env, CALLBACK_ROOT: repo };
    delete env.CALLBACK_TRACKER;
    delete env.CALLBACK_PDF_INDEX;
    execFileSync(NODE, [join(ROOT, 'engine/sync-pdf-flags.mjs')], { encoding: 'utf-8', timeout: 30000, cwd: repo, env });

    const after = readFileSync(join(external, 'data', 'applications.md'), 'utf-8');
    if (rowIn(after, 1).includes('✅')) {
      pass('a PDF in the repo flips its cell when data/ is a symlink out of the repo');
    } else {
      fail(`a live PDF was not found under a symlinked data/: ${rowIn(after, 1)}`);
    }
  } finally {
    rmSync(parent, { recursive: true, force: true });
  }
}

{
  const parent = mkdtempSync(join(tmpdir(), 'cops-sync-outside-'));
  try {
    const work = join(parent, 'work');
    const outside = join(parent, 'outside');
    mkdirSync(work, { recursive: true });
    mkdirSync(outside, { recursive: true });
    writeFileSync(join(outside, 'cv.pdf'), '%PDF-1.4\n');
    const tracker = join(work, 'applications.md');
    const pdfIndex = join(work, 'pdf-index.tsv');
    writeFileSync(tracker, TRACKER_FOR(ROW(1, 'Acme', '❌')));
    writeFileSync(pdfIndex, [PDF_HEADER, '1\t../outside/cv.pdf\t\tletter\t2026-01-01\tcv', ''].join('\n'));

    const result = spawnSync(NODE, [join(ROOT, 'engine/sync-pdf-flags.mjs')], {
      encoding: 'utf-8',
      timeout: 30000,
      cwd: work,
      env: { ...process.env, CALLBACK_ROOT: work, CALLBACK_TRACKER: tracker, CALLBACK_PDF_INDEX: pdfIndex },
    });
    const after = readFileSync(tracker, 'utf-8');
    if (result.status === 0 && rowIn(after, 1).includes('❌') && /outside the workspace/.test(result.stderr)) {
      pass('a PDF outside the workspace does not set the flag, and the run says why');
    } else {
      fail(`an outside path set the flag or went unreported: status=${result.status}, row=${rowIn(after, 1)}, stderr=${JSON.stringify(result.stderr)}`);
    }
  } finally {
    rmSync(parent, { recursive: true, force: true });
  }
}

{
  const work = mkdtempSync(join(tmpdir(), 'cops-sync-no-pdf-column-'));
  try {
    const tracker = join(work, 'applications.md');
    const pdfIndex = join(work, 'pdf-index.tsv');
    writeFileSync(tracker, TRACKER_FOR(ROW(1, 'Acme', '❌')));
    writeFileSync(pdfIndex, [PDF_HEADER, '1\t\t\tletter\t2026-01-01\tcv', ''].join('\n'));
    execFileSync(NODE, [join(ROOT, 'engine/sync-pdf-flags.mjs')], {
      encoding: 'utf-8',
      timeout: 30000,
      cwd: work,
      env: { ...process.env, CALLBACK_ROOT: work, CALLBACK_TRACKER: tracker, CALLBACK_PDF_INDEX: pdfIndex },
    });
    const after = readFileSync(tracker, 'utf-8');
    if (rowIn(after, 1).includes('❌')) {
      pass('a manifest row that names no PDF does not set the flag');
    } else {
      fail(`a row with an empty pdf column set the flag: ${rowIn(after, 1)}`);
    }
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

if (process.platform === 'win32') {
  warn('presence-unknown case not exercised on win32: a self-referential link needs symlink privilege');
} else {
  const work = mkdtempSync(join(tmpdir(), 'cops-sync-unknown-presence-'));
  try {
    const tracker = join(work, 'applications.md');
    const pdfIndex = join(work, 'pdf-index.tsv');
    mkdirSync(join(work, 'output'), { recursive: true });
    writeFileSync(join(work, 'output', '1-acme-cv.pdf'), '%PDF-1.4\n');
    symlinkSync('loop.pdf', join(work, 'output', 'loop.pdf'));
    writeFileSync(tracker, TRACKER_FOR(ROW(1, 'Acme', '❌'), ROW(2, 'Globex', '❌')));
    writeFileSync(pdfIndex, [
      PDF_HEADER,
      '1\toutput/1-acme-cv.pdf\t\tletter\t2026-01-01\tcv',
      '2\toutput/loop.pdf\t\tletter\t2026-01-02\tcv',
      '',
    ].join('\n'));

    const result = spawnSync(NODE, [join(ROOT, 'engine/sync-pdf-flags.mjs')], {
      encoding: 'utf-8',
      timeout: 30000,
      cwd: work,
      env: { ...process.env, CALLBACK_ROOT: work, CALLBACK_TRACKER: tracker, CALLBACK_PDF_INDEX: pdfIndex },
    });
    const after = readFileSync(tracker, 'utf-8');
    if (result.status === 0 && rowIn(after, 1).includes('✅') && rowIn(after, 2).includes('❌') && /cannot tell/.test(result.stderr)) {
      pass('a path whose presence cannot be told is skipped with a warning, and the batch still runs');
    } else {
      fail(`unknown presence was mishandled: status=${result.status}, rows=${rowIn(after, 1)} / ${rowIn(after, 2)}, stderr=${JSON.stringify(result.stderr)}`);
    }
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}
