// tests/linkedin-join.test.mjs — which company names are the same employer, and how the export is read.
//
// Three properties carry the whole feature, and each one has a way of failing
// that looks like success:
//
//   1. Company matching must fold names WITHOUT collapsing distinct companies.
//      A naive NFKD fold silently drops non-decomposing Latin, so "Ørsted"
//      never matches "Orsted" and the user simply never learns they had a
//      contact. Delegating to engine/lib/ascii-fold.mjs fixes the whole class.
//   2. `strong` requires distinctive token sets to be EQUAL, not nested.
//      Containment reads like a match while naming a different company
//      ("Epic" is in "Epic Games", but Epic Systems is an EHR vendor).
//   3. Substring matching must never appear. One bad match erodes
//      trust faster than several misses.
//
// Run:  node --test tests/linkedin-join.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { companyTokens, matchCompany, parseCsv, findHeaderRow, parseConnectedOn, parseConnections } from '../engine/linkedin-join.mjs';

const tier = (a, b) => matchCompany(companyTokens(a), companyTokens(b));

test('folds decomposing and non-decomposing Latin alike', () => {
  // Decomposing: NFKD exposes a combining mark that can be stripped.
  assert.equal(tier('Société Générale', 'Societe Generale'), 'exact');
  assert.equal(tier('Telefónica', 'Telefonica'), 'exact');
  // Non-decomposing: the stroke IS the glyph, so only a mapping table works.
  assert.equal(tier('Ørsted', 'Orsted'), 'exact');
  assert.equal(tier('Işık Holding', 'Isik Holding'), 'exact');
  assert.equal(tier('Straße GmbH', 'Strasse GmbH'), 'exact');
  assert.equal(tier('Æther Labs', 'Aether Labs'), 'exact');
  assert.equal(tier('Łukasiewicz', 'Lukasiewicz'), 'exact');
});

test('non-Latin names survive the ASCII fold', () => {
  // asciiFold returns '' for CJK/Cyrillic, which is right for a hostname
  // target and wrong here: both sides of this join are free text.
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
  // The split on punctuation leaves single letters, which were distinctive, so
  // the dotted spelling demoted an exact employer to a weak (hidden) match.
  assert.equal(tier('Acme', 'Acme L.L.C.'), 'strong');
  assert.equal(tier('Telefonica', 'Telefonica S.A.'), 'strong');
  assert.equal(tier('Siemens', 'Siemens A.G.'), 'strong');
  assert.equal(tier('Booking.com', 'Booking.com B.V.'), 'strong');
  assert.equal(tier('Novo Nordisk', 'Novo Nordisk A/S'), 'strong');
  assert.equal(tier('Robert Bosch', 'Robert Bosch G.m.b.H.'), 'strong');
  assert.equal(tier('Fictional Foods', 'Fictional Foods S.p.A.'), 'strong');
  assert.deepEqual(companyTokens('Acme L.L.C.').distinctive, ['acme']);
  // The key is unchanged: it was already separator-free.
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
  // Space-joining the key would read as safer and would lose all five of
  // these, which are one employer typed two ways. The collision it prevents
  // ("A B" vs "AB") still has to get past a human reading both raw names.
  assert.equal(tier('GoDaddy', 'Go Daddy'), 'exact');
  assert.equal(tier('PayPal', 'Pay Pal'), 'exact');
  assert.equal(tier('Salesforce', 'Sales Force'), 'exact');
  assert.equal(tier('Red Hat', 'RedHat'), 'exact');
  assert.equal(tier('ServiceNow', 'Service Now'), 'exact');
});

test('impossible calendar dates are reported unparsed, not turned into real-looking ISO', () => {
  // The regex shape matches; the calendar does not. 2026 is not a leap year.
  assert.equal(parseConnectedOn('31 Feb 2026').iso, null);
  assert.equal(parseConnectedOn('29 Feb 2026').iso, null);
  assert.equal(parseConnectedOn('2026-02-31').iso, null);
  // Genuine dates, including a real leap day, still parse.
  assert.equal(parseConnectedOn('29 Feb 2024').iso, '2024-02-29');
  assert.equal(parseConnectedOn('03 Aug 2026').iso, '2026-08-03');
  assert.equal(parseConnectedOn('2026-08-03').iso, '2026-08-03');
});
