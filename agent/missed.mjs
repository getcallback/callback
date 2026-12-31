/** Why no search showed them a job that they brought. It is worked out here from the words, the places and the companies of their own search, and Claude is not asked. `fix` is the one change that lets the next job like it through, made only when they press it. */
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { computeFixes } from '../engine/fix-slugs.mjs';
import { atsVendorOf } from '../engine/ats-vendor.mjs';
import { atsBoardUrlOf } from '../engine/lib/board-of-link.mjs';
import { forEachScanHistoryLine, scanHistoryCell } from '../engine/lib/scan-history-columns.mjs';
import { loadYaml } from '../engine/lib/yaml-document.mjs';
import { getCallbackRoot } from '../engine/path-resolver.mjs';
import { buildLocationFilter, buildPostingAgeFilter } from '../engine/scan.mjs';
import { buildTitleFilter } from '../engine/title-keywords.mjs';
import { longDay, onDay } from '../web/src/lib/interviews/words.mjs';
import { ended } from '../web/src/lib/typeset.mjs';
import { changeSearch, readSearch, shown, switchEntry } from '../web/src/lib/you/search.mjs';
import { searchSettings } from './boards.mjs';
import { sameCompany } from './companies.mjs';
import { bestEmployers, citiesIn, loadEmployers } from './employers.mjs';
import { loadReads } from './job-reads.mjs';
import { readText } from './kits.mjs';
import { firstNamed } from './network.mjs';
import { refusesSoftware } from '../engine/lib/refused.mjs';
import { boardFor, changeList, watchCompanies } from './watching.mjs';
import { lookingFor, newSkips, skippedOver, wordFor } from './wishes.mjs';
import { listWork } from './work.mjs';

const DAY_MS = 86_400_000;
/** A job is seldom still open after this many days, so I do not offer to look further back. */
const LONGEST_BACK = 90;
const listed = new Intl.ListFormat('en');
/** The words to skip as they say them: “Mechanical Engineer”. */
const quoted = (words) => listed.format(words.map((word) => `“${shown(word.split(' unless ')[0]).trim()}”`));
/** The first day I searched, or `day` when I never did. */
function firstSearch(root, day) {
  let first = day;
  forEachScanHistoryLine(path.join(root, 'data', 'scan-history.tsv'), (line) => { const seen = scanHistoryCell(line, 'first_seen'); if (/^\d{4}-/.test(seen) && seen < first) first = seen; });
  return first;
}

/** @param {object} job as the Jobs page has it. @returns {Promise<{ says?: string, why?: string, fix?: { kind: string, label: string, done: string, apply: () => Promise<void> }, way?: { href: string, label: string } } | null>} `why` follows "because" */
export async function whyMissed(job, root = getCallbackRoot()) {
  const { title, company, posted, foundAt, read } = job;
  // They brought one that was on their list, and for a day its page says so.
  if (!job.added) {
    const again = listWork(root).some(({ kind, status, endedAt, result }) => kind === 'add' && status === 'done' && result?.known && job.ids.includes(result.job) && Date.now() - Date.parse(endedAt) < DAY_MS);
    return again ? { says: `I had this job already. I ${read ? 'read' : 'found'} it ${onDay(foundAt)}.` } : null;
  }
  const left = loadReads(root).get(job.id)?.left_out;
  if (left) return { says: `I had this job, and left it out by its title alone: ${ended(left)}` };
  const portals = searchSettings(root);
  if (job.avoided || !portals.title_filter) return null; // the page says that they avoid it, and a search I cannot read explains nothing

  const { titles, places } = readSearch(portals);
  const change = (next) => () => changeList(root, (source) => changeSearch(source, next(readSearch(loadYaml(source)), loadYaml(source))));
  if (!buildTitleFilter({ positive: portals.title_filter.positive })(title)) {
    const word = wordFor(title, portals, root);
    const skips = word ? newSkips(portals, [word], root) : [];
    return { why: `I do not look for the title “${title}”`, ...(word && { fix: { kind: 'title', label: `Look for “${shown(word)}” too`, done: `I look for “${shown(word)}” too from now on${skips.length ? `, and leave out other trades, such as ${quoted(skips.slice(0, 2))}` : ''}.`, apply: change((now, doc) => ({ titles: [...now.titles, word], ...(skips.length && { block: [...doc.title_filter.negative ?? [], ...skips] }) })) } }) };
  }
  const out = skippedOver(portals, [title]);
  if (out.length) {
    const words = quoted(out);
    return { why: `I leave out titles with ${words}`, fix: { kind: 'word', label: `Stop leaving out ${words}`, done: `I do not leave out ${words} any more.`, apply: change((now, doc) => ({ titles: now.titles, block: doc.title_filter.negative.filter((word) => !out.includes(word)) })) } };
  }
  const where = job.listed_in || job.city;
  const fits = (filter) => buildLocationFilter(filter)(where, job.url, title, { workplaceType: read?.workplace });
  if (!fits(portals.location_filter)) {
    const place = citiesIn(where)[0] ?? ((job.city || where).replace(/^remote\b[^\p{L}]*(?:in\s+)?/iu, '').split(/[,;/|()]/)[0].trim() || 'Remote');
    const lets = (more) => places.length > 0 && fits({ ...portals.location_filter, allow: [...portals.location_filter.allow ?? [], more] }); // not when they keep that place out
    const far = read?.workplace === 'remote' || /\bremote\b/i.test(where);
    const remote = far && (place === 'Remote' || lets('Remote'));
    // A remote job for people in one country: looking in all of it would bring every office there.
    const opens = remote ? lets('Remote') : !far && lets(place);
    const there = `in ${/^(?:U\.?[SK]\b|USA|EU|UAE|United |Netherlands|Philippines)/i.test(place) ? 'the ' : ''}${place}`;
    return { why: remote ? 'it is a remote job, and I do not look for those' : `it is ${far ? 'a remote job ' : ''}${there}, and I do not look there`, ...(opens && { fix: { kind: 'place', label: remote ? 'Look for remote jobs too' : `Look ${there} too`, done: `I look ${remote ? 'for remote jobs' : there} too from now on.`, apply: change((now) => ({ places: [...now.places, remote ? 'Remote' : place] })) } }) };
  }
  const days = portals.max_posting_age_days;
  const age = Math.ceil((Date.parse(foundAt) - Date.parse(posted)) / DAY_MS);
  // Only when it was too old at every search I made.
  if (posted && !buildPostingAgeFilter(days, Date.parse(firstSearch(root, foundAt.slice(0, 10))))(Date.parse(posted))) {
    const back = Math.ceil((age + 1) / 30) * 30;
    return { why: `it was posted on ${longDay(posted)}, and I leave out a post that is older than ${days} days`, ...(back <= LONGEST_BACK && { fix: { kind: 'age', label: `Look ${back} days back`, done: `I look ${back} days back from now on.`, apply: () => changeList(root, (source) => source.replace(/^(["']?max_posting_age_days["']?\s*:\s*)["']?\d+["']?/m, `$1${back}`)) } }) };
  }

  const site = refusesSoftware(job.listing);
  const theirs = (portals.tracked_companies ?? []).filter((entry) => entry?.name && sameCompany(entry.name, company));
  if (read?.employer_named && company && !theirs.some(({ enabled }) => enabled !== false)) {
    const also = site ? `, and ${site} does not let software read its pages` : '';
    const done = `I check the jobs of ${company} at every search from now on.`;
    const url = await boardFor(job);
    const see = { way: { href: `/companies?company=${encodeURIComponent(company)}`, label: 'See if I can check it' } };
    // They said stop, or I did, because its page was gone. So its page has to be one I found now.
    const [off] = theirs;
    const moved = off && atsBoardUrlOf(off.careers_url) !== url ? [{ name: off.name, list: 'tracked_companies', status: 'missing', suggested: { ats: atsVendorOf(url), url } }] : [];
    if (off) return { why: `I do not check ${company} now${also}`, ...(url ? { fix: { kind: 'on', label: `Check ${company} again`, done, apply: () => changeList(root, (source) => switchEntry(computeFixes(source, moved).text, 'tracked_companies', off.name, true)) } } : see) };
    const employer = firstNamed(loadEmployers(), ({ name, also: names = [] }) => [name, ...names])(company);
    const entries = employer ? bestEmployers({ ...lookingFor(portals, root), mine: [], employers: [employer] }) : [];
    const found = entries.length ? { name: employer.name, entries } : url && { name: company, url };
    return { why: `${company} is not on the list of companies I check${also}`, ...(found ? { fix: { kind: 'watch', label: `Check ${company} at every search`, done, apply: () => watchCompanies([found], root) } } : see) };
  }
  return site && !job.own ? { why: `${site} does not let software read its pages`, way: { href: '/jobs/alerts', label: 'Give me its job alerts' } } : null;
}

/** Their search before and after the last change here, for Undo, which says by its `id` which change it means. */
let last = null;
/** Make the change they pressed, when it is still the one I would offer. @returns {Promise<{ id: string, done: string, next: object | null } | null>} `next`: what else would keep the next one from them */
export async function fixMissed(job, kind, root = getCallbackRoot()) {
  const fix = (await whyMissed(job, root))?.fix;
  if (fix?.kind !== kind) return null;
  const now = () => readText(path.join(root, 'portals.yml'));
  const before = now();
  await fix.apply();
  if (now() === before) throw new Error('I could not make that change, so your search is as it was. You can change it in Settings.');
  last = { id: randomUUID(), before, after: now() };
  return { id: last.id, done: fix.done, next: await whyMissed(job, root) };
}

/** Take the change with this `id` back, as long as nothing else has changed the search since. */
export const undoFix = (id, root = getCallbackRoot()) => changeList(root, (now) => {
  if (!last) throw new Error('I was started again since, so I cannot take this back by myself. You can change your search in Settings.');
  if (id !== last.id) throw new Error('You changed something else in your search after this, so I left both as they are. You can change your search in Settings.');
  if (now !== last.after) throw new Error('Your search has changed since, so I left it as it is now.');
  return last.before;
}, { resize: true });
