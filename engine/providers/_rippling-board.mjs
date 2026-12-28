// @ts-check
// Rippling serves one board under several paths:
//   /<slug>/jobs, /<locale>/<slug>/jobs, /embed/<slug>/jobs, /<locale>/embed/<slug>/jobs
// A locale counts only as `xx-YY` (en-GB), so that a board with a name of two letters is not skipped. `api` is the board
// API and `cdn-cgi` belongs to Cloudflare.

const SLUG_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?$/;
const LOCALE_RE = /^[a-z]{2}-[A-Z]{2}$/;
const NOT_BOARDS = new Set(['api', 'cdn-cgi', 'embed']);

/**
 * @param {string} pathname  a URL path on ats.rippling.com
 * @returns {string|null}
 */
export function ripplingBoardSlug(pathname) {
  const segs = String(pathname || '').split('/').filter(Boolean);
  let i = 0;
  if (LOCALE_RE.test(segs[i] || '')) i += 1;
  if ((segs[i] || '').toLowerCase() === 'embed') i += 1;
  const slug = segs[i] || '';
  if (!SLUG_RE.test(slug) || NOT_BOARDS.has(slug.toLowerCase())) return null;
  return slug;
}
