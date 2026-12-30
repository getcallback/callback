/** Companies and the people at them, joined to the jobs: from data/companies.json, data/might-be-hiring.jsonl, data/contacts.tsv and any company with a job on the list. data/blacklist.md is the engine's own list of companies to avoid. */
import { mkdirSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { getCallbackRoot } from '../engine/path-resolver.mjs';
import { withPipelineLock } from '../engine/pipeline-lock.mjs';
import { parseContacts } from '../engine/contacts.mjs';
import { asciiFold } from '../engine/lib/ascii-fold.mjs';
import { canonicalCountryName, hasWholeWord, isCountryKeyword } from '../engine/providers/_country.mjs';
import { locationNameVariants } from '../engine/providers/_location-names.mjs';
import { GENERIC_DESCRIPTORS, LEGAL_SUFFIXES, companiesMatchIgnoringCorporateForm, normalizeCompany } from '../engine/tracker-utils.mjs';
import { readShared, readText, writeWhole } from './kits.mjs';
import { wherePerson } from './person.mjs';

const loadPeople = (root = getCallbackRoot()) => parseContacts(readText(path.join(root, 'data', 'contacts.tsv'))).contacts
  .map(({ name, company, type, title, email, linkedin, notes }) => ({ name, company, type, title, email, link: /^https:\/\//.test(linkedin) ? linkedin : '', notes }));

/** "Acme (listed as Beta)" is Acme. */
export const companyKey = (name) => normalizeCompany(String(name ?? '').replace(/\s*\([^()]*\)\s*$/, '')) || normalizeCompany(String(name ?? ''));
/** "Private Limited" as the engine knows it. "Private" alone can be part of a name. */
const shortForm = (name) => String(name ?? '').replace(/\bprivate\s+(?=(?:limited|ltd)\b)/i, 'Pvt ');
/** Two employers without a name are never the same one. */
export const sameCompany = (a, b) => Boolean(companyKey(a)) && (companyKey(a) === companyKey(b) || companiesMatchIgnoringCorporateForm(shortForm(a), shortForm(b)));

/** The employer in what I ask Claude. A post can leave it out, and "Engineer at ." tells it nothing. */
export const whoHires = (name) => (companyKey(name) ? name : 'an employer that the post does not name');

export const CITY = /\b(?:bengaluru|bangalore|mumbai|hyderabad|gurugram|gurgaon|noida|delhi|pune|chennai|kolkata|ahmedabad|kochi|jaipur|coimbatore|indore|nagpur|chandigarh|gandhinagar|trivandrum|thiruvananthapuram)\b/i;

/** Whether the notes on a company say it hires where the person lives. Anything unsure is a no. */
export function hiresHere(notes, { country, cities }) {
  if (!country) return false;
  const here = `(?:${[...locationNameVariants(country), ...(canonicalCountryName(country) === 'United States' ? ['US', 'USA', 'U.S.'] : [])].map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`;
  if (new RegExp(`^(no |not |unclear|unknown)|no ${here} role|not confirmed`, 'i').test(notes)) return false;
  return cities.some((city) => locationNameVariants(city).some((name) => hasWholeWord(notes, name))) || (/^india$/i.test(country) && CITY.test(notes))
    || new RegExp(`^${here}\\b|from ${here}: (yes|likely|some)|(office|remote|listed) (in )?(the )?'?${here}\\b`, 'i').test(notes);
}

const webAddress = (text) => {
  const url = text && !/^[a-z][a-z0-9+.-]*:/i.test(text) ? `https://${text}` : text;
  return /^https?:\/\//i.test(url ?? '') && URL.canParse(url) ? url : '';
};

/** Signs that a company may hire soon, one on each line. */
export const signalsIn = (text) => text.split('\n').flatMap((line) => {
  try {
    const { company, website, signal, signal_date: date, signal_url: url, why_fits: why, who, who_url: whoUrl } = JSON.parse(line);
    return company && signal ? [{ company, website: webAddress(website), signal, date: date ?? null, url: webAddress(url), why: why ?? '', who: who ?? null, whoUrl: webAddress(whoUrl) }] : [];
  } catch {
    return []; // blank, or one that Today names (unread.mjs)
  }
});

/** The newest first. Never a confirmed opening. */
const loadSignals = (root) => signalsIn(readText(path.join(root, 'data', 'might-be-hiring.jsonl'))).sort((a, b) => String(b.date ?? '').localeCompare(String(a.date ?? '')));

/** The file a company's notes are kept in. A name in any script gets its own. An "and" counts in it, so that the files from before are still found. */
export const companyFile = (name) => `${companyKey(String(name ?? '').replace(/\s+(and|und|et|y)(?=\s)/gi, '$1')).replace(/[^\p{L}\p{N}]+/gu, '-') || 'company'}.json`;

export const emptyCompany = (name) => ({ key: companyKey(name), name, url: '', website: '', what: '', india: '', stage: '', segment: '', fit: null, why: '', watch: '', also: [], client: false, hiresHere: false, avoid: null, studied: null, jobs: [], people: [], signals: [] });

/** The company that goes by this name, or by one of the other names its notes give. */
export const companyNamed = (companies, name) => { const key = companyKey(name); return companies.find((company) => company.key === key) ?? companies.find((company) => company.also.includes(key)); };

const NOT_RESEARCHED = 'Not researched yet';

const NO_NOTES = [];
const loadNotes = (root) => readShared(path.join(root ?? getCallbackRoot(), 'data', 'companies.json')) ?? NO_NOTES;

const LEGAL = new Set(LEGAL_SUFFIXES);
const LOOSE = new Set([...GENERIC_DESCRIPTORS, 'ai', 'global', 'labs', 'software']);

/** Shorter names this one may be written as: "Acme Technologies India" is also "Acme Technologies" and "Acme". */
function shorterKeys(name) {
  const words = shortForm(name).replace(/\s*\([^()]*\)\s*$/, '').split(/[\s,]+/).map((word) => word.replace(/\./g, '').toLowerCase()).filter(Boolean);
  const keys = [];
  let onlyLegal = true;
  while (words.length > 1 && !/^(?:&|and|und)$/.test(words.at(-2)) && (LEGAL.has(words.at(-1)) || LOOSE.has(words.at(-1)) || isCountryKeyword(words.at(-1)))) {
    onlyLegal &&= LEGAL.has(words.at(-1));
    words.pop();
    keys.push({ key: normalizeCompany(words.join(' ')), sure: onlyLegal });
  }
  const glued = words.length === 1 && words[0].match(/^(.{4,}?)(?:technologies|technology|software|global|india|inc)$/)?.[1];
  if (glued) keys.push({ key: normalizeCompany(glued), sure: false });
  const first = String(name).split(' / ')[0];
  if (first !== name) keys.push({ key: companyKey(first), sure: false });
  return keys.filter(({ key, sure }) => key && (sure || key.length > 2)); // "HP Inc." is HP for sure, and "HP Labs" may not be
}

/** Large employers that posts and people call by two names. Only pairs that can mean nobody else. */
export const KNOWN_AS = [
  ['TCS', 'Tata Consultancy Services'], ['Cognizant', 'CTS', 'Cognizant Technology Solutions'], ['HCL', 'HCLTech', 'HCL Technologies'], ['LTIMindtree', 'LTI Mindtree', 'Mindtree', 'Larsen & Toubro Infotech'],
  ['IBM', 'International Business Machines'], ['EY', 'Ernst & Young'], ['PwC', 'PricewaterhouseCoopers'], ['BCG', 'Boston Consulting Group'], ['HPE', 'Hewlett Packard Enterprise'], ['JPMorgan', 'JPMC', 'JP Morgan', 'JPMorgan Chase', 'JPMorgan Chase & Co', 'JP Morgan Chase & Co'],
].map((names) => names.map(companyKey));

/** A company of its own whose name without the legal form is the short name of a large one: CTS Corporation makes sensors, and is not Cognizant. */
const NOT_KNOWN_AS = new Set(['CTS Corporation', 'CTS Corp'].map(companyKey));

/** Every name with its company's key: Merck in one post is MSD in the next. The notes say which names are one company. `names` are all the names on the lists: a shorter name counts only when it is one of them, so "Acme Labs" alone stays itself. */
export function nameBook(notes, names = []) {
  const own = new Set(notes.map((c) => companyKey(c.name)));
  const wellKnown = KNOWN_AS.flatMap((all) => { const main = all.find((key) => own.has(key)) ?? all[0]; return all.filter((key) => key !== main).map((key) => [key, main]); });
  const other = new Map([...wellKnown, ...notes.flatMap((c) => (c.also ?? []).map((name) => [companyKey(name), companyKey(c.name)]))]);
  const listed = new Set([...own, ...KNOWN_AS.flat(), ...[...new Set(names)].map(companyKey)]); // a company can have hundreds of jobs
  const book = new Map();
  return (name) => {
    if (book.has(name)) return book.get(name);
    const said = companyKey(name);
    const plain = asciiFold(said);
    const shorter = NOT_KNOWN_AS.has(said) ? undefined : shorterKeys(name).findLast(({ key, sure }) => sure || listed.has(key))?.key;
    const known = other.get(said) ?? shorter ?? (plain && listed.has(plain) ? plain : said);
    const key = own.has(said) && !shorter ? said : other.get(known) ?? known;
    book.set(name, key);
    return key;
  };
}
const books = new WeakMap();
/** Without `names` it is one book for as long as the notes stay the same: some ask for it once for each person. */
export function loadNameBook(root, names) {
  const notes = loadNotes(root);
  if (names) return nameBook(notes, names);
  if (!books.has(notes)) books.set(notes, nameBook(notes));
  return books.get(notes);
}

/** How much the person wants to work at each company, from 1 to 5, where the notes say. */
export const companyRatings = (root, keyOf) => new Map(loadNotes(root).filter((c) => c.fit).map((c) => [keyOf(c.name), c.fit]));

/** All I read about each company, by the name of its file. */
export function allResearch(root) {
  const folder = path.join(root, 'data', 'research');
  let files = [];
  try {
    files = readdirSync(folder);
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  return new Map(files.flatMap((file) => {
    const found = file.endsWith('.json') && readShared(path.join(folder, file));
    return found ? [[file, found]] : [];
  }));
}

export function loadCompanies(jobs, root = getCallbackRoot()) {
  const byKey = new Map();
  const notes = loadNotes(root);
  const people = loadPeople(root);
  const where = wherePerson(root);
  const signals = loadSignals(root);
  const keyOf = nameBook(notes, [...jobs, ...people, ...signals].map((entry) => entry.company));
  const byName = new Map();
  const at = (name) => {
    if (byName.has(name)) return byName.get(name);
    const key = keyOf(name);
    if (!byKey.has(key)) byKey.set(key, { ...emptyCompany(name), key });
    const company = byKey.get(key);
    const said = companyKey(name);
    if (said !== key && !company.also.includes(said)) company.also.push(said);
    byName.set(name, company);
    return company;
  };
  for (const c of notes) {
    const known = c.segment === NOT_RESEARCHED ? {} : c;
    const company = at(c.name);
    const said = { url: webAddress(c.url), what: known.what, india: known.india, stage: c.stage, segment: known.segment, fit: c.fit, why: c.why, watch: c.watch, client: c.client === 'maybe' ? 'maybe' : Boolean(c.client), hiresHere: hiresHere(known.india ?? '', where) };
    for (const [field, value] of Object.entries(said)) company[field] ||= value || company[field];
    company.also.push(...(c.also ?? []).map(companyKey));
  }
  for (const job of jobs) {
    const company = at(job.company);
    company.jobs.push(job.id);
    if (job.read?.open_to_them === 'yes') company.hiresHere = true;
  }
  for (const person of people) at(person.company).people.push(person);
  for (const signal of signals) {
    const company = at(signal.company);
    company.signals.push(signal);
    company.website ||= signal.website;
  }
  const research = allResearch(root);
  for (const company of byKey.values()) {
    const found = research.get(companyFile(company.name));
    company.studied = found ? { at: found.at, what: found.what_they_do?.[0]?.fact ?? '' } : null;
  }
  return [...byKey.values()].sort((a, b) => (b.fit ?? 0) - (a.fit ?? 0) || b.jobs.length - a.jobs.length || a.name.localeCompare(b.name));
}

const avoidFile = (root) => path.join(root ?? getCallbackRoot(), 'data', 'blacklist.md');
const NEW_AVOID_FILE = '# Company Blacklist\n\n| Company | Since | Scope | Reason |\n|---------|-------|-------|--------|\n';

/** `companies` with what the user said about avoiding them, plus the avoided ones that are on no other list. */
export async function markAvoided(companies, root) {
  const { parseBlacklist, findBlacklistEntry } = await import('../engine/scan.mjs'); // large, and only this screen needs it
  const avoided = parseBlacklist(readText(avoidFile(root)));
  const keyOf = loadNameBook(root, [...companies.map((company) => company.name), ...[...avoided.values()].map((entry) => entry.company)]);
  const byKey = new Map([...avoided.values()].filter((entry) => entry.scope === 'company').reverse().map((entry) => [keyOf(entry.company), entry]));
  const known = new Set(companies.map((company) => keyOf(company.name)));
  const missing = [...byKey].filter(([key, entry]) => !known.has(key) && ![...avoided].some(([own, one]) => one === entry && known.has(own))).map(([, entry]) => emptyCompany(entry.company));
  return [...companies, ...missing].map((company) => ({ ...company, avoid: findBlacklistEntry(avoided, company.name, company.url) ?? byKey.get(keyOf(company.name)) ?? avoided.get(keyOf(company.name)) ?? null }));
}

async function changeAvoidFile(root, change) {
  const file = avoidFile(root);
  mkdirSync(path.dirname(file), { recursive: true });
  return withPipelineLock(file, () => {
    const before = readText(file);
    const after = change(before);
    if (after === before) return false;
    writeWhole(file, after);
    return true;
  });
}

const ASIDE = '<!-- not any more: ';
/** The row in a line of a company they avoided before, or ''. */
const setAside = (line) => { const row = line.startsWith(ASIDE) ? line.slice(ASIDE.length).trimEnd() : ''; return row.endsWith('-->') ? row.slice(0, -3).trimEnd() : row; };
const companyCell = (line) => (line.trim().startsWith('|') ? line.split('|')[1]?.trim() ?? '' : '');
const isCompanyRow = (line, name, keyOf = companyKey) => keyOf(companyCell(line)) !== '' && keyOf(companyCell(line)) === keyOf(name) && line.split('|')[3]?.trim().toLowerCase() !== 'domain';

/** Add a company to the list the engine skips when it looks for jobs, under every name it hires as: the search compares names as written. */
export function avoidCompany(name, root, today = new Date()) {
  const notes = loadNotes(root);
  const keyOf = nameBook(notes);
  const known = notes.find((c) => companyKey(c.name) === keyOf(name));
  const names = known?.also?.length ? [known.name.replace(/\s*\([^()]*\)\s*$/, ''), ...known.also] : [name];
  const cells = names.map((entry) => String(entry).replace(/\s*[|\r\n]+\s*/g, ' ').trim());
  const since = [today.getFullYear(), String(today.getMonth() + 1).padStart(2, '0'), String(today.getDate()).padStart(2, '0')].join('-');
  return changeAvoidFile(root, (text) => {
    const lines = (text || NEW_AVOID_FILE).trimEnd().split('\n');
    const missing = cells.filter((cell) => !lines.some((line) => isCompanyRow(line, cell)));
    if (!missing.length) return text;
    const reasons = missing.map((cell) => {
      const at = lines.findIndex((line) => isCompanyRow(setAside(line), cell));
      return at < 0 ? '' : setAside(lines.splice(at, 1)[0]).split('|')[4]?.trim() ?? '';
    });
    const last = lines.findLastIndex((line) => line.trim().startsWith('|'));
    const table = last < 0 ? NEW_AVOID_FILE.trimEnd().split('\n').slice(2) : [];
    lines.splice(last < 0 ? lines.length : last + 1, 0, ...(table.length ? ['', ...table] : []), ...missing.map((cell, i) => `| ${cell} | ${since} | company | ${reasons[i]} |`));
    return `${lines.join('\n')}\n`;
  });
}

/** Take a company off that list. A reason they wrote stays at the end of the file, for when they avoid it again. False when no row names it, for example when its whole website is on the list. */
export const stopAvoiding = (name, root) => changeAvoidFile(root, (text) => {
  const lines = text.split('\n');
  // Without a row of its own, "Acme India" is the row of "Acme", as on the screens.
  const same = loadNameBook(root, []);
  const keyOf = lines.some((line) => isCompanyRow(line, name, same)) ? same : loadNameBook(root, [name, ...lines.map(companyCell)]);
  const [gone, stay] = [true, false].map((is) => lines.filter((line) => isCompanyRow(line, name, keyOf) === is));
  const reasons = gone.filter((line) => line.split('|')[4]?.trim() && !line.includes('-->')).map((line) => `${ASIDE}${line.trim()} -->`);
  return reasons.length ? `${stay.join('\n').trimEnd()}\n\n${reasons.join('\n')}\n` : stay.join('\n');
});

/** What discover-ats needs to try the right job board first: its name in the address, or the whole address for Workday. */
export function boardHint(url) {
  if (!URL.canParse(url)) return {};
  const { hostname, pathname } = new URL(url);
  if (/\.myworkdayjobs\.com$/.test(hostname)) return { workday: url };
  const slug = /(^|\.)(greenhouse\.io|ashbyhq\.com|lever\.co|workable\.com|rippling\.com)$/.test(hostname) ? pathname.split('/')[1]
    : /\.(recruitee\.com|breezy\.hr)$/.test(hostname) ? hostname.split('.')[0] : '';
  return slug ? { slug } : {};
}
