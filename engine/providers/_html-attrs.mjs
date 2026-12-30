// @ts-check

/**
 * The `name="value"` pairs of a tag. They are read one after the other, because a search for `href=` alone would also find
 * one inside the value of another attribute: `<link data=" rel='alternate' href='.../WRONG'" rel="self" href="REAL"/>`.
 *
 * @param {string} tag
 * @returns {Record<string, string>}
 */
export function attrsOf(tag) {
  /** @type {Record<string, string>} */
  const attrs = {};
  const re = /(?<![-\w:.])([a-zA-Z_:][-\w:.]*)\s*=\s*(["'])((?:(?!\2)[\s\S])*)\2/g;
  let m;
  while ((m = re.exec(tag))) attrs[m[1].toLowerCase()] = m[3];
  return attrs;
}
