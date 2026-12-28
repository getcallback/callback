/**
 * A board's own id as text. It can be a number or a string, and Eightfold can send an object. What cannot be read gives
 * undefined: without an id the other signs decide, and a wrong one ("[object Object]") matches the wrong posting.
 *
 * @param {unknown} raw
 * @returns {string|undefined}
 */
export function coerceId(raw) {
  if (typeof raw !== 'string' && typeof raw !== 'number') return undefined;
  const s = String(raw).trim();
  return s === '' ? undefined : s;
}

/**
 * For `listingIdentity`. Never trimmed: a padded id gives null and the address decides, so that it is not a different key.
 * @param {unknown} raw
 * @returns {string|null}
 */
export function identityId(raw) {
  if (typeof raw === 'number') return Number.isSafeInteger(raw) && raw >= 0 ? String(raw) : null;
  if (typeof raw !== 'string' || raw === '' || raw !== raw.trim()) return null;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f-\u009f]/.test(raw)) return null;
  return raw;
}
