// Chinese, Japanese and Korean glue a Latin acronym to the next word, so CJK is a word
// edge. Latin-internal matches must stay rejected.

import { pass, fail } from './helpers.mjs';
import { compileKeyword, compilePositiveKeyword } from '../engine/title-keywords.mjs';

console.log('\ntitle keywords — CJK characters are word boundaries');

const PAIRS = [
  ['ai', 'AI全栈研发工程师', 'AI full-stack engineer'],
  ['ai', '高级AI工程师', 'senior AI engineer'],
  ['ml', 'ML工程师', 'ML engineer'],
  ['ai', 'AIエンジニア', 'AI engineer'],
  ['ai', 'AI엔지니어', 'AI engineer'],
];
const uneven = [];
for (const [kw, cjk, latin] of PAIRS) {
  const m = compileKeyword(kw);
  if (!(m(cjk.toLowerCase()) && m(latin.toLowerCase()))) uneven.push({ kw, cjk, latin });
}
if (uneven.length === 0) pass('a 2-3 letter keyword matches a CJK title exactly as it matches the spaced Latin equivalent');
else fail(`CJK/Latin parity broken: ${JSON.stringify(uneven)}`);

if (compilePositiveKeyword('ai')('ai全栈研发工程师') && compilePositiveKeyword('word:ai')('ai全栈研发工程师')) {
  pass('compilePositiveKeyword() and `word:` see the CJK edge too');
} else {
  fail('compilePositiveKeyword()/`word:` still treat a CJK character as part of the keyword’s word');
}

if (
  compileKeyword('word:intern')('実習intern') === true && compileKeyword('word:intern')('international') === false &&
  compileKeyword('stem:intern')('実習internship') === true && compileKeyword('stem:intern')('preinternship') === false
) {
  pass('`word:intern` and `stem:intern` fire after glued 実習, and still leave "international"/"preinternship" alone');
} else {
  fail('`word:`/`stem:` boundary wrong next to CJK');
}

const STILL_REJECTED = [
  ['ai', 'maintenance engineer'],
  ['ai', 'chair of the board'],
  ['ml', 'html developer'],
  ['vp', 'svp engineering'],
  ['vp', 'vpé'],            // accented continuation is still a continuation
  ['word:intern', 'preinternship coordinator'],
];
const loosened = STILL_REJECTED.filter(([kw, title]) => compileKeyword(kw)(title) !== false);
if (loosened.length === 0) pass('Latin word-internal matches are still rejected (accented letters included)');
else fail(`boundary loosened for Latin text: ${JSON.stringify(loosened)}`);
