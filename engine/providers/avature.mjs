// @ts-check
/** @typedef {import('./_types.js').Provider} Provider */
import { decodeEntities } from './_html-entities.mjs';
import { inlineText, replaceScriptStyleBlocks, stripHtmlComments } from './_html-to-text.mjs';
import { fetchTextWithRetry, isRetryableError, sleep } from './_http.mjs';
import { markTruncated } from '../lib/board-truncation.mjs';
import { toEpochMs } from './_dates.mjs';

// Avature career sites, claimed on `*.avature.net`. A site on the employer's own domain needs `provider: avature` and
// `api:` with its Avature address.
//
//   GET {origin}/careers/SearchJobs?jobOffset=N   HTML, 6 `<article class="article--result">` a page, never more
//
// - An entry can name another list: a SearchJobs path under a locale, or the page of one country on tenants without
//   SearchJobs (/en_US/careers/JobOpeningsSpain). Filters in its query go along on every page.
// - Some tenants ignore `jobOffset`, and answer the first page again or nothing. The second page is then asked for with
//   `offset`, and the key that works is kept. `offset_param` on the entry names the key and turns this off.
// - Postings are at /JobDetail/. Tenants with /FolderDetail/ page by `folderOffset` and can show more than 6 rows.
//   Tenants with /Job-Description/ page by `offset` or `folderOffset`.
// - Many lists show no place. The date is in the subtitle, "Posted DD-Mon-YYYY".
// - Every Avature list has the `list-controls` toolbar, also without results. A page with neither rows nor toolbar is a
//   challenge, a login or an error served with HTTP 200, and throws: it is not an empty board or the end of one.

const PAGE_SIZE = 6;
const DEFAULT_MAX_PAGES = 50; // ~300 postings; override via entry.max_pages
const HARD_MAX_PAGES = 200;
// A board of 1,000 jobs is 170 requests, and a burst of those can be refused.
const INTER_PAGE_DELAY_MS = 250;
const PRIMARY_OFFSET_PARAM = 'jobOffset';
const FALLBACK_OFFSET_PARAM = 'offset';
const FOLDER_OFFSET_PARAM = 'folderOffset';
const FOLDER_LINK = /\/FolderDetail[/?]/i;
const JOB_DESCRIPTION_LINK = /\/Job-Description[/?]/i;
const DETAIL_PAGE = String.raw`(?:(?:Job|Folder)Detail|Job-Description)`;
// The path of a posting link, as the value of an href.
const DETAIL_HREF = String.raw`[^"]*\/${DETAIL_PAGE}[/?][^"]+`;
const DETAIL_PATH_SLUG_ID = new RegExp(String.raw`\/${DETAIL_PAGE}\/[^/]*\/(\d+)`);
const DETAIL_PATH_ID = new RegExp(String.raw`\/${DETAIL_PAGE}\/(\d+)\/?$`);
const DETAIL_PATH_END = new RegExp(String.raw`\/${DETAIL_PAGE}\/?$`);
const DETAIL_LINK_IN_HTML = new RegExp(String.raw`\/${DETAIL_PAGE}[/?][^"'\s]+`, 'i');
const TITLE_LINK = [
  new RegExp(String.raw`article__header__text__title[^>]*>\s*<a[^>]*href="(${DETAIL_HREF})"[^>]*>([\s\S]*?)<\/a>`),
  new RegExp(String.raw`<a[^>]*class="link"[^>]*href="(${DETAIL_HREF})"[^>]*>([\s\S]*?)<\/a>`),
  new RegExp(String.raw`<a[^>]*href="(${DETAIL_HREF})"[^>]*>([\s\S]*?)<\/a>`),
];

// Taken out of an entry's own query, so that a filter cannot clash with the key we page by.
const RESERVED_PAGINATION_KEYS = new Set(
  [PRIMARY_OFFSET_PARAM, FALLBACK_OFFSET_PARAM, FOLDER_OFFSET_PARAM].map((key) => key.toLowerCase()),
);

/** @param {import('./_types.js').PortalEntry} entry */
function resolveConfig(entry) {
  if (!entry || typeof entry !== 'object') return null;
  const raw = entry.api || entry.careers_url || '';
  if (typeof raw !== 'string' || !raw.trim()) return null;
  let u;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if ((u.protocol !== 'https:' && u.protocol !== 'http:') || u.username || u.password) return null;
  const host = u.hostname.replace(/\.$/, '').toLowerCase();
  if (!host) return null;
  const origin = `${u.protocol}//${host}${u.port ? `:${u.port}` : ''}`;
  // The entry's own list path, or the classic one.
  const searchPath = /\/(?:SearchJobs\b|JobOpenings[^/]*\/?$)/i.test(u.pathname)
    ? u.pathname.replace(/\/+$/, '')
    : '/careers/SearchJobs';
  // The entry's filters, for example ?42386=[812132] for one country.
  const extraParams = new URLSearchParams(u.search);
  for (const key of [...extraParams.keys()]) {
    if (RESERVED_PAGINATION_KEYS.has(key.toLowerCase())) extraParams.delete(key);
  }
  return { searchUrl: `${origin}${searchPath}`, origin, extraParams };
}

// The toolbar of the result list, there even when the only card says "No jobs found". Looked for as a class and outside
// scripts, styles and comments, so a page that only names it in its code is no list.
const LISTING_PAGE = /\sclass\s*=\s*(?:"[^"]*?|'[^']*?)(?<![\w-])list-controls(?![\w-])/i;

/** @param {unknown} html */
function isListingPage(html) {
  // replaceScriptStyleBlocks knows only `</script>`, and HTML allows a space before the `>`.
  const markup = stripHtmlComments(String(html ?? '')).replace(/<\/(script|style)\s+>/gi, '</$1>');
  return LISTING_PAGE.test(replaceScriptStyleBlocks(markup, ' '));
}

// "Posted 02-May-2026"
/** @param {string} block */
function parsePosted(block) {
  return toEpochMs(block.match(/Posted\s+(\d{1,2}-[A-Za-z]{3}-\d{4})/)?.[1]);
}

/**
 * `/JobDetail/<slug>/<id>` and `/JobDetail/<id>` from the path only, `?jobId=` and `?folderId=` from the query only:
 * the id in another parameter (`returnUrl=/JobDetail/123`) is not this posting's.
 * @param {string} url
 * @returns {string|null}
 */
function postingId(url) {
  let u;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  const pathM = u.pathname.match(DETAIL_PATH_SLUG_ID) || u.pathname.match(DETAIL_PATH_ID);
  if (pathM) return pathM[1];
  const q = u.searchParams.get('jobId') ?? u.searchParams.get('folderId');
  return DETAIL_PATH_END.test(u.pathname) && q && /^\d+$/.test(q) ? q : null;
}

// Each tenant marks the place in its own way, and most show none.
/** @param {string} block */
function parseLocation(block) {
  const m =
    block.match(/list-item-location[^>]*>([\s\S]*?)<\/span>/i) ||
    block.match(/subtitle--location[^>]*>([\s\S]*?)<\/span>/i) ||
    block.match(/class="[^"]*\blocation\b[^"]*"[^>]*>([\s\S]*?)<\/(?:span|div|li)>/i) ||
    block.match(/glyphicon-map-marker[\s\S]{0,80}?>([^<]{2,60})</i) ||
    block.match(/icon-address[^>]*><\/span>([^<]{2,80})</i);
  if (m) return inlineText(m[1]);
  // FolderDetail tenants put the cities in a bare span under the title. Elsewhere that subtitle holds ids and dates.
  if (!FOLDER_LINK.test(block)) return '';
  const sub = block.match(/article__header__text__subtitle[^>]*>\s*<span>([^<]*)<\/span>/);
  return sub ? inlineText(sub[1]) : '';
}

/**
 * Throws when no article could be read and the page still has posting links: the markup changed, the board is not empty.
 * @param {string} html
 * @param {string} url
 */
export function assertParsedSomething(html, url) {
  if (!DETAIL_LINK_IN_HTML.test(String(html ?? ''))) return;
  throw new Error(
    `avature: ${url} still contains posting links but no article could be parsed — the listing markup changed`,
  );
}

// Tenants write `article--result`, `article--result 1` or `article--jobs`, some without the leading `article`, and some
// use a <div>. A div row ends at its own `</div>`, so that the last row does not take in the footer of the page.
const CARD_START = /<(article|div) class="(?:article )?article--(?:result|jobs)\b[^"]*"/g;

/**
 * Index just past the `</div>` that closes the card opened before `from`, nested ones counted. Null when none does.
 * @param {string} text @param {number} from @returns {number | null}
 */
function divCardEnd(text, from) {
  const tag = /<div(?![A-Za-z0-9_-])|<[/]div[^>]*>/gi;
  tag.lastIndex = from;
  let depth = 1;
  for (let m = tag.exec(text); m; m = tag.exec(text)) {
    depth += m[0][1] === '/' ? -1 : 1;
    if (depth === 0) return m.index + m[0].length;
  }
  return null;
}

/** @param {string} htmlText @returns {string[]} */
function splitCards(htmlText) {
  const text = String(htmlText ?? '');
  const starts = [...text.matchAll(CARD_START)];
  return starts.map((m, i) => {
    const end = i + 1 < starts.length ? starts[i + 1].index : text.length;
    if (m[1] !== 'article') return text.slice(m.index, Math.min(end, divCardEnd(text, m.index + m[0].length) ?? end));
    const block = text.slice(m.index, end);
    const close = block.indexOf('</article>');
    return close === -1 ? block : block.slice(0, close + '</article>'.length);
  });
}

/**
 * Every card, also those that parseArticlesDetailed leaves out: a short page is told by this number.
 * @param {string} htmlText
 */
export function countArticles(htmlText) {
  return splitCards(htmlText).length;
}

/**
 * `rejected` counts cards whose link is no web address: bad rows, not a sign that the markup changed.
 * @param {string} htmlText @param {string} origin
 */
export function parseArticlesDetailed(htmlText, origin) {
  const out = [];
  let rejected = 0;
  /** The raw link of every rejected card, to notice a page that comes back. */
  const rejectedKeys = [];
  for (const block of splitCards(htmlText)) {
    // The order of TITLE_LINK matters: on an `article--jobs` card class="link" is the "View more" button, so the link in the
    // header comes first, and some tenants give the title link no class at all. Share buttons encode the path
    // (%2FJobDetail%2F) and never match.
    const urlM = TITLE_LINK.reduce((m, re) => m || block.match(re), /** @type {RegExpMatchArray | null} */ (null));
    if (!urlM) continue;
    const title = inlineText(urlM[2]);
    if (!title) continue;
    let url = decodeEntities(urlM[1]);
    try {
      const parsed = new URL(url, origin);
      if ((parsed.protocol !== 'https:' && parsed.protocol !== 'http:') || parsed.username || parsed.password) {
        rejected++;
        rejectedKeys.push(url);
        continue;
      }
      url = parsed.href;
    } catch {
      rejected++;
      rejectedKeys.push(url);
      continue;
    }
    const id = postingId(url);
    out.push({
      id: id ?? url,
      title,
      url,
      location: parseLocation(block),
      postedAt: parsePosted(block),
    });
  }
  return { articles: out, rejected, rejectedKeys };
}

/** @type {Provider} */
export default {
  id: 'avature',

  detect(entry) {
    if (!entry || typeof entry !== 'object') return null;
    const url = entry.api || entry.careers_url || '';
    if (typeof url !== 'string') return null;
    try {
      const parsed = new URL(url);
      if ((parsed.protocol !== 'https:' && parsed.protocol !== 'http:') || parsed.username || parsed.password) return null;
      const host = parsed.hostname.replace(/\.$/, '').toLowerCase();
      if (host === 'avature.net' || host.endsWith('.avature.net')) return { url };
    } catch {
      /* not absolute */
    }
    return null;
  },

  async fetch(entry, ctx) {
    const cfg = resolveConfig(entry);
    if (!cfg) throw new Error(`avature: cannot resolve origin for ${entry.name}`);
    // Whole pages only: a fraction would never equal the page number below.
    const maxPages = Math.min(
      HARD_MAX_PAGES,
      Number.isFinite(entry.max_pages) && entry.max_pages > 0 ? Math.max(1, Math.floor(entry.max_pages)) : DEFAULT_MAX_PAGES,
    );

    // Anything but a real name in `offset_param` counts as absent.
    const pinned = typeof entry.offset_param === 'string' && entry.offset_param.trim();
    let offsetParam = pinned ? entry.offset_param.trim() : PRIMARY_OFFSET_PARAM;
    let canHeal = !pinned;

    const jobs = [];
    const seen = new Set();

    // A 5xx or a dropped connection after the first page keeps what was read and marks the board partial. All else throws:
    // the first page, a refusal, a page that is no list, and a probe, which needs the error as it is.
    const probing = Number(ctx.maxPages) > 0;
    let fetchError = null;
    const tolerates = (err, page) => {
      if (page === 0 || probing || err?.notListingPage || !isRetryableError(err)) return false;
      fetchError = err;
      return true;
    };

    // 6, or what the first page of a FolderDetail board holds.
    let pageSize = PAGE_SIZE;
    // Read from the first page: a later one, asked with a key that does nothing, can be empty.
    let folderBoard = false;
    let jobDescriptionBoard = false;

    const getPage = async (param, page) => {
      const usp = new URLSearchParams(cfg.extraParams);
      usp.set(param, String(page * pageSize));
      const url = `${cfg.searchUrl}?${usp.toString()}`;
      const htmlText = await fetchTextWithRetry(ctx, url, {
        redirect: 'error',
        headers: { accept: 'text/html' },
      });
      const { articles, rejected, rejectedKeys } = parseArticlesDetailed(htmlText, cfg.origin);
      // Rows, even rejected ones, prove a list.
      if (articles.length === 0 && rejected === 0 && !isListingPage(htmlText)) {
        throw Object.assign(
          new Error(`avature: ${url} does not look like an Avature listing page (a challenge, login or error page?)`),
          { notListingPage: true },
        );
      }
      return { url, html: htmlText, articles, rejected, rejectedKeys, cards: countArticles(htmlText) };
    };
    // Answers how many postings were new.
    const absorb = (articles) => {
      let fresh = 0;
      for (const art of articles) {
        if (seen.has(art.id)) continue;
        seen.add(art.id);
        fresh++;
        jobs.push({
          title: art.title,
          url: art.url,
          company: entry.name,
          location: art.location,
          postedAt: art.postedAt,
        });
      }
      return fresh;
    };

    // By raw link, so a page of rejected cards that comes back is noticed. Accepted cards go by posting id, because one
    // posting can come back with a relative and then an absolute link.
    const seenRejected = new Set();
    const absorbRejected = (result) => {
      let freshRejected = 0;
      for (const key of result.rejectedKeys) {
        if (seenRejected.has(key)) continue;
        seenRejected.add(key);
        freshRejected++;
      }
      result.freshRejected = freshRejected;
      return freshRejected;
    };

    // Nothing on this page is new: no card at all, or only postings and rejected links that were seen before.
    const stalled = (result, fresh) => result.cards === 0
      || (fresh === 0 && result.freshRejected === 0 && (result.articles.length > 0 || result.rejected > 0));

    let capped = false;
    for (let page = 0; page < maxPages; page++) {
      if (page > 0) await sleep(INTER_PAGE_DELAY_MS, ctx);
      let result;
      try {
        result = await getPage(offsetParam, page);
      } catch (err) {
        if (!tolerates(err, page)) throw err;
        break;
      }
      let fresh = absorb(result.articles);
      absorbRejected(result);
      if (page === 0 && FOLDER_LINK.test(result.html)) {
        folderBoard = true;
        pageSize = Math.max(PAGE_SIZE, result.cards);
      }
      if (page === 0) jobDescriptionBoard = JOB_DESCRIPTION_LINK.test(result.html);

      // The key does nothing here: the second page is the first one again, or empty. Only the second page can show that, a
      // later one is the end of the board. This stands before the breaks below, which would take it for the end.
      if (stalled(result, fresh) && canHeal && page === 1) {
        canHeal = false;
        const fallbacks = folderBoard
          ? [FOLDER_OFFSET_PARAM, FALLBACK_OFFSET_PARAM]
          : jobDescriptionBoard
            ? [FALLBACK_OFFSET_PARAM, FOLDER_OFFSET_PARAM]
            : [FALLBACK_OFFSET_PARAM];
        for (const fallback of fallbacks) {
          await sleep(INTER_PAGE_DELAY_MS, ctx);
          let altResult;
          try {
            altResult = await getPage(fallback, page);
          } catch (err) {
            // The next key is still worth a try.
            if (!tolerates(err, page)) throw err;
            continue;
          }
          const altFresh = absorb(altResult.articles);
          absorbRejected(altResult);
          if (altFresh > 0 || altResult.freshRejected > 0) {
            offsetParam = fallback;
            result = altResult;
            fresh = altFresh;
            fetchError = null; // a later key advanced, so the walk is not partial
            break;
          }
        }
        if (fetchError) break;
      }

      // First page only: a later page without rows is the end of the board.
      if (page === 0 && result.articles.length === 0 && result.rejected === 0) assertParsedSomething(result.html, result.url);

      // A full page whose links were all rejected still moved on.
      if (stalled(result, fresh)) break;
      if (result.cards < pageSize) break; // the last page
      if (page === maxPages - 1) capped = true; // a full page, and no pages left to ask for
    }
    if (fetchError) {
      console.error(`⚠️  avature: ${entry.name} stopped after a fetch error (${fetchError.message}); kept ${jobs.length} postings`);
      markTruncated(jobs, 'fetch-error', { fetched: jobs.length });
    } else if (capped && !probing) {
      const advice = maxPages < HARD_MAX_PAGES
        ? 'raise max_pages on this entry for more'
        : `the hard ceiling of ${HARD_MAX_PAGES} pages was reached`;
      console.error(`⚠️  avature: ${entry.name} truncated at max_pages=${maxPages} (${jobs.length} postings): ${advice}`);
      markTruncated(jobs, 'page-cap', { fetched: jobs.length });
    }
    return jobs;
  },
};
