/**
 * A name in ASCII, to compare it with something that is ASCII anyway, like a board's address: "Telefónica"
 * gives "telefonica". Not for telling companies apart: Żubr and Zubr are two, see foldStatusInput in
 * tracker-utils.mjs. A name without Latin letters gives '', and the caller decides what that means.
 */

// NFKD does not take these letters apart, so without the table they would be deleted. ŋ is "ng", not "n".
const NON_DECOMPOSING_LATIN = [
  [/ø/g, 'o'], [/æ/g, 'ae'], [/œ/g, 'oe'], [/ß/g, 'ss'],
  [/đ/g, 'd'], [/ł/g, 'l'], [/þ/g, 'th'], [/ð/g, 'd'],
  [/ħ/g, 'h'], [/ı/g, 'i'], [/ŋ/g, 'ng'], [/ŧ/g, 't'],
  [/ĸ/g, 'k'], [/ſ/g, 's'],
];

/**
 * @param {string} value - Raw display name.
 * @param {{punctuation?: 'space'|'delete'}} [options] - How residual punctuation
 *   is treated; see the note in the body. Word-level callers care, slug-style
 *   callers do not.
 * @returns {string} Folded name, or '' when nothing Latin survives.
 */
export function asciiFold(value, { punctuation = 'space' } = {}) {
  // Lowercase after NFKD, which turns letters like mathematical bold into capitals.
  let out = String(value ?? '').normalize('NFKD').replace(/\p{M}+/gu, '').toLowerCase();
  for (const [re, to] of NON_DECOMPOSING_LATIN) out = out.replace(re, to);
  // 'space' makes two words of "Smith&Jones", 'delete' makes one. For a caller that compares words this
  // matters: `smith` would match smithfield.com.
  // 'delete' has a plain space and not `\s`, so it also removes tabs and line breaks.
  out = punctuation === 'delete'
    ? out.replace(/[^a-z0-9 ]/g, '')
    : out.replace(/[^a-z0-9\s]/g, ' ');
  return out.replace(/\s+/g, ' ').trim();
}
