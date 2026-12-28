// @ts-check
/**
 * engine/lib/ats-board-url.mjs: the careers URL of a board, in the form that its provider's detect()
 * reads. engine/lib/parse-board-url.mjs reads one back.
 */

// Safe inside a URL. Upper case stays: Ashby boards are case-sensitive (AlephAlpha, DeepL).
export const SLUG_RE = /^[A-Za-z0-9._-]+$/;

const lower = (/** @type {string} */ s) => String(s).toLowerCase();

/**
 * slug → careers_url on the default host. Where the company is a subdomain, the provider accepts lower
 * case only.
 * @type {Readonly<Record<string, (slug: string) => string>>}
 */
export const BOARD_URL_BUILDERS = Object.freeze({
  greenhouse:      (s) => `https://job-boards.greenhouse.io/${s}`,
  ashby:           (s) => `https://jobs.ashbyhq.com/${s}`,
  lever:           (s) => `https://jobs.lever.co/${s}`,
  workable:        (s) => `https://apply.workable.com/${s}`,
  smartrecruiters: (s) => `https://careers.smartrecruiters.com/${s}`,
  rippling:        (s) => `https://ats.rippling.com/${s}/jobs`,
  join:            (s) => `https://join.com/companies/${s}`,
  recruitee:       (s) => `https://${lower(s)}.recruitee.com`,
  breezy:          (s) => `https://${lower(s)}.breezy.hr`,
  bamboohr:        (s) => `https://${lower(s)}.bamboohr.com`,
  pinpoint:        (s) => `https://${lower(s)}.pinpointhq.com`,
  applicantpro:    (s) => `https://${lower(s)}.applicantpro.com/jobs/`,
  hibob:           (s) => `https://${lower(s)}.careers.hibob.com/jobs`,
  hirehive:        (s) => `https://${lower(s)}.hirehive.com`,
  homerun:         (s) => `https://${lower(s)}.homerun.co`,
  jazzhr:          (s) => `https://${lower(s)}.applytojob.com/apply`,
  keka:            (s) => `https://${lower(s)}.keka.com/careers`,
  personio:        (s) => `https://${lower(s)}.jobs.personio.de`,
  taleez:          (s) => `https://${lower(s)}.taleez.com`,
  teamtailor:      (s) => `https://${lower(s)}.teamtailor.com`,
  trakstar:        (s) => `https://${lower(s)}.hire.trakstar.com`,
  varbi:           (s) => `https://${lower(s)}.varbi.com`,
  'zoho-recruit':  (s) => `https://${lower(s)}.zohorecruit.com/jobs/Careers`,
  avature:         (s) => `https://${lower(s)}.avature.net/careers/SearchJobs`,
  jobvite:         (s) => `https://jobs.jobvite.com/${s}`,
  eightfold:       (s) => `https://${lower(s)}.eightfold.ai/careers`,
  'adp-myjobs':    (s) => `https://myjobs.adp.com/${s}/cx/job-listing`,
});

/**
 * Vendors with boards in more than one region: the same slug in the EU is another board.
 * @type {Readonly<Record<string, Readonly<Record<string, (slug: string) => string>>>>}
 */
export const REGIONAL_BOARD_URL_BUILDERS = Object.freeze({
  greenhouse: Object.freeze({
    us: BOARD_URL_BUILDERS.greenhouse,
    eu: (s) => `https://job-boards.eu.greenhouse.io/${s}`,
  }),
  lever: Object.freeze({
    us: BOARD_URL_BUILDERS.lever,
    eu: (s) => `https://jobs.eu.lever.co/${s}`,
  }),
});

/**
 * Vendors with other hosts next to the default one. The region names the other host, and a board on the
 * default host has none.
 * @type {Readonly<Record<string, Readonly<Record<string, (slug: string) => string>>>>}
 */
export const OPTIONAL_REGION_BOARD_URL_BUILDERS = Object.freeze({
  personio: Object.freeze({
    com: (s) => `https://${lower(s)}.jobs.personio.com`,
  }),
  'zoho-recruit': Object.freeze({
    au: (s) => `https://${lower(s)}.zohorecruit.com.au/jobs/Careers`,
    ca: (s) => `https://${lower(s)}.zohorecruit.ca/jobs/Careers`,
    cn: (s) => `https://${lower(s)}.zohorecruit.com.cn/jobs/Careers`,
    eu: (s) => `https://${lower(s)}.zohorecruit.eu/jobs/Careers`,
    in: (s) => `https://${lower(s)}.zohorecruit.in/jobs/Careers`,
    jp: (s) => `https://${lower(s)}.zohorecruit.jp/jobs/Careers`,
    sa: (s) => `https://${lower(s)}.zohorecruit.sa/jobs/Careers`,
  }),
});

/** Vendors that have the company as a subdomain. */
export const SUBDOMAIN_ATS = Object.freeze([
  'recruitee', 'breezy', 'bamboohr', 'pinpoint', 'applicantpro', 'hibob', 'hirehive', 'homerun', 'jazzhr', 'keka',
  'personio', 'taleez', 'teamtailor', 'trakstar', 'varbi', 'zoho-recruit', 'avature',
  'eightfold',
]);

/** The ones of these whose board id must be one DNS label. The four named below have a looser rule. */
export const DNS_LABEL_ATS = Object.freeze(
  SUBDOMAIN_ATS.filter((ats) => !['recruitee', 'breezy', 'bamboohr', 'pinpoint'].includes(ats)),
);

// Paths on myjobs.adp.com that are no career site, as in engine/providers/adp-myjobs.mjs.
export const ADP_MYJOBS_RESERVED = Object.freeze(['public', 'admin', 'myadp_prefix']);

// One DNS label: letters, digits and inner hyphens, at most 63 characters.
const SUBDOMAIN_LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/**
 * Subdomains a vendor uses for itself, never a board: the lists of engine/providers/<ats>.mjs.
 * @type {Readonly<Record<string, readonly string[]>>}
 */
export const SUBDOMAIN_RESERVED_LABELS = Object.freeze({
  applicantpro: Object.freeze(['www', 'feeds']),
  hirehive: Object.freeze(['www', 'app', 'accounts', 'apply']),
  homerun: Object.freeze(['www', 'app', 'feed', 'help', 'static', 'cdn', 'api', 'developers', 'blog', '404']),
  keka: Object.freeze(['www', 'app', 'api', 'help', 'support', 'blog', 'docs', 'status', 'mail', 'developers']),
  taleez: Object.freeze(['www', 'app', 'api', 'blog', 'files', 'static', 'help', 'aide', 'status']),
  teamtailor: Object.freeze(['www', 'app', 'tt', 'login', 'sso']),
  trakstar: Object.freeze(['www', 'jsapi', 'api', 'app', 'mail', 'support', 'help', 'status', 'blog', 'docs']),
  varbi: Object.freeze(['www']),
});

/**
 * Whether `board` is one DNS label and not one of the vendor's own subdomains.
 * @param {string} ats
 * @param {string} board
 */
function isSubdomainBoard(ats, board) {
  const label = lower(board);
  if (!SUBDOMAIN_LABEL_RE.test(label)) return false;
  return !(Object.hasOwn(SUBDOMAIN_RESERVED_LABELS, ats) && SUBDOMAIN_RESERVED_LABELS[ats].includes(label));
}

// A Workday board is "<tenant>/<wdN>/<site>". One board can have two hosts, so that is kept too:
//   jobs: https://<tenant>.<wdN>.myworkdayjobs.com/<site>
//   site: https://<wdN>.myworkdaysite.com/recruiting/<tenant>/<site>
export const WORKDAY_SEGMENT_RE = /^[A-Za-z0-9_-]+$/;
export const WORKDAY_INSTANCE_RE = /^wd[0-9]{1,3}$/;

// A SuccessFactors classic board is "<label>/<eu|com>/<company>", and its page
// https://<label>.successfactors.<eu|com>/career?company=<company>.
export const SF_CLASSIC_LABEL_RE = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/;
export const SF_CLASSIC_DOMAINS = Object.freeze(['eu', 'com']);
export const SF_CLASSIC_COMPANY_RE = /^[A-Za-z0-9_-]{1,64}$/;

// A Cornerstone OnDemand board is "<tenant>/<site>/<corp>", and its page
// https://<tenant>.csod.com/ux/ats/careersite/<site>/home?c=<corp>. Reserved and test tenants are no boards.
export const CSOD_TENANT_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
// A whole part between hyphens only: devon and trainline are real tenants.
export const CSOD_TENANT_TEST_RE = /(?:^|-)(?:test|stage|staging|stg|uat|dev|sandbox|pilot|demo|train|training)(?:-|$)/;
export const CSOD_RESERVED_TENANTS = Object.freeze(['www', 'api', 'login', 'help', 'status']);
export const CSOD_SITE_RE = /^[1-9][0-9]{0,2}$/;
export const CSOD_CORP_RE = /^[A-Za-z0-9_-]{1,60}$/;

// An Oracle Recruiting Cloud board is "<host>/<siteNumber>", as in engine/providers/oraclecloud.mjs. A
// tenant on a company's own domain is not supported here.
export const ORACLECLOUD_HOST_RE = /^[a-z0-9-]+\.fa\.(?:[a-z0-9-]+\.)?(?:ocs\.)?oraclecloud(?:[1-9][0-9]?)?\.com$/;
export const ORACLECLOUD_SITE_RE = /^[A-Za-z0-9_-]{1,64}$/;

/** Every ATS buildBoardUrl() knows. */
export const BOARD_ATS = Object.freeze([...Object.keys(BOARD_URL_BUILDERS), 'successfactors-classic', 'oraclecloud', 'csod', 'workday']);

/**
 * @param {{host: string, site: string}} coords
 * @returns {string|null} null when a coordinate is malformed.
 */
function oraclecloudBoardUrl({ host, site }) {
  if (typeof host !== 'string' || !ORACLECLOUD_HOST_RE.test(host)) return null;
  if (typeof site !== 'string' || !ORACLECLOUD_SITE_RE.test(site)) return null;
  return `https://${host}/hcmUI/CandidateExperience/en/sites/${site}/jobs`;
}

/**
 * @param {{tenant: string, site: string, corp: string}} coords
 * @returns {string|null} null when a coordinate is malformed, reserved or a test tenant.
 */
function csodBoardUrl({ tenant, site, corp }) {
  if (typeof tenant !== 'string' || !CSOD_TENANT_RE.test(tenant) || CSOD_TENANT_TEST_RE.test(tenant)) return null;
  if (CSOD_RESERVED_TENANTS.includes(tenant)) return null;
  if (typeof site !== 'string' || !CSOD_SITE_RE.test(site)) return null;
  if (typeof corp !== 'string' || !CSOD_CORP_RE.test(corp)) return null;
  return `https://${tenant}.csod.com/ux/ats/careersite/${site}/home?c=${corp}`;
}

/**
 * @param {{label: string, domain: string, company: string}} coords
 * @returns {string|null} null when a coordinate is malformed.
 */
function successfactorsClassicBoardUrl({ label, domain, company }) {
  if (typeof label !== 'string' || !SF_CLASSIC_LABEL_RE.test(label)) return null;
  if (!SF_CLASSIC_DOMAINS.includes(domain)) return null;
  if (typeof company !== 'string' || !SF_CLASSIC_COMPANY_RE.test(company)) return null;
  return `https://${label}.successfactors.${domain}/career?company=${company}`;
}

/**
 * @param {{tenant: string, instance: string, site: string, host?: string}} coords
 * @returns {string|null} null when a coordinate is malformed or the host form is unknown.
 */
function workdayBoardUrl({ tenant, instance, site, host = 'jobs' }) {
  if (typeof tenant !== 'string' || !WORKDAY_SEGMENT_RE.test(tenant)) return null;
  if (typeof site !== 'string' || !WORKDAY_SEGMENT_RE.test(site)) return null;
  if (typeof instance !== 'string' || !WORKDAY_INSTANCE_RE.test(instance)) return null;
  if (host === 'jobs') return `https://${tenant}.${instance}.myworkdayjobs.com/${site}`;
  if (host === 'site') return `https://${instance}.myworkdaysite.com/recruiting/${tenant}/${site}`;
  return null;
}

/**
 * The careers URL of a board, or null when anything does not fit, so that nobody probes or stores a
 * guess. `region` is required for greenhouse and lever, optional for personio and zoho-recruit, and not
 * allowed elsewhere. `workday_host` goes with workday only. Length, placeholders and letter case are
 * checked in engine/lib/parse-board-url.mjs.
 *
 * @param {{ats?: unknown, region?: unknown, board?: unknown, workday_host?: unknown}} row
 * @returns {string|null}
 */
export function buildBoardUrl({ ats, region, board, workday_host } = {}) {
  if (typeof ats !== 'string' || typeof board !== 'string' || !board) return null;
  if (ats === 'workday') {
    if (region !== undefined || typeof workday_host !== 'string') return null;
    const parts = board.split('/');
    if (parts.length !== 3) return null;
    const [tenant, instance, site] = parts;
    return workdayBoardUrl({ tenant, instance, site, host: workday_host });
  }
  if (ats === 'oraclecloud') {
    if (region !== undefined || workday_host !== undefined) return null;
    const cut = board.indexOf('/');
    if (cut < 0 || board.indexOf('/', cut + 1) >= 0) return null;
    return oraclecloudBoardUrl({ host: board.slice(0, cut), site: board.slice(cut + 1) });
  }
  if (ats === 'csod') {
    if (region !== undefined || workday_host !== undefined) return null;
    const parts = board.split('/');
    if (parts.length !== 3) return null;
    const [tenant, site, corp] = parts;
    return csodBoardUrl({ tenant, site, corp });
  }
  if (ats === 'successfactors-classic') {
    if (region !== undefined || workday_host !== undefined) return null;
    const parts = board.split('/');
    if (parts.length !== 3) return null;
    const [label, domain, company] = parts;
    return successfactorsClassicBoardUrl({ label, domain, company });
  }
  // hasOwn, or "constructor" would be found and called as a builder.
  if (!Object.hasOwn(BOARD_URL_BUILDERS, ats)) return null;
  if (workday_host !== undefined || !SLUG_RE.test(board)) return null;
  if (DNS_LABEL_ATS.includes(ats) && !isSubdomainBoard(ats, board)) return null;
  if (Object.hasOwn(REGIONAL_BOARD_URL_BUILDERS, ats)) {
    const byRegion = REGIONAL_BOARD_URL_BUILDERS[ats];
    if (typeof region !== 'string' || !Object.hasOwn(byRegion, region)) return null;
    return byRegion[region](board);
  }
  if (region !== undefined && Object.hasOwn(OPTIONAL_REGION_BOARD_URL_BUILDERS, ats)) {
    const byRegion = OPTIONAL_REGION_BOARD_URL_BUILDERS[ats];
    if (typeof region !== 'string' || !Object.hasOwn(byRegion, region)) return null;
    return byRegion[region](board);
  }
  if (region !== undefined) return null;
  return BOARD_URL_BUILDERS[ats](board);
}
