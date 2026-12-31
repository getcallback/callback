/** Whose board is a job on? Anyone can open a hiring board and write "Swiggy" on it, so the name in the post proves nothing. What counts is the board's own address, a checked list, or the employer's own site linking to the board. */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { atsVendorOf, KNOWN_ATS_VENDORS } from '../engine/ats-vendor.mjs';
import { boardOfPosting } from '../engine/confirm-at-employer.mjs';
import { asciiFold } from '../engine/lib/ascii-fold.mjs';
import { loadYaml } from '../engine/lib/yaml-document.mjs';
import { asMeant } from '../web/src/lib/as-meant.mjs';
import { howToMend, mistakeIn } from '../web/src/lib/portals-config.mjs';
import { asOneStep, readJson, readShared, readText, writeWhole } from './kits.mjs';
import { hostOf } from '../engine/lib/same-job.mjs';

const EMPLOYERS = fileURLToPath(new URL('./employers/list.json', import.meta.url));

/** Hiring systems the engine has no rule for. The employer runs its own page on each of them. */
const MORE_SYSTEMS = /(?:^|\.)(?:workable\.com|sapsf\.(?:com|eu)|pyjamahr\.com|paylocity\.com|kula\.ai|careerpuck\.com|keka\.com|jobvite\.com|eightfold\.ai|darwinbox\.(?:in|com))$/;
/** Sold by contract to large employers. Nobody opens one of these for an afternoon, so its page may say whose it is. */
const BY_CONTRACT = new Set(['workday', 'oraclecloud', 'successfactors', 'icims', 'taleo', 'eightfold', 'avature', 'dayforce', 'ultipro', 'csod', 'talentlink', 'adp-workforcenow', 'adp-myjobs', 'darwinbox', 'paylocity', 'paycom']);
/** Free to open in a minute, by anyone and under any name. */
const FREE = new Set(['zoho-recruit', 'notion']);
/** Endings a real employer's main site uses. The cheap ones are where look-alikes live. `jobs` is only sold to the employer of that name. */
const ENDINGS = /^(?:com|jobs|ai|io|co|org|net|in|dev|tech|app|eu|(?:com?|net|org)\.[a-z]{2}|[a-z]{2})$/;

const DESIGNATORS = new Set('inc incorporated llc llp lp ltd limited plc corp corporation co company gmbh ag se kg sa sas sarl srl spa bv nv ab as oy aps pty pte pvt private group holdings holding'.split(' '));
/** Words a company often leaves out of its board's address. */
const SOFT = new Set('technologies technology tech labs lab solutions software systems system services international global ai io hq studio digital digitech consulting partners analytics foundation innovation'.split(' '));
/** What a board's address adds to the name. */
const ADDED = /(?:careers?|jobs?|external|careersite|corporate|corp|group|hq|inc|tech|ai|india|global|\d)+$/;

const squash = (text) => asciiFold(String(text)).toLowerCase().replace(/[^a-z0-9]/g, '');
export const bareHost = (url) => hostOf(url).replace(/^www\./, '');
const trimmed = (words, extra) => { const kept = [...words]; while (kept.length > 1 && extra.has(kept.at(-1))) kept.pop(); return kept; };
/** "Optum / UnitedHealth Group" and "Palo Alto Networks (Cortex)" are two names each. */
const namesIn = (company) => String(company ?? '').split(/[/(),]+|\s[-–]\s/).map((name) => asciiFold(name).split(' ').filter(Boolean)).filter((words) => words.join('').length > 1 && !words.every((word) => DESIGNATORS.has(word) || word === 'india'));
/** A name as its owner may write it in an address: in full, without the legal form, and without "Technologies". */
const forms = (words) => {
  const bare = words[0] === 'the' && words.length > 1 ? words.slice(1) : words;
  const plain = trimmed(bare.filter((word, i) => i === 0 || word !== 'india'), DESIGNATORS);
  return [words, bare, plain, trimmed(plain, new Set([...SOFT, ...DESIGNATORS]))].map((form) => form.join('')).filter((form) => form.length > 2);
};

/** Where a company's own site is likely to be: its name, or its board's address when that is the start of its name. */
export function siteNames(company, slug = '') {
  const short = squash(slug).replace(ADDED, '');
  const names = namesIn(company).slice(0, 2).flatMap((words) => [...(short.length > 3 && words.join('').startsWith(short) ? [short] : []), ...forms(words).slice(-2).reverse()]);
  return ['com', 'in', 'ai', 'io', 'co', 'org'].flatMap((ending) => [...new Set(names)].map((name) => `${name}.${ending}`)).slice(0, 12);
}

/** Acme's, and Harrow Instruments'. */
export const ownersOf = (name) => (/s$/i.test(name) ? `${name}'` : `${name}'s`);

/** The site a host belongs to: careers.acme.co.in is acme on co.in. */
function siteOf(host) {
  const parts = host.split('.');
  const two = parts.slice(-2).join('.');
  const ending = parts.length > 2 && /^(?:com?|net|org)\.[a-z]{2}$/.test(two) ? two : parts.at(-1);
  const label = parts.slice(0, -ending.split('.').length).at(-1) ?? '';
  return { label, ending, site: `${label}.${ending}` };
}

/** What kind of page a link is on, and the names in its address. */
export function boardOf(url) {
  const host = bareHost(url);
  const vendor = atsVendorOf(url);
  const contract = BY_CONTRACT.has(vendor) || /(?:^|\.)sapsf\.(?:com|eu)$/.test(host);
  const system = KNOWN_ATS_VENDORS.includes(vendor) || MORE_SYSTEMS.test(host);
  if (!system) return { key: siteOf(host).site, system: false, host, vendor: null, called: [siteOf(host).label] };
  const board = boardOfPosting(url) || url;
  const { hostname, pathname, searchParams } = new URL(board);
  const segments = pathname.split('/').filter((part) => part && !/^(?:jobs?|careers?|companies|en|[a-z]{2}[-_][a-z]{2}|j|p|o|hcmUI|CandidateExperience|sites|embed|job_board|job-board|hub|recruiting|postings?)$/i.test(part));
  const inHost = hostname.split('.').slice(0, -2).filter((part) => !/^(?:www|jobs?|careers?|boards?|job-boards|apply|app|ats|recruiting|eu|us|anz|hire|wd\d+|fa|em\d|us\d|secure\d*|career\d*|ocs|ejob)$/i.test(part));
  const company = new URL(url).searchParams.get('company') ?? searchParams.get('for');
  // A board named in the host says who owns it. Otherwise the first part of the path does.
  const workable = /^jobs\.workable\.com$/.test(hostname) && pathname.match(/-at-([a-z0-9-]+)$/)?.[1];
  const named = workable ? [workable] : (inHost.length && vendor !== 'workday' ? inHost : [...inHost, ...segments.slice(0, 1)]).concat(company ?? []);
  const slug = decodeURIComponent(named[0] ?? '');
  const key = contract || inHost.length ? hostname : `${hostname}/${segments[0] ?? ''}`.toLowerCase();
  return { key, system: true, contract, host: hostname, vendor, slug, called: named.map((name) => { try { return decodeURIComponent(name); } catch { return name; } }) };
}

/** How well an address says a company's name: whole, in part (its first word, its initials), or not at all. */
function says(called, company) {
  let best = null;
  for (const name of called) {
    const slug = squash(name.replace(/^careers?[-_]|[-_]careers?$|^(?:workat|joinus|lifeat|jobsat)[-_]?/gi, ''));
    if (!slug) continue;
    const bare = slug.replace(ADDED, '') || slug;
    for (const words of namesIn(company)) {
      const whole = forms(words);
      if (whole.includes(slug) || whole.includes(bare)) return 'whole';
      const initials = words.map((word) => word[0]).join('');
      if (slug === words[0] || slug.startsWith(initials.padEnd(3, '-')) || (words[0].length > 3 && slug.startsWith(words[0])) || (bare.length > 3 && words.join('').startsWith(bare))) best = 'part';
    }
  }
  return best;
}

/** Whether a text names the company: any word that is its own, or a short name such as F5 or P&G whole. */
export function isNamedIn(text, company) {
  const plain = ` ${asciiFold(text)} `;
  return namesIn(company).some((words) => plain.includes(` ${words.join(' ')} `) || words.some((word) => word.length > 3 && !SOFT.has(word) && !DESIGNATORS.has(word) && plain.includes(word)));
}

const ownersFile = (root) => path.join(root, 'data', 'board-owners.json');
/** What I found when I asked employers' own sites which board is theirs. Keyed by board and company. */
export const loadOwners = (root) => readJson(ownersFile(root)) ?? {};
/** Adds to what is known: another job may have asked in the meantime. */
export function saveOwners(more, root) {
  asOneStep(ownersFile(root), () => writeWhole(ownersFile(root), JSON.stringify({ ...loadOwners(root), ...more }, null, 1)));
}
export const ownerKey = (url, company) => `${boardOf(url).key} ${namesIn(company).map((words) => forms(words).at(-1) ?? words.join('')).join('/')}`;

/**
 * What portals.yml says. With a mistake in that file it says nothing here, so that every screen still opens with the jobs they have.
 * `search`: for a search, which stops then, with what they have to mend.
 */
export function searchSettings(root, { search = false } = {}) {
  const source = readText(path.join(root, 'portals.yml'));
  try {
    return asMeant(loadYaml(source));
  } catch (err) {
    if (search) throw new Error(howToMend(mistakeIn(err, source)));
    return {};
  }
}
const listIn = ({ tracked_companies: companies }) => (companies ?? []).filter((entry) => entry?.careers_url && entry.name);
const keyAndName = ({ careers_url: url, name }) => [boardOf(url).key, name];
let ours = {};
/** The boards of the employers Callback comes with. There are many, and every new list of jobs asks for them, so they are read out once for as long as that file stays the same. */
function ourBoards() {
  const list = readShared(EMPLOYERS);
  if (ours.list !== list) ours = { list, boards: list.flatMap(({ name, boards }) => boards.filter((board) => board.careers_url).map((board) => keyAndName({ ...board, name }))) };
  return ours.boards;
}
/** Boards somebody checked: the ones of the employers Callback comes with and, given a `root`, the ones this person follows. */
export function checkedBoards(root) {
  const boards = new Map();
  for (const [key, name] of [...ourBoards(), ...(root ? listIn(searchSettings(root)).map(keyAndName) : [])]) boards.set(key, [...(boards.get(key) ?? []), name]);
  return boards;
}

/**
 * Is this page the company's own? `yes` with how I know, or `no` with why not in words for the person.
 * @param {{ checked: Map<string, string[]>, owners: object, post?: () => string | null }} known  the post is only read when nothing else can tell
 */
export function whoseBoard(url, company, { checked, owners, post = () => null }) {
  const board = boardOf(url);
  if (!company || !board.key) return { own: false, why: null };
  const same = (name) => namesIn(name).some((a) => namesIn(company).some((b) => a[0] === b[0] || forms(a).some((form) => forms(b).includes(form))));
  if ((checked.get(board.key) ?? []).some(same)) return { own: true, by: 'list' };
  const found = owners[ownerKey(url, company)];
  if (found?.linked) return { own: true, by: 'site' };
  const fit = says(found?.account ? [found.account] : board.called, company);
  if (board.contract && (fit || isNamedIn(`${board.host} ${post() ?? ''}`, company))) return { own: true, by: 'contract' };
  if (board.system) {
    const called = found?.account ?? (board.slug || board.host);
    const firstWord = namesIn(company).some((words) => words[0].length > 3 && squash(board.slug) === words[0]);
    if ((fit === 'whole' || firstWord) && !FREE.has(board.vendor)) return { own: true, by: 'name' };
    return { own: false, fit, why: fit
      ? `The board is called "${called}", and I could not confirm on ${ownersOf(company)} own site that it is theirs`
      : `It says ${company}, but the board is called "${called}", and nothing I found links the two` };
  }
  const { label, ending, site } = siteOf(board.host);
  const names = namesIn(company);
  // acme.com, dhl.com for one of DHL's companies, thermofisher.com for Thermo Fisher Scientific. razorpayhq.com and getrazorpay.com have to be shown to be Razorpay's.
  if (ENDINGS.test(ending) && names.some((words) => forms(words).includes(squash(label)) || (label === words[0] && label.length > 2) || (words.length > 2 && label === words.slice(0, 2).join('')))) return { own: true, by: 'domain' };
  if (names.some((words) => forms(words).includes(squash(site)) || forms(words).includes(ending))) return { own: true, by: 'domain' }; // mate.academy, cast.ai, jobs.abbott
  return { own: false, fit, why: `It says ${company}, but it is on ${site}, and nothing I found shows that site is theirs` };
}
