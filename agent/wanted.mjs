/** The companies they want to work at. In the morning I read about them, and Today says when somebody new took over there. */
import path from 'node:path';
import { getCallbackRoot } from '../engine/path-resolver.mjs';
import { searchSettings } from './boards.mjs';
import { companyNamed, emptyCompany, loadCompanies, loadNameBook } from './companies.mjs';
import { addEmployers, loadEmployers, loadUnchecked } from './employers.mjs';
import { avoider } from './jobs.mjs';
import { readText } from './kits.mjs';
import { currentEmployers, oneOf } from './network.mjs';
import { COMPANY_THEY_WANT } from './quality.mjs';
import { named } from './why-here.mjs';
import { lookingFor } from './wishes.mjs';

/** Is it an employer they named, by any of its names? */
const isTheirs = (root) => { const isNamed = named(root); return ({ name, also = [] }) => [name, ...also].some((company) => isNamed({ company })); };
/** Put the employers they named on the list I check. The best hundred I began with need not hold the one they dream of. */
export const followWanted = async (root = getCallbackRoot()) => (await addEmployers({ ...lookingFor(searchSettings(root), root), only: isTheirs(root), named: true }, { root })).added;
/** The employers they named that I do not check, each with the reason and its own careers page. */
export const uncheckedWanted = (root = getCallbackRoot()) => loadUnchecked().filter(isTheirs(root));

/** Those they named themselves first, then those their notes rate high. Never one they avoid or work at, nor one that may be a client of their employer. */
export function wantedCompanies(jobs, root = getCallbackRoot()) {
  const [isNamed, all, worksAt] = [named(root), loadCompanies(jobs, root), oneOf(currentEmployers(root))];
  const avoids = avoider(readText(path.join(root, 'data', 'blacklist.md')), loadNameBook(root));
  // shortcut: a company they named that is on no list of mine is not found, because their words do not say what is a name. Ask for the names one by one when that is missed.
  const known = [...all, ...[...loadEmployers(), ...loadUnchecked()].filter(({ name }) => !companyNamed(all, name)).map(({ name }) => emptyCompany(name))];
  const asked = new Set(known.filter(({ name }) => isNamed({ company: name })));
  return known.filter((company) => (asked.has(company) || company.fit >= COMPANY_THEY_WANT) && !company.client && !avoids(company.name, company.url) && !worksAt(company.name))
    .sort((a, b) => asked.has(b) - asked.has(a));
}
