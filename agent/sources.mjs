#!/usr/bin/env node
/**
 * Where Callback looks for jobs, and what each place did last time.
 *
 *   node agent/sources.mjs   scan the person's list and the sources that are due
 *
 * The feeds are in agent/sources.yml. The person's own portals.yml is only read, and it wins over a feed both of them name.
 */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { atsVendorOf, KNOWN_ATS_VENDORS } from '../engine/ats-vendor.mjs';
import { validateFlags } from '../engine/lib/cli-flags.mjs';
import { isMainModule } from '../engine/lib/is-main-module.mjs';
import { localToday } from '../engine/lib/local-today.mjs';
import { dedupeAgainstPortals } from '../engine/discover-ats.mjs';
import { portalEntriesForDedupe } from '../engine/lib/portal-entries.mjs';
import { fromTheirFiles, notASite } from '../engine/lib/scan-settings.mjs';
import { resolveAtsApi } from '../engine/liveness-api.mjs';
import { getCallbackRoot } from '../engine/path-resolver.mjs';
import { countryCodeOf } from '../engine/providers/_country.mjs';
import { makeHttpCtx } from '../engine/providers/_http.mjs';
import { decodeEntities } from '../engine/providers/_html-entities.mjs';
import { buildStaffingAgencyFilter } from '../engine/lib/staffing-agency-filter.mjs';
import { isJobPosting } from '../engine/providers/_json-ld.mjs';
import { jsonLdNodes } from '../engine/providers/_json-ld.mjs';
import { loadProviders, resolveProvider } from '../engine/providers/_registry.mjs';
import { SYSTEMS } from '../engine/providers/stapply.mjs';
import { isAggregatorUrl } from '../engine/url-key.mjs';
import { DEFAULT_USER_AGENT } from '../engine/user-agent.mjs';
import { searchSettings } from './boards.mjs';
import { inCountry } from './employers.mjs';
import { boardsFound } from './found-boards.mjs';
import { readJson, writeWhole } from './kits.mjs';
import { NO_BOARDS } from './online.mjs';
import { wherePerson } from './person.mjs';
import { KEEP_OUT, loadSources, refusedEntry, refusesSoftware } from '../engine/lib/refused.mjs';
import { sayWhy } from './work.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const readsFile = (root) => path.join(root, 'data', 'source-reads.json');

const REST_AFTER_REFUSAL = 3;
/** A day in the future, from a clock that was once wrong, counts like one in the past: it must not keep a feed quiet until then. */
const daysBetween = (from, to) => (from ? Math.abs(Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000)) : Infinity);

/** One that turned us away is left alone for a few days. */
const rests = (read, today) => daysBetween(read?.refused, today) < REST_AFTER_REFUSAL;

/** The code of a country as a person writes it: "USA", "the Netherlands". '' when I do not know it. */
const codeOf = (country) => countryCodeOf(country.replace(/^the /i, ''));
/** Where a feed looks for someone who lives there. A site refuses a country it does not know, so without a known one it is the jobs open to everybody. */
function atHome({ country: _, ...read }, country) {
  const code = codeOf(country);
  return code ? { ...read, country: code } : { ...read, worldwide: true };
}
/** The feeds that can have a job for someone who lives there. */
const feedsFor = (country, { sources }) => sources.filter((feed) => !feed.country || [feed.country].flat().some((name) => codeOf(name) === codeOf(country)))
  .map((feed) => (feed.read?.country === 'home' ? { ...feed, read: atHome(feed.read, country) } : feed));

/** The sources to read today, best first. */
export function dueSources(today, reads = {}, country = '', list = loadSources()) {
  return feedsFor(country, list)
    .filter(({ name, every }) => daysBetween(reads[name]?.day, today) >= every && !rests(reads[name], today))
    .sort((a, b) => b.quality - a.quality);
}

/** Their list of agencies, or nothing when the scan would stop at it: it names nobody, or cannot be read. Only a mistake among names they never want to see (`skip`) stays, so that the scan says what is wrong. */
function agenciesIn(block) {
  try {
    return buildStaffingAgencyFilter(block).mode && block;
  } catch {
    return block.mode === 'skip' && [block.agencies ?? [], block.hosts ?? []].flat().length > 0 && block;
  }
}

/** The person's portals.yml with the due feeds added, and without the places that refuse software and a list of agencies that would stop the scan. A feed they already list, on or off, stays as they set it. */
export function scanList({ staffing_agency_filter: block, ...portals }, due) {
  const agencies = agenciesIn(block);
  const all = loadSources();
  const ours = new Set(all.sources.map(({ name }) => name));
  // One of ours that they only switched off or on has just its name in their file, so where it looks still follows them.
  const theirs = (portals.job_boards ?? []).flatMap((board) => (board.provider || !ours.has(board.name) ? [board] : due.filter(({ name }) => name === board.name).map(({ read }) => ({ ...read, ...board }))));
  // Two of our feeds can share a connector, so switching one off leaves the other.
  const listed = ({ name, read }) => theirs.some((board) => board.name === name || (board.provider === read.provider && !ours.has(board.name)));
  const added = due.filter((feed) => !listed(feed)).map(({ name, read }) => ({ name, ...read, enabled: true }));
  const refused = new Set(all.refused.map(({ provider }) => provider));
  // The open index carries some of those places too. It leaves out their systems, and the scan drops their other jobs by address.
  const allowed = (entries) => entries.filter((entry) => !refusedEntry(entry, all))
    .map((entry) => (entry.provider === 'stapply' ? { ...entry, systems: (entry.systems ?? SYSTEMS).filter((name) => !refused.has(name)) } : entry));
  return { ...portals, ...(agencies && { staffing_agency_filter: agencies }), ...(portals.tracked_companies && { tracked_companies: allowed(portals.tracked_companies) }), job_boards: allowed([...added, ...theirs]) };
}

/** Everywhere I look. */
export const everyPlace = (portals, root = getCallbackRoot()) => scanList(portals, feedsFor(wherePerson(root).country, loadSources()));

/** The ones the scan has a reader for, which is all Settings may count or offer to tick: the scan passes over the others. `closed`: those on their own list whose rules keep software out, with the name of the site. */
export async function placesIRead(portals, root) {
  const providers = await loadProviders(path.join(HERE, '..', 'engine', 'providers'));
  const readable = (entries = []) => entries.filter((entry) => resolveProvider(entry, providers)?.provider);
  const { tracked_companies: companies, job_boards: boards, ...rest } = everyPlace(portals, root);
  const all = loadSources();
  const closed = new Map([...(portals.tracked_companies ?? []), ...(portals.job_boards ?? [])].map((entry) => [entry.name, { name: entry.name, site: refusedEntry(entry, all) }]).filter(([name, { site }]) => name && site));
  return { ...rest, tracked_companies: readable(companies), job_boards: readable(boards), closed: [...closed.values()] };
}

/** A place with fewer jobs than this says nothing by having few. */
const WORTH_COUNTING = 20;
const LOOKS_KEPT = 7;
const FAILED_TOO_OFTEN = 3;
/** The number in the middle, so that one odd look does not change what is usual. */
const middle = (counts) => counts.toSorted((a, b) => a - b)[counts.length >> 1] ?? 0;
const GIVES_LESS = 'I get fewer jobs than before, or none, from ';
export const givesLess = (line) => line.startsWith(GIVES_LESS);
/** A board cut at a limit of its reader, or read whole but for some descriptions, or an index that was not built again since (`old`). Any other reason means I missed jobs. */
const AS_PLANNED = /^(?:(?:(?:page|job|item)-)?cap|(?:page|time)-budget|structural|counted|descriptions-omitted|old)$/;

export const partOf = (company) => `I could read only part of ${company} this time.`;
const OLD_SETTINGS = 'I do not use some of your settings any more.';
/** A line about what stands in their own files. */
export const isOnFiles = (line) => line.startsWith(OLD_SETTINGS) || line.includes(' in data/blacklist.md is not ');
const turnedAway = (kind) => kind === 'auth' || kind === 'rate_limited';

const SHORTEST_LOOK = 14;
const lately = (day, today) => daysBetween(day, today) < SHORTEST_LOOK;
/** One that was never read to its end and broke off twice. Until two weeks after the first time (`cut`), I ask only for its new jobs. */
const onlyNew = (read, today) => Boolean(read && !read.whole && read.cut !== read.day && lately(read.cut, today));

/** What this scan learned about each place, and what the person should hear about. The bad days of `index` have a line of their own (scanSources). */
export function readsAfter(receipt, before, today, index) {
  const reads = { ...before };
  const warnings = [];
  // The next look at one of these starts where the last whole one did, so that no day is left out.
  const cut = new Set((receipt.partial ?? []).filter(({ reason }) => !AS_PLANNED.test(reason)).map(({ company }) => company));
  const unclear = new Set(receipt.unverified_zero);
  const unread = new Set([...cut, ...unclear]);
  const less = [];
  // Without a connection nothing answers, and that says nothing about the places.
  const reached = Boolean(receipt.board_counts?.length && !receipt.no_connection);
  const failed = ({ fails = 0, jobs } = {}, company) => {
    const times = fails + (reached ? 1 : 0);
    if (reached && times >= FAILED_TOO_OFTEN && company !== index) less.push({ usual: middle([jobs ?? []].flat()), say: `${company} (could not be read the last ${times} times)` });
    return times && { fails: times };
  };
  for (const { company, jobs, only_new: news } of receipt.board_counts ?? []) {
    const last = before[company];
    const short = onlyNew(last, today);
    const whole = unread.has(company) || short ? last?.whole : today;
    const broke = (short || cut.has(company)) && (lately(last?.cut, today) ? last.cut : today);
    const found = [last?.jobs ?? []].flat(); // an older version kept one number
    const usual = middle(found);
    // Of a place that I ask only for its new jobs, a few are no sign of anything.
    const few = (count) => (news ? !count : count < usual / 5);
    if (usual >= WORTH_COUNTING && !unread.has(company) && few(jobs) && few(found.at(-1))) less.push({ usual, say: `${company} (${jobs || 'none'}, usually ${usual})` });
    reads[company] = { day: today, jobs: unread.has(company) ? found : [...found, jobs].slice(-LOOKS_KEPT), ...(whole ? { whole } : broke && { cut: broke }), ...(unclear.has(company) && failed(last, company)) };
  }
  for (const { company, kind } of receipt.failed_boards ?? []) {
    const refused = turnedAway(kind);
    warnings.push(refused ? `${company} turned software away, so I left it alone.` : kind === 'slug_gone' ? `${company} has no job board at the address I have.` : `${company} did not answer. I try again next time.`);
    reads[company] = { ...before[company], ...failed(before[company], company), ...(refused && { refused: today }) };
  }
  for (const { company, reason } of receipt.partial ?? []) {
    if (!AS_PLANNED.test(reason)) warnings.push(partOf(company));
    if (reason === 'rate-limited') reads[company] = { ...reads[company], refused: today };
  }
  const [first, second, third, ...more] = less.sort((a, b) => b.usual - a.usual).map(({ say }) => say);
  if (first) warnings.push(`${GIVES_LESS}${new Intl.ListFormat('en-GB').format([first, second, third, more.length && `${more.length} more`].filter(Boolean))}. You can switch a place off in Settings.`);
  if (receipt.retired_settings) warnings.push(`${OLD_SETTINGS} You can delete ${fromTheirFiles(receipt.retired_settings)}.`);
  warnings.push(...(receipt.not_sites ?? []).map(notASite));
  return { reads, warnings: [...new Set(warnings)], reached }; // two boards can have one name
}

/** A list of places in a file of its own, for the engine to read instead of portals.yml. */
export function listFile(name, list, root) {
  const file = path.join(root, 'data', 'cache', name);
  writeWhole(file, JSON.stringify(list)); // JSON is YAML
  return file;
}

function runScan(root, portalsFile) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [...KEEP_OUT, path.join(HERE, '..', 'engine/scan.mjs'), '--json'], { cwd: root, env: { ...process.env, CALLBACK_PORTALS: portalsFile }, stdio: ['ignore', 'pipe', 'inherit'] });
    let out = '';
    child.stdout.setEncoding('utf8').on('data', (text) => { out += text; });
    child.on('error', reject);
    child.on('close', () => {
      try {
        resolve(JSON.parse(out));
      } catch {
        reject(new Error('The scan stopped before it finished, so nothing new was added.'));
      }
    });
  });
}

/** Where the reads file keeps what the last look was for. The scan passes over a place without a name, so none can be called this. */
const LAST_LOOK = '';
const daysBefore = (day, days) => new Date(Date.parse(day) - days * 86_400_000).toISOString().slice(0, 10);

/** What the search looks for, as one short mark. Another mark means they changed their titles, places or companies. */
const lookedFor = ({ title_filter, location_filter, tracked_companies, job_boards }) => createHash('sha256').update(JSON.stringify([title_filter, location_filter, tracked_companies, job_boards])).digest('hex');

/** Looks at each place back to the last time it was read to its end, and at all of it once after they changed what they look for. */
export async function scanSources({ root = getCallbackRoot(), today = new Date().toLocaleDateString('en-CA'), scan = runScan } = {}) {
  const kept = readJson(readsFile(root)) ?? {};
  const portals = searchSettings(root, { search: true });
  const mark = lookedFor(portals);
  const same = kept[LAST_LOOK]?.mark === mark;
  const before = same ? kept : Object.fromEntries(Object.entries(kept).map(([name, { whole: _, cut: _cut, ...read }]) => [name, read]));
  const all = scanList(portals, dueSources(today, same ? before : {}, wherePerson(root).country));
  // One day more, because that look was somewhere in the middle of its day.
  const since = ({ name }) => {
    const from = before[name]?.whole ?? (onlyNew(before[name], today) && before[name].cut);
    return from && { since: [daysBefore(today, SHORTEST_LOOK), daysBefore(from, 1)].sort()[0] };
  };
  const awake = (entries) => entries.filter(({ name }) => !rests(before[name], today)).map((entry) => ({ ...entry, ...since(entry) }));
  const list = { ...all, ...(all.tracked_companies && { tracked_companies: awake(all.tracked_companies) }), job_boards: awake(all.job_boards) };
  const receipt = await scan(root, listFile('scan-list.yml', list, root));
  const index = everyPlace(portals, root).job_boards.find(({ provider }) => provider === INDEX);
  const { reads, warnings, reached } = readsAfter(receipt, before, today, index?.name);
  const save = (own = kept[LAST_LOOK]?.own) => writeWhole(readsFile(root), `${JSON.stringify({ ...reads, ...(reached && { [LAST_LOOK]: { mark, own } }) }, null, 1)}\n`);
  save();
  // A site that answers with an error was reached.
  const online = reached || (!receipt.no_connection && receipt.failed_boards?.some(({ kind }) => kind !== 'network'));
  if (receipt.scanned && !online) throw new Error(`${receipt.board_counts?.length ? 'Nearly no' : 'No'} ${NO_BOARDS}`);

  const away = awayIn(index, receipt, before, today);
  if (!away.length) return { added: receipt.added, warnings };
  const earlier = same && kept[LAST_LOOK].own === today;
  const entries = earlier ? [] : await ownBoards(away, { root, portals, before, today, since: since(index) });
  const own = entries.length ? await scan(root, listFile('scan-list.yml', { ...list, tracked_companies: entries, job_boards: [] }, root)).catch((err) => console.error('own boards:', err)) : null;
  for (const { company, kind } of own?.failed_boards ?? []) if (turnedAway(kind)) reads[company] = { ...reads[company], refused: today };
  if (own) save(today);
  const read = own?.board_counts?.length;
  const instead = earlier ? 'Today I looked at its employers on their own pages already.' : read ? `So I looked at ${read} employers from it on their own pages.` : 'So there are fewer new jobs today.';
  const [why, when] = rests(reads[index.name], today) ? ['turned software away', 'in a few days'] : [receipt.partial?.some(({ reason }) => reason === 'old') ? 'is some days old' : 'did not answer', 'on the next search'];
  if (away.length === index.systems.length) warnings.push(`${NO_INDEX}${why}. ${instead} I try it again ${when}.`);
  return { added: receipt.added + (own?.added ?? 0), warnings };
}

/** The connector of the open index. One place with more jobs than all the others together, so its bad days need a second way. */
const INDEX = 'stapply';
/** As many again as the search reads on a good day. */
const OWN_BOARDS = 400;
const NO_INDEX = 'My largest source, the open job index, ';
export const isOnIndex = (line) => line.startsWith(NO_INDEX);

/** Whether the open index may be asked now: not when the person switched it off (`off`), nor while it is left alone after it turned me away. */
export function openIndex(portals, root) {
  const index = everyPlace(portals, root).job_boards.find(({ provider }) => provider === INDEX);
  return { off: !index || index.enabled === false, rests: rests(readJson(readsFile(root))?.[index?.name], localToday()), name: index?.name };
}

/** It turned me away outside of a search, so the next searches leave it alone too. */
export function restIndex(name, root) {
  const reads = readJson(readsFile(root)) ?? {};
  writeWhole(readsFile(root), `${JSON.stringify({ ...reads, [name]: { ...reads[name], refused: localToday() } }, null, 1)}\n`);
}

/** The systems of the open index with nothing of today in them. None when the person switched the index off. */
function awayIn(index, receipt, before, today) {
  if (!index || index.enabled === false) return [];
  if (rests(before[index.name], today) || receipt.failed_boards?.some(({ company }) => company === index.name)) return index.systems;
  return receipt.partial?.find(({ company }) => company === index.name)?.away ?? [];
}

/** When the index is away, the employers it showed me before are read on their own boards. */
async function ownBoards(away, { root, portals, before, today, since }) {
  const systems = new Set(away.map((name) => ({ oracle: 'oraclecloud', zoho_recruit: 'zoho-recruit', cornerstone: 'csod' })[name] ?? name));
  const found = (await boardsFound(root, { source: INDEX, today })).filter(({ name, provider }) => systems.has(provider) && !rests(before[name], today));
  const { fresh } = dedupeAgainstPortals(found, portalEntriesForDedupe(portals));
  const { country } = wherePerson(root);
  return fresh.slice(0, OWN_BOARDS).map(({ jobs: _, ...board }) => ({ ...board, ...inCountry(board.provider, country), ...since }));
}

const dayOf = (value) => { const at = Date.parse(value ?? ''); return Number.isNaN(at) ? null : new Date(at).toISOString().slice(0, 10); };

const plain = (name) => String(name ?? '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

/** Some hiring systems name the board only at the top of the page: Oracle, Zoho and Workable. */
function headerName(html, vendor) {
  const name = html.match(/<meta[^>]+property="og:site_name"[^>]+content="([^"]+)"/i)?.[1] ?? (vendor === 'workable' ? html.match(/<title>[^<]* - ([^<]+)<\/title>/i)?.[1] : null);
  return name && !plain(name).startsWith(plain(vendor)) ? decodeEntities(name) : null;
}

/** The day SuccessFactors marks in the page itself, which has no block of data: `<meta itemprop="datePosted" content="…">`. The employer beside it can be a short code ("firstsourc"), so it is not read. */
const markedDay = (html) => (/\bitemtype=["']https?:\/\/schema\.org\/JobPosting["']/i.test(html) ? html.match(/<meta\b[^>]*\bitemprop="datePosted"[^>]*\bcontent="([^"]*)"/i)?.[1] : null);

const followEmbed = async ({ apiUrl, parts, followEmbed: follow }) => {
  const signal = AbortSignal.timeout(20_000);
  return follow(await fetch(apiUrl, { headers: { 'user-agent': DEFAULT_USER_AGENT }, redirect: 'manual', signal }), parts, signal);
};

/** The page of a hiring system, which may send a link on to its full address. Each step is asked for on its own, so that each goes through the check of the first. */
async function pageOf(url, http) {
  for (let step = 0; step < 5; step++) {
    try {
      return await http.fetchText(url, { headers: { accept: 'text/html' }, redirect: 'manual' });
    } catch (err) {
      if (!err.location || err.status < 300 || err.status > 399) throw err;
      url = new URL(err.location, url).href;
      if (!/^https?:/.test(url) || refusesSoftware(url)) throw err;
    }
  }
  throw new Error('Too many redirects.');
}

/** What the hiring system says about one opening: whose board it is on, and the day it was first posted. Anyone can open a board under any name, so compare this with the employer. Null when the page is not the employer's, or did not answer. */
export async function boardFacts(url, http = makeHttpCtx()) {
  if (isAggregatorUrl(url) || refusesSoftware(url)) return null;
  try {
    const api = resolveAtsApi(url);
    // A careers page with its jobs from Greenhouse says whose board they are on only when Greenhouse is asked.
    const greenhouse = api?.ats === 'greenhouse' ? api.apiUrl : api?.ats === 'greenhouse-embedded' ? await followEmbed(api) : null;
    if (greenhouse) {
      const job = await http.fetchJson(greenhouse);
      return { company: job.company_name?.trim() || null, posted: dayOf(job.first_published) };
    }
    const vendor = KNOWN_ATS_VENDORS.find((id) => id === atsVendorOf(url));
    const html = vendor ? await pageOf(url, http) : await http.fetchText(url, { headers: { accept: 'text/html' }, redirect: 'error' });
    const job = jsonLdNodes(html).find(isJobPosting);
    const named = [job?.hiringOrganization?.name ?? job?.hiringOrganization, vendor && headerName(html, vendor)].find((name) => typeof name === 'string' && name.trim());
    return { company: named?.trim() ?? null, posted: dayOf(job?.datePosted ?? markedDay(html)) };
  } catch {
    return null;
  }
}

if (isMainModule(import.meta.url)) {
  validateFlags(process.argv.slice(2), ['--help'], 'Usage: node agent/sources.mjs', { rejectPositionals: true });
  try {
    const { added, warnings } = await scanSources();
    for (const warning of warnings) console.log(warning);
    console.log(`${added} new jobs`);
  } catch (err) {
    sayWhy(err);
  }
}
