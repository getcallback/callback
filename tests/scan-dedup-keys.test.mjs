// The scan knows the same company and role again, in every script.
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { pass, fail, ROOT } from './helpers.mjs';

console.log('Scan company+role dedup (title normalization)');
try {
  const {
    normalizeRoleForDedup,
    companyRoleDedupKey,
  } = await import(pathToFileURL(join(ROOT, 'engine/scan.mjs')).href);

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
  // A bracket in the middle is not a place at the end: it tells two disciplines apart.
  if (normalizeRoleForDedup('Engineer (Backend), Platform') !== normalizeRoleForDedup('Engineer (Frontend), Platform')) {
    pass('normalizeRoleForDedup keeps mid-title parentheticals distinct (no over-merge)');
  } else {
    fail('mid-title parentheticals over-merged distinct roles');
  }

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

  if (companyRoleDedupKey('Acme', 'Engineer') !== companyRoleDedupKey('Globex', 'Engineer')) {
    pass('companyRoleDedupKey keeps unrelated companies distinct');
  } else {
    fail('companyRoleDedupKey collapsed two unrelated companies');
  }
} catch (e) {
  fail(`scan company+role dedup tests crashed: ${e.message}`);
}

// Titles outside the Latin script: with only [a-z0-9] each would become '', and two jobs of one company would share a key.

console.log('Scan dedup/match keys are Unicode-aware (non-Latin pipelines)');
try {
  const {
    normalizeRoleForDedup,
    companyRoleDedupKey,
  } = await import(pathToFileURL(join(ROOT, 'engine/scan.mjs')).href);
  const { normalizeTextKey } = await import(pathToFileURL(join(ROOT, 'engine/tracker-parse.mjs')).href);

  const beKey = companyRoleDedupKey('株式会社アカネ', 'バックエンドエンジニア');
  const feKey = companyRoleDedupKey('株式会社アカネ', 'フロントエンドエンジニア');
  if (beKey !== feKey) {
    pass('companyRoleDedupKey keeps two distinct Japanese roles at one company apart');
  } else {
    fail(`distinct Japanese roles collapsed to one dedupe key: ${JSON.stringify(beKey)}`);
  }

  // The key holds the title and not an empty rest.
  if (normalizeRoleForDedup('バックエンドエンジニア') !== '') {
    pass('normalizeRoleForDedup preserves a non-Latin title instead of keying it to ""');
  } else {
    fail('normalizeRoleForDedup erased a non-Latin title');
  }

  // The same title in another form: half-width katakana, full-width space. The key must also hold the title, because two empty keys are equal too.
  const ctrlKey = companyRoleDedupKey('株式会社アカネ', 'バックエンドエンジニア');
  const ctrlKeyVariant = companyRoleDedupKey('株式会社アカネ', '　ﾊﾞｯｸｴﾝﾄﾞｴﾝｼﾞﾆｱ　');
  if (ctrlKey === ctrlKeyVariant && ctrlKey !== '株式会社アカネ::') {
    pass('control: equivalent Japanese company+role (half-width kana, full-width spacing) still dedupes to one non-empty key');
  } else {
    fail(`control failed: ${JSON.stringify(ctrlKey)} vs ${JSON.stringify(ctrlKeyVariant)}`);
  }
  const halfWidthKey = normalizeRoleForDedup('ｴﾝｼﾞﾆｱ');
  if (halfWidthKey !== '' && halfWidthKey === normalizeRoleForDedup('エンジニア')) {
    pass('normalizeRoleForDedup folds half-width katakana onto full-width (NFKC)');
  } else {
    fail(`half-width/full-width katakana keys wrong: ${JSON.stringify(halfWidthKey)}`);
  }

  // NFKC has to come before the loop that takes the place off, which knows only "(" and "[". The key alone does not show
  // that, because normalizeTextKey does NFKC too, so full-width brackets test it.
  if (normalizeRoleForDedup('Engineer （Remote）') === 'engineer'
      && normalizeRoleForDedup('Engineer ［Berlin］') === 'engineer') {
    pass('normalizeRoleForDedup strips full-width bracketed location/remote tags (NFKC before suffix loop)');
  } else {
    fail(`full-width bracketed suffix not stripped: ${JSON.stringify(normalizeRoleForDedup('Engineer （Remote）'))}`);
  }

  if (normalizeRoleForDedup('Senior Engineer (Senior) (Berlin, Germany)') === 'senior engineer senior') {
    pass('regression: Latin role keys keep their space-separated shape');
  } else {
    fail(`Latin role key shape changed: ${JSON.stringify(normalizeRoleForDedup('Senior Engineer (Senior) (Berlin, Germany)'))}`);
  }
  // The separator does not change what other callers get.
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
