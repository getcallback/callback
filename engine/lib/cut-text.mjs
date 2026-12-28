// Never cuts an emoji or a rare Chinese character in half: slice() counts halves, and one half alone is written as U+FFFD.

/**
 * @param {string} text
 * @param {number} max
 * @returns {string}
 */
export function cutText(text, max) {
  const out = text.slice(0, max);
  const last = out.charCodeAt(out.length - 1);
  if (last >= 0xd800 && last <= 0xdbff && text.length > out.length) return out.slice(0, -1);
  return out;
}
