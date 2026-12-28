// @ts-check
// engine/lib/scan-settings.mjs — which portals.yml keys each scan path reads.
//
// The scan paths share one portals.yml but not one reader: scan.mjs walks the
// companies a user tracks and scan-ats-full.mjs sweeps whole ATS boards. A key that one path
// never reads used to fail silently — the user sets it, that path behaves as if
// the key were absent, and nothing in the run says so. The same file
// therefore gave different results depending on which path ran.
//
// This module is the one list both paths read, so the startup warning and
// the machine-readable receipt cannot disagree about what a run ignored. It
// says what each path reads; it does not judge whether that is right. Applying
// a key on a path that reads it today is a behaviour change and belongs to the
// scan-settings decision, not here.

/**
 * The portals.yml keys each path reads, as `path` → key names. A key listed
 * here decides which postings the run keeps, so a path that does not read it
 * cannot honour it. Anything absent from every list (for example
 * `tracked_companies`, which only scan.mjs has a corpus for) is not a shared
 * setting and is never reported.
 *
 * @type {Record<string, readonly string[]>}
 */
const APPLIED = {
  'scan.mjs': [
    'location_filter',
    'max_posting_age_days',
    'staffing_agency_filter',
    'title_filter',
  ],
  'scan-ats-full.mjs': [
    'domain_filter',
    'location_filter',
    'title_filter',
    'title_filter_full',
  ],
};

/**
 * Keys under a title_filter block that no path reads: a user can set
 * `seniority_boost` and see nothing change anywhere.
 *
 * @type {readonly [string, string][]}
 */
const UNREAD_SUBKEYS = [
  ['title_filter', 'seniority_boost'],
  ['title_filter_full', 'seniority_boost'],
];

/** Every key any path reads, so a path is only ever reported for a shared key. */
const SHARED_KEYS = [...new Set(Object.values(APPLIED).flat())].sort();

/**
 * Whether a config value would do something if it were read. A key that is
 * absent, null, false, an empty string, list or mapping, or a zero (how
 * `max_posting_age_days: 0` turns the age filter off) is not worth a warning.
 *
 * @param {unknown} value
 * @returns {boolean}
 */
function hasValue(value) {
  if (value === null || value === undefined || value === false) return false;
  if (typeof value === 'string') return value.trim() !== '';
  if (typeof value === 'number') return Number.isFinite(value) && value !== 0;
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === 'object') return Object.keys(value).length > 0;
  return true;
}

/**
 * The portals.yml settings a scan path does not read but another path does,
 * sorted, with `title_filter.seniority_boost` style sub-keys for the ones no
 * path reads. Empty when the config holds nothing this path ignores.
 *
 * @param {any} config - the parsed portals.yml
 * @param {string} path - the script name, e.g. 'scan-ats-full.mjs'
 * @returns {string[]}
 */
export function ignoredSettings(config, path) {
  const applied = new Set(APPLIED[path] ?? []);
  // scan-ats-full.mjs reads `title_filter_full ?? title_filter`
  // (resolveTitleFilterConfig), so a title_filter_full that is present replaces
  // title_filter there and the latter is not applied.
  if (path === 'scan-ats-full.mjs' && config?.title_filter_full != null) applied.delete('title_filter');
  /** @type {string[]} */
  const ignored = [];
  for (const key of SHARED_KEYS) {
    if (applied.has(key)) continue;
    if (!hasValue(config?.[key])) continue;
    ignored.push(key);
  }
  // A sub-key is only worth its own line when its parent is not already
  // reported: naming both would say the same thing twice.
  for (const [parent, child] of UNREAD_SUBKEYS) {
    if (ignored.includes(parent)) continue;
    if (!hasValue(config?.[parent]?.[child])) continue;
    ignored.push(`${parent}.${child}`);
  }
  return ignored.sort();
}

/**
 * Say, once per key, what this run is ignoring. Warnings never fail a run.
 *
 * @param {string[]} settings - from ignoredSettings()
 * @param {string} path - the script name the user ran
 * @param {(line: string) => void} [warn]
 */
export function warnIgnoredSettings(settings, path, warn = (line) => console.error(line)) {
  for (const key of settings) {
    // No scan path reads these, so "another path applies it" would be false.
    if (UNREAD_SUBKEYS.some(([parent, child]) => key === `${parent}.${child}`)) {
      warn(`⚠️  portals.yml sets ${key}; no scan path reads it, so it changes nothing.`);
      continue;
    }
    warn(`⚠️  portals.yml sets ${key}; ${path} does not read it, so this run ignores it. Another scan path applies it, so the same portals.yml can give different results depending on which one you run.`);
  }
}

/** Settings that a portals.yml of an older version can still hold. Nothing reads them any more. */
const RETIRED_SETTINGS = Object.freeze([
  'company_aliases', 'content_filter', 'country_eligibility_filter', 'employment_type_filter', 'experience_filter',
  'field_filters', 'portal_health_stale_days', 'portal_health_threshold', 'portal_prune_quiet_days', 'preferred_languages',
  'salary_filter', 'scan_history', 'skip_tiers', 'title_filter_overrides', 'trust_filter', 'visa_filter', 'workplace_filter',
]);

/**
 * The retired settings a person's files still hold, by name under the file they
 * stand in, those of a single company or job board included.
 *
 * @param {any} config - the parsed portals.yml
 * @param {any} [profile] - the parsed config/profile.yml
 * @returns {Record<string, string[]>}
 */
export function retiredSettings(config, profile) {
  const entries = [config?.tracked_companies, config?.job_boards].flatMap((list) => (Array.isArray(list) ? list : []));
  const portals = [
    ...RETIRED_SETTINGS.filter((key) => config?.[key] != null || (key === 'skip_tiers' && entries.some((entry) => entry?.skip_tiers != null))),
    ...(entries.some((entry) => entry?.filter_on != null) ? ['filter_on'] : []),
    ...(config?.location_filter?.workplace_policy != null ? ['workplace_policy'] : []),
  ];
  return {
    ...(portals.length ? { 'portals.yml': portals } : {}),
    ...(profile?.re_apply_windows != null ? { 'config/profile.yml': ['re_apply_windows'] } : {}),
  };
}

/**
 * "visa_filter, skip_tiers from portals.yml and re_apply_windows from config/profile.yml"
 *
 * @param {Record<string, string[]>} retired - from retiredSettings()
 */
export const fromTheirFiles = (retired) => Object.entries(retired).map(([file, names]) => `${names.join(', ')} from ${file}`).join(' and ');
