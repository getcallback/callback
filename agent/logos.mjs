/** Company logos for the lists. Each comes from the company's own site, found through its job board, and is kept in data/logos so no page of the app ever asks another server for a picture. */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { getCallbackRoot } from '../engine/path-resolver.mjs';
import { validateUrlSecurity } from '../engine/liveness-browser.mjs';
import '../engine/providers/_dns-cache.mjs'; // installs the address check that providerFetchContext switches on
import { providerFetchContext } from '../engine/providers/_ip-guard.mjs';
import { DEFAULT_USER_AGENT } from '../engine/user-agent.mjs';
import { isAggregatorUrl } from '../engine/url-key.mjs';
import { logoKey } from '../web/src/lib/logo-key.mjs';
import { loadCompanies } from './companies.mjs';
import { loadEmployers } from './employers.mjs';
import { loadPost, loadReads } from './job-reads.mjs';
import { loadJobs } from './jobs.mjs';
import { asOneStep, readJson, writeWhole } from './kits.mjs';
import { isOnline } from './online.mjs';
import { loadResearch } from './research.mjs';
import { closedToRobots, refusesSoftware } from '../engine/lib/refused.mjs';
import { HIRING_SYSTEMS } from './trust.mjs';

export { logoKey };

const ASK_AGAIN_DAYS = 30;
const AT_ONCE = 16;
const MAX_LOGO_BYTES = 400_000;
const MAX_PAGE_BYTES = 6e6;
const TOO_SMALL = 48;
const WORTH_A_LOGO = 3;
const BOARD = /(?:^|\.)(?:ashbyhq\.com|greenhouse\.io|lever\.co)$/;
const NOT_THEIRS = /(?:^|\.)(?:ashbyhq|greenhouse|lever|linkedin|google|ycombinator|hirist|instahyre|naukri|wellfound|cutshort|workable|smartrecruiters|myworkdayjobs|gem|keka|zohorecruit|oraclecloud|indeed|glassdoor|notion|bamboohr|recruitee|rippling|eightfold|darwinbox|teamtailor|breezy|personio|workday|icims|jobvite|pinpointhq|himalayas|applytojob|clanx|recruiterflow|remoteok|weworkremotely|github|join|facebook|instagram|twitter|x|youtube)\.(?:com|io|co|ai|tech|site|in|hr|app|so|de|eu)$/;

const words = (html) => html.replaceAll('&#x2F;', '/').replaceAll('&amp;', '&');
const siteOf = (url) => {
  try {
    const { protocol, hostname, origin } = new URL(url);
    return /^https?:$/.test(protocol) && !NOT_THEIRS.test(hostname) && !HIRING_SYSTEMS.test(hostname) && !isAggregatorUrl(url) ? origin : null;
  } catch {
    return null;
  }
};

/** The company's own site, as the page of its job board gives it. */
export function siteOnBoard(html) {
  const found = html.match(/"publicWebsite":"([^"]+)"/) ?? html.match(/<a[^<>]*href="([^"]+)"[^<>]*>[^<]*Home Page</i)
    ?? html.match(/<a[^<>]*href="(https?:\/\/[^"]+)"[^<>]*class="[^"]*logo/);
  return found ? siteOf(words(found[1])) : null;
}

/** An address in what I have read about them that carries the company's own name, such as acme.com for Acme. */
export const siteNamed = (text, name) => {
  const key = logoKey(name).replace(/(?:inc|labs|technologies|software|ai)$/, '');
  if (key.length < 3) return null;
  const host = text.toLowerCase().match(new RegExp(`(?<![\\p{L}\\p{N}-])${key}(?:ai|hq|labs|inc|app)?\\.(?:com|ai|io|co|dev|org|net|app|tech|in|so|xyz)\\b(?!\\.\\p{L})`, 'u'))?.[0];
  return host ? `https://${host}` : null;
};

/** acme.wd5.myworkdayjobs.com is Acme's, and a company large enough for these systems owns acme.com. Elsewhere that would be a guess. */
const siteOfTenant = (url, name) => {
  const tenant = new URL(url).hostname.match(/^([a-z]{4,})\.(?:wd\d+\.myworkdayjobs\.com|eightfold\.ai)$/)?.[1];
  return tenant && logoKey(name).startsWith(tenant) ? `https://${tenant}.com` : null;
};

/** careers.acme.com belongs to acme.com. */
const rootOf = (origin) => origin.replace(/^https?:\/\/(?:careers?|jobs?|join|www2?|apply|work)\.(?=[^.]+\.)/, 'https://');

/** The best square icons a home page offers, largest first. A touch icon is drawn to fill its square. */
export function iconsOn(html, base) {
  const icons = [...html.matchAll(/<link\b[^<>]*>/gi)].flatMap(([tag]) => {
    const read = (name) => tag.match(new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i'))?.slice(1).find((value) => value !== undefined);
    const [rel, href, sizes] = [read('rel')?.toLowerCase() ?? '', read('href'), read('sizes')];
    if (!href || !/icon/.test(rel) || /mask/.test(rel) || !URL.canParse(words(href), base)) return [];
    const touch = rel.includes('apple-touch');
    const size = /\.svg\b/i.test(href) || /svg/.test(read('type') ?? '') ? 512 : Number(sizes?.match(/\d+/)?.[0]) || (touch ? 180 : /\.png\b/i.test(href) ? TOO_SMALL : 0);
    return touch || size >= TOO_SMALL ? [{ url: new URL(words(href), base).href, touch, size }] : [];
  });
  return [...icons.sort((a, b) => Number(b.touch) - Number(a.touch) || b.size - a.size), { url: new URL('/apple-touch-icon.png', base).href, touch: true, size: 180 }].slice(0, 4).concat({ url: new URL('/favicon.ico', base).href, touch: false, size: 0 });
}

/** What a picture really is, from its own bytes, when it is square enough and large enough to be a logo. A server's word for it is not enough. */
export function pictureKind(bytes) {
  if (bytes.length < 100) return null;
  const at = (from, to) => bytes.toString('latin1', from, to);
  const fits = (width, height) => Math.min(width, height) >= TOO_SMALL && Math.max(width, height) / Math.min(width, height) < 1.3;
  if (at(1, 4) === 'PNG') return fits(bytes.readUInt32BE(16), bytes.readUInt32BE(20)) ? 'png' : null;
  if (bytes.readUInt32LE(0) === 0x10000) return Array.from({ length: Math.min(12, bytes.readUInt16LE(4)) }, (_, i) => bytes[6 + i * 16] || 256).some((side) => side >= TOO_SMALL) ? 'ico' : null;
  if (at(0, 4) === 'RIFF' && at(8, 12) === 'WEBP') return 'webp';
  if (/^\s*(?:<\?xml[^>]*>\s*)?(?:<!--(?:(?!-->)[\s\S])*-->\s*)*(?:<!DOCTYPE[^>]*>\s*)?<svg[\s>]/i.test(at(0, 2000))) return 'svg';
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  for (let i = 2; i + 9 < bytes.length; i += 2 + bytes.readUInt16BE(i + 2)) {
    const mark = bytes[i + 1];
    if (mark >= 0xc0 && mark <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(mark)) return fits(bytes.readUInt16BE(i + 7), bytes.readUInt16BE(i + 5)) ? 'jpg' : null;
  }
  return null;
}

/** One page or picture, as bytes. Every hop goes through the guard that keeps a stranger's link away from this computer's own network. */
export async function get(url, maxBytes) {
  for (let hop = 0; hop < 5; hop++) {
    if (refusesSoftware(url) || await closedToRobots(url)) throw new Error('This site refuses software.');
    await validateUrlSecurity(url);
    const step = await providerFetchContext.run({ url, targetHost: new URL(url).hostname }, async () => {
      const res = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(12_000), headers: { 'user-agent': DEFAULT_USER_AGENT } });
      if (res.status > 299 && res.status < 400) {
        await res.body?.cancel();
        return { next: new URL(res.headers.get('location') ?? '', url).href };
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const parts = [];
      let size = 0;
      for await (const part of res.body) {
        size += part.length;
        if (size > maxBytes) throw new Error('Too large.');
        parts.push(part);
      }
      return { bytes: Buffer.concat(parts) };
    });
    if (step.bytes) return { bytes: step.bytes, url };
    url = step.next;
  }
  throw new Error('Too many redirects.');
}

export async function findLogo({ name, url, own = null, website = '', text = '' }, fetchOne = get) {
  let site = own ?? siteOf(website) ?? siteNamed(text, name) ?? siteOf(url) ?? siteOfTenant(url, name);
  let board = '';
  if (!site) {
    const { hostname, pathname } = new URL(url);
    if (!BOARD.test(hostname)) return null;
    board = String((await fetchOne(`https://${hostname}/${pathname.split('/')[1]}`, MAX_PAGE_BYTES)).bytes);
    site = siteOnBoard(board);
  }
  site &&= rootOf(site);
  const icons = [];
  if (site) {
    const home = await fetchOne(site, MAX_PAGE_BYTES).catch(() => null);
    icons.push(...iconsOn(String(home?.bytes ?? ''), home?.url ?? site));
  }
  const square = board.match(/"logoSquareImageUrl":"(https:[^"]+)"/)?.[1];
  if (square) icons.push({ url: square, touch: false });
  for (const icon of icons) {
    const picture = await fetchOne(icon.url, MAX_LOGO_BYTES).then(({ bytes }) => bytes, () => null);
    const kind = picture && pictureKind(picture);
    if (kind) return { picture, kind };
  }
  return null;
}

const indexFile = (root) => path.join(root, 'data', 'logos', 'index.json');

const readIndex = (root) => readJson(indexFile(root)) ?? {};

/** The file saved for each company that has one. */
export const loadLogos = (root = getCallbackRoot()) => Object.fromEntries(Object.entries(readIndex(root)).flatMap(([key, { file }]) => (file ? [[key, file]] : [])));

/** Brindle and Brindle Health. */
const oneName = (a, b) => a.includes(b.slice(0, 4)) || b.includes(a.slice(0, 4));
/** One picture for two companies is the logo of neither: a job board's own, or what a site builder gives everybody. `shared` keeps it, so that a third company does not get it either. `sure`: the companies whose site is known by hand. */
function dropShared(all, root, sure) {
  const names = new Map();
  for (const [key, { file, shared }] of Object.entries(all)) {
    let picture = shared;
    try { if (file) picture = createHash('sha256').update(readFileSync(path.join(root, 'data', 'logos', file))).digest('hex').slice(0, 16); } catch { /* the page shows the first letter then */ }
    if (picture) names.set(picture, [...(names.get(picture) ?? []), key]);
  }
  for (const [shared, keys] of names) if (keys.some((key) => !oneName(key, keys[0]))) for (const key of keys) if (!sure.has(key)) all[key] = { at: all[key].at, file: null, shared };
}

/** Look for the logos still missing, for the jobs and companies on show. */
export async function findLogos(root = getCallbackRoot(), { find = findLogo, reach = isOnline, now = Date.now() } = {}) {
  const jobs = loadJobs(root);
  const companies = new Map();
  const add = (name, about) => {
    const key = logoKey(name);
    const had = companies.get(key);
    // A job on the company's own site says where that is. One on a hiring system leaves it to be worked out.
    if (key && about.url && (!had || (!siteOf(had.url) && siteOf(about.url)))) companies.set(key, { name, ...about });
  };
  const reads = loadReads(root);
  for (const job of jobs) if ((job.score ?? 0) >= WORTH_A_LOGO) for (const id of job.ids) if (reads.has(id)) add(job.company, { url: reads.get(id).url, id });
  for (const { name, url, website } of loadCompanies(jobs, root)) {
    add(name, { url: website || url });
    if (website && companies.has(logoKey(name))) companies.get(logoKey(name)).website = website;
  }
  const index = Object.assign(Object.create(null), readIndex(root));
  const looked = {};
  const wanted = [...companies].filter(([key]) => !index[key] || (!index[key].file && now - Date.parse(index[key].at) > ASK_AGAIN_DAYS * 86_400_000));
  const queue = wanted.values();
  // Known by hand, so it holds for Google or GitHub too, whose sites are otherwise somebody else's page.
  const sites = new Map(loadEmployers().map(({ name, website }) => [logoKey(name), website]));
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    for (const [key, company] of queue) {
      const logo = await find({ ...company, own: sites.get(key), text: `${company.id ? loadPost(company.id, root) ?? '' : ''} ${JSON.stringify(loadResearch(company.name, root) ?? '')}` }).catch(() => null);
      const file = logo ? `${key}.${logo.kind}` : null;
      if (logo) writeWhole(path.join(root, 'data', 'logos', file), logo.picture);
      if (logo || await reach()) looked[key] = { file, at: new Date(now).toISOString() }; // without internet no site has one
    }
  }));
  return asOneStep(indexFile(root), () => {
    const all = { ...readIndex(root), ...looked }; // read again: another look may have ended in the meantime
    dropShared(all, root, sites);
    writeWhole(indexFile(root), `${JSON.stringify(all, null, 1)}\n`);
    return { looked: wanted.length, found: Object.values(looked).filter(({ file }) => file).length, have: Object.values(all).filter(({ file }) => file).length };
  });
}
