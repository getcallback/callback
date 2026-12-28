// @ts-check
/** @typedef {import('./_types.js').Provider} Provider */
import { decodeEntities } from './_html-entities.mjs';
import { parseShortDate } from './_dates.mjs';
import { inlineText } from './_html-to-text.mjs';

// softgarden: https://{tenant}.softgarden.io/{lang}/widgets/jobs (RENK: renk-group.softgarden.io/de/widgets/jobs). Companies
// show this page inside their own site. It lists every posting in its HTML:
//
//   <div class="matchElement" id="job_id_{id}">
//     <div class="matchValue date">04.07.26</div>
//     <div class="matchValue title">
//       <a href="../../job/{id}/{slug}?jobDbPVId=…&l=de">{Title}</a></div>
//     <div class="matchValue audience">…</div>
//     <div class="matchValue ProjectGeoLocationCity">…
//       <span class="location-view-item">{City}</span>…</div>
//   </div>
//
// The date is short and depends on the language: D.M.YY with dots in German, M/D/YY with slashes in English.

const MAX_JOBS = 1000;

/** The widget of an entry. A URL that is not a widget gets the one in its language, or in German. */
export function resolveWidgetUrl(entry) {
  const raw = entry.api || entry.careers_url || '';
  let u;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  // An http: entry is read over https all the same.
  u.protocol = 'https:';
  const host = u.host.toLowerCase();
  if (host !== 'softgarden.io' && !host.endsWith('.softgarden.io')) return null;
  if (/\/widgets\/jobs\/?$/.test(u.pathname)) return `${u.origin}${u.pathname.replace(/\/$/, '')}`;
  const lang = (u.pathname.match(/^\/([a-z]{2})(\/|$)/) || [])[1] || 'de';
  return `${u.origin}/${lang}/widgets/jobs`;
}

/** @param {string} html @param {string} widgetUrl */
export function parseWidget(html, widgetUrl) {
  if (typeof html !== 'string') return [];
  const out = [];
  const seen = new Set();
  const blocks = html.split(/<div class="matchElement" id="job_id_/).slice(1);
  for (const block of blocks) {
    const id = (block.match(/^(\d+)"/) || [])[1];
    if (!id || seen.has(id)) continue;
    const linkM = block.match(/<a href="([^"]*\/job\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/);
    if (!linkM) continue;
    const title = inlineText(linkM[2]);
    if (!title) continue;
    let url;
    try {
      // Relative to /{lang}/widgets/ ("../../job/…").
      const resolved = new URL(decodeEntities(linkM[1]), widgetUrl);
      // `javascript:alert(1)//job/42` also matches /job/ above and must not become the link of a job.
      if (resolved.protocol !== 'https:' && resolved.protocol !== 'http:') continue;
      url = resolved.href;
    } catch {
      continue;
    }
    const cities = [];
    const cityRe = /class="location-view-item"[^>]*>([\s\S]*?)<\/span>/g;
    let cm;
    while ((cm = cityRe.exec(block)) !== null) {
      const c = inlineText(cm[1]);
      if (c && !cities.includes(c)) cities.push(c);
    }
    const dateM = block.match(/class="matchValue date"[^>]*>([\s\S]*?)<\/div>/);
    seen.add(id);
    out.push({
      id,
      title,
      url,
      location: cities.join(' / '),
      postedAt: parseShortDate(dateM ? inlineText(dateM[1]) : undefined),
    });
  }
  return out;
}

/** @type {Provider} */
export default {
  id: 'softgarden',

  detect(entry) {
    const url = entry.api || entry.careers_url || '';
    if (typeof url !== 'string') return null;
    return resolveWidgetUrl({ api: url }) ? { url } : null;
  },

  async fetch(entry, ctx) {
    const widgetUrl = resolveWidgetUrl(entry);
    if (!widgetUrl) throw new Error(`softgarden: cannot resolve widget URL for ${entry.name}`);

    const html = await ctx.fetchText(widgetUrl, { redirect: 'error', headers: { accept: 'text/html' } });
    const rows = parseWidget(html, widgetUrl);
    const jobs = [];
    for (const row of rows) {
      const job = { title: row.title, url: row.url, company: entry.name, location: row.location };
      if (typeof row.postedAt === 'number') job.postedAt = row.postedAt;
      jobs.push(job);
      if (jobs.length >= MAX_JOBS) break;
    }
    return jobs;
  },
};
