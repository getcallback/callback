// A new row joins the row of the same job, and never the row of another one.
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { ADDITION_LABELS, pass, fail, run, rmSync, ROOT, NODE } from './helpers.mjs';

// roleFuzzyMatch over-matched whenever the token overlap dominated the
// SMALLER side: two distinct roles sharing a long prefix ("Full-Stack
// Engineer 5, AI Insights & Visualizations" vs "Full Stack Engineer 5, Ads
// Reporting") or a brand token ("UberEats Feed" vs "Consumer
// Fulfillment (UberEats)") collapsed onto one tracker row — silently
// dropping evaluations. The ratio now divides by the token UNION (true
// Jaccard): genuine reposts (identical token sets) still score 1.0, while
// distinct specialties fall below the 0.6 threshold.
console.log('merge-tracker fuzzy dedup (distinct roles vs reposts)...');
try {
  const mergeTmp = mkdtempSync(join(tmpdir(), 'callback-merge-'));
  try {
    mkdirSync(join(mergeTmp, 'data'));
    mkdirSync(join(mergeTmp, 'reports'));
    const additionsDir = join(mergeTmp, 'additions');
    mkdirSync(additionsDir);
    const tracker = join(mergeTmp, 'data', 'applications.md');
    writeFileSync(tracker,
      '# Applications Tracker\n\n' +
      '| # | Date | Company | Role | Score | Status | PDF | Report | Notes |\n' +
      '|---|------|---------|------|-------|--------|-----|--------|-------|\n' +
      '| 1 | 2026-01-04 | StreamCo | Full Stack Engineer 5, Ads Reporting | 4.4/5 | Evaluated | ❌ | [1](../reports/001-streamco-2026-01-04.md) | existing |\n' +
      '| 2 | 2026-01-04 | Uber | Senior Software Engineer, Consumer Fulfillment (UberEats) | 4.2/5 | Evaluated | ❌ | [2](../reports/002-uber-2026-01-04.md) | existing |\n');
    for (const n of ['001-streamco-2026-01-04', '002-uber-2026-01-04', '003-streamco-2026-01-05', '004-uber-2026-01-05', '005-streamco-2026-01-06']) {
      writeFileSync(join(mergeTmp, 'reports', `${n}.md`), '# fixture\n');
    }
    // Two DISTINCT roles (long shared prefix / shared brand token) + one true repost (score bump).
    writeFileSync(join(additionsDir, '003-streamco.tsv'),
      ADDITION_LABELS + '3\t2026-01-05\tStreamCo\tFull-Stack Engineer 5, AI Insights & Visualizations\tEvaluated\t4.6/5\t❌\t[3](reports/003-streamco-2026-01-05.md)\tdistinct role\n');
    writeFileSync(join(additionsDir, '004-uber.tsv'),
      ADDITION_LABELS + '4\t2026-01-05\tUber\tSenior Software Engineer, UberEats Feed\tEvaluated\t4.1/5\t❌\t[4](reports/004-uber-2026-01-05.md)\tdistinct team\n');
    writeFileSync(join(additionsDir, '005-streamco.tsv'),
      ADDITION_LABELS + '5\t2026-01-06\tStreamCo\tFull Stack Engineer 5, Ads Reporting\tEvaluated\t4.5/5\t❌\t[5](reports/005-streamco-2026-01-06.md)\trepost\n');

    const mergeResult = run(NODE, ['engine/merge-tracker.mjs'], { env: { ...process.env, CALLBACK_TRACKER: tracker, CALLBACK_ADDITIONS: additionsDir } });
    if (mergeResult === null) {
      fail('merge-tracker.mjs crashed during fuzzy dedup regression test');
    } else {
      const merged = readFileSync(tracker, 'utf-8');

      // Distinct role sharing a long prefix must be ADDED, not folded into the existing row.
      if (merged.includes('AI Insights & Visualizations') && merged.includes('Ads Reporting')) {
        pass('distinct roles with shared prefix kept as separate rows');
      } else {
        fail('distinct role with shared prefix was merged away (silent data loss)');
      }

      // the repro: different teams under one brand token must both survive.
      if (merged.includes('UberEats Feed') && merged.includes('Consumer Fulfillment')) {
        pass('brand-token roles (UberEats Feed vs Consumer Fulfillment) kept separate');
      } else {
        fail('brand-token roles were deduped');
      }

      // True repost (identical role tokens) must still UPDATE in place — exactly one row, score bumped.
      const adsRows = merged.split('\n').filter(l => l.includes('Ads Reporting'));
      if (adsRows.length === 1 && adsRows[0].includes('4.5/5')) {
        pass('true repost still updates the existing row in place (4.4 → 4.5, no duplicate)');
      } else {
        fail(`repost handling broken: ${adsRows.length} 'Ads Reporting' rows, expected 1 updated to 4.5/5`);
      }
    }
  } finally {
    rmSync(mergeTmp, { recursive: true, force: true });
  }
} catch (e) {
  fail(`merge-tracker fuzzy dedup tests crashed: ${e.message}`);
}

// merge-tracker used to clobber an Applied row when a sibling req's only
// distinguishing qualifier was a slashed acronym: "(CI/CD)" tokenized to
// nothing, the fuzzy tier matched, and the update path rewrote the existing
// row's title/score/date/report. Two guards now cover it: slashed acronyms
// survive tokenization, and non-report-number matches never rewrite the title.
console.log('merge-tracker sibling-req clobber guard (slash acronyms + title preservation)...');
try {
  const clobberTmp = mkdtempSync(join(tmpdir(), 'callback-clobber-'));
  try {
    mkdirSync(join(clobberTmp, 'data'));
    mkdirSync(join(clobberTmp, 'reports'));
    const additionsDir = join(clobberTmp, 'additions');
    mkdirSync(additionsDir);
    const tracker = join(clobberTmp, 'data', 'applications.md');
    writeFileSync(tracker,
      '# Applications Tracker\n\n' +
      '| # | Date | Company | Role | Score | Status | PDF | Report | Notes |\n' +
      '|---|------|---------|------|-------|--------|-----|--------|-------|\n' +
      '| 1 | 2026-01-05 | Globex | Senior Software Engineer, Infrastructure | N/A | Applied | ❌ | - | source=applied |\n' +
      '| 2 | 2026-01-08 | Acme | Senior Platform Engineer, Observability | 3.9/5 | Applied | ❌ | [2](../reports/002-acme-2026-01-08.md) | existing |\n');
    for (const n of ['002-acme-2026-01-08', '003-globex-2026-01-09', '004-acme-2026-01-09']) {
      writeFileSync(join(clobberTmp, 'reports', `${n}.md`), '# fixture\n');
    }
    // Sibling req whose only qualifier is a slashed acronym → must be ADDED.
    writeFileSync(join(additionsDir, '003-globex.tsv'),
      ADDITION_LABELS + '3\t2026-01-09\tGlobex\tSenior Software Engineer, Infrastructure (CI/CD)\tEvaluated\t4.5/5\t✅\t[3](reports/003-globex-2026-01-09.md)\tdistinct req\n');
    // True repost with reworded title → fuzzy update keeps the EXISTING title.
    writeFileSync(join(additionsDir, '004-acme.tsv'),
      ADDITION_LABELS + '4\t2026-01-09\tAcme\tSr Platform Engineer, Observability (Remote)\tEvaluated\t4.2/5\t❌\t[4](reports/004-acme-2026-01-09.md)\trepost re-eval\n');

    const clobberResult = run(NODE, ['engine/merge-tracker.mjs'], { env: { ...process.env, CALLBACK_TRACKER: tracker, CALLBACK_ADDITIONS: additionsDir } });
    if (clobberResult === null) {
      fail('merge-tracker.mjs crashed during sibling-req clobber guard test');
    } else {
      const merged = readFileSync(tracker, 'utf-8');

      if (merged.includes('Senior Software Engineer, Infrastructure |') && merged.includes('Infrastructure (CI/CD)')) {
        pass('slash-acronym sibling req added as its own row; Applied row untouched');
      } else {
        fail('slash-acronym sibling req clobbered the existing Applied row (regression)');
      }

      const acmeRows = merged.split('\n').filter(l => l.includes('Observability'));
      if (acmeRows.length === 1 && acmeRows[0].includes('Senior Platform Engineer, Observability') && acmeRows[0].includes('4.2/5')) {
        pass('fuzzy-tier update bumps score but preserves the existing role title');
      } else {
        fail(`fuzzy-tier title preservation broken: ${acmeRows.length} Observability rows: ${acmeRows.join(' // ')}`);
      }
    }
  } finally {
    rmSync(clobberTmp, { recursive: true, force: true });
  }
} catch (e) {
  fail(`merge-tracker sibling-req clobber guard tests crashed: ${e.message}`);
}

// Tier-2 (entry num + company): an uncorroborated num collision must NOT
// update the row in place.
//
// Tier-2 fires only AFTER tier-1 failed, i.e. the addition carries a report
// link that did NOT match the row's while the bare num did. Report-file
// numbering and tracker-row numbering drift independently, so a tier-2 hit is
// "these two numbers coincide at this company" — a coincidence, not an
// expressed intent to update. The collision can also be manufactured: a
// hand-computed "max + 1" or a number
// re-reserved after its stale sentinel was collected. Before this was fixed the tier
// then overwrote the row's score, date, report and notes while keeping its
// title, so the result looked like a re-evaluation of a req the user never
// re-evaluated. The tier now runs the fuzzy tier's own test (a fuzzy title
// match, the cross-board seniority check when the URLs sit on different
// boards, and that tier's Via and req-number guards) and otherwise appends
// the row: a visible duplicate the user can merge beats a silent overwrite.
console.log('merge-tracker tier-2 (entry num) collision appends...');
try {
  const { roleFuzzyMatch } = await import(pathToFileURL(join(ROOT, 'engine/role-matcher.mjs')).href);
  const tier2Tmp = mkdtempSync(join(tmpdir(), 'callback-tier2-'));
  try {
    mkdirSync(join(tier2Tmp, 'data'));
    mkdirSync(join(tier2Tmp, 'reports'));
    const additionsDir = join(tier2Tmp, 'additions');
    mkdirSync(additionsDir);
    const tracker = join(tier2Tmp, 'data', 'applications.md');
    writeFileSync(tracker,
      '# Applications Tracker\n\n' +
      '| # | Date | Company | Role | Score | Status | PDF | Report | Notes |\n' +
      '|---|------|---------|------|-------|--------|-----|--------|-------|\n' +
      '| 7 | 2026-02-01 | Initech | Staff Data Engineer, Batch Pipelines | 3.6/5 | Applied | ❌ | [21](../reports/021-initech-2026-02-01.md) | existing |\n');
    for (const n of ['021-initech-2026-02-01', '022-initech-2026-02-02']) {
      writeFileSync(join(tier2Tmp, 'reports', `${n}.md`), '# fixture\n');
    }
    // num 7 collides with the existing row at the same company, but the report
    // link (22) does not match the row's (21) — so tier-1 misses and tier-2 is
    // the only tier that can match: the roles are far too different to fuzzy
    // match, which is what isolates tier-2 here.
    writeFileSync(join(additionsDir, '007-initech.tsv'),
      ADDITION_LABELS + '7\t2026-02-02\tInitech\tTechnical Program Manager, Compliance\tEvaluated\t4.4/5\t❌\t[22](reports/022-initech-2026-02-02.md)\tnum collision, distinct role\n');

    // The isolation above is load-bearing: if these two titles ever DID fuzzy
    // match, tier-2 could satisfy the assertions below and this would silently
    // stop testing the uncorroborated collision. Assert the premise instead.
    if (!roleFuzzyMatch('Staff Data Engineer, Batch Pipelines', 'Technical Program Manager, Compliance')) {
      pass('tier-2 fixture roles do not fuzzy-match, so the tier-2 guard is what decides');
    } else {
      fail('tier-2 fixture roles now fuzzy-match — this test no longer isolates tier-2');
    }

    const tier2Result = run(NODE, ['engine/merge-tracker.mjs'], { env: { ...process.env, CALLBACK_TRACKER: tracker, CALLBACK_ADDITIONS: additionsDir } });
    if (tier2Result === null) {
      fail('merge-tracker.mjs crashed during tier-2 collision test');
    } else {
      const merged = readFileSync(tracker, 'utf-8');
      const initechRows = merged.split('\n').filter(l => l.includes('Initech'));

      // The uncorroborated num+company collision must NOT update the row in
      // place: the addition is appended as a second row, and the original row
      // keeps its score, title and report link untouched.
      if (initechRows.length === 2
          && initechRows.some(l => l.includes('Staff Data Engineer, Batch Pipelines') && l.includes('3.6/5'))
          && initechRows.some(l => l.includes('Technical Program Manager, Compliance') && l.includes('4.4/5'))) {
        pass('tier-2 collision appends a second row instead of overwriting');
      } else {
        fail(`tier-2 collision still updates in place: ${initechRows.length} Initech rows: ${initechRows.join(' // ')}`);
      }
    }
  } finally {
    rmSync(tier2Tmp, { recursive: true, force: true });
  }
} catch (e) {
  fail(`merge-tracker tier-2 collision tests crashed: ${e.message}`);
}

// normalizeCompany() strips [a-z0-9], so two different non-Latin agency
// names both collapse to '' and the cross-channel guard treated them
// as the same channel — silently merging two real submissions. The via
// comparison must use a Unicode-aware key.
console.log('merge-tracker via guard with non-Latin agencies...');
try {
  const viaTmp = mkdtempSync(join(tmpdir(), 'callback-via-'));
  try {
    mkdirSync(join(viaTmp, 'data'));
    mkdirSync(join(viaTmp, 'reports'));
    const additionsDir = join(viaTmp, 'additions');
    mkdirSync(additionsDir);
    const tracker = join(viaTmp, 'data', 'applications.md');
    writeFileSync(tracker,
      '# Applications Tracker\n\n' +
      '| # | Date | Company | Via | Role | Score | Status | PDF | Report | Notes |\n' +
      '|---|------|---------|-----|------|-------|--------|-----|--------|-------|\n' +
      '| 1 | 2026-01-04 | ? | リクルート | Backend Engineer, Payments Platform | 4.0/5 | Evaluated | ❌ | [1](../reports/001-unknown-2026-01-04.md) | agency listing |\n');
    for (const n of ['001-unknown-2026-01-04', '002-unknown-2026-01-05', '003-unknown-2026-01-06']) {
      writeFileSync(join(viaTmp, 'reports', `${n}.md`), '# fixture\n');
    }
    // Same role, unknown employer, DIFFERENT non-Latin agency → a real second
    // submission that must be ADDED as its own row. (Role carries a
    // discriminating token — roleFuzzyMatch rejects baseline-only titles.)
    writeFileSync(join(additionsDir, '002-unknown.tsv'),
      ADDITION_LABELS.replace('url', 'via') + '2\t2026-01-05\t?\tBackend Engineer, Payments Platform\tEvaluated\t4.1/5\t❌\t[2](reports/002-unknown-2026-01-05.md)\tsecond agency\tパーソル\n');
    // Same role, SAME agency re-blasting the listing → duplicate, update in place.
    writeFileSync(join(additionsDir, '003-unknown.tsv'),
      ADDITION_LABELS.replace('url', 'via') + '3\t2026-01-06\t?\tBackend Engineer, Payments Platform\tEvaluated\t4.2/5\t❌\t[3](reports/003-unknown-2026-01-06.md)\tre-blast\tリクルート\n');

    const viaResult = run(NODE, ['engine/merge-tracker.mjs'], { env: { ...process.env, CALLBACK_TRACKER: tracker, CALLBACK_ADDITIONS: additionsDir } });
    if (viaResult === null) {
      fail('merge-tracker.mjs crashed during non-Latin via guard test');
    } else {
      const merged = readFileSync(tracker, 'utf-8');
      if (merged.includes('パーソル') && merged.includes('リクルート')) {
        pass('distinct non-Latin agencies kept as separate rows');
      } else {
        fail('distinct non-Latin agencies were merged — via key collapsed to the same empty string');
      }
      const recruitRows = merged.split('\n').filter(l => l.includes('リクルート'));
      if (recruitRows.length === 1 && recruitRows[0].includes('4.2/5')) {
        pass('same-agency re-blast still updates the existing row in place');
      } else {
        fail(`same-agency re-blast handling broken: ${recruitRows.length} リクルート rows, expected 1 updated to 4.2/5`);
      }
    }
  } finally {
    rmSync(viaTmp, { recursive: true, force: true });
  }
} catch (e) {
  fail(`non-Latin via guard tests crashed: ${e.message}`);
}

// Sibling of the via guard, one column over. normalizeCompany() stripped
// [a-z0-9], so EVERY non-Latin company name folded to '' and compared equal to
// every other one — merge-tracker's company+role fallback then treated
// applications at two different companies as the same row and silently
// overwrote one. applications.md is gitignored with no .bak, so the losing
// evaluation was unrecoverable.
console.log('merge-tracker with distinct non-Latin companies...');
try {
  const { normalizeCompany } = await import(pathToFileURL(join(ROOT, 'engine/tracker-utils.mjs')).href);

  // Unit: distinct scripts must produce distinct, non-empty keys.
  const keys = ['アクメ株式会社', 'グロベックス合同会社', 'Яндекс', '北京字节跳动'].map(normalizeCompany);
  if (keys.every(k => k !== '') && new Set(keys).size === keys.length) {
    pass('normalizeCompany gives every non-Latin company a distinct non-empty key');
  } else {
    fail(`non-Latin company keys collapsed: ${JSON.stringify(keys)}`);
  }
  // Combining marks must SURVIVE the fold. Indic matras have no precomposed
  // form, so a key that strips \p{M} makes Devanagari कंपनी and कपनी (and क
  // and का) identical — re-introducing, for the shipped hi/ar locales, exactly
  // the collision this fix removes for ja/zh/ru. This is why normalizeCompany
  // delegates to normalizeTextKey (which keeps \p{M}) rather than to a
  // company-local fold (review).
  const markPairs = [['कंपनी', 'कपनी'], ['क', 'का']];
  if (markPairs.every(([a, b]) => normalizeCompany(a) !== normalizeCompany(b))) {
    pass('company keys keep combining marks, so Devanagari names differing only in matras stay distinct');
  } else {
    fail('combining marks stripped from the company key — Indic names differing only in matras now collide');
  }
  // The `?` unknown-employer marker MUST still fold to '' — the cross-channel guard depends on those rows sharing one key.
  if (normalizeCompany('?') === '' && normalizeCompany('—') === '') {
    pass('punctuation-only company still folds to the empty key, preserving the guard');
  } else {
    fail('punctuation-only company no longer folds to empty — the cross-channel guard is broken');
  }
  // NFKC: full-width and half-width spellings are the same company.
  if (normalizeCompany('ＡＣＭＥ') === normalizeCompany('ACME')) {
    pass('NFKC folds full-width and half-width company spellings together');
  } else {
    fail('full-width company name did not fold to its half-width spelling');
  }
  // Latin path unchanged.
  if (normalizeCompany('Acme Inc.') === 'acmeinc' && normalizeCompany('ACME, INC') === 'acmeinc') {
    pass('Latin company keys are unchanged by the Unicode-aware fold');
  } else {
    fail('Latin company key changed — existing dedup/selector behaviour would shift');
  }

  // End-to-end: two different non-Latin companies, fuzzy-matching role titles.
  const coTmp = mkdtempSync(join(tmpdir(), 'callback-nonlatin-co-'));
  try {
    mkdirSync(join(coTmp, 'data'));
    mkdirSync(join(coTmp, 'reports'));
    const additionsDir = join(coTmp, 'additions');
    mkdirSync(additionsDir);
    const tracker = join(coTmp, 'data', 'applications.md');
    writeFileSync(tracker,
      '# Applications Tracker\n\n' +
      '| # | Date | Company | Role | Score | Status | PDF | Report | Notes |\n' +
      '|---|------|---------|------|-------|--------|-----|--------|-------|\n' +
      '| 1 | 2026-01-04 | アクメ株式会社 | Backend Engineer, Payments Platform | 4.0/5 | Evaluated | ❌ | [1](../reports/001-acme-2026-01-04.md) | first company |\n');
    for (const n of ['001-acme-2026-01-04', '002-globex-2026-01-05']) {
      writeFileSync(join(coTmp, 'reports', `${n}.md`), '# fixture\n');
    }
    // DIFFERENT company, same role title → a real second application that must
    // be ADDED, not silently merged over the first.
    writeFileSync(join(additionsDir, '002-globex.tsv'),
      ADDITION_LABELS + '2\t2026-01-05\tグロベックス合同会社\tBackend Engineer, Payments Platform\tEvaluated\t4.1/5\t❌\t[2](reports/002-globex-2026-01-05.md)\tsecond company\n');

    const coResult = run(NODE, ['engine/merge-tracker.mjs'], { env: { ...process.env, CALLBACK_TRACKER: tracker, CALLBACK_ADDITIONS: additionsDir } });
    if (coResult === null) {
      fail('merge-tracker.mjs crashed during non-Latin company test');
    } else {
      const merged = readFileSync(tracker, 'utf-8');
      if (merged.includes('アクメ株式会社') && merged.includes('グロベックス合同会社')) {
        pass('two different non-Latin companies stay two rows');
      } else {
        fail('a non-Latin company was silently overwritten by a different one — the evaluation is unrecoverable');
      }
      const rows = merged.split('\n').filter(l => l.startsWith('| ') && /\| \d+ \|/.test(l));
      if (rows.length === 2) {
        pass('merge-tracker added the second non-Latin company instead of merging');
      } else {
        fail(`expected 2 tracker rows after merge, got ${rows.length}`);
      }
    }
  } finally {
    rmSync(coTmp, { recursive: true, force: true });
  }
} catch (e) {
  fail(`non-Latin company tests crashed: ${e.message}`);
}
