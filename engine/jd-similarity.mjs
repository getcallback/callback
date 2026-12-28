/** How alike two texts are, by the words they share. */

const STOP_WORDS = new Set([
  'and', 'the', 'for', 'with', 'from', 'that', 'this', 'have', 'will', 'you',
  'your', 'our', 'are', 'not', 'to', 'of', 'in', 'on', 'or', 'a', 'an',
  '负责', '岗位', '工作', '相关', '具备', '以及', '能够', '进行', '通过', '需要',
]);

// The edge of a Chinese run, but not next to kana: a Japanese word mixes both ("設計を行う") and stays whole.
const KANA = String.raw`\p{Script=Hiragana}\p{Script=Katakana}\u30FC`;
const HAN_EDGE = new RegExp(
  String.raw`(?<=\p{Script=Han})(?=[^\p{Script=Han}${KANA}])|(?<=[^\p{Script=Han}${KANA}])(?=\p{Script=Han})`,
  'gu',
);

/** Pairs of characters that overlap. Chinese has no spaces, so a whole clause would be one word, and one other character in it would end the match. */
function hanPairs(run) {
  // By code point: 𠮷 takes two units of a string, and a slice would split it.
  const chars = Array.from(run);
  const pairs = [];
  for (let i = 0; i < chars.length - 1; i++) pairs.push(chars[i] + chars[i + 1]);
  return pairs;
}

export function tokenize(text) {
  const tokens = String(text ?? '')
    .toLowerCase()
    // "使用go和kubernetes" holds words of two scripts.
    .replace(HAN_EDGE, ' ')
    .match(/[\p{L}\p{N}+#./-]+/gu)
    ?.map(token => token.replace(/^[./-]+|[./-]+$/g, ''))
    .flatMap(token => (/^\p{Script=Han}+$/u.test(token) ? hanPairs(token) : [token]))
    .filter(token => token && (token.length > 1 || /\d/.test(token)) && !STOP_WORDS.has(token));
  return new Set(tokens || []);
}

/** Jaccard similarity of two texts or two sets of words. */
export function jaccardSimilarity(left, right) {
  const a = left instanceof Set ? left : tokenize(left);
  const b = right instanceof Set ? right : tokenize(right);
  if (!a.size && !b.size) return 1;
  if (!a.size || !b.size) return 0;
  let intersection = 0;
  for (const token of a) if (b.has(token)) intersection++;
  return intersection / (a.size + b.size - intersection);
}
