/**
 * contacts.mjs: reads data/contacts.tsv, the people the person knows at employers.
 *
 * One contact per line, no header row. Blank lines and lines that start with
 * `#` are skipped:
 *
 *   {name}\t{company}\t{type}\t{title}\t{phone}\t{email}\t{linkedin}\t{tracker#|-}\t{notes}
 *
 * A row counts when it has at least four cells, a name and a company. type is
 * recruiter|hiring-manager|peer|interviewer|internal-referral|other: a peer is
 * somebody they have not met, an internal-referral somebody they have.
 *
 * contact-lookup.mjs finds the contacts at one company, contact-extract.mjs
 * adds one.
 */

import { unescapeFormulaCell } from './lib/tsv-formula-escape.mjs';

// Cells are split BEFORE trimming the line (only the trailing \r is stripped):
// name is the required FIRST cell, so a leading tab (empty name) must surface
// as a missing name, not silently shift every column left.
export function parseContacts(content) {
  const contacts = [];
  for (const raw of String(content || '').split('\n')) {
    const line = raw.replace(/\r$/, '');
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const cells = line.split('\t').map(c => unescapeFormulaCell(c.trim()));
    if (cells.length < 4) continue;
    const [name, company, type, title = '', phone = '', email = '', linkedin = '', tracker = ''] = cells;
    // notes is the LAST column: a stray tab pasted inside a note must not
    // silently drop the tail cells — everything past the 9th cell folds back
    // into notes (tab -> single space).
    const notes = cells.slice(8).join(' ');
    if (!name || !company) continue;
    contacts.push({ name, company, type, title, phone, email, linkedin, tracker: tracker === '-' ? null : tracker || null, notes });
  }
  return { contacts };
}
