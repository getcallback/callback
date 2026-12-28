// Short company names need a word boundary (`HP` in `PHP`). Combining marks count towards the length, or
// Devanagari and Bengali names would count as short.
// it, and -- separately -- every short-name behaviour the fix must NOT weaken.

import { readFileSync } from 'fs';
import { checkCompanyMatch } from '../engine/reply-matcher.mjs';
import { pass, fail } from './helpers.mjs';

console.log('\nreply-matcher — company length counts word material, not just letters');

const MUST_MATCH = [
  // Marathi and Bengali attach case suffixes to the noun.
  ['विप्रो', 'विप्रोमध्ये तुमच्या अर्जाबद्दल धन्यवाद.', 'Marathi -मध्ये locative glued to the name'],
  ['टाटा', 'टाटामध्ये तुमची निवड झाली आहे.', 'Tata, 4 code points counted 2'],
  ['টাটা', 'টাটাতে আপনার আবেদনের জন্য ধন্যবাদ।', 'Bengali -তে locative glued to the name'],
  ['ज़ोमैटो', 'ज़ोमैटोमध्ये तुमची मुलाखत ठरली आहे.', 'Zomato, 7 code points counted 3'],
  ['क्रेड', 'क्रेडमध्ये अर्ज केल्याबद्दल आभार.', 'CRED, 5 code points counted 3'],
  ['विप्रो', 'विप्रो में आपके आवेदन के लिए धन्यवाद।', 'Devanagari, space-separated'],
  ['टाटा', 'टाटा में आपका साक्षात्कार तय हुआ है।', 'Devanagari, space-separated'],
];

for (const [company, text, why] of MUST_MATCH) {
  if (checkCompanyMatch(text, company)) pass(`matches: ${company} — ${why}`);
  else fail(`missed ${company} in ${JSON.stringify(text)} — ${why}`);
}

{
  const bengaliLong = checkCompanyMatch('উইপ্রোতে আপনার আবেদন গৃহীত হয়েছে।', 'উইপ্রো');
  const bengaliShort = checkCompanyMatch('টাটাতে আপনার আবেদনের জন্য ধন্যবাদ।', 'টাটা');
  if (bengaliLong && bengaliShort) {
    pass('two Bengali names in the same construction behave the same way');
  } else {
    fail(`Bengali names disagree — উইপ্রো: ${bengaliLong}, টাটা: ${bengaliShort}; `
      + 'the gate is still measuring in a script-dependent unit');
  }

  const latin = checkCompanyMatch('Thanks for applying to Tatawards.', 'Tata');
  const devanagari = checkCompanyMatch('टाटामध्ये अर्ज केल्याबद्दल आभार.', 'टाटा');
  if (!latin && devanagari) pass('a grammatical suffix matches, an unrelated Latin word does not');
  else fail(`unexpected match for Tatawards (${latin}) or टाटामध्ये (${devanagari})`);
}

// Guards: the boundary rule must still hold. Names without combining marks cannot change.
{
  const MUST_NOT_MATCH = [
    ['HP', 'We use PHP extensively here.', 'the bug the rule exists for: HP inside PHP'],
    ['HP', 'Our SHOP is hiring.', 'HP inside a longer word, different position'],
    ['3M', 'A team of 30 Modelers joined.', '3M must not match across a word break'],
    ['AI', 'This role involves no MAINTENANCE.', 'two-letter name inside a longer word'],
  ];
  for (const [company, text, why] of MUST_NOT_MATCH) {
    if (!checkCompanyMatch(text, company)) pass(`refuses: ${company} — ${why}`);
    else fail(`${company} matched in ${JSON.stringify(text)} — ${why}`);
  }

  const STILL_MATCH = [
    ['HP', 'Thank you for applying to HP.', 'a real short-name mention, on a boundary'],
    ['IBM', 'Your IBM application is progressing.', 'three-letter name on a boundary'],
    ['3M', 'We received your 3M application.', 'digit-initial short name'],
    // No separators in these scripts, so a boundary could never hold.
    ['腾讯', '我们是腾讯的招聘团队', 'Han name inside unseparated text'],
    ['ソニー', 'ソニーの採用担当です', 'Katakana name inside unseparated text'],
  ];
  for (const [company, text, why] of STILL_MATCH) {
    if (checkCompanyMatch(text, company)) pass(`still matches: ${company} — ${why}`);
    else fail(`${company} stopped matching in ${JSON.stringify(text)} — ${why}`);
  }

  for (const ph of ['?', '—', '-']) {
    if (!checkCompanyMatch('Do you have any questions? Please reply.', ph)) {
      pass(`refuses the placeholder company ${JSON.stringify(ph)}`);
    } else fail(`placeholder ${JSON.stringify(ph)} matched as a company name`);
  }
}

// Every class in reply-matcher.mjs with \p{L} and \p{N} must include \p{M}: read from the source, because
// no fixture covers a predicate added later.
{
  const src = readFileSync(new URL('../engine/reply-matcher.mjs', import.meta.url), 'utf8');

  const classes = src.match(/\[[^\]\n]*\\p\{L\}[^\]\n]*\\p\{N\}[^\]\n]*\]/g) || [];
  if (classes.length >= 4) pass(`found ${classes.length} word-material character classes to check`);
  else fail(`expected at least 4 word-material classes, found ${classes.length} — has the file been restructured?`);

  const missing = classes.filter((c) => !c.includes('\\p{M}'));
  if (missing.length === 0) {
    pass('every word-material class in reply-matcher.mjs counts \\p{M}');
  } else {
    fail('these character classes span \\p{L} and \\p{N} but drop combining marks, '
      + `so they disagree with the rest of the file: ${missing.join('  ')}`);
  }

  if (/const wordMaterial = company\.replace\(\/\[\^\\p\{L\}\\p\{M\}\\p\{N\}\]\/gu, ''\)/.test(src)) {
    pass("checkCompanyMatch's length gate still measures word material, marks included");
  } else {
    fail("checkCompanyMatch's length gate no longer strips to \\p{L}\\p{M}\\p{N} — "
      + 'if it was rewritten, keep \\p{M} in the count or the Indic cases above regress');
  }
}
