/**
 * Whether the person already knows somebody at this company, in data/contacts.tsv.
 *
 * Same name or same name with a legal form ("Acme Inc."), never a loose match: that would show a stranger at a company
 * with a similar name as somebody the person knows. Both count at once, or one "Acme" contact would hide those at "Acme Inc.".
 */

import { normalizeCompany, companiesMatchIgnoringCorporateForm } from './tracker-utils.mjs';

/**
 * @param {Array} contacts - From parseContacts().
 * @param {string} company
 * @returns {Array} The last line first, because it is the newest.
 */
export function findContactsByCompany(contacts, company) {
  const key = normalizeCompany(company);
  if (!key) return [];
  return contacts
    .filter((c) => normalizeCompany(c.company) === key
      || companiesMatchIgnoringCorporateForm(c.company, company))
    .reverse();
}
