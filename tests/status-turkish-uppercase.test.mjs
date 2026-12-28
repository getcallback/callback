// A status written in Turkish capitals is still that status.
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { pass, fail, ROOT } from './helpers.mjs';

// `İ` lowercases to `i` plus U+0307, which foldStatusInput drops. `İŞE ALINDI` needs an alias.
console.log('Turkish uppercase status resolution...');
try {
  const { loadCanonicalStates, foldStatusInput } = await import(pathToFileURL(join(ROOT, 'engine/tracker-utils.mjs')).href);
  const { normalizeStatus: cadenceNorm } = await import(pathToFileURL(join(ROOT, 'engine/followup-cadence.mjs')).href);
  const states = loadCanonicalStates(join(ROOT, 'templates', 'states.yml'));

  const marked = [];
  for (const st of states) {
    for (const v of [st.id, st.label, ...st.aliases]) {
      if (String(v).normalize('NFD').includes('\u0307')) marked.push(`${st.id}:${v}`);
    }
  }
  marked.length === 0
    ? pass('no canonical state value carries U+0307, so the fold cannot merge two states')
    : fail(`a canonical value contains U+0307 — folding it could collapse states: ${marked.join(', ')}`);

  const misses = [];
  for (const st of states) {
    for (const v of [st.id, st.label, ...st.aliases]) {
      for (const typed of [String(v), String(v).toLocaleUpperCase('tr'), String(v).toUpperCase()]) {
        if (cadenceNorm(typed) !== st.id) misses.push(`${JSON.stringify(typed)}->${cadenceNorm(typed)} (want ${st.id})`);
      }
    }
  }
  misses.length === 0
    ? pass('every state resolves from its as-written, Turkish-uppercase and plain-uppercase spellings')
    : fail(`${misses.length} spelling(s) do not resolve: ${misses.slice(0, 6).join(', ')}`);

  const cases = [['TEKLİF', 'offer'], ['DEĞERLENDİRİLDİ', 'evaluated'], ['KABUL EDİLDİ', 'hired'], ['İŞE ALINDI', 'hired']];
  const wrong = cases.filter(([raw, want]) => cadenceNorm(raw) !== want);
  wrong.length === 0
    ? pass('the all-caps Turkish cases in review resolve correctly')
    : fail(`all-caps Turkish still failing: ${wrong.map(([r, w]) => `${r}->${cadenceNorm(r)} (want ${w})`).join(', ')}`);

  // The fold must not reach further: NFD, strip, NFC would also merge the dots of Polish, Lithuanian and
  // Maltese letters.
  {
    const pairs = [
      ['TEKL\u0130F', 'teklif', true, 'Turkish dotted capital: the dot is a casing artifact'],
      ['KABUL ED\u0130LD\u0130', 'kabul edildi', true, 'same artifact, multi-word'],
      ['\u017Bubr', 'Zubr', false, 'Polish z-dot: the dot is a letter the user typed'],
      ['\u0116m\u0117', 'Eme', false, 'Lithuanian e-dot: same class'],
      ['\u0120enerali', 'Generali', false, 'Maltese g-dot'],
      ['\u0160koda', 'Skoda', false, 'caron typed by the user'],
      ['Nestl\u00E9', 'Nestle', false, 'accent typed by the user'],
    ];
    const wrong = pairs.filter(([a, b, mustMatch]) => (foldStatusInput(a) === foldStatusInput(b)) !== mustMatch);
    wrong.length === 0
      ? pass('foldStatusInput folds the casing artifact only - typed dots and accents still separate')
      : fail(`foldStatusInput pair semantics wrong: ${wrong.map(([a, b, m]) => `${a}/${b} expected ${m ? 'match' : 'differ'}`).join('; ')}`);
  }

  foldStatusInput('TEKLİF') === 'teklif'
    ? pass('foldStatusInput strips the combining dot JS introduces')
    : fail(`foldStatusInput('TEKLİF') = ${JSON.stringify(foldStatusInput('TEKLİF'))}, expected "teklif"`);
} catch (e) {
  fail(`Turkish casing guard crashed: ${e.message}`);
}
