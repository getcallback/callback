/**
 * tests/contact-extract.test.mjs: a contact saved in data/contacts.tsv.
 *
 *   1. sanitizeCell strips tabs/newlines so a TSV row can never be corrupted
 *      by name/notes content.
 *   2. appendContact creates the file with its documented header comment,
 *      updates name+company matches, and sanitizes on the way in.
 */

import { readFileSync, writeFileSync, mkdtempSync, mkdirSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';

import { appendContact, sanitizeCell } from '../engine/contact-extract.mjs';
import { parseContacts } from '../engine/contacts.mjs';
import { escapeFormulaCell, unescapeFormulaCell } from '../engine/lib/tsv-formula-escape.mjs';
import { pass, fail } from './helpers.mjs';

console.log('\ncontact-extract.mjs — a contact is saved');

function check(name, cond, detail = '') {
  if (cond) pass(name);
  else fail(`${name}${detail ? ` — ${detail}` : ''}`);
}

function tmp(prefix) {
  return mkdtempSync(join(tmpdir(), prefix));
}

// ---------------------------------------------------------------------------
console.log('1. sanitizeCell');
{
  check('sanitizeCell strips tabs/newlines, trims', sanitizeCell('  Jane\tDoe\n ') === 'Jane Doe');
  check('sanitizeCell handles null/undefined', sanitizeCell(null) === '' && sanitizeCell(undefined) === '');
  check('sanitizeCell neutralizes spreadsheet formula prefixes', sanitizeCell('=1+1') === "'=1+1" && sanitizeCell('+cmd') === "'+cmd");
  check('sanitizeCell separately encodes a literal apostrophe before a formula character', sanitizeCell("'=1+1") === "''=1+1");
  check('sanitizeCell preserves arbitrary leading apostrophe runs', sanitizeCell("''=1+1") === "'''=1+1");
}

// ---------------------------------------------------------------------------
console.log('2. appendContact');
{
  const dir1 = tmp('contact-extract-append-');
  const contactsPath1 = join(dir1, 'data', 'contacts.tsv');
  const total1 = await appendContact({ name: 'Jane Doe', company: 'Acme', type: 'recruiter', email: 'jane@acme.com', tracker: '12', notes: 'test' }, contactsPath1);
  check('appendContact: returns 1 on first write', total1 === 1, `got ${total1}`);
  const content1 = readFileSync(contactsPath1, 'utf8');
  check('appendContact: creates header comment line', content1.startsWith('# name\tcompany\ttype\ttitle\tphone\temail\tlinkedin\ttracker\tnotes\n'), content1);
  check('appendContact: row has expected fields', content1.includes('Jane Doe\tAcme\trecruiter\t\t\tjane@acme.com\t\t12\ttest\n'), content1);

  const dir2 = tmp('contact-extract-append-');
  const contactsPath2 = join(dir2, 'data', 'contacts.tsv');
  mkdirSync(join(dir2, 'data'), { recursive: true });
  writeFileSync(contactsPath2, '# name\tcompany\ttype\ttitle\tphone\temail\tlinkedin\ttracker\tnotes\nExisting Person\tOldCo\tpeer\t\t\t\t\t-\t\n');
  const total2 = await appendContact({ name: 'Jane Doe', company: 'Acme', type: 'interviewer', email: '', tracker: '-', notes: '' }, contactsPath2);
  check('appendContact: returns 2 when one row already existed', total2 === 2, `got ${total2}`);
  const lines2 = readFileSync(contactsPath2, 'utf8').trim().split('\n');
  check('appendContact: unrelated row untouched, new row appended after it', lines2.length === 3 && lines2[1].startsWith('Existing Person') && lines2[2].startsWith('Jane Doe'), lines2.join(' | '));

  const totalAfterUpdate = await appendContact({ name: 'Jane Doe', company: 'Acme', type: 'recruiter', email: 'new@acme.com', tracker: '12', notes: 'updated' }, contactsPath2);
  const updatedLines = readFileSync(contactsPath2, 'utf8').trim().split('\n');
  check('appendContact: same name+company updates instead of duplicating', totalAfterUpdate === 2 && updatedLines.length === 3, updatedLines.join(' | '));
  check('appendContact: update replaces supplied fields in place', updatedLines[2].includes('\trecruiter\t\t\tnew@acme.com\t\t12\tupdated'), updatedLines[2]);

  const dir3 = tmp('contact-extract-append-');
  const contactsPath3 = join(dir3, 'data', 'contacts.tsv');
  await appendContact({ name: 'Jane\tDoe', company: 'Acme', type: 'recruiter', email: '', tracker: '-', notes: 'line1\nline2' }, contactsPath3);
  const lines3 = readFileSync(contactsPath3, 'utf8').trim().split('\n');
  check('appendContact: tab/newline-bearing fields sanitized to 9 clean cells', lines3.length === 2 && lines3[1].split('\t').length === 9, lines3[1]);

  let missingNameError = '';
  try {
    await appendContact({ name: '', company: 'Acme', type: 'recruiter', email: 'only@acme.com' }, join(tmp('contact-extract-name-'), 'data', 'contacts.tsv'));
  } catch (error) {
    missingNameError = error.message;
  }
  check('appendContact: refuses an empty name before forming the identity key', missingNameError === 'Contact name is required', missingNameError);

  const formulaPath = join(tmp('contact-extract-formula-'), 'data', 'contacts.tsv');
  await appendContact({ name: '=Formula Name', company: '@Acme', type: 'recruiter', email: 'safe@example.com', tracker: '12' }, formulaPath);
  await appendContact({ name: '=Formula Name', company: '@Acme', type: 'interviewer', email: 'updated@example.com', tracker: '12' }, formulaPath);
  const formulaContent = readFileSync(formulaPath, 'utf8');
  const parsedFormula = parseContacts(formulaContent);
  check('appendContact: formula-leading cells are escaped on disk', formulaContent.includes("'=Formula Name\t'@Acme\t"), formulaContent);
  check('appendContact: escaped and raw identity forms update one row', parsedFormula.contacts.length === 1, formulaContent);
  check('contacts reader restores formula-leading values', parsedFormula.contacts[0]?.name === '=Formula Name' && parsedFormula.contacts[0]?.company === '@Acme', JSON.stringify(parsedFormula.contacts[0]));

  const literalPath = join(tmp('contact-extract-literal-apostrophe-'), 'data', 'contacts.tsv');
  await appendContact({ name: "'=Literal Name", company: "'@Literal Co", type: 'recruiter', email: 'literal@example.com', tracker: '12' }, literalPath);
  const literalContent = readFileSync(literalPath, 'utf8');
  const parsedLiteral = parseContacts(literalContent);
  check('appendContact: literal apostrophes use a distinct on-disk encoding', literalContent.includes("''=Literal Name\t''@Literal Co\t"), literalContent);
  check('contacts reader preserves literal apostrophes before formula characters', parsedLiteral.contacts[0]?.name === "'=Literal Name" && parsedLiteral.contacts[0]?.company === "'@Literal Co", JSON.stringify(parsedLiteral.contacts[0]));
  check('formula and literal-apostrophe values remain distinct identities', parsedLiteral.contacts[0]?.name !== parsedFormula.contacts[0]?.name);

  for (const value of ['=Alex', "'=Alex", "''=Alex", "'''=Alex"]) {
    check(`formula-cell codec round-trips ${JSON.stringify(value)}`, unescapeFormulaCell(escapeFormulaCell(value)) === value);
  }

  const retainedPath = join(tmp('contact-extract-retained-'), 'data', 'contacts.tsv');
  await appendContact({ name: 'Retained Person', company: 'Acme', type: 'recruiter', title: '=Lead', phone: '+49 123', email: 'first@example.com', tracker: '12' }, retainedPath);
  await appendContact({ name: 'Retained Person', company: 'Acme', type: 'interviewer', email: 'second@example.com', tracker: '12' }, retainedPath);
  const retainedContent = readFileSync(retainedPath, 'utf8');
  const parsedRetained = parseContacts(retainedContent);
  check('appendContact: retained optional fields are encoded exactly once', retainedContent.includes("\t'=Lead\t'+49 123\tsecond@example.com\t"), retainedContent);
  check('appendContact: retained optional fields decode to their original values', parsedRetained.contacts[0]?.title === '=Lead' && parsedRetained.contacts[0]?.phone === '+49 123', JSON.stringify(parsedRetained.contacts[0]));

  const sharedPath = join(tmp('contact-extract-shared-'), 'data', 'contacts.tsv');
  await Promise.all(['Jane Doe', 'John Roe'].map((name) => appendContact({ name, company: 'Acme' }, sharedPath)));
  check('appendContact: two saves at the same time keep both contacts', parseContacts(readFileSync(sharedPath, 'utf8')).contacts.map((c) => c.name).sort().join() === 'Jane Doe,John Roe');
}
