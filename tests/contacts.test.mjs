/**
 * tests/contacts.test.mjs: reading data/contacts.tsv: well-formed and malformed
 * rows, comments, and `-` for a contact with no application.
 */

import { parseContacts } from '../engine/contacts.mjs';
import { pass, fail } from './helpers.mjs';

console.log('\ncontacts.mjs — reading the contacts file');

function eq(label, actual, expected) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a === e) pass(label);
  else fail(`${label} — expected ${e}, got ${a}`);
}

const row = (cells) => cells.join('\t');

// ============================================================================
// 1. parseContacts — input validation
// ============================================================================
console.log('\n--- 1. parseContacts input validation ---');

eq('null input -> no contacts', parseContacts(null).contacts, []);
eq('undefined input -> no contacts', parseContacts(undefined).contacts, []);
eq('empty string -> no contacts', parseContacts('').contacts, []);
eq('whitespace-only -> no contacts', parseContacts('   \n  \n').contacts, []);
eq('comment-only store -> no contacts', parseContacts('# name\tcompany\ttype\ttitle\tphone\temail\tlinkedin\ttracker\tnotes').contacts, []);

// ============================================================================
// 2. parseContacts — well-formed rows
// ============================================================================
console.log('\n--- 2. well-formed rows ---');

const full = parseContacts(row(['Jane Doe', 'Acme', 'recruiter', 'Talent Partner', '+49 151 1234567', 'jane@acme.io', 'https://linkedin.com/in/janedoe', '012', 'met at screen'])).contacts;
eq('parses 1 full row', full.length, 1);
eq('name mapped', full[0].name, 'Jane Doe');
eq('company mapped', full[0].company, 'Acme');
eq('type mapped', full[0].type, 'recruiter');
eq('title mapped', full[0].title, 'Talent Partner');
eq('phone mapped', full[0].phone, '+49 151 1234567');
eq('email mapped', full[0].email, 'jane@acme.io');
eq('linkedin mapped', full[0].linkedin, 'https://linkedin.com/in/janedoe');
eq('tracker mapped', full[0].tracker, '012');
eq('notes mapped', full[0].notes, 'met at screen');

const minimal = parseContacts(row(['山田 太郎', 'Globex', 'hiring-manager', ''])).contacts;
eq('minimal 4-cell row parses', minimal.length, 1);
eq('missing optional cells default empty', [minimal[0].phone, minimal[0].email, minimal[0].linkedin, minimal[0].notes], ['', '', '', '']);
eq('absent tracker cell -> null', minimal[0].tracker, null);

const dash = parseContacts(row(['Jörg Müller', 'Initech', 'peer', '', '', 'joerg@initech.de', '', '-', 'pre-application contact'])).contacts;
eq('`-` tracker ref -> null (contact precedes application)', dash[0].tracker, null);

const multi = parseContacts([
  '# columns comment',
  row(['A One', 'Acme', 'recruiter', '']),
  '',
  row(['B Two', 'Globex', 'peer', '']),
].join('\n'));
eq('comments and blank lines skipped, 2 contacts parsed', multi.contacts.length, 2);
eq('CRLF store parses identically', parseContacts(row(['A One', 'Acme', 'recruiter', '']) + '\r\n' + row(['B Two', 'Globex', 'peer', '']) + '\r\n').contacts.length, 2);

// ============================================================================
// 3. parseContacts — malformed rows are left out, the rest stays
// ============================================================================
console.log('\n--- 3. malformed rows ---');

const bad = parseContacts([
  row(['Good Row', 'Acme', 'recruiter', '']),
  row(['Too', 'Few']),
  row(['', 'NoName GmbH', 'other', '']),
  row(['No Company', '', 'other', '']),
  row(['Typo Type', 'Hooli', 'recruter', '']),
].join('\n'));
eq('valid rows kept alongside malformed ones, an unknown type too', bad.contacts.map(c => c.name), ['Good Row', 'Typo Type']);
eq('empty type is allowed', parseContacts(row(['A One', 'Acme', '', ''])).contacts.length, 1);

// A stray tab inside the notes column must not silently drop the tail cells —
// notes is the LAST column, so cells past the 9th fold back in (tab -> space).
const tabbed = parseContacts(row(['Tab Note', 'Hooli', 'other', '', '', '', '', '-', 'part one', 'part two']));
eq('tab inside notes: contact still parses', tabbed.contacts.length, 1);
eq('tab inside notes folds back into the notes cell', tabbed.contacts[0].notes, 'part one part two');

const dupPair = parseContacts([
  row(['Jane Doe', 'Acme', 'recruiter', '', '', '', '', '012', 'first line']),
  row(['Jane Doe', 'Acme', 'recruiter', '', '', '', '', '012', 'updated line']),
].join('\n'));
eq('duplicate pair: both rows kept', dupPair.contacts.length, 2);
