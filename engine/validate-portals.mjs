/**
 * validate-portals.mjs — the settings portals.yml can have at its top level,
 * and the check scan.mjs makes for a misspelled one before it reads a board.
 */

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

// Settings a scan actually reads. A key outside this list is left alone: people
// keep private notes in the same file, and those must not fail a scan. A key
// one or two edits from a real setting is different. `tracked_companys` is not
// `tracked_companies`, so the company list is read as missing, the scan reports
// zero companies, and the process exits 0.
export const PORTAL_TOP_LEVEL_KEYS = [
  'title_filter',
  'title_filter_full',
  'title_filter_overrides',
  'tracked_companies',
  'job_boards',
  'scan_history',
  'preferred_languages',
  'location_filter',
  'country_eligibility_filter',
  'salary_filter',
  'employment_type_filter',
  'staffing_agency_filter',
  'workplace_filter',
  'experience_filter',
  'portal_prune_quiet_days',
  'max_posting_age_days',
  'trust_filter',
  'content_filter',
  'visa_filter',
  'skip_tiers',
  'domain_filter',
  'field_filters',
  'company_aliases',
  'portal_health_threshold',
  'portal_health_stale_days',
  'host_pacing',
];

/** Edit distance, capped: turns "unknown key" into "did you mean". */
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
