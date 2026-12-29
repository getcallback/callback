// @ts-check
import { employmentTypeField } from './_employment-type.mjs';
import { decodeEntities, feedText } from './_html-entities.mjs';
import { fetchTextWithRetry } from './_http.mjs';
import { toEpochMs } from './_dates.mjs';
import { assertTrustedUrl } from './_safe-url.mjs';
/** @typedef {import('./_types.js').Provider} Provider */
/** @typedef {import('./_types.js').Job} Job */

// Personio: the public careers sites `<slug>.jobs.personio.(de|com)`, one company per entry.
//
//   /           the careers page. Its Next.js payload lists every posting with its `available_languages`.
//   /xml        the documented feed. Some companies switch it off.
//   /job/<id>   one posting, the URL of a Job.
//
// `?language=` picks the language (Accept-Language is ignored). Without it `/` and `/job/<id>` show each posting in its own
// language, and `/xml` shows all of them in the company's. So `/` comes first, and a Job is one language version of a posting.
//
// The payload is not documented. When `/` gives nothing, `/xml` is read, and then the job links on `/`.

const PERSONIO_HOST_RE = /^[a-z0-9][a-z0-9-]*\.jobs\.personio\.(de|com)$/;

const LANGUAGE_PARAM = 'language';

// A code goes into URLs as it is, so only these characters pass.
const LANGUAGE_RE = /^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/;

const assertPersonioUrl = (/** @type {string} */ url) => assertTrustedUrl(url, 'personio', (host) => PERSONIO_HOST_RE.test(host), '<slug>.jobs.personio.(de|com)');

const PERSONIO_SLUG_RE = /^[a-z0-9][a-z0-9-]{0,62}$/i;

/**
 * The company's host (`acme.jobs.personio.de`), or null.
 * @param {import('./_types.js').PortalEntry} entry
 */
function resolveHost(entry) {
  if (!entry || typeof entry !== 'object') return null;
  // `personio: <slug>` is for a company that shows its Personio board inside its own careers page.
  if (typeof entry.personio === 'string') {
    const slug = entry.personio.trim().toLowerCase();
    if (PERSONIO_SLUG_RE.test(slug)) return `${slug}.jobs.personio.de`;
  }
  const raw = typeof entry.careers_url === 'string' ? entry.careers_url.trim() : '';
  if (!raw) return null;
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:') return null;
  if (parsed.username || parsed.password || parsed.port) return null;
  if (!PERSONIO_HOST_RE.test(parsed.hostname)) return null;
  return parsed.hostname;
}

/**
 * Which posting on which board. All language versions of a posting share it, because they are one posting.
 * @param {string} host - validated tenant host, e.g. `acme.jobs.personio.de`
 * @param {unknown} id
 * @returns {{ ats_provider: 'personio', board_slug: string, posting_id: string } | undefined}
 */
export function personioListingIdentity(host, id) {
  if (typeof host !== 'string' || !PERSONIO_HOST_RE.test(host)) return undefined;
  if (typeof id !== 'string' || !/^\d+$/.test(id)) return undefined;
  return { ats_provider: 'personio', board_slug: host.split('.')[0], posting_id: id };
}

/**
 * The language a Personio careers_url asks for (`?language=xx`), or null.
 * @param {import('./_types.js').PortalEntry} entry
 */
function preferredLanguage(entry) {
  if (typeof entry?.careers_url !== 'string') return null;
  let parsed;
  try {
    parsed = new URL(entry.careers_url.trim());
  } catch {
    return null;
  }
  if (!PERSONIO_HOST_RE.test(parsed.hostname)) return null;
  const language = (parsed.searchParams.get(LANGUAGE_PARAM) || '').trim().toLowerCase();
  return LANGUAGE_RE.test(language) ? language : null;
}

/**
 * The query string asking a Personio page for `language`; '' for none.
 * @param {string|null} language - Already checked against LANGUAGE_RE.
 */
function languageQuery(language) {
  return language ? `?${LANGUAGE_PARAM}=${language}` : '';
}

/** @param {string} host @param {string|null} language */
function careersPageUrl(host, language) {
  return assertPersonioUrl(`https://${host}/${languageQuery(language)}`);
}

/** @type {Provider} */
export default {
  id: 'personio',

  detect(entry) {
    const host = resolveHost(entry);
    return host ? { url: `https://${host}/` } : null;
  },

  async fetch(entry, ctx) {
    const host = resolveHost(entry);
    if (!host) throw new Error(`personio: cannot derive feed URL for ${entry?.name}`);
    const language = preferredLanguage(entry);

    let page = null;
    try {
      page = await fetchTextWithRetry(ctx, careersPageUrl(host, language), { redirect: 'error' });
    } catch {
      // The XML feed is tried next.
    }
    const postings = page === null ? [] : parsePersonioListing(page);
    if (postings.length > 0) {
      return postings
        .map(posting => listingPostingToJob(posting, entry.name, host))
        .filter(job => job !== null);
    }
    if (page !== null && parsePersonioHtml(page, entry.name, host).length > 0) {
      console.warn(`personio: ${entry.name}: careers page links jobs but its payload yielded none — page build may have changed; falling back to /xml`);
    }

    const feedUrl = assertPersonioUrl(`https://${host}/xml${languageQuery(language)}`);
    try {
      const text = await fetchTextWithRetry(ctx, feedUrl, { redirect: 'error' });
      if (!/<workzag-jobs\b/i.test(text)) throw new Error('personio: the answer is not a feed');
      return parsePersonioXml(text, entry.name, host);
    } catch (err) {
      if (err?.status !== 404) throw err;
      // The feed is switched off. The careers page still links every job.
      const html = page ?? await fetchTextWithRetry(ctx, careersPageUrl(host, language), { redirect: 'error' });
      return parsePersonioHtml(html, entry.name, host);
    }
  },
};

/**
 * @param {ListingPosting} posting
 * @param {string} companyName
 * @param {string} host
 */
function listingPostingToJob(posting, companyName, host) {
  if (!posting.name) return null;
  const language = posting.currentLocale;
  const offices = [...new Set([posting.mainOffice, ...posting.additionalOffices].filter(Boolean))];
  return {
    title: posting.name,
    url: `https://${host}/job/${posting.id}${languageQuery(language)}`,
    listingIdentity: personioListingIdentity(host, posting.id),
    location: offices.join(', '),
    company: companyName,
    postedAt: toEpochMs(posting.createdAt),
    ...(language ? { language } : {}),
    ...employmentTypeField(personioEmploymentType(posting.employmentTypeSlug, posting.scheduleSlug)),
  };
}

/**
 * @typedef {object} ListingPosting
 * @property {string} id
 * @property {string} name
 * @property {string} mainOffice
 * @property {string[]} additionalOffices
 * @property {string} createdAt
 * @property {string[]} availableLanguages
 * @property {string} currentLocale - The language this page rendered it in; '' when unreadable.
 * @property {string} employmentTypeSlug - `employment_type_slug` ("permanent", "intern", ...); '' when absent.
 * @property {string} scheduleSlug - `schedule_slug` ("full-time", "part-time", ...); '' when absent.
 */

/**
 * The postings in the Next.js payload of a careers page. It comes as `self.__next_f.push([1,"<chunk>"])` scripts, whose
 * strings joined together hold each posting as an object that starts with `{"id":"<digits>"`. Other objects have an `id`
 * too, so a posting must also have a name and `available_languages`.
 *
 * @param {string} html
 * @returns {ListingPosting[]} In page order, one per id; empty when nothing parses.
 */
export function parsePersonioListing(html) {
  if (typeof html !== 'string') return [];
  let payload = '';
  for (const m of html.matchAll(/self\.__next_f\.push\((\[[\s\S]*?\])\)<\/script>/g)) {
    try {
      const chunk = JSON.parse(m[1]);
      if (chunk[0] === 1 && typeof chunk[1] === 'string') payload += chunk[1];
    } catch {
      // Not a data chunk.
    }
  }
  const postings = [];
  const seen = new Set();
  let from = 0;
  for (;;) {
    const start = payload.indexOf('{"id":"', from);
    if (start === -1) break;
    const end = jsonObjectEnd(payload, start);
    from = start + 1;
    if (end === -1) continue;
    let raw;
    try {
      raw = JSON.parse(payload.slice(start, end));
    } catch {
      continue;
    }
    const posting = toListingPosting(raw);
    if (!posting || seen.has(posting.id)) continue;
    seen.add(posting.id);
    postings.push(posting);
    from = end;
  }
  return postings;
}

/** @param {any} raw @returns {ListingPosting|null} */
function toListingPosting(raw) {
  if (!raw || typeof raw.id !== 'string' || !/^\d+$/.test(raw.id)) return null;
  if (typeof raw.name !== 'string' || !Array.isArray(raw.available_languages)) return null;
  const languageOf = (value) => {
    const language = typeof value === 'string' ? value.trim().toLowerCase() : '';
    return LANGUAGE_RE.test(language) ? language : '';
  };
  const text = (value) => (typeof value === 'string' ? value.trim() : '');
  return {
    id: raw.id,
    name: text(raw.name),
    mainOffice: text(raw.main_office),
    additionalOffices: Array.isArray(raw.additional_offices) ? raw.additional_offices.map(text).filter(Boolean) : [],
    createdAt: text(raw.created_at),
    availableLanguages: raw.available_languages.map(languageOf).filter(Boolean),
    currentLocale: languageOf(raw.current_locale),
    // The labels beside the slugs are translated ("Festanstellung", "Vollzeit"), so only the slugs are read.
    employmentTypeSlug: text(raw.employment_type_slug),
    scheduleSlug: text(raw.schedule_slug),
  };
}

/**
 * The index just after the JSON object that opens at `start`, or -1 when it never closes.
 *
 * @param {string} text
 * @param {number} start - Index of the opening `{`.
 */
function jsonObjectEnd(text, start) {
  let depth = 0;
  let inString = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (inString) {
      if (c === '\\') i++;
      else if (c === '"') inString = false;
    } else if (c === '"') inString = true;
    else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) return i + 1;
  }
  return -1;
}

// Until nothing changes, because taking one tag out can leave a new one behind.
function stripTags(s) {
  let prev;
  do {
    prev = s;
    s = s.replace(/<[^>]*(>?)/g, (tag, close) => (close ? '' : tag));
  } while (s !== prev);
  return s;
}

// The text of the first <tag>…</tag>, or ''.
function tagText(block, tag) {
  const m = block.match(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`));
  return m ? feedText(m[1]) : '';
}

/**
 * What employmentTypeField() should read. "permanent" and "working_student" name no hours, so the schedule decides.
 * "trainee" is a German apprenticeship (Ausbildung), which stays unknown. "full-or-part-time" decides nothing.
 * @param {string} employmentType
 * @param {string} schedule
 * @returns {string[]}
 */
function personioEmploymentType(employmentType, schedule) {
  if (/^trainee$/i.test(employmentType)) return [];
  return [employmentType, /^full-or-part-time$/i.test(schedule) ? '' : schedule];
}

/**
 * Parse the XML feed: `<workzag-jobs><position>…</position>…</workzag-jobs>`. It has no URL per job, so that is built from
 * the id. A position without a name or without a plain integer id is dropped.
 *
 * @param {string} xml
 * @param {string} companyName
 * @param {string} host - validated tenant host, e.g. `acme.jobs.personio.de`
 * @returns {Job[]}
 */
export function parsePersonioXml(xml, companyName, host) {
  if (typeof xml !== 'string') return [];
  const jobs = [];
  // A description can contain "</position>" and has <name> tags of its own, so all of them go before the feed is split.
  const stripped = xml.replace(/<jobDescriptions\b[^>]*>[\s\S]*?<\/jobDescriptions>/gi, '');
  const blocks = stripped.match(/<position\b[^>]*>[\s\S]*?<\/position>/g) || [];
  for (const scalar of blocks) {
    const title = tagText(scalar, 'name');
    if (!title) continue;

    const id = tagText(scalar, 'id');
    if (!/^\d+$/.test(id)) continue; // need a clean numeric id to build the url

    const offices = [];
    const seen = new Set();
    for (const om of scalar.matchAll(/<office\b[^>]*>([\s\S]*?)<\/office>/g)) {
      const name = feedText(om[1]);
      if (name && !seen.has(name)) {
        seen.add(name);
        offices.push(name);
      }
    }

    jobs.push({
      title,
      url: `https://${host}/job/${id}`,
      listingIdentity: personioListingIdentity(host, id),
      location: offices.join(', '),
      company: companyName,
      postedAt: toEpochMs(tagText(scalar, 'createdAt')),
      // "permanent", "intern", "trainee", "working_student" or "freelance", and "full-time", "part-time" or "full-or-part-time".
      ...employmentTypeField(personioEmploymentType(tagText(scalar, 'employmentType'), tagText(scalar, 'schedule'))),
    });
  }
  return jobs;
}

/**
 * The last resort, when the feed is switched off and parsePersonioListing() finds nothing: the job links of the careers page,
 * `<a class="job-box" href="/job/{id}">` with an `<h3>` title and a `jobMetaText` location. The other class names change
 * with each build (`page_jobTitle__K0ilk`). The links have no date and no language.
 *
 * @param {string} html
 * @param {string} companyName
 * @param {string} host - validated tenant host, e.g. `acme.jobs.personio.de`
 * @returns {Array<{title: string, url: string, company: string, location: string}>}
 */
export function parsePersonioHtml(html, companyName, host) {
  if (typeof html !== 'string') return [];
  const jobs = [];
  const seen = new Set();
  // The href can end in "?language=en", and class and href can stand in any order.
  const anchorRe = /<a\b([^>]*)>([\s\S]*?)<\/a>/g;
  let m;
  while ((m = anchorRe.exec(html))) {
    const attrs = m[1];
    if (!/\bclass=(?:"[^"]*\bjob-box\b[^"]*"|'[^']*\bjob-box\b[^']*')/.test(attrs)) continue;
    const hrefMatch = attrs.match(/\bhref=(?:"(\/job\/(\d+)(?:\?[^"]*)?)"|'(\/job\/(\d+)(?:\?[^']*)?)')/);
    if (!hrefMatch) continue;
    const id = hrefMatch[2] || hrefMatch[4];
    if (seen.has(id)) continue;
    const block = m[2];

    const titleMatch = block.match(/<h3\b[^>]*>([\s\S]*?)<\/h3>/);
    if (!titleMatch) continue;
    const title = decodeEntities(stripTags(titleMatch[1])).trim();
    if (!title) continue;

    const locMatch = block.match(/<span\b[^>]*class=(?:"[^"]*jobMetaText[^"]*"|'[^']*jobMetaText[^']*')[^>]*>([\s\S]*?)<\/span>/);
    const location = locMatch ? decodeEntities(stripTags(locMatch[1])).trim() : '';

    seen.add(id);
    jobs.push({
      title,
      url: `https://${host}/job/${id}`,
      listingIdentity: personioListingIdentity(host, id),
      location,
      company: companyName,
    });
  }
  return jobs;
}
