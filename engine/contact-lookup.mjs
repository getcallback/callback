/**
 * contact-lookup.mjs — Saved-Contact Company Lookup for Callback
 *
 * Answers one question: does the person already know somebody at this company,
 * in data/contacts.tsv? Then that person comes first, before anybody new.
 *
 * MATCHING. Exact key or corporate form, never fuzzy. A contact matches when
 * its company has the same normalizeCompany() key as the query, or when
 * companiesMatchIgnoringCorporateForm() accepts the pair ("Acme Inc." for
 * "Acme"). Both come from tracker-utils.mjs and are the rule set-status.mjs
 * and outcome.mjs use to find a company's tracker row, so this script does
 * not grow a second, drifting definition of "same company" (see AGENTS.md's
 * Data Contract on reusing shared helpers instead of inventing new ones).
 * The corporate-form tier matters here because the contact's company cell
 * and the new application's company are often written at different times,
 * one with the legal suffix and one without. That rule only accepts a pair
 * when the shorter name is a token prefix of the longer one and every extra
 * token is a corporate form, so "Acme Robotics" still never matches "Acme".
 * The two tiers are OR-ed in one pass rather than tried in turn: a lookup
 * lists every saved contact at the employer, and an exact-first fallback
 * would hide the "Acme Inc." contacts as soon as one "Acme" contact existed.
 * This is NOT linkedin-join.mjs's fuzzy token matching: that one joins against
 * free-text LinkedIn export data, which genuinely needs tolerance for
 * "Siemens" vs "Siemens Digital Industries Software"; this one joins against
 * a phonebook the candidate's own prior session wrote, where a fuzzy match
 * would risk surfacing a contact at an unrelated, similarly-named company as
 * a false "warm lead".
 */

import { normalizeCompany, companiesMatchIgnoringCorporateForm } from './tracker-utils.mjs';

/**
 * Find saved contacts at the same company.
 *
 * @param {Array} contacts - Parsed contacts (parseContacts().contacts).
 * @param {string} company - Target company name (e.g. the new application's).
 * @returns {Array} Matching contacts, most-recently-listed first, so a later
 *   update-in-place row (e.g. a promotion) outranks an older line for the
 *   same person — contacts.tsv is itself an update-in-place store.
 */
export function findContactsByCompany(contacts, company) {
  const key = normalizeCompany(company);
  if (!key) return [];
  return contacts
    .filter((c) => normalizeCompany(c.company) === key
      || companiesMatchIgnoringCorporateForm(c.company, company))
    .reverse();
}
