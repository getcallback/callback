/**
 * contact-extract.mjs: saves a person in data/contacts.tsv. contacts.mjs says
 * what is in that file.
 */

import fs from 'node:fs';
import path from 'node:path';
import { writeFileAtomic } from './tracker-utils.mjs';
import { withPipelineLock } from './pipeline-lock.mjs';
import { escapeFormulaCell, unescapeFormulaCell } from './lib/tsv-formula-escape.mjs';

/** One TSV cell must never contain a tab or newline — either would shift or
 * split the row. Exported for direct unit testing. */
export function sanitizeCell(value) {
  const cell = String(value ?? '').replace(/[\t\r\n]+/g, ' ').trim();
  return escapeFormulaCell(cell);
}

/** The row this person has at this company, or -1. The most recent row wins. */
function contactRowIndex(lines, contact) {
  const part = (cell) => unescapeFormulaCell(cell).normalize('NFC').replace(/\s+/g, ' ').toLowerCase();
  const key = (name, company) => `${part(name)}\0${part(company)}`;
  const wanted = key(sanitizeCell(contact.name), sanitizeCell(contact.company));
  return lines.findLastIndex((line) => {
    if (!line.trim() || line.trimStart().startsWith('#')) return false;
    const [name, company] = line.split('\t');
    return key(name, company) === wanted;
  });
}

/**
 * Create or update one contact row in data/contacts.tsv. Existing contacts are
 * matched by case-insensitive name + company. Empty incoming optional fields preserve saved details.
 *
 * Exported for direct unit testing. Returns the file's total data-row count
 * after the write.
 */
export async function appendContact(contact, contactsPath) {
  if (!sanitizeCell(contact.name)) throw new Error('Contact name is required');
  return withPipelineLock(contactsPath, () => {
    const header = '# name\tcompany\ttype\ttitle\tphone\temail\tlinkedin\ttracker\tnotes';
    let lines = [header];
    if (fs.existsSync(contactsPath)) {
      lines = fs.readFileSync(contactsPath, 'utf-8').split(/\r?\n/);
      if (lines.at(-1) === '') lines.pop();
      if (!lines.length) lines = [header];
    } else {
      fs.mkdirSync(path.dirname(contactsPath), { recursive: true });
    }

    const existingIndex = contactRowIndex(lines, contact);
    const previous = existingIndex >= 0
      ? lines[existingIndex].split('\t').map(unescapeFormulaCell)
      : [];
    const savedNotes = previous.slice(8).join(' ');
    const values = [
      contact.name, contact.company, contact.type || previous[2] || '',
      contact.title || previous[3] || '', contact.phone || previous[4] || '',
      contact.email || previous[5] || '', contact.linkedin || previous[6] || '',
      contact.tracker || previous[7] || '-', contact.notes || savedNotes,
    ].map(sanitizeCell);
    const row = values.join('\t');
    if (existingIndex >= 0) lines[existingIndex] = row;
    else lines.push(row);

    writeFileAtomic(contactsPath, `${lines.join('\n')}\n`);
    return lines.filter((line) => line.trim() && !line.trim().startsWith('#')).length;
  });
}
