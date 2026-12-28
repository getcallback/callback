// @ts-check
// For readers that take a JobPosting out of the <script type="application/ld+json"> of a page.

const JOB_POSTING_TYPES = new Set([
  'JobPosting',
  'http://schema.org/JobPosting',
  'https://schema.org/JobPosting',
  'schema:JobPosting',
]);

/**
 * @param {any} value
 * @returns {boolean}
 */
export function isJobPosting(value) {
  const type = value?.['@type'];
  if (typeof type === 'string') return JOB_POSTING_TYPES.has(type.trim());
  return Array.isArray(type) && type.some((t) => typeof t === 'string' && JOB_POSTING_TYPES.has(t.trim()));
}

/**
 * All nodes in one list: arrays are opened, and what is in a `@graph` follows its object.
 * @param {any} value
 * @returns {any[]}
 */
export function flattenJsonLd(value) {
  if (Array.isArray(value)) return value.flatMap(flattenJsonLd);
  if (!value || typeof value !== 'object') return [];
  return [value, ...flattenJsonLd(value['@graph'])];
}

/**
 * Every node of a page.
 * @param {string} html
 * @returns {any[]}
 */
export function jsonLdNodes(html) {
  const nodes = [];
  // `type` need not be the first attribute: a CSP nonce can precede it.
  for (const [, raw] of String(html ?? '').matchAll(/<script\b[^>]*(?<![\w-])type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    let data;
    try { data = JSON.parse(raw); } catch { continue; }
    nodes.push(...flattenJsonLd(data));
  }
  return nodes;
}
