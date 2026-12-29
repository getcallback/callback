// Which company names are one employer: fold names without merging distinct ones, `strong` needs equal token
// sets (not nested), and never match substrings.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { companyTokens, matchCompany, parseCsv, findHeaderRow, parseConnectedOn, parseConnections } from '../engine/linkedin-join.mjs';

const tier = (a, b) => matchCompany(companyTokens(a), companyTokens(b));

test('folds decomposing and non-decomposing Latin alike', () => {
  assert.equal(tier('Société Générale', 'Societe Generale'), 'exact');
  assert.equal(tier('Telefónica', 'Telefonica'), 'exact');
  assert.equal(tier('Ørsted', 'Orsted'), 'exact');
  assert.equal(tier('Işık Holding', 'Isik Holding'), 'exact');
  assert.equal(tier('Straße GmbH', 'Strasse GmbH'), 'exact');
  assert.equal(tier('Æther Labs', 'Aether Labs'), 'exact');
  assert.equal(tier('Łukasiewicz', 'Lukasiewicz'), 'exact');
});

test('non-Latin names survive the ASCII fold', () => {
  // asciiFold returns '' for CJK, which is wrong here: both sides are free text.
  assert.ok(companyTokens('株式会社テスト').key.length > 0);
  assert.ok(companyTokens('Яндекс').key.length > 0);
  assert.equal(tier('株式会社テスト', '株式会社テスト'), 'exact');
});

test('generic filler may differ, distinctive tokens may not', () => {
  assert.equal(tier('Siemens', 'Siemens Digital Industries Software'), 'strong');
  assert.equal(tier('Akamai', 'Akamai Technologies'), 'strong');
  assert.equal(tier('EXL', 'EXL Service Holdings, Inc.'), 'strong');
  assert.equal(tier('New York Times', 'The New York Times'), 'strong');
});

test('a dotted legal form is the same filler as the plain one', () => {
  // The single letters of "L.L.C." must not count as distinctive.
  assert.equal(tier('Acme', 'Acme L.L.C.'), 'strong');
  assert.equal(tier('Acme', 'Acme Private Limited'), 'strong', 'as "Pvt. Ltd." is written in India');
  assert.equal(tier('Acme', 'Acme Private Bank'), 'weak', '"private" alone is a word of the name');
  assert.equal(tier('Telefonica', 'Telefonica S.A.'), 'strong');
  assert.equal(tier('Siemens', 'Siemens A.G.'), 'strong');
  assert.equal(tier('Booking.com', 'Booking.com B.V.'), 'strong');
  assert.equal(tier('Novo Nordisk', 'Novo Nordisk A/S'), 'strong');
  assert.equal(tier('Robert Bosch', 'Robert Bosch G.m.b.H.'), 'strong');
  assert.equal(tier('Fictional Foods', 'Fictional Foods S.p.A.'), 'strong');
  assert.deepEqual(companyTokens('Acme L.L.C.').distinctive, ['acme']);
  assert.equal(companyTokens('Acme L.L.C.').key, 'acmellc');
});

test('a run of initials that spells no legal form stays as it was', () => {
  assert.deepEqual(companyTokens('A.P. Moller - Maersk').distinctive, ['p', 'moller', 'maersk']);
  assert.equal(tier('Acme X Y', 'Acme'), 'weak');
});

test('nesting is not identity', () => {
  assert.equal(tier('Epic Systems', 'Epic Games'), 'weak');
  assert.equal(tier('Optimal Blue', 'Blue Cloud Ventures'), 'weak');
  assert.equal(tier('GE', 'GE Inc'), 'weak', 'sub-3-char overlap is coincidence as often as signal');
});

test('never matches on a shared generic word or a substring ', () => {
  assert.equal(tier('Monogram Health', 'Advocate Health'), null);
  assert.equal(tier('Loop', 'Loopio'), null);
  assert.equal(tier('Datavant', 'Snyk'), null);
});

test('an all-generic company name is inert rather than matching everything', () => {
  assert.equal(tier('Stealth Startup', 'Acme Startup'), null);
});

test('parses the export past its free-text preamble', () => {
  const csv = [
    'Notes:', '"preamble that has moved before"', '',
    'First Name,Last Name,URL,Email Address,Company,Position,Connected On',
    'Jane,Doe,https://linkedin.com/in/janedoe,,Datavant,"Director, Platform",03 Aug 2026',
    'No,Employer,https://x,,,Consultant,01 Jan 2020',
  ].join('\n');
  const { connections, quality } = parseConnections(csv);
  assert.equal(connections.length, 1);
  assert.equal(connections[0].name, 'Jane Doe');
  assert.equal(connections[0].title, 'Director, Platform', 'quoted comma must survive');
  assert.equal(connections[0].connectedOn, '2026-08-03');
  assert.equal(quality.noCompany, 1, 'an employerless row is counted, not dropped silently');
});

test('reads an export that a spreadsheet saved with semicolons, and one with German names', () => {
  const [first] = parseConnections('Hinweise:\n\nVorname;Nachname;URL;E-Mail-Adresse;Unternehmen;Position;Verbunden am\nJörg;Falk;https://linkedin.com/in/joerg;joerg@example.com;Datavant;"Leiter; Plattform";03 Mär 2026\n').connections;
  assert.deepEqual([first.name, first.company, first.title, first.connectedOn], ['Jörg Falk', 'Datavant', 'Leiter; Plattform', '2026-03-03']);
  assert.equal(parseConnections('First Name;Last Name;URL;Email Address;Company;Position;Connected On\nJane;Doe;;;Datavant;Lead;03.08.2026\n').connections[0].connectedOn, '2026-08-03');
  assert.equal(parseConnectedOn('03/08/2026').iso, null, 'nobody can tell the day from the month');
});

test('header is found by content, so a longer preamble cannot shift the columns', () => {
  assert.equal(findHeaderRow(parseCsv('x\ny\nz\nw\nFirst Name,Company\nA,B\n')), 4);
});

test('CSV parser handles quotes, escapes and embedded newlines', () => {
  const rows = parseCsv('a,"b,c",d\n"line\nbreak","say ""hi""",z\n');
  assert.equal(rows[0][1], 'b,c');
  assert.equal(rows[1][0], 'line\nbreak');
  assert.equal(rows[1][1], 'say "hi"');
});

test('parses both date shapes LinkedIn has shipped', () => {
  assert.equal(parseConnectedOn('03 Aug 2026').iso, '2026-08-03');
  assert.equal(parseConnectedOn('2026-08-03').iso, '2026-08-03');
  assert.equal(parseConnectedOn('').iso, null);
  assert.equal(parseConnectedOn('sometime').iso, null);
});

test('the folded key concatenates, because LinkedIn spacing varies more than wording', () => {
  // Space joining the key would lose these: one employer typed two ways.
  assert.equal(tier('GoDaddy', 'Go Daddy'), 'exact');
  assert.equal(tier('PayPal', 'Pay Pal'), 'exact');
  assert.equal(tier('Salesforce', 'Sales Force'), 'exact');
  assert.equal(tier('Red Hat', 'RedHat'), 'exact');
  assert.equal(tier('ServiceNow', 'Service Now'), 'exact');
});

test('impossible calendar dates are reported unparsed, not turned into real-looking ISO', () => {
  assert.equal(parseConnectedOn('31 Feb 2026').iso, null);
  assert.equal(parseConnectedOn('29 Feb 2026').iso, null);
  assert.equal(parseConnectedOn('2026-02-31').iso, null);
  assert.equal(parseConnectedOn('29 Feb 2024').iso, '2024-02-29');
  assert.equal(parseConnectedOn('03 Aug 2026').iso, '2026-08-03');
  assert.equal(parseConnectedOn('2026-08-03').iso, '2026-08-03');
});
