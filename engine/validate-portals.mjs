/** The top-level settings of portals.yml, and the check for a misspelled one before a scan. */

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

// Any other key is fine, because people keep notes there. Only one that is nearly a setting is not:
// with `tracked_companys` a scan finds no company and says nothing.
const PORTAL_TOP_LEVEL_KEYS = [
  'title_filter',
  'title_filter_full',
  'tracked_companies',
  'job_boards',
  'location_filter',
  'staffing_agency_filter',
  'max_posting_age_days',
  'domain_filter',
  'host_pacing',
];

function nearestKey(key, candidates, maxDistance) {
  let best = null;
  let bestD = Infinity;
  for (const c of candidates) {
    const d = editDistance(key.toLowerCase(), c.toLowerCase());
    if (d < bestD) { bestD = d; best = c; }
  }
  return bestD <= maxDistance ? best : null;
}

function editDistance(a, b) {
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = tmp;
    }
  }
  return prev[b.length];
}

export function portalTopLevelTypos(config) {
  if (!isObject(config)) return [];
  const known = new Set(PORTAL_TOP_LEVEL_KEYS);
  const found = [];
  for (const key of Object.keys(config)) {
    if (known.has(key)) continue;
    const suggestion = nearestKey(key, PORTAL_TOP_LEVEL_KEYS, 2);
    if (!suggestion) continue;
    found.push({ key, suggestion });
  }
  return found;
}
