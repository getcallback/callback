/**
 * Reads data/contacts.tsv, the people the person knows at employers. One per line; empty lines and lines
 * that start with `#` do not count:
 *
 *   {name}\t{company}\t{type}\t{title}\t{phone}\t{email}\t{linkedin}\t{tracker#|-}\t{notes}
 *
 * type is recruiter|hiring-manager|peer|interviewer|internal-referral|other: a peer is somebody they have
 * not met, an internal-referral somebody they have.
 */

import { unescapeFormulaCell } from './lib/tsv-formula-escape.mjs';

// Cells are split before the line is trimmed: with an empty name every column would move to the left.
export function parseContacts(content) {
  const contacts = [];
  for (const raw of String(content || '').split('\n')) {
    const line = raw.replace(/\r$/, '');
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const cells = line.split('\t').map(c => unescapeFormulaCell(c.trim()));
    if (cells.length < 4) continue;
    const [name, company, type, title = '', phone = '', email = '', linkedin = '', tracker = ''] = cells;
    // Notes come last, so a tab inside a note only adds cells, which are joined again.
    const notes = cells.slice(8).join(' ');
    if (!name || !company) continue;
    contacts.push({ name, company, type, title, phone, email, linkedin, tracker: tracker === '-' ? null : tracker || null, notes });
  }
  return { contacts };
}
