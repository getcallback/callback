/** The companies they want to work at. In the morning I read about them, and Today says when somebody new took over there. */
import path from 'node:path';
import { getCallbackRoot } from '../engine/path-resolver.mjs';
import { searchSettings } from './boards.mjs';
import { companyNamed, emptyCompany, loadCompanies, loadNameBook, sameCompany } from './companies.mjs';
import { addEmployers, loadEmployers, loadUnchecked } from './employers.mjs';
import { avoider } from './jobs.mjs';
import { readText } from './kits.mjs';
import { currentEmployers, oneOf } from './network.mjs';
import { COMPANY_THEY_WANT } from './quality.mjs';
import { dreamsOf, named } from './why-here.mjs';
import { lookingFor } from './wishes.mjs';

/** Is it an employer they named, by any of its names? */
const isTheirs = (root) => { const isNamed = named(root); return ({ name, also = [] }) => [name, ...also].some((company) => isNamed({ company })); };
/** Put the employers they named on the list I check. The best hundred I began with need not hold the one they dream of. */
export const followWanted = async (root = getCallbackRoot()) => (await addEmployers({ ...lookingFor(searchSettings(root), root), only: isTheirs(root), named: true }, { root })).added;
/** The employers they named that I do not check, each with the reason and its own careers page. */
export const uncheckedWanted = (root = getCallbackRoot()) => loadUnchecked().filter(isTheirs(root));

/** What people answer that is no company: a no, or a kind of company. */
const NO_NAME = /^(?:.|.* (?:start-?ups?|companies)|no|none|nope|not|nil|na|idk|dunno|later|skip|open|any|all|some|something|anything|nothing|yes|maybe|start-?ups?|products?|companies|ai|ml|saas|b2[bc]|(?:fin|ed|health|med|bio|agri|deep|big|climate)[- ]?tech|health(?:care)?|medicine|robot(?:ic)?s?|gam(?:es|ing)|climate|energy|space|crypto|web3|blockchain|bank(?:s|ing)?|finance|education|travel|food|security|cyber ?security|cloud|data|infra(?:structure)?|dev(?:eloper)? ?tools?|open source|[fm]aa?ng|e-?commerce|retail|media|music|semiconductors?|hardware|government|research|mobility|logistics|sports?|automotive|consulting)$/i;
/** Each word begins as a name does: "Fernbank", "Bank of Pune", and not "fast growing startups". */
const A_NAME = /^[\p{Lu}\p{N}][^\s"]*(?: (?:of|the|de|[\p{Lu}\p{N}][^\s"]*)){0,3}$/u;
/** The employers they dream of that are on no list of mine. shortcut: a name in small letters could be any word, so only one I know is taken from it. */
export function strangers(root = getCallbackRoot()) {
  const [avoids, worksAt, mine] = [avoider(readText(path.join(root, 'data', 'blacklist.md')), loadNameBook(root)), oneOf(currentEmployers(root)), [...loadEmployers(), ...loadUnchecked()].flatMap(({ name, also = [] }) => [name, ...also])];
  return [...new Set(dreamsOf(root))].filter((name) => A_NAME.test(name) && !NO_NAME.test(name) && !avoids(name) && !worksAt(name) && !mine.some((known) => sameCompany(known, name)));
}

/** Those they named themselves first, then those their notes rate high. Never one they avoid or work at, nor one that may be a client of their employer. */
export function wantedCompanies(jobs, root = getCallbackRoot()) {
  const [isNamed, all, worksAt] = [named(root), loadCompanies(jobs, root), oneOf(currentEmployers(root))];
  const avoids = avoider(readText(path.join(root, 'data', 'blacklist.md')), loadNameBook(root));
  const known = [...all, ...[...loadEmployers(), ...loadUnchecked()].filter(({ name }) => !companyNamed(all, name)).map(({ name }) => emptyCompany(name))];
  const asked = new Set(known.filter(({ name }) => isNamed({ company: name })));
  return known.filter((company) => (asked.has(company) || company.fit >= COMPANY_THEY_WANT) && !company.client && !avoids(company.name, company.url) && !worksAt(company.name))
    .sort((a, b) => asked.has(b) - asked.has(a));
}
