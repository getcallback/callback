/** jd-similarity.mjs: how alike two texts are, by the words they share. */

const STOP_WORDS = new Set([
  'and', 'the', 'for', 'with', 'from', 'that', 'this', 'have', 'will', 'you',
  'your', 'our', 'are', 'not', 'to', 'of', 'in', 'on', 'or', 'a', 'an',
  '负责', '岗位', '工作', '相关', '具备', '以及', '能够', '进行', '通过', '需要',
]);

// The edge of a Han run, except where it meets kana: a Japanese word mixes kanji
// and kana ("設計を行う") and stays one token, as before.
const KANA = String.raw`\p{Script=Hiragana}\p{Script=Katakana}\u30FC`;
const HAN_EDGE = new RegExp(
  String.raw`(?<=\p{Script=Han})(?=[^\p{Script=Han}${KANA}])|(?<=[^\p{Script=Han}${KANA}])(?=\p{Script=Han})`,
  'gu',
);

/**
 * Overlapping character pairs of a Han run. Chinese puts no spaces between
 * words, so without this a whole clause up to the next punctuation mark was one
 * token, and changing one character in it stopped the clause matching at all.
 */
function hanPairs(run) {
  // By code point: rarer characters such as 𠮷 sit outside the BMP and take
  // two UTF-16 units, so slicing the string would split them.
  const chars = Array.from(run);
  const pairs = [];
  for (let i = 0; i < chars.length - 1; i++) pairs.push(chars[i] + chars[i + 1]);
  return pairs;
}

/** Tokenize JD/CV text into normalized, stop-word-filtered terms. */
export function tokenize(text) {
  const tokens = String(text ?? '')
    .toLowerCase()
    // Separate Han runs from the Latin terms written next to them ("使用go和kubernetes").
    .replace(HAN_EDGE, ' ')
    .match(/[\p{L}\p{N}+#./-]+/gu)
    ?.map(token => token.replace(/^[./-]+|[./-]+$/g, ''))
    .flatMap(token => (/^\p{Script=Han}+$/u.test(token) ? hanPairs(token) : [token]))
    .filter(token => token && (token.length > 1 || /\d/.test(token)) && !STOP_WORDS.has(token));
  return new Set(tokens || []);
}

/** Calculate Jaccard similarity between two texts or token sets. */
export function jaccardSimilarity(left, right) {
  const a = left instanceof Set ? left : tokenize(left);
  const b = right instanceof Set ? right : tokenize(right);
  if (!a.size && !b.size) return 1;
  if (!a.size || !b.size) return 0;
  let intersection = 0;
  for (const token of a) if (b.has(token)) intersection++;
  return intersection / (a.size + b.size - intersection);
}
