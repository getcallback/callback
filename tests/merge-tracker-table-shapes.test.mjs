import { readFileSync, mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { ADDITION_LABELS, pass, fail, run, rmSync, ROOT, NODE } from './helpers.mjs';

// A custom tracker has extra columns and no Report: rows must round-trip at the header's
// width, or set-status.mjs cannot address them.
console.log('merge-tracker custom header width (extra columns, no Report column)...');
try {
  const widthTmp = mkdtempSync(join(tmpdir(), 'callback-width-'));
  try {
    mkdirSync(join(widthTmp, 'data'));
    mkdirSync(join(widthTmp, 'reports'));
    const additionsDir = join(widthTmp, 'additions');
    mkdirSync(additionsDir);
    const tracker = join(widthTmp, 'data', 'applications.md');
    writeFileSync(tracker,
      '# Applications Tracker\n\n' +
      '| # | Date | Company | Role | Score | Status | Materials | Apply Link | Follow-up | Notes |\n' +
      '|---|------|---------|------|-------|--------|-----------|------------|-----------|-------|\n' +
      '| 1 | 2026-01-04 | StreamCo | Platform Engineer | 4.4/5 | Applied | ✅ | https://apply.example/1 | 2026-01-12 | existing |\n');
    for (const n of ['003-acme-2026-01-05', '004-acme-2026-01-06']) {
      writeFileSync(join(widthTmp, 'reports', `${n}.md`), '# fixture\n');
    }
    writeFileSync(join(additionsDir, '003-acme.tsv'),
      ADDITION_LABELS + '3\t2026-01-05\tAcme\tData Engineer\tEvaluated\t4.6/5\t❌\t[3](reports/003-acme-2026-01-05.md)\tnew eval\n');

    const widthEnv = { ...process.env, CALLBACK_TRACKER: tracker, CALLBACK_ADDITIONS: additionsDir };
    const widthResult = run(NODE, ['engine/merge-tracker.mjs'], { env: widthEnv });
    if (widthResult === null) {
      fail('merge-tracker.mjs crashed on a 10-column custom-header tracker');
    } else {
      const lines = readFileSync(tracker, 'utf-8').split('\n').filter(l => l.startsWith('|'));
      const headerWidth = lines[0].split('|').length;
      const acmeRow = lines.find(l => l.includes('Acme'));

      if (acmeRow && acmeRow.split('|').length === headerWidth) {
        pass('merged row matches the header’s exact column count');
      } else {
        fail(`merged row width ${acmeRow ? acmeRow.split('|').length : 'n/a'} != header width ${headerWidth} (row: ${acmeRow})`);
      }

      const cells = acmeRow ? acmeRow.split('|').map(s => s.trim()) : [];
      if (cells[5] === '4.6/5' && cells[6] === 'Evaluated') {
        pass('score and status landed in their header-declared columns');
      } else {
        fail(`score/status misplaced: score cell='${cells[5]}', status cell='${cells[6]}'`);
      }

      if (cells[8] === '—' && cells[9] === '—') {
        pass('columns Callback has no field for are written as "—"');
      } else {
        fail(`unmapped columns not '—': apply link='${cells[8]}', follow-up='${cells[9]}'`);
      }

      // The link is rewritten relative to the tracker's folder.
      if (/\[3\]\([^)]*reports\/003-acme-2026-01-05\.md\)/.test(cells[10] || '')) {
        pass('report link preserved in Notes when the layout has no Report column');
      } else {
        fail(`report link dropped: notes cell='${cells[10]}'`);
      }

      writeFileSync(join(additionsDir, '003-acme-reeval.tsv'),
        ADDITION_LABELS + '3\t2026-01-06\tAcme\tData Engineer\tEvaluated\t4.8/5\t❌\t[3](reports/003-acme-2026-01-05.md)\tre-eval\n');
      const rerun = run(NODE, ['engine/merge-tracker.mjs'], { env: widthEnv });
      if (rerun === null) {
        fail('merge-tracker.mjs crashed on re-evaluation against a Notes-embedded report link');
      } else {
        const after = readFileSync(tracker, 'utf-8').split('\n').filter(l => l.includes('Acme'));
        if (after.length === 1 && after[0].includes('4.8/5')) {
          pass('re-evaluation updated the row via the Notes-embedded report link (no duplicate)');
        } else {
          fail(`re-evaluation dedup broken: ${after.length} Acme rows, expected 1 updated to 4.8/5`);
        }
      }

      // Columns Callback has no field for must keep what the user typed.
      writeFileSync(join(additionsDir, '004-streamco.tsv'),
        ADDITION_LABELS + '4\t2026-01-07\tStreamCo\tPlatform Engineer\tEvaluated\t4.7/5\t❌\t[4](reports/004-acme-2026-01-06.md)\tre-eval of seeded row\n');
      const preserveRun = run(NODE, ['engine/merge-tracker.mjs'], { env: widthEnv });
      if (preserveRun === null) {
        fail('merge-tracker.mjs crashed while updating a row with populated custom columns');
      } else {
        const scRows = readFileSync(tracker, 'utf-8').split('\n').filter(l => l.includes('StreamCo'));
        // Cell by cell: a substring would pass with a value under the wrong header.
        const scCells = scRows.length === 1 ? scRows[0].split('|').map(s => s.trim()) : [];
        if (scRows.length === 1 && scCells[5] === '4.7/5'
            && scCells[8] === 'https://apply.example/1' && scCells[9] === '2026-01-12') {
          pass('update preserved user-entered Apply Link and Follow-up cells');
        } else {
          fail(`custom-column values lost on update: ${scRows[0]}`);
        }
      }
    }
  } finally {
    rmSync(widthTmp, { recursive: true, force: true });
  }
} catch (e) {
  fail(`merge-tracker custom header width tests crashed: ${e.message}`);
}

console.log('merge-tracker score cells...');
try {
  const { looksLikeScoreCell } = await import(pathToFileURL(join(ROOT, 'engine/tracker-parse.mjs')).href);

  if (looksLikeScoreCell('4.2/5') && looksLikeScoreCell('5/5') && looksLikeScoreCell('N/A') && looksLikeScoreCell('DUP') && looksLikeScoreCell('**3.5/5**')) {
    pass('looksLikeScoreCell accepts score cells (incl. N/A, DUP, bolded)');
  } else {
    fail('looksLikeScoreCell rejected a valid score cell');
  }
  if (!looksLikeScoreCell('Evaluated') && !looksLikeScoreCell('Applied') && !looksLikeScoreCell('')) {
    pass('looksLikeScoreCell rejects status labels and blanks');
  } else {
    fail('looksLikeScoreCell matched a non-score cell');
  }

  if (looksLikeScoreCell('—') && looksLikeScoreCell('-')) {
    pass('looksLikeScoreCell accepts em-dash and hyphen sentinels');
  } else {
    fail('looksLikeScoreCell rejected the em-dash/hyphen sentinels');
  }
  const colTmp = mkdtempSync(join(tmpdir(), 'callback-colorder-'));
  try {
    mkdirSync(join(colTmp, 'data'));
    mkdirSync(join(colTmp, 'reports'));
    const additionsDir = join(colTmp, 'additions');
    mkdirSync(additionsDir);
    const tracker = join(colTmp, 'data', 'applications.md');
    writeFileSync(tracker,
      '# Applications Tracker\n\n' +
      '| # | Date | Company | Role | Score | Status | PDF | Report | Notes |\n' +
      '|---|------|---------|------|-------|--------|-----|--------|-------|\n' +
      '| 1 | 2026-01-04 | AnchorCo | Platform Engineer | 4.0/5 | Evaluated | ❌ | [1](../reports/001-anchorco-2026-01-04.md) | existing |\n');
    for (const n of ['001-anchorco-2026-01-04', '002-swapco-2026-01-05', '004-boldco-2026-01-05']) {
      writeFileSync(join(colTmp, 'reports', `${n}.md`), '# fixture\n');
    }
    writeFileSync(join(additionsDir, '002-swapco.tsv'),
      ADDITION_LABELS + '2\t2026-01-05\tSwapCo\tData Engineer\t4.6/5\tEvaluated\t❌\t[2](reports/002-swapco-2026-01-05.md)\tswapped cols\n');
    writeFileSync(join(additionsDir, '004-boldco.tsv'),
      ADDITION_LABELS + '4\t2026-01-05\tBoldCo\tSRE\tEvaluated\t**4.7/5**\t❌\t[4](reports/004-boldco-2026-01-05.md)\tbold score\n');

    const mergeResult = run(NODE, ['engine/merge-tracker.mjs'], { env: { ...process.env, CALLBACK_TRACKER: tracker, CALLBACK_ADDITIONS: additionsDir } });
    if (mergeResult === null) {
      fail('merge-tracker.mjs crashed during the score cell test');
    } else {
      const merged = readFileSync(tracker, 'utf-8');
      if (!merged.includes('SwapCo')) {
        pass('swapped score and status are skipped, not merged');
      } else {
        fail('swapped score and status were merged');
      }
      const boldRow = merged.split('\n').find(l => l.includes('BoldCo')) || '';
      if (boldRow.includes('| 4.7/5 | Evaluated |') && !boldRow.includes('**')) {
        pass('bold score cell is persisted write-canonical (unbolded) in the merged row');
      } else {
        fail(`bold score not canonicalized on write: "${boldRow.trim()}"`);
      }
    }
  } finally {
    rmSync(colTmp, { recursive: true, force: true });
  }
} catch (e) {
  fail(`merge-tracker column-order tests crashed: ${e.message}`);
}

// A data row may hold `---` or "Empresa" (a company name): it is not the separator or
// the header, and dedup must see it.
console.log('dedup blindness from `---` / "Empresa" in a data row...');
try {
  const hyphenTmp = mkdtempSync(join(tmpdir(), 'callback-dedup-hyphen-'));
  try {
    const hData = join(hyphenTmp, 'data');
    const hReports = join(hyphenTmp, 'reports');
    const hAdditions = join(hyphenTmp, 'additions');
    mkdirSync(hData);
    mkdirSync(hReports);
    mkdirSync(hAdditions);

    const hTracker = join(hData, 'applications.md');
    const hHeader =
      '# Applications Tracker\n\n' +
      '| # | Date | Company | Role | Score | Status | PDF | Report | Notes |\n' +
      '|---|------|---------|------|-------|--------|-----|--------|-------|\n';
    const hRows =
      '| 2 | 2026-01-05 | Acme Corp | Director, Data Platform | 4.3/5 | Evaluated | ❌ | ' +
      '[2](../reports/002-acme-corp-2026-01-05.md) | URL slug says Senior-Engineer---Platform-Team. |\n' +
      '| 1 | 2026-01-05 | Empresa Ejemplo | Data Lead | 3.9/5 | Evaluated | ❌ | ' +
      '[1](../reports/001-empresa-ejemplo-2026-01-05.md) | Madrid hybrid. |\n';
    writeFileSync(hTracker, hHeader + hRows);
    for (const r of ['002-acme-corp-2026-01-05.md', '001-empresa-ejemplo-2026-01-05.md']) {
      writeFileSync(join(hReports, r), '# fixture\n');
    }

    writeFileSync(join(hAdditions, '002-acme-corp.tsv'),
      ADDITION_LABELS + '2\t2026-01-06\tAcme Corp\tDirector, Data Platform\tEvaluated\t4.8/5\t❌\t' +
      '[2](reports/002-acme-corp-2026-01-05.md)\tre-evaluated after JD update\n');
    writeFileSync(join(hAdditions, '001-empresa-ejemplo.tsv'),
      ADDITION_LABELS + '1\t2026-01-06\tEmpresa Ejemplo\tData Lead\tEvaluated\t4.1/5\t❌\t' +
      '[1](reports/001-empresa-ejemplo-2026-01-05.md)\tre-evaluated after JD update\n');

    const hOut = run(NODE, ['engine/merge-tracker.mjs'], {
      env: { ...process.env, CALLBACK_TRACKER: hTracker, CALLBACK_ADDITIONS: hAdditions },
    });

    if (hOut === null) {
      fail('merge-tracker crashed on the `---`/"Empresa" fixture');
    } else {
      if (/Existing: 2 entries/.test(hOut)) {
        pass('rows containing `---` and "Empresa" are both visible to merge-tracker');
      } else {
        fail(`merge-tracker did not see both rows — expected "Existing: 2 entries", got: ${hOut.split('\n').find(l => l.includes('Existing:')) || '(none)'}`);
      }

      const hMerged = readFileSync(hTracker, 'utf-8');
      const hDataRows = hMerged.split('\n').filter(l => /^\|\s*\d+\s*\|/.test(l));

      if (hDataRows.length === 2) {
        pass('re-evaluating a `---`/"Empresa" row updates in place, no duplicate row appended');
      } else {
        fail(`expected 2 rows after two in-place updates, got ${hDataRows.length}`);
      }

      if (/4\.8\/5/.test(hMerged) && /4\.1\/5/.test(hMerged)) {
        pass('both re-evaluated scores landed on the existing rows');
      } else {
        fail('re-evaluated scores did not reach the existing rows');
      }

      if (hMerged.includes('|---|------|')) {
        pass('table separator row survives the merge intact');
      } else {
        fail('table separator row was consumed or rewritten');
      }
    }

    // A fully localized header with an extra column: the fallback map would read Score from
    // Location. A missing date alias does not fail the header, so assert the column.
    const trackerParse = await import(pathToFileURL(join(ROOT, 'engine/tracker-parse.mjs')).href);
    const esHeader = '| # | Fecha | Empresa | Puesto | Location | Score | Status | PDF | Report | Notes |';
    const esMap = trackerParse.detectColumns([esHeader]);
    if (esMap && esMap.date === 2 && esMap.score === 6 && esMap.company === 3 && esMap.role === 4 && esMap.location === 5) {
      pass('a fully localized header maps through the alias table');
    } else {
      fail(`localized header did not map: ${JSON.stringify(esMap)}`);
    }

    const headerShapes = [
      ['| # | Date | Company | Role | Score | Status | PDF | Report | Notes |', true],
      ['| # | Date | Company | Role | Location | Score | Status | PDF | Report | Notes |', true],
      ['| # | Fecha | Empresa | Puesto | Score | Status | PDF | Report | Notes |', true],
      [esHeader, true],
      ['| 4 | 2026-01-05 | Company | Short Row |', false],
      ['| 5 | 2026-01-05 | Empresa | Also Short |', false],
      ['| 6 | 2026-01-05 | Acme Corp | Director | 4.0/5 | Evaluated | ❌ | — | note |', false],
      ['|---|------|---------|------|-------|--------|-----|--------|-------|', false],
    ];
    const disagreements = headerShapes.filter(([line, expected]) => {
      const isHeader = trackerParse.isHeaderRow(line);
      const detects = trackerParse.detectColumns([line]) !== null;
      return isHeader !== detects || isHeader !== expected;
    });
    if (disagreements.length === 0) {
      pass('isHeaderRow and detectColumns agree on every header shape');
    } else {
      fail(`isHeaderRow/detectColumns disagree on: ${disagreements.map(d => d[0].slice(0, 40)).join(' | ')}`);
    }
  } finally {
    rmSync(hyphenTmp, { recursive: true, force: true });
  }
} catch (e) {
  fail(`dedup blindness test crashed: ${e.message}`);
}
