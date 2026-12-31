/** The companies I check on every search: which of their job pages stopped working, and which companies belong on the list because a job of theirs fits. */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildCandidateUrls, dedupeAgainstPortals, insertIntoTrackedCompanies, renderPortalEntry, splicedCorrectly } from '../engine/discover-ats.mjs';
import { computeFixes } from '../engine/fix-slugs.mjs';
import { atsBoardUrlOf } from '../engine/lib/board-of-link.mjs';
import { portalEntriesForDedupe } from '../engine/lib/portal-entries.mjs';
import { loadYaml } from '../engine/lib/yaml-document.mjs';
import { getCallbackRoot } from '../engine/path-resolver.mjs';
import { withPipelineLock } from '../engine/pipeline-lock.mjs';
import { fetchJson, fetchText, makeHttpCtx } from '../engine/providers/_http.mjs';
import { loadProviders, resolveProvider } from '../engine/providers/_registry.mjs';
import { replaceUserFile } from '../engine/tracker-utils.mjs';
import { ATS, parseAtsSlug, verifyPortalsFile } from '../engine/verify-portals.mjs';
import { switchEntry } from '../web/src/lib/you/search.mjs';
import { checkedBoards, isNamedIn, loadOwners, searchSettings, whoseBoard } from './boards.mjs';
import { companyKey, loadCompanies, markAvoided } from './companies.mjs';
import { bestEmployers, loadEmployers, renderEmployer } from './employers.mjs';
import { boardsFound } from './found-boards.mjs';
import { readJson, readText, writeWhole } from './kits.mjs';
import { firstNamed, oneOf, whereMostWork } from './network.mjs';
import { isOnline } from './online.mjs';
import { experienceOf, readProfile } from './person.mjs';
import { refusesSoftware } from '../engine/lib/refused.mjs';
import { run } from './run.mjs';
import { listFile, scanList } from './sources.mjs';
import { lookingFor, noLongerNew, skipBesideTheirs } from './wishes.mjs';

const CODE_ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PROVIDERS = path.join(CODE_ROOT, 'engine', 'providers');
const CHECK_EVERY_DAYS = 7;
const SEEN_WITHIN_DAYS = 60;
const portalsFile = (root) => path.join(root, 'portals.yml');
const checkFile = (root) => path.join(root, 'data', 'board-check.json');

/** A dead page, or one nobody can read. A site that was only slow or down today says nothing. */
function brokenIn(row) {
  if (row.status === 'missing' && row.errorKind === 'slug_gone') return row.suggested?.slug ? 'moved' : 'gone';
  return row.status === 'skipped' && row.provider !== 'local-parser' ? 'unreadable' : null;
}

/** The name a hiring board gives itself, where the hiring system tells. */
async function nameOnBoard(url) {
  const { ats, slug, eu } = parseAtsSlug(url) ?? {};
  if (!ats) return null;
  const { ownerUrl, ownerKind, ownerName } = ATS[ats];
  try { return ownerName(await (ownerKind === 'json' ? fetchJson : fetchText)(ownerUrl(slug, { eu }))); } catch { return null; }
}

/** What the last check found, without what they told me to leave. */
export const loadBoardCheck = (root = getCallbackRoot()) => readJson(checkFile(root));
function saveBoardCheck(check, root) {
  writeWhole(checkFile(root), JSON.stringify(check, null, 1));
}

/** The new board of a company whose old one is gone: one with a job I met lately, when its address proves it is theirs. */
function movedTo(name, old, known, found) {
  const board = found.find(({ name: company, careers_url: url }) => companyKey(company) === companyKey(name) && url !== old && whoseBoard(url, name, known).own);
  return board && { ats: board.provider, url: board.careers_url, status: 'live' };
}

/** Open every page on the list, once a week, and keep what is wrong. Of the list itself it changes only the address of an employer that I put there, when its board was gone a week ago too. */
export async function checkBoards({ root = getCallbackRoot(), now = new Date(), verify = verifyPortalsFile, ownerOf = nameOnBoard, reach = isOnline } = {}) {
  const last = loadBoardCheck(root);
  if (last && now - Date.parse(last.at) < CHECK_EVERY_DAYS * 86_400_000) return last;
  const portals = loadYaml(readText(portalsFile(root)));
  if (!portals) return null;
  // Without the places that keep software out, as in every search. A list written before I knew them can still name some.
  const list = scanList(portals, []);
  const { results } = await verify(listFile('check-list.yml', list, root), { providers: await loadProviders(PROVIDERS), httpCtx: makeHttpCtx() });
  const broken = results.map((row) => ({ name: row.name, kind: brokenIn(row), row })).filter(({ kind }) => kind);

  // A page whose address is not the company's name may be someone else's: the page says whose it is.
  // Being on their own list proves nothing here, because that list is what is being checked.
  const known = { checked: checkedBoards(null), owners: loadOwners(root) };
  const addressOf = (name) => list.tracked_companies?.find((entry) => entry?.name === name)?.careers_url;
  const gone = broken.filter(({ kind, name }) => kind === 'gone' && addressOf(name));
  const found = gone.length ? await boardsFound(root, { today: now.toISOString().slice(0, 10) }) : [];
  for (const page of gone) {
    const suggested = movedTo(page.name, addressOf(page.name), known, found);
    if (suggested) Object.assign(page, { kind: 'moved', row: { ...page.row, suggested } });
  }
  const watched = (list.tracked_companies ?? []).filter((entry) => entry?.name && entry.careers_url && entry.enabled !== false && !broken.some(({ name }) => name === entry.name));
  for (const { name, careers_url: url } of watched) {
    const whose = whoseBoard(url, name, known);
    if (whose.own || whose.fit) continue;
    const owner = await ownerOf(url);
    if (owner && !isNamedIn(owner, name)) broken.push({ name, kind: 'other', owner });
  }

  const ours = new Set(loadEmployers().flatMap(({ boards }) => boards.map((board) => board.careers_url)));
  const wasGone = (name) => last?.broken.some((page) => page.name === name && page.kind === 'moved');
  const mended = broken.filter(({ name, kind, row }) => kind === 'moved' && row.suggested.status === 'live' && ours.has(addressOf(name)) && wasGone(name));
  if (mended.length) await changeList(root, (before) => computeFixes(before, mended.map(({ row }) => row)).text).catch((err) => { console.error(err); mended.length = 0; });

  const check = { at: now.toISOString(), left: last?.left ?? [], broken: broken.filter((page) => !mended.includes(page) && !last?.left?.includes(page.name)) };
  if (await reach()) saveBoardCheck(check, root); // without internet no page was opened, and nothing wrong was found
  return check;
}

const LISTS = ['tracked_companies', 'job_boards'];
/** How many entries each list has, or null when the file does not load. */
function sizes(text) {
  try {
    const doc = loadYaml(text);
    return LISTS.map((list) => doc?.[list]?.length ?? 0).join();
  } catch { return null; }
}
/**
 * Change portals.yml under the lock the scanner uses. A change is made in the text, which they may have written in a way I did not expect,
 * so one that would leave a file that does not load, or lose an entry, is not saved. `resize`: it adds or takes out entries on purpose.
 */
export const changeList = (root, change, { resize = false } = {}) => withPipelineLock(portalsFile(root), () => {
  const before = readFileSync(portalsFile(root), 'utf8');
  const after = change(before);
  if (after === before) return;
  const size = sizes(after);
  if (size === null || (!resize && size !== sizes(before))) throw new Error('I could not change your list without damaging it, so it is as it was: open portals.yml in your Callback folder and change it there by hand.');
  replaceUserFile(portalsFile(root), after);
});

/** What an earlier version wrote wrong into the words to skip, and what was right only while they were new to the work. */
export const mendSkips = async (root = getCallbackRoot()) => { if (existsSync(portalsFile(root))) await changeList(root, (before) => noLongerNew(skipBesideTheirs(before, readText(path.join(root, 'cv.md'))), experienceOf(readProfile(root)))); };

/** Use the new page where I found one, and stop checking the others. `names`: the ones to fix; the rest are left as they are and not brought up again. */
export async function fixBoards(names, root = getCallbackRoot()) {
  const check = loadBoardCheck(root);
  const chosen = check.broken.filter(({ name }) => names.includes(name));
  await changeList(root, (before) => {
    let { text } = computeFixes(before, chosen.filter(({ kind }) => kind === 'moved').map(({ row }) => row));
    // A company and a job board can share a name. A check from before I kept the list has none.
    for (const { name, kind, row } of chosen) if (kind !== 'moved') text = (row?.list ? [row.list] : LISTS).map((list) => switchEntry(text, list, name, false)).find(Boolean) ?? text;
    return text;
  });
  saveBoardCheck({ ...check, left: [...check.left, ...check.broken.filter((entry) => !chosen.includes(entry)).map(({ name }) => name)], broken: [] }, root);
}

/** The page with all jobs of the company of this one, when it is proven theirs and I can read it, or null. An address that is still the one job's own is not a page I can check for others. */
export async function boardFor(job, providers = null) {
  const url = job.own && job.trust.verdict === 'verified' && atsBoardUrlOf(job.url);
  return url && url !== job.url && resolveProvider({ name: job.company, careers_url: url }, providers ?? await loadProviders(PROVIDERS), { skipIds: ['local-parser'] })?.provider ? url : null;
}

/**
 * Companies with a job worth their time that I met through some other source and do not check yet, best first. Only a page proven to be the company's own, so a fake one cannot get onto the list.
 * @returns {Promise<{ name: string, url: string, score: number, jobs: number }[]>}
 */
export async function newCompanies(jobs, root = getCallbackRoot()) {
  const fitting = jobs.filter((job) => (job.view === 'best' || job.view === 'stretch') && job.own && job.trust.verdict === 'verified');
  if (!fitting.length || !readText(path.join(root, 'data', 'scan-history.tsv'))) return [];
  const { stdout } = await run(process.execPath, [path.join(CODE_ROOT, 'engine/discover-new-companies.mjs'), '--json', '--min-rows', '1', '--since', String(SEEN_WITHIN_DAYS), '--limit', '100000'], { env: { ...process.env, CALLBACK_ROOT: root }, maxBuffer: 64e6 });
  const unwatched = new Set(JSON.parse(stdout).companies.map(({ name }) => companyKey(name)));
  const providers = await loadProviders(PROVIDERS);
  const found = new Map();
  for (const job of fitting) {
    const key = companyKey(job.company);
    const url = unwatched.has(key) && await boardFor(job, providers);
    if (!url) continue;
    const { score = 0, jobs: count = 0 } = found.get(key) ?? {};
    found.set(key, { name: job.company, url, score: Math.max(score, job.score), jobs: count + 1 });
  }
  return [...found.values()].sort((a, b) => b.score - a.score || b.jobs - a.jobs || a.name.localeCompare(b.name));
}

/** With this many people they know at one company, someone will answer. */
const ENOUGH_PEOPLE = 3;

/**
 * Companies I do not check yet where they know three people or more, most people first. `entries`: its boards, for one on my own list of employers. Without them
 * they open the company's page, where I look for its job page and they say whether it is the right one.
 * @returns {Promise<{ name: string, people: number, entries: object[] | null }[]>}
 */
export async function knownCompanies(root = getCallbackRoot()) {
  const most = whereMostWork(ENOUGH_PEOPLE, root);
  if (!most.length) return [];
  const portals = searchSettings(root);
  const mine = portals.tracked_companies ?? [];
  const followed = oneOf(mine.map(({ name }) => name));
  const notes = await markAvoided(loadCompanies([], root), root);
  const avoided = oneOf(notes.filter(({ avoid, client }) => avoid || client).map(({ name }) => name));
  const [want, employerCalled] = [lookingFor(portals, root), firstNamed(loadEmployers(), ({ name, also = [] }) => [name, ...also])];
  return most.filter(({ name }) => !followed(name) && !avoided(name)).flatMap((company) => {
    const employer = employerCalled(company.name);
    if (!employer) return [{ ...company, entries: null }];
    const entries = bestEmployers({ ...want, mine, employers: [employer] });
    return entries.length ? [{ ...company, name: employer.name, entries }] : []; // on my list, and with no jobs where they would work
  });
}

/** The hiring systems discover-ats may try when they name a company to watch: all it knows, without the ones that keep software out. */
export const openSystems = () => [...buildCandidateUrls({ name: 'acme' }).candidates.filter(({ careers_url: url }) => !refusesSoftware(url)).map(({ vendor }) => vendor), 'workday'].join();

/** Put companies on the list. @param {{ name: string, url?: string, entries?: object[] }[]} companies from `newCompanies` or `knownCompanies` */
export async function watchCompanies(companies, root = getCallbackRoot()) {
  await changeList(root, (before) => {
    const doc = loadYaml(before) ?? {};
    const { fresh } = dedupeAgainstPortals(companies.filter(({ url }) => url).map(({ name, url }) => ({ name, careers_url: url })), portalEntriesForDedupe(doc));
    const more = [...fresh.map(renderPortalEntry), ...companies.flatMap(({ entries }) => entries ?? []).map(renderEmployer)];
    const after = insertIntoTrackedCompanies(before, more);
    if (!splicedCorrectly(after, (doc.tracked_companies?.length ?? 0) + more.length)) throw new Error("I could not add them without damaging your list, so I left it as it was.");
    return after;
  }, { resize: true });
}

/** Take companies I added off the list again. One whose entry was changed since is switched off instead. */
export const stopWatching = (names, root = getCallbackRoot()) => changeList(root, (before) => (loadYaml(before)?.tracked_companies ?? []).filter(({ name }) => names.includes(name)).reduce((text, entry) => {
  const mine = renderEmployer(entry);
  return text.includes(mine) ? text.replace(mine, () => '') : switchEntry(text, 'tracked_companies', entry.name, false) ?? text;
}, before), { resize: true });
