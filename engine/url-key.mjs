/**
 * One key for each posting address, so two addresses of the same job compare equal.
 *
 * In doubt the key keeps a difference. Two addresses of one job kept apart show as a double row, which
 * the person can see. Two jobs folded into one lose a row without a word. So only known tracking
 * parameters go: `gh_jid` can be the posting's own id, and on some boards so can `ref`, `source` and `src`.
 *
 * An input that is no http(s) posting address ("N/A") has no key: the result is '', and '' never equals
 * another ''.
 */

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { linkedInCanonicalKey, linkedInPathJobId } from './lib/linkedin-url.mjs';
import { resolveHimalayasPosting } from './lib/himalayas-url.mjs';

// These name a click or a campaign, never the posting. No general names, see above.
const TRACKING_PARAMS = [
  /^utm_/i, /^gh_src$/i, /^fbclid$/i, /^gclid$/i,
  /^mc_cid$/i, /^mc_eid$/i, /^igshid$/i, /^_hsenc$/i, /^_hsmi$/i, /^trk$/i, /^trackingid$/i,
  /^msclkid$/i, /^gbraid$/i, /^wbraid$/i, /^yclid$/i, /^ttclid$/i, /^twclid$/i, /^li_fat_id$/i, /^mkt_tok$/i,
];

// `source=LinkedIn` names the board a click came from. Any other value stays, because it can belong to
// the posting (Ashby `source=rLVNdemx1O`).
const CHANNEL_PARAM_NAMES = /^(?:source|src|ref)$/i;
const CHANNEL_PARAM_VALUE = /^(?:job\s*boards?\s*:\s*)?(?:linkedin\d*|linkedinjp|indeed|glassdoor|ziprecruiter|wellfound|dice|trueup)$/i;

function decodeQueryPart(part) {
  try {
    return decodeURIComponent(part.replace(/\+/g, ' '));
  } catch {
    return part;
  }
}

/**
 * Takes the tracking out of an address that a person reads and opens, and changes nothing else. To
 * compare addresses use normalizeUrl or canonicalJobKey. An address with a second `?` comes back as it
 * is, because the end of its query is unclear.
 * @param {string} raw
 * @returns {string}
 */
export function stripTrackingParams(raw) {
  if (typeof raw !== 'string') return raw;
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    return raw;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return raw;
  // A `?` inside the fragment starts no query.
  const queryStart = raw.indexOf('?');
  const hashStart = raw.indexOf('#');
  if (queryStart < 0 || (hashStart >= 0 && hashStart < queryStart)) return raw;
  const query = raw.slice(queryStart + 1, hashStart < 0 ? undefined : hashStart);
  if (query.includes('?')) return raw;
  const kept = query.split('&').filter((pair) => {
    if (!pair) return false;
    const eq = pair.indexOf('=');
    const key = decodeQueryPart(eq < 0 ? pair : pair.slice(0, eq));
    const value = eq < 0 ? '' : decodeQueryPart(pair.slice(eq + 1)).trim();
    if (TRACKING_PARAMS.some((re) => re.test(key))) return false;
    if (CHANNEL_PARAM_NAMES.test(key) && CHANNEL_PARAM_VALUE.test(value)) return false;
    return true;
  });
  const rebuilt = kept.join('&');
  if (rebuilt === query) return raw;
  return raw.slice(0, queryStart)
    + (rebuilt ? `?${rebuilt}` : '')
    + (hashStart < 0 ? '' : raw.slice(hashStart));
}

// Boards with jobs of many employers. One job often has an address here and one at the employer, so two
// such addresses do not prove two jobs. Never add a host that an employer controls: a similar title would
// then fold two different jobs into one.
// templates/aggregator-domains.txt lists the sites that only copy jobs. The boards here are missing there,
// because employers also post to them directly.
const AGGREGATOR_SUPPLEMENT = [
  'indeed.com',
  'linkedin.com',
  'glassdoor.com',
  'ziprecruiter.com',
  'dice.com',
  'wellfound.com',
  'arbeitsagentur.de',
  // The more specific one before its parent: their posting ids are of different kinds.
  'app.welcometothejungle.com', // opaque /jobs/{id} addresses
  'welcometothejungle.com',
  'ycombinator.com', // jobs of portfolio companies, not YC's own
  'getro.com',       // hosts boards for others; their own domains come from portals.yml
  // Boards for remote work and for a country.
  'remoteok.com',
  'jobicy.com',
  'remotive.com',
  'workingnomads.com',
  'himalayas.app',
  'weworkremotely.com',
  'nodesk.co',
  '4dayweek.io',
  'getonbrd.com',
  'arbetsformedlingen.se',
  'themuse.com',
  'echojobs.io',
  // More boards and search sites.
  'builtinchicago.org',
  'builtinnyc.com',
  'builtinseattle.com',
  'builtincharlotte.com',
  'builtinlondon.uk',
  'builtinbristol.uk',
  'jobs.recruiter.com',
  'jobs.net',
  'dejobs.org',
  'jobgether.com',        // does not name the employers it posts for
  'tealhq.com',
  'jobs.chicagobusiness.com',
  'startup.jobs',
  'mediabistro.com',
  'jobs.nodegree.com',
  'ziprecruiter.ie',
  'simplyhired.ie',
  'resumegeni.com',
  'findroles.com',
  'aijobs.net',
  'aijobs.app',
  'voiceaispace.com',
  'theladders.com',
  'resuminder.com',
  'itviec.com',
  'itjobswatch.co.uk',
  'flexjobs.com',
  'career.com',
  'tryapplynow.com',
  'simplify.jobs',
  'remotestack.in',
  'pnet.co.za',
  'legalalphabet.com',
  'hirebase.org',
  'founditgulf.com',
  'found.dev',
  'expertini.work',
  'careerjet.co.in',
  'jobsora.com',
  'thejob.dev',
  'talentmate.com',
  'jobera.com',
  'efinancialcareers.com',
  'careerbeacon.com',
  'ai-governance-jobs.com',
  'source-mate.jobboardly.com',
  // Job banks of a state.
  'illinoisjoblink.illinois.gov',
  'joblink.delaware.gov',
  // Venture-capital portfolio boards.
  'jobs.airtree.vc',
  'jobs.dawncapital.com',
  'jobs.sapphireventures.com',
  'jobs.accel.com',
  'jobs.foundationcapital.com',
  'jobs.dcg.co',
  // Association boards.
  'careers.acams.org',
  'jobs.garp.org',
  'jobs.hiringourheroes.org',
];

const AGGREGATOR_DOMAINS_PATH = process.env.CALLBACK_AGGREGATOR_DOMAINS
  || join(dirname(dirname(fileURLToPath(import.meta.url))), 'templates/aggregator-domains.txt');

// Read on first use, because every run imports this module.
let aggregatorDomainsCache = null;
function aggregatorDomains() {
  if (aggregatorDomainsCache) return aggregatorDomainsCache;
  const domains = new Set(AGGREGATOR_SUPPLEMENT);
  try {
    for (let line of readFileSync(AGGREGATOR_DOMAINS_PATH, 'utf-8').replace(/\r/g, '').split('\n')) {
      line = line.trim();
      if (!line || line.startsWith('#')) continue;
      const domain = line.split('#')[0].trim().toLowerCase();
      if (domain) domains.add(domain);
    }
  } catch (err) {
    // Without the file some double rows stay, which the person can see, so go on but say so. Only a missing
    // file at the default place is no news: a wrong CALLBACK_AGGREGATOR_DOMAINS is.
    const overridden = Boolean(process.env.CALLBACK_AGGREGATOR_DOMAINS);
    if (err?.code !== 'ENOENT' || overridden) {
      console.warn(
        `Warning: could not read aggregator domains from ${AGGREGATOR_DOMAINS_PATH} (${err?.code || err}). `
        + 'Falling back to the built-in supplement; hosts listed only in that file will not be treated as '
        + 'aggregators, so some duplicate rows may stop collapsing.',
      );
    }
  }
  aggregatorDomainsCache = domains;
  return aggregatorDomainsCache;
}

/**
 * Lowercase, without the dot that can end a host name: `example.com.` is `example.com`, and URL keeps the
 * dot. Only one dot goes, because `example.com..` is not a valid host.
 * @param {string} host - A hostname from a parsed URL.
 * @returns {string} The folded hostname.
 */
function foldHostname(host) {
  const h = String(host).toLowerCase();
  return h.length > 1 && h.endsWith('.') && !h.endsWith('..') ? h.slice(0, -1) : h;
}

// Which job an address on such a board names. The host cannot tell two jobs on one board apart, the
// posting id can. Only shapes that were checked: a wrong pattern splits one job into two rows, while a
// board without one stays unknown. By domain and not by path: `/jobs/view/{id}` on Workable is another thing.
const AGGREGATOR_POSTING_ID = {
  // Decoded once, and then the slash that this page encodes twice, as in liveness-api.mjs.
  'arbeitsagentur.de': (u) => {
    const match = /^\/jobsuche\/jobdetail\/([^/]+)\/?$/.exec(u.pathname);
    if (!match) return null;
    try { return decodeURIComponent(match[1]).replace(/%2f/gi, '/'); }
    catch { return null; }
  },
  // The app's ids and the website's names are of different kinds, so such a pair stays unknown.
  'app.welcometothejungle.com': (u) => /^\/jobs\/([a-z0-9_-]+)\/?$/i.exec(u.pathname)?.[1] ?? null,
  // The same company and job name in another locale is the same job.
  'welcometothejungle.com': (u) => {
    const match = /^\/[a-z]{2}(?:-[a-z]{2})?\/companies\/([a-z0-9_-]+)\/jobs\/([a-z0-9_-]+)\/?$/i.exec(u.pathname);
    return match ? `${match[1]}/${match[2]}` : null;
  },
  // The number or the seven-character token (its case counts) is the job; company and title can change.
  'ycombinator.com': (u) => /^\/companies\/[a-z0-9_-]+\/jobs\/(\d+|[a-z0-9]{7})(?:-[a-z0-9_-]+)?\/?$/i.exec(u.pathname)?.[1] ?? null,
  // The number is the job on every Getro board, whatever the company and the title.
  'getro.com': (u) => /^\/companies\/[a-z0-9_-]+\/jobs\/(\d+)(?:-[a-z0-9_-]+)?\/?$/i.exec(u.pathname)?.[1] ?? null,
  // See engine/lib/linkedin-url.mjs. parseAggregator has checked the host, so only the path is read.
  'linkedin.com': linkedInPathJobId,
  // /viewjob?jk={id} and a results page with ?vjk={id} are the same job, on the host of every country.
  'indeed.com': (u) => {
    const jk = u.searchParams.get('jk') ?? u.searchParams.get('vjk');
    return jk && /^[\w-]+$/.test(jk) ? jk : null;
  },
  // /companies/{company}/jobs/{job}: a job's name is unique in its company. What the resolver refuses stays unknown.
  'himalayas.app': (u) => {
    const posting = resolveHimalayasPosting(u.href);
    return posting ? `${posting.companySlug}/${posting.jobSlug}` : null;
  },
  // jobs[.eu].lever.co/jobgether/{id}, see parseAggregator. An address on jobgether.com itself stays unknown.
  'jobgether.com': (u) => /^\/jobgether\/([^/]+)/i.exec(u.pathname)?.[1]?.toLowerCase() ?? null,
  // /job/{title}/{id} on every Built In site: the number is the job.
  ...Object.fromEntries(
    ['builtin.com', 'builtinchicago.org', 'builtinnyc.com', 'builtinseattle.com', 'builtincharlotte.com', 'builtinlondon.uk', 'builtinbristol.uk']
      .map((d) => [d, (u) => /^\/job\/[^/]+\/(\d+)\/?$/.exec(u.pathname)?.[1] ?? null]),
  ),
  // /jobs/{id}-{title}: the number is the job. Without a number it stays unknown.
  'jobicy.com': (u) => /^\/jobs\/(\d+)-[^/]+\/?$/.exec(u.pathname)?.[1] ?? null,
  // /job/{title}-at-{company}-{id}: the name with its id at the end is the job.
  '4dayweek.io': (u) => /^\/job\/([a-z0-9-]+)\/?$/.exec(u.pathname)?.[1] ?? null,
  'arbetsformedlingen.se': (u) => /^\/platsbanken\/annonser\/(\d+)\/?$/.exec(u.pathname)?.[1] ?? null,
  // /jobs/{category}/{job} and /jobs/{job}: one job, whose name is unique on the board.
  'getonbrd.com': (u) => /^\/(?:jobs|empleos)\/(?:[a-z-]+\/)?([a-z0-9-]+)\/?$/.exec(u.pathname)?.[1] ?? null,
  // /jobs/{id}-{title}: the number is the job. /company/{company}/jobs/... only redirects there, so it is not read.
  'wellfound.com': (u) => /^\/jobs\/(\d+)-[^/]+\/?$/.exec(u.pathname)?.[1] ?? null,
};

/**
 * @param {string} raw - A posting URL (or any string) from a tracker row / TSV.
 * @returns {{url: URL, domain: string}|null} null when it is not on a known one.
 */
function parseAggregator(raw) {
  if (typeof raw !== 'string') return null;
  let url;
  try { url = new URL(raw.trim()); } catch { return null; }
  const host = foldHostname(url.hostname);
  // A whole label, never a part: `myindeed.com` is not Indeed.
  let domain = null;
  for (const d of aggregatorDomains()) {
    if (host === d || host.endsWith(`.${d}`)) { domain = d; break; }
  }
  // Jobgether posts on its own Lever board for employers it does not name, so only the path shows it.
  if (!domain && /^jobs(\.eu)?\.lever\.co$/.test(host) && url.pathname.split('/')[1]?.toLowerCase() === 'jobgether') {
    domain = 'jobgether.com';
  }
  return domain ? { url, domain } : null;
}

/**
 * Whether the address is on a board for many employers. Then another host does not prove another job,
 * see aggregatorPostingId.
 * @param {string} raw - A posting URL (or any string) from a tracker row / TSV.
 * @returns {boolean} True only for a parseable URL on a known aggregator.
 */
export function isAggregatorUrl(raw) {
  return parseAggregator(raw) !== null;
}

/**
 * The board an address is on, by its listed domain: `uk.indeed.com` gives `indeed.com`. For addresses
 * without a posting id.
 * @param {string} raw - A posting URL (or any string) from a tracker row / TSV.
 * @returns {string|null} The aggregator domain, or null when the URL is not on one.
 */
export function aggregatorDomain(raw) {
  return parseAggregator(raw)?.domain ?? null;
}

/**
 * The job that an address on such a board names. Compare two only when `domain` is the same: one job has
 * one id on LinkedIn and another on Indeed.
 * @param {string} raw - A posting URL (or any string) from a tracker row / TSV.
 * @returns {{domain: string, id: string}|null} null means unknown, never "the same posting"
 */
export function aggregatorPostingId(raw) {
  const agg = parseAggregator(raw);
  if (!agg) return null;
  const id = AGGREGATOR_POSTING_ID[agg.domain]?.(agg.url) ?? null;
  return id ? { domain: agg.domain, id } : null;
}

// Some boards name the posting in the fragment: `#/job/{id}`, `#/jobs/{id}` or `#detail/job/{id}` (RippleHire),
// also with `#!`, a slash at the end or a query.
const FRAGMENT_POSTING_ROUTE = /^#!?(?:\/|detail\/)jobs?\/([^/?#]+)\/?(?:\?([^#]*))?$/i;

/**
 * The posting id in such a fragment, or null.
 * @param {string} hash - A URL's `hash`, leading `#` included.
 * @returns {string|null}
 */
function fragmentPostingId(hash) {
  const match = FRAGMENT_POSTING_ROUTE.exec(hash);
  if (!match) return null;
  try { return decodeURIComponent(match[1]) || null; } catch { return null; }
}

/**
 * Copies the posting id and the language out of such a fragment into the query, because normalizeUrl
 * drops the fragment. Only for the address that is compared. MokaHR keeps its own parameter.
 * @param {URL} url
 */
export function promoteKnownFragmentIdentity(url) {
  const match = FRAGMENT_POSTING_ROUTE.exec(url.hash);
  if (!match) return;
  let jobId;
  try { jobId = decodeURIComponent(match[1]); } catch { return; }
  if (!jobId) return;
  if (match[2]) {
    const frag = new URLSearchParams(match[2]);
    const copied = new Set();
    for (const [name, value] of frag) {
      const lower = name.toLowerCase();
      if (!LANGUAGE_PARAMS.includes(lower) || copied.has(lower) || !value) continue;
      copied.add(lower);
      if (![...url.searchParams.keys()].some((k) => k.toLowerCase() === lower)) {
        url.searchParams.append(lower, value);
      }
    }
  }
  if (url.hostname.toLowerCase() === 'app.mokahr.com') {
    url.searchParams.append('mokahr_job_id', jobId);
    return;
  }
  url.searchParams.append('_callback_fragment_job_id', jobId);
}

/**
 * Microsoft: `/careers/job/{pid}` and `/careers?pid={pid}&domain=microsoft.com` are the same job. The rest
 * of the query goes; a results page without a pid stays as it is. Folds the host itself, because
 * scan.mjs does not. Only for the address that is compared.
 * @param {URL} url - A parsed posting URL.
 */
export function canonicalizeKnownPostingUrl(url) {
  const host = foldHostname(url.hostname);
  if (host !== 'apply.careers.microsoft.com') return;
  const match = /^\/careers(?:\/job\/(\d+))?\/?$/i.exec(url.pathname);
  if (!match) return;
  const pid = match[1] ?? url.searchParams.get('pid');
  if (!pid || !/^\d+$/.test(pid)) return;
  url.hostname = host;
  url.pathname = '/careers';
  url.search = '';
  url.searchParams.set('pid', pid);
  url.searchParams.set('domain', 'microsoft.com');
}

/**
 * Google Careers: the number after `/jobs/results/` is the job, with or without `-{title}` behind it.
 * @param {unknown} raw - A posting URL.
 * @returns {string|null}
 */
export function googleCareersJobId(raw) {
  if (typeof raw !== 'string') return null;
  let u;
  try { u = new URL(raw.trim()); } catch { return null; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  const host = foldHostname(u.hostname);
  if (host !== 'www.google.com' && host !== 'google.com') return null;
  return /^\/about\/careers\/applications\/jobs\/results\/(\d+)(?:-[^/]*)?\/?$/i.exec(u.pathname)?.[1] ?? null;
}

/**
 * The key of a posting address.
 * @param {string} raw - A posting URL (or any string) from a tracker row / TSV.
 * @returns {string} '' means no key: unknown, and never equal to another ''
 */
export function normalizeUrl(raw) {
  if (typeof raw !== 'string') return '';
  const s = raw.trim();
  if (!s) return '';

  let u;
  try {
    u = new URL(s);
  } catch {
    // A placeholder ("N/A"), a `local:jds/...` reference or free text.
    return '';
  }

  if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';

  u.protocol = 'https:';            // http vs https is the same posting
  u.hostname = foldHostname(u.hostname);
  promoteKnownFragmentIdentity(u);
  canonicalizeKnownPostingUrl(u);
  u.hash = '';                      // an unknown fragment does not name the posting

  // Sorted, so the order of the parameters does not matter.
  const keep = [];
  for (const [k, v] of u.searchParams.entries()) {
    if (!TRACKING_PARAMS.some((re) => re.test(k))) keep.push([k, v]);
  }
  keep.sort((x, y) => (x[0] !== y[0] ? (x[0] < y[0] ? -1 : 1) : (x[1] < y[1] ? -1 : x[1] > y[1] ? 1 : 0)));
  u.search = '';
  for (const [k, v] of keep) u.searchParams.append(k, v);

  // The slash at the end goes, but never the root "/".
  if (u.pathname.length > 1 && u.pathname.endsWith('/')) {
    u.pathname = u.pathname.slice(0, -1);
  }

  return u.toString();
}

// The root of a site or its index file lists postings, so it is not one.
const INDEX_PATH = /^\/(?:index\.[a-z]+)?$/i;

/**
 * Whether the key can stand for more than one posting: normalizeUrl dropped a fragment it does not know
 * (`/#/position/101` is a posting on some boards), or the key is an index page without a query.
 * @param {string} raw - A posting URL.
 * @returns {boolean} false when normalizeUrl yields no key.
 */
export function isLossyPostingKey(raw) {
  const key = normalizeUrl(raw);
  if (!key) return false;
  const { hash } = new URL(raw.trim());
  if (hash.length > 1 && !fragmentPostingId(hash)) return true;
  const keyed = new URL(key);
  return !keyed.search && INDEX_PATH.test(keyed.pathname);
}

// Parameters for the language of a posting page (Personio `?language=`, Recruitee `?lang=`). scan.mjs
// uses the same list.
export const LANGUAGE_PARAMS = ['language', 'lang', 'locale'];

/**
 * Takes the language out of a job fragment and reports it, or promoteKnownFragmentIdentity would put it
 * back into the key.
 * @param {URL} url
 * @returns {{language: string, script: string}}
 */
function stripFragmentLanguage(url) {
  const match = /^#(!?)((?:\/|detail\/)jobs?\/[^/?#]+\/?)(?:\?([^#]*))?$/i.exec(url.hash);
  if (!match?.[3]) return { language: '', script: '' };
  const frag = new URLSearchParams(match[3]);
  let language = '';
  let script = '';
  let removed = false;
  for (const name of [...frag.keys()]) {
    if (!LANGUAGE_PARAMS.includes(name.toLowerCase())) continue;
    if (!language) {
      const rawValue = frag.get(name);
      language = languageSubtag(rawValue);
      script = postingScript(rawValue);
    }
    frag.delete(name);
    removed = true;
  }
  if (!removed) return { language: '', script: '' };
  const rest = frag.toString();
  url.hash = `#${match[1]}${match[2]}${rest ? `?${rest}` : ''}`;
  return { language, script };
}

/**
 * The posting an address names, apart from the language it asks for. `language` is a language subtag
 * (`en-GB` gives `en`), or '' for the default version, whose language is not known.
 * @param {string} raw - A posting URL (or any string) from a tracker row / TSV.
 * @returns {{key: string, language: string}} `key` is '' when there is no key.
 */
export function postingLanguageKey(raw) {
  if (typeof raw !== 'string') return { key: '', language: '', script: '' };
  let u;
  try { u = new URL(raw.trim()); } catch { return { key: normalizeUrl(raw), language: '', script: '' }; }
  let language = '';
  let script = '';
  for (const name of [...u.searchParams.keys()]) {
    if (!LANGUAGE_PARAMS.includes(name.toLowerCase())) continue;
    if (!language) {
      const raw = u.searchParams.get(name);
      language = languageSubtag(raw);
      script = postingScript(raw);
    }
    u.searchParams.delete(name);
  }
  const fromFragment = stripFragmentLanguage(u);
  if (!language && fromFragment.language) {
    language = fromFragment.language;
    script = fromFragment.script;
  }
  return { key: normalizeUrl(u.href), language, script };
}

/**
 * The script of a posting's language, or ''. `zh-Hant` and `zh-Hans` are different texts, not regional
 * forms. An explicit region settles it too (`zh-TW` is Hant). A bare `zh` gives '': Intl would guess Hans,
 * and the address does not say so.
 * @param {unknown} value - A language param value.
 * @returns {string} A script subtag (`Hant`), or ''.
 */
function postingScript(value) {
  if (typeof value !== 'string') return '';
  const v = value.trim();
  if (!v) return '';
  let loc;
  try { loc = new Intl.Locale(v.replace(/_/g, '-')); } catch { return ''; }
  if (loc.script) return loc.script;
  if (!loc.region) return '';
  try { return loc.maximize().script || ''; } catch { return ''; }
}

/**
 * A language in the form that is compared: `en-GB` and `en_GLOBAL` give `en`, `deu` gives `de`, `iw` gives
 * `he`. What does not parse, like `English (US)`, is compared whole in lowercase.
 * @param {unknown} value - a language parameter, `Job.language` or a `language` cell of the scan history
 * @returns {string}
 */
function languageSubtag(value) {
  if (typeof value !== 'string') return '';
  const v = value.trim();
  if (!v) return '';
  try {
    return new Intl.Locale(v.replace(/_/g, '-')).language;
  } catch {
    return v.toLowerCase();
  }
}

/**
 * What two addresses say about being the same posting:
 * - `'no-key'`: nothing, because one side has no key.
 * - `'same'`: the same page in the same language, or both without one.
 * - `'distinct'`: two pages, or one page in two known languages or scripts: those stay two rows.
 * - `'one-sided-language'`: only one side names a language. The other is the default version in an
 *   unknown language, so this proves nothing: a new evaluation of the same report may match, a
 *   similar title may not.
 * @param {string} rawA
 * @param {string} rawB
 * @returns {'no-key'|'same'|'distinct'|'one-sided-language'}
 */
export function postingUrlRelation(rawA, rawB) {
  return relatePostingLanguageKeys(postingLanguageKey(rawA), postingLanguageKey(rawB));
}

/**
 * The answers of postingUrlRelation() for two addresses that are already parsed.
 * @param {{key: string, language: string, script: string}} a
 * @param {{key: string, language: string, script: string}} b
 * @returns {'no-key'|'same'|'distinct'|'one-sided-language'}
 */
function relatePostingLanguageKeys(a, b) {
  if (!a.key || !b.key) return 'no-key';
  if (a.key !== b.key && !sameJobSpelling(a.key, b.key)) return 'distinct';
  if (a.language === b.language) {
    // Only when both sides state a script: a bare `zh` proves nothing.
    if (a.language && a.script && b.script && a.script !== b.script) return 'distinct';
    return 'same';
  }
  return a.language && b.language ? 'distinct' : 'one-sided-language';
}

const PATH_FOLD_HOSTS = /^(?:jobs\.(?:eu\.)?lever\.co|jobs\.ashbyhq\.com|apply\.workable\.com|[\w-]+\.wd[\w-]*\.myworkdayjobs\.com|wd[\w-]*\.myworkdaysite\.com|jobs\.jobvite\.com|[\w-]+\.teamtailor\.com|[\w-]+\.recruitee\.com)$/;

/**
 * Whether canonicalJobKey() proves that two keys are one posting: by an id it extracts, or by the path on
 * a host whose spellings it knows. Elsewhere its key proves nothing, because it also drops case, `ref`
 * and `source`.
 * @param {string} a
 * @param {string} b
 * @returns {boolean}
 */
function sameJobSpelling(a, b) {
  const job = canonicalJobKey(a);
  if (!job || job !== canonicalJobKey(b)) return false;
  if (!job.includes('://')) return true;
  return sameFoldedPosting(new URL(job).hostname, a, b);
}

const SAME_JOB_TRACKING = [
  /^ref$/i, /^src$/i, /^source$/i,
  // Lever also writes `lever-source[]=LinkedIn`.
  /^lever-origin$/i, /^lever-source(?:\[\])?$/i, /^rltr$/i,
];

// iCIMS adds these frame and layout parameters to the same page.
const ICIMS_HOST = /\.icims\.com$/;
const ICIMS_FRAME_PARAMS = /^(?:in_iframe|mobile|width|height|bga|wga|needsRedirect|jan1offset|jun1offset|hashed)$/i;

// The query without what never names a posting, for a host that keeps the posting in its path.
function postingQuery(key, host) {
  const u = new URL(key);
  for (const name of [...u.searchParams.keys()]) {
    if (SAME_JOB_TRACKING.some((re) => re.test(name)) || (ICIMS_HOST.test(host) && ICIMS_FRAME_PARAMS.test(name))) {
      u.searchParams.delete(name);
    }
  }
  return u.search;
}

/**
 * Whether two keys that canonicalJobKey() reads as one posting are one page on `host`. Where it folds the
 * path (Lever `/apply`, Ashby `/application`, a Workable account page, a Workday locale) the rest of the
 * query must match. iCIMS has the posting in its path too, but its spellings are not known, so the path
 * must match as written. Any other host: no.
 * @param {string} host - The canonicalJobKey() hostname.
 * @param {string} a
 * @param {string} b
 * @returns {boolean}
 */
export function sameFoldedPosting(host, a, b) {
  if (PATH_FOLD_HOSTS.test(host)) return postingQuery(a, host) === postingQuery(b, host);
  if (ICIMS_HOST.test(host)) {
    return new URL(a).pathname === new URL(b).pathname && postingQuery(a, host) === postingQuery(b, host);
  }
  return false;
}

const GREENHOUSE_BOARD_HOSTS = new Set([
  'boards.greenhouse.io',
  'boards.eu.greenhouse.io',
  'job-boards.greenhouse.io',
  'job-boards.eu.greenhouse.io',
  'boards-api.greenhouse.io',
]);

// On these hosts the link itself names the posting, so a `gh_jid` in the query is a leftover.
function namesItsOwnPosting(host) {
  return PATH_FOLD_HOSTS.test(host) || ICIMS_HOST.test(host) || PERSONIO_POSTING_HOST.test(host)
    || host === 'jobs.smartrecruiters.com' || host === 'api.smartrecruiters.com';
}

/**
 * Greenhouse: `/jobs/{id}`, `token` on `/embed/job_app` and `?gh_jid=` on a company's own page are the same
 * job, whatever the company, because the id is global. Null when a path id and a `gh_jid` disagree.
 * @param {URL} url - Hostname already folded.
 * @returns {string|null}
 */
function greenhouseJobId(url) {
  let pathId = null;
  if (GREENHOUSE_BOARD_HOSTS.has(url.hostname)) {
    const match = url.pathname.match(/\/jobs\/(\d+)\/?$/);
    const token = /^\/embed\/job_app\/?$/.test(url.pathname) ? url.searchParams.get('token') : null;
    if (match) pathId = match[1];
    else if (token && /^\d+$/.test(token)) pathId = token;
  }
  const query = namesItsOwnPosting(url.hostname) ? null : url.searchParams.get('gh_jid');
  const queryId = query && /^\d+$/.test(query) ? query : null;
  if (pathId && queryId && pathId !== queryId) return null;
  return pathId || queryId;
}

const SR_POSTING_ID = String.raw`([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|\d+)`;
const SR_PAGE_PATH = new RegExp(String.raw`^/([^/]+)/${SR_POSTING_ID}(?:-[^/]*)?/?$`, 'i');
const SR_API_PATH = new RegExp(String.raw`^/v1/companies/([^/]+)/postings/${SR_POSTING_ID}/?$`, 'i');

/**
 * SmartRecruiters: `{company}/{id}-{title}` is the same job whatever the title. The company stays in the
 * key, because the API addresses a posting under its company. A UUID is read whole and before the
 * number, or one that starts with digits is cut to them. UUID and number stay two keys.
 * @param {URL} url - Hostname already folded.
 * @returns {string|null}
 */
function smartRecruitersJobId(url) {
  let match = null;
  if (url.hostname === 'jobs.smartrecruiters.com') {
    match = url.pathname.match(SR_PAGE_PATH);
  } else if (url.hostname === 'api.smartrecruiters.com') {
    match = url.pathname.match(SR_API_PATH);
  }
  return match ? `${match[1].toLowerCase()}/${match[2].toLowerCase()}` : null;
}

const PERSONIO_POSTING_HOST = /^([a-z0-9][a-z0-9-]*)\.jobs\.personio\.(?:de|com)$/;

/**
 * Personio: `{tenant}.jobs.personio.de` and `{tenant}.jobs.personio.com` with one id are the same job. Ids
 * are numbered per tenant, so the tenant stays in the key.
 * @param {URL} url - Hostname already folded.
 * @returns {string|null}
 */
function personioJobId(url) {
  const host = url.hostname.match(PERSONIO_POSTING_HOST);
  const match = host && url.pathname.match(/^\/job\/(\d+)\/?$/);
  return match ? `${host[1]}/${match[1]}` : null;
}

function indeedJobId(url) {
  if (!/(^|\.)indeed\.com$/.test(url.hostname)) return null;
  const jk = url.searchParams.get('jk') ?? url.searchParams.get('vjk');
  return jk && /^[\w-]+$/.test(jk) ? jk : null;
}

export function canonicalJobKey(raw) {
  if (typeof raw !== 'string') return '';
  const s = raw.trim();
  if (!s) return '';

  const linked = linkedInCanonicalKey(s);
  if (linked) return linked;

  let u;
  try { u = new URL(s); } catch { return ''; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
  u.hostname = foldHostname(u.hostname);
  // First, so a Microsoft posting with a stray `gh_jid` is not read as one of Greenhouse.
  canonicalizeKnownPostingUrl(u);

  const google = googleCareersJobId(u.href);
  if (google) return `google-careers:${google}`;

  if (ICIMS_HOST.test(u.hostname)) {
    for (const key of [...u.searchParams.keys()]) {
      if (ICIMS_FRAME_PARAMS.test(key)) u.searchParams.delete(key);
    }
  }

  const indeed = indeedJobId(u);
  if (indeed) return `indeed.com:${indeed}`;

  const greenhouse = greenhouseJobId(u);
  if (greenhouse) return `greenhouse:${greenhouse}`;

  const smartRecruiters = smartRecruitersJobId(u);
  if (smartRecruiters) return `smartrecruiters:${smartRecruiters}`;

  const personio = personioJobId(u);
  if (personio) return `personio:${personio}`;

  if (u.hostname === 'jobs.ashbyhq.com') {
    u.pathname = u.pathname.replace(/^(\/[^/]+\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/application\/*$/i, '$1');
  }

  for (const key of [...u.searchParams.keys()]) {
    const lower = key.toLowerCase();
    if (LANGUAGE_PARAMS.includes(lower) || SAME_JOB_TRACKING.some((re) => re.test(key))) {
      u.searchParams.delete(key);
    }
  }
  const normalized = normalizeUrl(u.href);
  if (!normalized) return '';
  const out = new URL(normalized);
  if (out.pathname.length > 1) {
    out.pathname = out.pathname.toLowerCase().replace(/\/+$/, '') || '/';
  }
  if (/^jobs\.(?:eu\.)?lever\.co$/.test(out.hostname)) {
    out.pathname = out.pathname.replace(/^(\/[^/]+\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/apply$/, '$1');
  }
  if (out.hostname === 'apply.workable.com') {
    out.pathname = out.pathname.replace(/^\/(?:[^/]+\/)?j\/([a-z0-9_-]+)(?:\/apply)?$/, '/j/$1');
  }
  if (/^[\w-]+\.wd[\w-]*\.myworkdayjobs\.com$/.test(out.hostname)) {
    out.pathname = out.pathname.replace(/^\/[a-z]{2}-[a-z]{2}(?=\/[^/]+\/job\/)/, '');
    out.pathname = out.pathname.replace(/^(\/[^/]+\/job\/.+?)\/apply(?:\/[^/]+)?$/, '$1');
  }
  if (/^wd[\w-]*\.myworkdaysite\.com$/.test(out.hostname)) {
    out.pathname = out.pathname.replace(/^\/[a-z]{2}-[a-z]{2}(?=\/recruiting\/[^/]+\/[^/]+\/job\/)/, '');
    out.pathname = out.pathname.replace(/^(\/recruiting\/[^/]+\/[^/]+\/job\/.+?)\/apply(?:\/[^/]+)?$/, '$1');
  }
  if (out.hostname === 'jobs.jobvite.com') {
    out.pathname = out.pathname.replace(/^(\/[^/]+\/job\/[^/]+)\/apply$/, '$1');
  }
  if (/\.recruitee\.com$/.test(out.hostname)) {
    out.pathname = out.pathname.replace(/^((?:\/[a-z]{2}(?:-[a-z]{2})?)?\/o\/[^/]+)\/c\/new$/, '$1');
  }
  if (/\.teamtailor\.com$/.test(out.hostname)) {
    out.pathname = out.pathname.replace(/^((?:\/[a-z]{2}(?:-[a-z]{2})?)?\/jobs\/\d+[^/]*)\/applications\/new$/, '$1');
  }
  return out.toString();
}

export function postingKey(raw) {
  return canonicalJobKey(raw);
}
