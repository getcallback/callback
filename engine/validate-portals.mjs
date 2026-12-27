/**
 * validate-portals.mjs — the settings portals.yml can have at its top level,
 * and the check scan.mjs makes for a misspelled one before it reads a board.
 */

import { nearestKey } from './validate-profile.mjs';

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
