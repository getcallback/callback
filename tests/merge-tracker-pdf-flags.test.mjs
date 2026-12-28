// The PDF mark in the tracker follows the list of PDFs.
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { ADDITION_LABELS, pass, fail, run, rmSync, NODE } from './helpers.mjs';

// generate-pdf.mjs can run after the tracker row already exists. The
// gitignored data/pdf-index.tsv manifest is the source of truth that the row's
// PDF was generated, so merge-tracker should flip only matching ❌ cells to ✅.
console.log('merge-tracker PDF flag sync from data/pdf-index.tsv...');
try {
  // A manifest row only means PDF-ready while its file is on disk, so a
  // fixture lists the files it expects to exist. The deleted-PDF cases live in
  // tests/merge-tracker.test.mjs.
  const runPdfSyncFixture = (name, trackerRow, pdfIndex = null, additions = [], pdfFiles = []) => {
    const tmp = mkdtempSync(join(tmpdir(), `callback-merge-pdf-${name}-`));
    mkdirSync(join(tmp, 'data'), { recursive: true });
    const additionsDir = join(tmp, 'additions');
    const tracker = join(tmp, 'data', 'applications.md');
    writeFileSync(tracker,
      '# Applications Tracker\n\n' +
      '| # | Date | Company | Role | Score | Status | PDF | Report | Notes |\n' +
      '|---|------|---------|------|-------|--------|-----|--------|-------|\n' +
      trackerRow + '\n');
    if (pdfIndex !== null) writeFileSync(join(tmp, 'data', 'pdf-index.tsv'), pdfIndex);
    for (const file of pdfFiles) {
      mkdirSync(dirname(join(tmp, file)), { recursive: true });
      writeFileSync(join(tmp, file), '%PDF-1.4\n');
    }
    if (additions.length > 0) {
      mkdirSync(additionsDir, { recursive: true });
      for (const addition of additions) {
        writeFileSync(join(additionsDir, addition.name), addition.content);
      }
    }

    try {
    const result = run(NODE, ['engine/merge-tracker.mjs'], {
      env: { ...process.env, CALLBACK_TRACKER: tracker, CALLBACK_ADDITIONS: additionsDir },
    });
    const merged = readFileSync(tracker, 'utf-8');
    return { result, merged };
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  };

  const matching = runPdfSyncFixture(
    'match',
    '| 7 | 2026-01-04 | Acme | Engineer | 4.2/5 | Evaluated | ❌ | [12](../reports/012-acme-2026-01-04.md) | ok |',
    '# report\tpdf\thtml\tformat\tdate\n' +
      '012\toutput/cv-acme.pdf\toutput/cv-acme.html\tletter\t2026-01-04\n',
    [],
    ['output/cv-acme.pdf'],
  );
  if (matching.result !== null && matching.merged.includes('| ✅ | [12](../reports/012-acme-2026-01-04.md) |')) {
    pass('merge-tracker flips a stale ❌ PDF cell when pdf-index.tsv has the row report number');
  } else {
    fail('merge-tracker did not flip the matching PDF cell from ❌ to ✅');
  }

  const nonMatching = runPdfSyncFixture(
    'miss',
    '| 8 | 2026-01-05 | Globex | Analyst | 3.8/5 | Evaluated | ❌ | [22](../reports/022-globex-2026-01-05.md) | ok |',
    '# report\tpdf\thtml\tformat\tdate\n' +
      '023\toutput/cv-other.pdf\toutput/cv-other.html\tletter\t2026-01-05\n',
  );
  if (nonMatching.result !== null && nonMatching.merged.includes('| ❌ | [22](../reports/022-globex-2026-01-05.md) |')) {
    pass('merge-tracker leaves PDF ❌ when the report number is absent from pdf-index.tsv');
  } else {
    fail('merge-tracker produced a false-positive PDF sync for a missing report number');
  }

  const missingManifest = runPdfSyncFixture(
    'missing',
    '| 9 | 2026-01-06 | Initech | Manager | 3.9/5 | Evaluated | ❌ | [31](../reports/031-initech-2026-01-06.md) | ok |',
  );
  if (missingManifest.result !== null && missingManifest.merged.includes('| ❌ | [31](../reports/031-initech-2026-01-06.md) |')) {
    pass('merge-tracker runs successfully when data/pdf-index.tsv does not exist');
  } else {
    fail('merge-tracker crashed or changed the PDF cell when pdf-index.tsv was missing');
  }

  const newAddition = runPdfSyncFixture(
    'new-addition',
    '',
    '# report\tpdf\thtml\tformat\tdate\n' +
      '041\toutput/cv-umbrella.pdf\toutput/cv-umbrella.html\tletter\t2026-01-07\n',
    [{
      name: '001-umbrella.tsv',
      content: ADDITION_LABELS + '1\t2026-01-07\tUmbrella\tEngineer\tEvaluated\t4.1/5\t❌\t[41](../reports/041-umbrella-2026-01-07.md)\tok\n',
    }],
    ['output/cv-umbrella.pdf'],
  );
  if (newAddition.result !== null && newAddition.merged.includes('| 1 | 2026-01-07 | Umbrella | Engineer | 4.1/5 | Evaluated | ✅ | [41](../reports/041-umbrella-2026-01-07.md) | ok |')) {
    pass('merge-tracker applies pdf-index.tsv to a newly merged tracker row in the same run');
  } else {
    fail('merge-tracker left a newly merged row at ❌ despite a matching pdf-index.tsv entry');
  }

  // A re-evaluation REPLACES the row's report link, and the PDF flag describes
  // that report. Inheriting the old flag across the change carried the
  // superseded report's ✅ onto a report with no PDF: the row then claimed a
  // tailored CV exists, and the only PDF on disk belonged to the evaluation
  // that had just been superseded.
  const reevalRow = '| 3 | 2026-01-04 | Acme | Backend Engineer, Payments | 4.5/5 | Evaluated | ✅ | [1](../reports/001-acme-2026-01-04.md) | first |';
  const reevalTsv = (n) => ({
    name: `00${n}-acme.tsv`,
    content: ADDITION_LABELS + `${n}\t2026-02-01\tAcme\tBackend Engineer, Payments\tEvaluated\t3.9/5\t❌\t[${n}](reports/00${n}-acme-2026-02-01.md)\tre-eval\n`,
  });

  const staleFlag = runPdfSyncFixture(
    'reeval-stale',
    reevalRow,
    '# report\tpdf\thtml\tformat\tdate\n1\toutput/acme-1.pdf\t\t\t2026-01-04\n',
    [reevalTsv(2)],
  );
  const staleRow = staleFlag.merged.split('\n').find((l) => l.startsWith('| 3 ')) || '';
  if (staleFlag.result !== null && /\[2\]/.test(staleRow) && staleRow.split('|')[7].trim() === '❌') {
    pass('a re-eval that changes the report clears a ✅ the new report has no PDF for');
  } else {
    fail(`stale PDF flag survived a report change: ${staleRow.trim()}`);
  }

  // The `—`-to-`[2]` variant. extractReportNum returns null for `—`, so a guard
  // demanding BOTH sides be truthy fell straight back to duplicate.pdf and
  // inherited the stale ✅ exactly as before the fix. A `—` row carrying a ✅ is
  // ordinary — it is a tracker entry added before its evaluation.
  const dashRow = '| 4 | 2026-01-04 | Acme | Backend Engineer, Payments | 4.5/5 | Evaluated | ✅ | — | backfilled |';
  const dashFlag = runPdfSyncFixture(
    'reeval-dash',
    dashRow,
    '# report\tpdf\thtml\tformat\tdate\n',
    [reevalTsv(2)],
  );
  const dashResult = dashFlag.merged.split('\n').find((l) => l.startsWith('| 4 ')) || '';
  if (dashFlag.result !== null && /\[2\]/.test(dashResult) && dashResult.split('|')[7].trim() === '❌') {
    pass('a re-eval from a report-less (—) row clears the inherited ✅ too');
  } else {
    fail(`stale PDF flag survived a —-to-[2] report change: ${dashResult.trim()}`);
  }

  const keptFlag = runPdfSyncFixture(
    'reeval-kept',
    reevalRow,
    '# report\tpdf\thtml\tformat\tdate\n1\toutput/acme-1.pdf\t\t\t2026-01-04\n2\toutput/acme-2.pdf\t\t\t2026-02-01\n',
    [reevalTsv(2)],
    ['output/acme-1.pdf', 'output/acme-2.pdf'],
  );
  const keptRow = keptFlag.merged.split('\n').find((l) => l.startsWith('| 3 ')) || '';
  if (keptFlag.result !== null && /\[2\]/.test(keptRow) && keptRow.split('|')[7].trim() === '✅') {
    pass('a re-eval keeps ✅ when the NEW report does have a generated PDF');
  } else {
    fail(`re-eval wrongly cleared a valid PDF flag: ${keptRow.trim()}`);
  }
} catch (e) {
  fail(`merge-tracker PDF flag sync test crashed: ${e.message}`);
}
