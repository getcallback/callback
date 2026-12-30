/** The companies they want to work at. In the morning I read about them, and Today says when somebody new took over there. */
import path from 'node:path';
import { getCallbackRoot } from '../engine/path-resolver.mjs';
import { companyNamed, emptyCompany, loadCompanies, loadNameBook } from './companies.mjs';
import { loadEmployers } from './employers.mjs';
import { avoider } from './jobs.mjs';
import { readText } from './kits.mjs';
import { currentEmployers, oneOf } from './network.mjs';
import { COMPANY_THEY_WANT } from './quality.mjs';
import { named } from './why-here.mjs';

/** Those they named themselves first, then those their notes rate high. Never one they avoid or work at, nor one that may be a client of their employer. */
export function wantedCompanies(jobs, root = getCallbackRoot()) {
  const [isNamed, all, worksAt] = [named(root), loadCompanies(jobs, root), oneOf(currentEmployers(root))];
  const avoids = avoider(readText(path.join(root, 'data', 'blacklist.md')), loadNameBook(root));
  // shortcut: a company they named that is on no list of mine is not found, because their words do not say what is a name. Ask for the names one by one when that is missed.
  const known = [...all, ...loadEmployers().filter(({ name }) => !companyNamed(all, name)).map(({ name }) => emptyCompany(name))];
  const asked = new Set(known.filter(({ name }) => isNamed({ company: name })));
  return known.filter((company) => (asked.has(company) || company.fit >= COMPANY_THEY_WANT) && !company.client && !avoids(company.name, company.url) && !worksAt(company.name))
    .sort((a, b) => asked.has(b) - asked.has(a));
}
