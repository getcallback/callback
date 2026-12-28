// @ts-check
// What the readers do with an address: put an id into one, check one before a request, keep one that a posting gives.

/**
 * encodeURIComponent, but null for a lone surrogate, on which it would throw. An id from a job board can have one, and the
 * reader then drops that job and not the whole page. Never a repaired value: two bad ids could become the same URL.
 *
 * @param {unknown} value
 * @returns {string | null}
 */
export function safeEncodeURIComponent(value) {
  // Outside the try: an error in the value's own toString is a fault of the caller.
  const str = String(value);
  try {
    return encodeURIComponent(str);
  } catch (err) {
    if (err instanceof URIError) return null;
    throw err;
  }
}

/**
 * The address of a request, unchanged, when it may be sent: https, no name or password, no port, on a trusted host. Else it
 * throws.
 *
 * @param {string} url
 * @param {string} reader the reader's id, for the message
 * @param {(host: string) => boolean} isTrusted gets the host in small letters
 * @param {string} trusted the trusted hosts in words, for the message
 * @returns {string}
 */
export function assertTrustedUrl(url, reader, isTrusted, trusted) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error(`${reader}: invalid URL: ${url}`);
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.port) {
    throw new Error(`${reader}: URL must use HTTPS on default port without credentials: ${url}`);
  }
  if (!isTrusted(parsed.hostname)) {
    throw new Error(`${reader}: untrusted hostname "${parsed.hostname}" — must be ${trusted}`);
  }
  return url;
}

/**
 * A link a posting gives, or '' unless it is https and on `host` or below it, when one is given. For links that are kept,
 * not for ones that are fetched.
 *
 * @param {unknown} raw
 * @param {string} [host]
 * @returns {string}
 */
export function httpsLink(raw, host = '') {
  let parsed;
  try {
    parsed = new URL(typeof raw === 'string' ? raw.trim() : '');
  } catch {
    return '';
  }
  const onHost = !host || parsed.hostname === host || parsed.hostname.endsWith(`.${host}`);
  return parsed.protocol === 'https:' && onHost ? parsed.href : '';
}
