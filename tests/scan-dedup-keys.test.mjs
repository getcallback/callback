// The scan knows the same company and role again, in every script.
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { pass, fail, ROOT } from './helpers.mjs';

// Guards scan-time duplicate identity: the scanner keys company+role dedup on
// the provider's company name and on a title that a company mutates per
// requisition/location ("Engineer (Berlin)"). normalizeRoleForDedup collapses
// it so the same role is not re-evaluated.

console.log('Scan company+role dedup (title normalization)');
try {
  const {
    normalizeRoleForDedup,
    companyRoleDedupKey,
  } = await import(pathToFileURL(join(ROOT, 'engine/scan.mjs')).href);

  // -- Title normalization (location suffix + punctuation + requisition-agnostic) --
  if (normalizeRoleForDedup('AI Infrastructure Engineer (Berlin)') === normalizeRoleForDedup('AI Infrastructure Engineer')) {
    pass('normalizeRoleForDedup strips a trailing location tag "(Berlin)"');
  } else {
    fail(`trailing location tag not stripped: "${normalizeRoleForDedup('AI Infrastructure Engineer (Berlin)')}"`);
  }
  if (normalizeRoleForDedup('Platform Engineer [Remote]') === normalizeRoleForDedup('Platform Engineer')) {
    pass('normalizeRoleForDedup strips a trailing remote tag "[Remote]"');
  } else {
    fail(`trailing remote tag not stripped: "${normalizeRoleForDedup('Platform Engineer [Remote]')}"`);
  }
  if (normalizeRoleForDedup('Senior Engineer (Senior) (Berlin, Germany)') === 'senior engineer senior') {
    pass('normalizeRoleForDedup strips location suffixes while preserving level qualifiers');
  } else {
    fail(`location suffix/level qualifier handling wrong: "${normalizeRoleForDedup('Senior Engineer (Senior) (Berlin, Germany)')}"`);
  }
  if (normalizeRoleForDedup('Engineer (Senior)') !== normalizeRoleForDedup('Engineer (Junior)')) {
    pass('normalizeRoleForDedup keeps trailing seniority variants distinct');
  } else {
    fail('trailing seniority variants over-merged distinct roles');
  }
  if (normalizeRoleForDedup('Engineering Manager, AI Models  Infrastructure') === normalizeRoleForDedup('Engineering Manager — AI Models Infrastructure')) {
    pass('normalizeRoleForDedup collapses punctuation/whitespace (comma vs em-dash, double space)');
  } else {
    fail('punctuation/whitespace not normalized');
  }
  // A mid-title parenthetical is NOT a trailing tag; its words are kept so two
  // genuinely different disciplines do not collapse.
  if (normalizeRoleForDedup('Engineer (Backend), Platform') !== normalizeRoleForDedup('Engineer (Frontend), Platform')) {
    pass('normalizeRoleForDedup keeps mid-title parentheticals distinct (no over-merge)');
  } else {
    fail('mid-title parentheticals over-merged distinct roles');
  }

  // -- End-to-end: the exact URL-new duplicate pairs that leaked before --
  const cases = [
    ['Acme', 'AI Infrastructure Engineer (Berlin)', 'Acme', 'AI Infrastructure Engineer'],
    ['Acme Inc.', 'Engineering Manager, AI Models Infrastructure', 'Acme', 'Engineering Manager — AI Models Infrastructure'],
  ];
  let allMatch = true;
  for (const [scanCo, scanTitle, trackCo, trackTitle] of cases) {
    const scanKey = companyRoleDedupKey(scanCo, scanTitle);
    const trackKey = companyRoleDedupKey(trackCo, trackTitle);
    if (scanKey !== trackKey) { allMatch = false; break; }
  }
  if (allMatch) pass('companyRoleDedupKey matches scan-side (location-suffixed title) to tracker-side across URL-new duplicate pairs');
  else fail('companyRoleDedupKey failed to unify a real-world URL-new duplicate pair');

  // Distinct companies must still stay distinct.
  if (companyRoleDedupKey('Acme', 'Engineer') !== companyRoleDedupKey('Globex', 'Engineer')) {
    pass('companyRoleDedupKey keeps unrelated companies distinct');
  } else {
    fail('companyRoleDedupKey collapsed two unrelated companies');
  }
} catch (e) {
  fail(`scan company+role dedup tests crashed: ${e.message}`);
}

// scan.mjs carried a private [a-z0-9] strip.
// On a non-Latin pipeline that strip erases the whole string, so:
//   - normalizeRoleForDedup keyed EVERY Japanese title to '', making two
//     genuinely different roles at one company share a dedupe key — the scan
//     then discarded the second as already-seen.
// Both directions are asserted: distinct inputs must stay distinct, and the
// controls confirm the checks still fire on genuinely identical input.

console.log('Scan dedup/match keys are Unicode-aware (non-Latin pipelines)');
try {
  const {
    normalizeRoleForDedup,
    companyRoleDedupKey,
  } = await import(pathToFileURL(join(ROOT, 'engine/scan.mjs')).href);
  const { normalizeTextKey } = await import(pathToFileURL(join(ROOT, 'engine/tracker-parse.mjs')).href);

  // -- Discrimination: distinct non-Latin roles must not share a dedupe key --
  const beKey = companyRoleDedupKey('株式会社アカネ', 'バックエンドエンジニア');
  const feKey = companyRoleDedupKey('株式会社アカネ', 'フロントエンドエンジニア');
  if (beKey !== feKey) {
    pass('companyRoleDedupKey keeps two distinct Japanese roles at one company apart');
  } else {
    fail(`distinct Japanese roles collapsed to one dedupe key: ${JSON.stringify(beKey)}`);
  }

  // The role half must actually carry the title, not an empty remainder.
  if (normalizeRoleForDedup('バックエンドエンジニア') !== '') {
    pass('normalizeRoleForDedup preserves a non-Latin title instead of keying it to ""');
  } else {
    fail('normalizeRoleForDedup erased a non-Latin title');
  }

  // -- Controls: the checks must still fire on equivalent input --
  // Comparing a call against itself would be a tautology (a pure function on
  // the same arguments), so these vary the surface form instead — half-width
  // katakana and full-width spacing — and additionally require the shared key
  // to carry the role. Equality alone would still hold if both sides keyed to
  // '', which is precisely the bug being fixed.
  const ctrlKey = companyRoleDedupKey('株式会社アカネ', 'バックエンドエンジニア');
  const ctrlKeyVariant = companyRoleDedupKey('株式会社アカネ', '　ﾊﾞｯｸｴﾝﾄﾞｴﾝｼﾞﾆｱ　');
  if (ctrlKey === ctrlKeyVariant && ctrlKey !== '株式会社アカネ::') {
    pass('control: equivalent Japanese company+role (half-width kana, full-width spacing) still dedupes to one non-empty key');
  } else {
    fail(`control failed: ${JSON.stringify(ctrlKey)} vs ${JSON.stringify(ctrlKeyVariant)}`);
  }
  // NFKC folds half-width katakana onto the canonical form, so the same title
  // typed either way is one role rather than two.
  // Assert non-empty as well as equal: with the old [a-z0-9] strip both sides
  // keyed to '' and an equality-only assertion would have passed vacuously.
  const halfWidthKey = normalizeRoleForDedup('ｴﾝｼﾞﾆｱ');
  if (halfWidthKey !== '' && halfWidthKey === normalizeRoleForDedup('エンジニア')) {
    pass('normalizeRoleForDedup folds half-width katakana onto full-width (NFKC)');
  } else {
    fail(`half-width/full-width katakana keys wrong: ${JSON.stringify(halfWidthKey)}`);
  }

  // The NFKC pass in normalizeRoleForDedup runs BEFORE the trailing-suffix loop,
  // which is the only thing it is there for: normalizeTextKey already NFKCs at
  // the end, so any assertion on the final key alone cannot detect whether the
  // early pass exists. Full-width brackets are the observable difference — the
  // suffix matcher only recognizes ASCII "(" / "[", so without the early fold
  // "Engineer （Remote）" keeps its tag and keys as 'engineer remote'.
  if (normalizeRoleForDedup('Engineer （Remote）') === 'engineer'
      && normalizeRoleForDedup('Engineer ［Berlin］') === 'engineer') {
    pass('normalizeRoleForDedup strips full-width bracketed location/remote tags (NFKC before suffix loop)');
  } else {
    fail(`full-width bracketed suffix not stripped: ${JSON.stringify(normalizeRoleForDedup('Engineer （Remote）'))}`);
  }

  // -- Regression: Latin behavior and the space-separated key shape are unchanged --
  if (normalizeRoleForDedup('Senior Engineer (Senior) (Berlin, Germany)') === 'senior engineer senior') {
    pass('regression: Latin role keys keep their space-separated shape');
  } else {
    fail(`Latin role key shape changed: ${JSON.stringify(normalizeRoleForDedup('Senior Engineer (Senior) (Berlin, Germany)'))}`);
  }
  // normalizeTextKey's separator arg must not disturb its existing callers.
  if (normalizeTextKey('株式会社アカネ') === '株式会社アカネ'
      && normalizeTextKey('Acme, Inc.') === 'acmeinc'
      && normalizeTextKey('Acme, Inc.', ' ') === 'acme inc') {
    pass('normalizeTextKey default stays solid-key; separator arg only affects opt-in callers');
  } else {
    fail('normalizeTextKey separator arg changed default behavior');
  }
  if (normalizeTextKey(null) === '' && normalizeTextKey(undefined) === '') {
    pass('normalizeTextKey keys null/undefined to "" rather than "null"/"undefined"');
  } else {
    fail(`normalizeTextKey mis-keys nullish input: ${JSON.stringify(normalizeTextKey(null))}`);
  }
} catch (e) {
  fail(`scan Unicode dedup/match key tests crashed: ${e.message}`);
}
