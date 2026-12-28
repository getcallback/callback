// @ts-check
// Which settings of portals.yml each scan reads. Both scans read this list, so the warning at the start and the receipt
// say the same about what a run ignores.

/**
 * The settings that decide which jobs a run keeps. One that stands in no list here is not shared and never reported.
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
 * Settings that no scan reads.
 *
 * @type {readonly [string, string][]}
 */
const UNREAD_SUBKEYS = [
  ['title_filter', 'seniority_boost'],
  ['title_filter_full', 'seniority_boost'],
];

const SHARED_KEYS = [...new Set(Object.values(APPLIED).flat())].sort();

/**
 * Would the value do something? Zero does not: `max_posting_age_days: 0` turns the filter off.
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
 * The settings that this scan does not read but another one does, and those that none reads.
 *
 * @param {any} config - the parsed portals.yml
 * @param {string} path - the script name, e.g. 'scan-ats-full.mjs'
 * @returns {string[]}
 */
export function ignoredSettings(config, path) {
  const applied = new Set(APPLIED[path] ?? []);
  // There, title_filter_full takes the place of title_filter.
  if (path === 'scan-ats-full.mjs' && config?.title_filter_full != null) applied.delete('title_filter');
  /** @type {string[]} */
  const ignored = [];
  for (const key of SHARED_KEYS) {
    if (applied.has(key)) continue;
    if (!hasValue(config?.[key])) continue;
    ignored.push(key);
  }
  // Not when its parent is reported already.
  for (const [parent, child] of UNREAD_SUBKEYS) {
    if (ignored.includes(parent)) continue;
    if (!hasValue(config?.[parent]?.[child])) continue;
    ignored.push(`${parent}.${child}`);
  }
  return ignored.sort();
}

/**
 * One line for each ignored setting. A warning never stops a run.
 *
 * @param {string[]} settings - from ignoredSettings()
 * @param {string} path - the script name the user ran
 * @param {(line: string) => void} [warn]
 */
export function warnIgnoredSettings(settings, path, warn = (line) => console.error(line)) {
  for (const key of settings) {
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

/** Settings of one company or job board, on the entry or in its provider's block. Only a16z-speedrun-talent still reads them. */
const RETIRED_DETAIL_SETTINGS = Object.freeze(['fetchDetails', 'detailLimit']);

/**
 * The retired settings that the person's files still hold, by file. Those of one company or job board count too.
 *
 * @param {any} config - the parsed portals.yml
 * @param {any} [profile] - the parsed config/profile.yml
 * @returns {Record<string, string[]>}
 */
export function retiredSettings(config, profile) {
  const entries = [config?.tracked_companies, config?.job_boards].flatMap((list) => (Array.isArray(list) ? list : []));
  const holders = entries.flatMap((entry) => [entry, ...Object.values({ ...entry, a16z_speedrun_talent: null })]);
  const portals = [
    ...RETIRED_SETTINGS.filter((key) => config?.[key] != null || (key === 'skip_tiers' && entries.some((entry) => entry?.skip_tiers != null))),
    ...(entries.some((entry) => entry?.filter_on != null) ? ['filter_on'] : []),
    ...RETIRED_DETAIL_SETTINGS.filter((key) => holders.some((holder) => holder?.[key] != null)),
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

/** About a cell with the scope `domain` that stops no posting. */
export const notASite = (name) => `“${name}” in data/blacklist.md is not the address of an employer's site, such as ibm.com. Write that address, or the name of the company with “company” under Scope.`;
