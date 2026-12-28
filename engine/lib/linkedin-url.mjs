/**
 * Knows a LinkedIn address and the job it names. Only the address is read: LinkedIn does not let software in, so its
 * pages are never opened. No imports and nothing of Node, so a browser can load it.
 */

/**
 * The caller has checked the host. These shapes name a job:
 *   /jobs/view/{id}
 *   /jobs/view/{title}-{id}, with 7 digits or more: a shorter number at the end of a title is a year
 *   /comm/jobs/view/{id}, the link in LinkedIn emails
 *   ?currentJobId={id} on a search or collection page
 *
 * @param {URL} u
 * @returns {string|null}
 */
export function linkedInPathJobId(u) {
  const path = u.pathname.match(/^\/(?:jobs\/view\/((?:.*-)?)|comm\/jobs\/view\/)(\d+)\/?$/);
  if (path) {
    const slug = path[1];
    const id = path[2];
    if (!(slug && id.length < 7)) return id;
  }
  const current = u.searchParams.get('currentJobId');
  return current && /^\d+$/.test(current) ? current : null;
}

function foldLinkedInHost(host) {
  const h = String(host).toLowerCase();
  return h.length > 1 && h.endsWith('.') && !h.endsWith('..') ? h.slice(0, -1) : h;
}

export function linkedInCanonicalKey(raw) {
  if (typeof raw !== 'string') return '';
  let u;
  try { u = new URL(raw.trim()); } catch { return ''; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
  const host = foldLinkedInHost(u.hostname);
  if (!/(^|\.)linkedin\.com$/.test(host)) return '';
  const id = linkedInPathJobId(u);
  return id ? `linkedin.com:${id}` : '';
}
