/**
 * The best employers for engineers, in India and in other countries, whose openings can be read without a login. `addEmployers` puts the best ones on this person's search list (portals.yml), next to what is there.
 *
 * employers/list.json: one entry per company, in order of preference (tier 1 is a dream job, 2 strong, 3 good), with its public job boards and where every fact came from. Its cities, remote regions and kinds of work are what those boards listed on the day in `checked`.
 * `remote`: where its remote jobs can be done from. For an employer without an office in India also where its offices with engineering jobs are, but then never as Asia Pacific or Worldwide: a person in India would take that for a remote job.
 * `offices`: the countries, India apart, that had an engineering job on its boards that day. `anywhere`: the regions its remote jobs named that day. Without `offices` (its boards name no places) `remote` is all there is.
 * `owner` on a board: how I know it is theirs, in the shape data/board-owners.json keeps: `linked` when their own site shows its jobs, `how` when I know it another way. `slow`: it takes over 25 seconds to read.
 * employers/no-board.json: good employers a program cannot read, with the careers page a person can open.
 */
import { constants, copyFileSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { dump } from 'js-yaml';
import { loadDeadBoards, shouldSkipDeadBoard } from '../engine/dead-boards.mjs';
import { insertIntoTrackedCompanies, partitionBlacklisted, splicedCorrectly } from '../engine/discover-ats.mjs';
import { countryCodeOf } from '../engine/providers/_country.mjs';
import { dropOldCopies } from '../engine/lib/old-copies.mjs';
import { backupStamp } from '../engine/lib/portal-entries.mjs';
import { loadYaml } from '../engine/lib/yaml-document.mjs';
import { getCallbackRoot } from '../engine/path-resolver.mjs';
import { withPipelineLock } from '../engine/pipeline-lock.mjs';
import { loadBlacklist } from '../engine/scan.mjs';
import { companyKey } from './companies.mjs';
import { readShared, writeWhole } from './kits.mjs';

const HERE = import.meta.dirname;
/** Good employers I do not check, each with the reason and its own careers page. `shut`: I cannot or may not. The others mostly had no job for an engineer on the day I looked. */
export const loadUnchecked = () => readShared(path.join(HERE, 'employers', 'no-board.json')).map((one) => ({ ...one, shut: /cannot read|software/.test(one.reason) }));
/** The ones of them whose own careers page I cannot read or may not read. */
export const loadUnread = () => loadUnchecked().filter(({ reason }) => /cannot read|not allow software/.test(reason));
export const loadEmployers = () => readShared(path.join(HERE, 'employers', 'list.json'));

/** The names a city goes by in job posts. An employer's cities use the first. */
export const CITIES = Object.entries({
  Bengaluru: /bengaluru|bangalore/i, Hyderabad: /hyderabad/i, Pune: /\bpune\b/i, Mumbai: /mumbai|\bthane\b/i, 'Delhi NCR': /delhi|gurugram|gurgaon|noida|faridabad|\bncr\b/i,
  Chennai: /chennai/i, Kolkata: /kolkata/i, Ahmedabad: /ahmedabad|gandhinagar/i, Kochi: /kochi|cochin/i, Jaipur: /jaipur/i, Coimbatore: /coimbatore/i, Indore: /indore/i,
  Thiruvananthapuram: /thiruvananthapuram|trivandrum/i, Chandigarh: /chandigarh|mohali/i, Goa: /\bgoa\b/i,
});
export const citiesIn = (text) => CITIES.filter(([, re]) => re.test(text)).map(([city]) => city);

/** Where a remote job may be done from, in the words job posts use. A country is in the regions its own name finds. Australia and Singapore also stand alone, for jobs in an office there, which nobody can do from India. */
export const REGIONS = Object.entries({
  India: /\bindia\b|bengaluru|bangalore|hyderabad|\bpune\b|mumbai|chennai|gurugram|noida/i,
  'Asia Pacific': /\bapac\b|\basia\b|asia.?pacific|\bindia\b|pakistan|bangladesh|sri lanka|nepal|\bchina\b|singapore|japan|tokyo|korea|malaysia|indonesia|philippines|thailand|vietnam|taiwan|hong kong|australia|new zealand|sydney|melbourne/i,
  Australia: /australia|sydney|melbourne|brisbane/i,
  Singapore: /singapore/i,
  Europe: /\bemea\b|europe|\beu\b|united kingdom|\buk\b|england|london|germany|france|spain|poland|portugal|netherlands|ireland|italy|sweden|denmark|norway|finland|austria\b|switzerland|belgium|romania|bulgaria|czech|greece|hungary|serbia|croatia|estonia|lithuania|latvia|ukraine|berlin|paris|amsterdam|dublin|munich|madrid|barcelona|warsaw|lisbon|stockholm/i,
  'North America': /north america|\bnamer\b|\bu\.?s\.?a?\b|united states|canada|toronto|vancouver|montreal|san francisco|new york|seattle|austin|boston|chicago|denver|atlanta|bay area|california|texas|washington|east coast|west coast|, (?:CA|NY|WA|TX|MA|IL|CO|GA|NC|VA|FL|AZ|OR|UT|DC|NJ|PA)\b/i,
  'Latin America': /latam|latin america|brazil|mexico|argentina|colombia|chile|peru|costa rica|uruguay/i,
  'Middle East': /middle east|israel|tel aviv|dubai|\buae\b|united arab emirates|saudi|riyadh/i,
  Worldwide: /worldwide|anywhere|\bglobal(?:ly)?\b/i,
});
const regionsIn = (text) => REGIONS.filter(([, re]) => re.test(text)).map(([region]) => region);

/** Big employers list the whole world. Asking their system for one country takes seconds, not minutes. */
const IN_COUNTRY = {
  workday: (country) => ({ keywords: [country] }),
  google: (country) => ({ google: { location: country } }),
  phenom: (country) => ({ phenom: { selectedFields: { country: [country] } } }),
  eightfold: (country) => ({ eightfold: { queries: ['engineer', 'scientist'], location: country } }),
};
export const inCountry = (provider, country) => (country ? IN_COUNTRY[provider]?.(country) : undefined);

/** The entry portals.yml keeps for one board. A company with two boards has two entries, both in its own name, which the scan allows. `in` on a board is what its own system needs for a country. */
function entryFor(employer, board, country) {
  const { in: own, owner: _owner, slow: _slow, ...at } = board;
  return { name: employer.name, ...at, ...(country && (own?.[country] ?? inCountry(board.provider, country))), enabled: true,
    notes: `${employer.what}. ${employer.stage}. Tier ${employer.tier}: ${employer.why}.` };
}

const boardId = (url) => String(url ?? '').trim().toLowerCase().replace(/^https?:\/\/(?:www\.)?/, '').replace(/^(?:job-)?boards\.(?:eu\.)?greenhouse/, 'greenhouse').replace(/[/?#]+$/, '');

/** The list does not say who hires testers or leads. Testers work where products are built, and a team of engineers has a lead everywhere. */
const WORKS_WITH = { testing: ['backend', 'frontend', 'fullstack', 'mobile'], leading: ['backend', 'frontend', 'fullstack', 'mobile', 'platform', 'data', 'ai'] };

/**
 * The boards to search for this person, best employer first, as entries for portals.yml.
 * `mine` is their own list: a company on it, on or off, by any of its names or boards, is not repeated.
 * @param {{ country?: string, remote?: boolean, cities?: string[], tracks?: string[], limit?: number, quick?: boolean, named?: boolean, mine?: any[], dead?: Map<string, any>, employers?: any[] }} [want]
 *   `tracks` are the ids in web/src/lib/you/start.mjs. `limit` counts companies, whatever their number of boards.
 *   `named`: they named these themselves, so one without a job where they would work on the day I looked is checked too. The first one there may open tomorrow.
 *   `quick` leaves out the boards that take most of a minute or more, for a first search while the person waits. `dead` comes from loadDeadBoards.
 */
export function bestEmployers({ country = 'India', remote = false, cities = [], tracks = [], limit = Infinity, quick = false, named = false, mine = [], dead = new Map(), employers = loadEmployers() } = {}) {
  const names = new Set(mine.map((entry) => companyKey(entry?.name)));
  const boards = new Set(mine.flatMap((entry) => [entry?.careers_url, entry?.api].filter(Boolean).map(boardId)));
  const near = citiesIn(cities.join(' '));
  const here = new Set([...regionsIn(country), 'Worldwide']);
  const india = /^india$/i.test(country.trim());
  const code = india ? '' : countryCodeOf(country);
  return employers
    .map((employer) => {
      const office = india ? employer.india.length > 0 : Boolean(employer.offices?.includes(code));
      // Where the countries are on file, an office in the next country is no job here: only a remote job is.
      const unsure = !india && !employer.offices;
      const away = (india || unsure ? employer.remote : employer.anywhere ?? []).some((region) => here.has(region));
      if (!named && !office && !(away && (remote || !india))) return null;
      const place = (office && employer.india.some((city) => near.includes(city))) || (remote && away);
      // A job done from anywhere does not name India, so asking a board for India would miss it.
      const ask = office || unsure || !away ? country : undefined;
      // Outside India, an employer with jobs in their country comes before any that only hires from afar.
      return { employer, ask, score: (!india && office ? 10 : 0) - 2 * employer.tier + (tracks.flatMap((track) => WORKS_WITH[track] ?? [track]).some((track) => employer.tracks.includes(track)) ? 3 : 0) + (place ? 1 : 0) };
    })
    .filter((found) => found && ![found.employer.name, ...(found.employer.also ?? [])].some((name) => names.has(companyKey(name))) && !found.employer.boards.some((board) => boards.has(boardId(board.careers_url))))
    .sort((a, b) => b.score - a.score)
    .map(({ employer, ask }) => employer.boards.filter((board) => !(quick && board.slow) && !shouldSkipDeadBoard(dead, board.provider, board.careers_url)).map((board) => entryFor(employer, board, ask)))
    .filter((entries) => entries.length)
    .slice(0, limit)
    .flat();
}

/** An entry of `bestEmployers` as portals.yml writes it. */
export const renderEmployer = (entry) => `\n${dump([entry], { lineWidth: -1 }).trimEnd().replace(/^/gm, '  ')}\n`;

const deadFile = (root) => path.join(root, 'data', 'dead-boards.tsv');
const portalsFile = (root) => process.env.CALLBACK_PORTALS || path.join(root, 'portals.yml');

/** `bestEmployers` for someone's own list, without the ones they avoid and the pages that are gone. */
function pickFor(want, mine, root) {
  const avoided = loadBlacklist(path.join(root, 'data', 'blacklist.md'));
  const { allowed } = partitionBlacklisted(loadEmployers().filter(want.only ?? Boolean), avoided, (employer) => [employer.website, ...employer.boards.map((board) => board.careers_url)]);
  return bestEmployers({ ...want, mine, employers: allowed, dead: loadDeadBoards(deadFile(root)) });
}
/** How many more companies `addEmployers` would add. @param {Record<string, any>} portals */
export const moreEmployers = (want, portals, root = getCallbackRoot()) => new Set(pickFor(want, portals.tracked_companies ?? [], root).map(({ name }) => name)).size;

/** Put the best employers on this person's list. Everything already in portals.yml stays as it is, and a copy is kept. `want.only`: which employers may be added. */
export async function addEmployers(want = {}, { root = getCallbackRoot(), dryRun = false } = {}) {
  const file = portalsFile(root);
  return withPipelineLock(file, () => {
    const text = readFileSync(file, 'utf8');
    const mine = loadYaml(text)?.tracked_companies ?? [];
    const added = pickFor(want, mine, root);
    if (dryRun || !added.length) return { added, backup: null };
    const next = insertIntoTrackedCompanies(text, added.map(renderEmployer));
    if (!splicedCorrectly(next, mine.length + added.length)) throw new Error('Adding these would break portals.yml, so I left it as it was.');
    const backup = `${file}.bak-${backupStamp(new Date())}`;
    copyFileSync(file, backup, constants.COPYFILE_EXCL);
    writeWhole(file, next);
    dropOldCopies(file, backup);
    return { added, backup };
  });
}
