// Which "applied <date>" in the Notes of a tracker row is that row's own, and which cites a sibling row.
// Losing a real date costs more than missing a citation, so the kept cases matter as much as the dropped ones.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseAppliedDate, resolveAppliedDate } from '../engine/followup-cadence.mjs';

// Dates of another row. null means the note does not give the date of this row.
const FOREIGN = [
  ['Same posting as #140 (applied 2026-07-20). Not yet submitted.', 'bare #id citation'],
  ['Sibling #1311 - applied 2026-08-06.', 'bare #id in the req-label shape'],
  ['#154 is already live; applied 2026-08-04. Not submitted here yet.', 'undated citation, one separator'],
  ['#154 is already live;applied 2026-08-04.', 'undated citation, unspaced separator'],
  ['#154 Sr PM (applied 2026-08-04)', 'citation dated, nothing after it'],

  // The pointer written in words.
  ['row 51 (other Staff req, applied 2026-09-20)', 'word pointer before the date'],
  ['tracker row 51 (applied 2026-09-20)', '"tracker row"'],
  ['entry 51 (applied 2026-09-20)', '"entry"'],
  ['row #51 (applied 2026-09-20)', '"row #51" (the hash branch already caught this one)'],

  // The pointer can follow its date, further than any lookback reaches.
  ['applied 2026-09-20 to their other Staff req (row 51, 4.6/5)', 'pointer after the date'],
  ['Applied 2026-09-20 (via Greenhouse) to their other Staff req (row 51)', 'pointer in a LATER bracket group'],
  // Brackets are matched by depth.
  ['Applied 2026-09-20 elsewhere (via Ashby (US), row 51)', 'pointer after a NESTED bracket group'],

  ['Applied to their other req (row 51) on 2026-09-20', 'pointer between "applied" and its date'],

  // A match must not cross `|`, which does turn up inside Notes cells.
  ['Not applied | row 51 applied 2026-09-20', 'a match cannot cross a pipe'],
];

// This row's own dates. A simpler rule would lose them.
const OWN = [
  ['Applied 2026-06-09 via Personio; raised part-time', '2026-06-09', 'plain apply date'],
  ['APPLIED 2026-06-17 (German CV; jobId=104170)', '2026-06-17', 'uppercase APPLIED'],
  ['Applied ~2026-06-09 (date estimated)', '2026-06-09', 'estimated date'],
  ['Applied via Ashby 2026-08-31', '2026-08-31', 'channel phrasing before the date'],
  ['Applied on 2026-08-25 via Ashby', '2026-08-25', 'channel phrasing after the date'],
  // Two dates of its own: the first one wins.
  ['Applied 2026-06-09 via Ashby; applied 2026-06-18 again by mistake', '2026-06-09', 'first of several own dates'],
  ['Applied 2026-06-09. No response; discarded 2026-06-18.', '2026-06-09', 'a later non-apply date is not a candidate'],

  ['Sibling #140 was slow. Applied 2026-08-06.', '2026-08-06', 'sentence break after the pointer'],
  ['#154 Sr PM M&A is already live in the same ATS (applied 2026-08-04) - recommend applying anyway. APPLIED 2026-08-06 - submitted directly.', '2026-08-06', 'dated citation, then a sentence break'],
  ['Applied 2026-11-20. Sibling row 51 is open.', '2026-11-20', 'sentence break before a later pointer'],

  ['#154 Sr PM (applied 2026-08-04); applied 2026-06-15', '2026-06-15', 'dated citation, semicolon'],
  ['#154 Sr PM (applied 2026-08-04) | applied 2026-06-15', '2026-06-15', 'dated citation, pipe'],
  ['#154 Sr PM (applied 2026-08-04);applied 2026-06-15', '2026-06-15', 'dated citation, unspaced semicolon'],
  ['#154 Sr PM (applied 2026-08-04)|applied 2026-06-15', '2026-06-15', 'dated citation, unspaced pipe'],
  [
    'Applied 2026-09-20 to their other Staff req (row 51); Applied 2026-11-20',
    '2026-11-20',
    'citation dated before the pointer, own date after the separator',
  ],

  // A labelled #NNN is the requisition's own number.
  ['Req #1311 - applied 2026-08-06.', '2026-08-06', '"req"-labelled id'],
  ['Job ID #65136; applied 2026-08-06.', '2026-08-06', '"job id"-labelled id'],
  ['Posting #4471 — applied 2026-08-06.', '2026-08-06', '"posting"-labelled id'],
  ['Ref #R2857957 applied 2026-08-06.', '2026-08-06', '"ref"-labelled id'],
  ['Applied via req #1311 on 2026-08-06', '2026-08-06', 'labelled id inside the matched span'],
  ['job-search#7; Applied 2026-09-21', '2026-09-21', 'external tag, not a row pointer'],

  // A bare number after a bare word is this row's own identifier.
  ['Req 1311, job 88214, posting 4001; applied 2026-08-06', '2026-08-06', 'bare labelled ids are not pointers'],
  ['Narrow 51 roles scanned; applied 2026-09-21', '2026-09-21', '"Narrow 51" is not "row 51"'],
  // "entry 2026" is the year of an ISO date, not a row number.
  ['Data entry 2026-08-05; Applied 2026-08-06', '2026-08-06', 'a date year is not a row number'],

  // A comma does not end a clause, so only brackets tell an aside from the subject of the next "applied".
  ['Applied 2026-11-20 and row 51 applied 2026-09-20', '2026-11-20', 'unbracketed pointer belongs to the NEXT date'],
  ['Applied 2026-11-20 here, applied 2026-09-20 elsewhere (row 51)', '2026-11-20', 'bracketed pointer belongs to the PRECEDING date'],
  [
    'Applied 2026-09-20 elsewhere (row 51), applied 2026-11-20 here',
    '2026-11-20',
    'bracketed pointer attaches backward even with a date after it',
  ],
  // A bracket against the verb after it is that application's subject.
  [
    'Applied 2026-11-20 and (row 51) applied 2026-09-20',
    '2026-11-20',
    'a bracketed pointer against the next verb is its subject, not an appositive',
  ],
  [
    'Applied 2026-11-20 (row 51 applied 2026-09-20)',
    '2026-11-20',
    'a citation complete inside its own bracket does not take the date before it',
  ],
  // The direction belongs to the whole bracket group, not to each pointer in it.
  [
    'Applied 2026-11-20 and (row 51, row 52) applied 2026-09-20',
    '2026-11-20',
    'two pointers in one bracket, reading forward',
  ],
  [
    'Applied 2026-09-20 elsewhere (row 51, row 52), applied 2026-11-20 here',
    '2026-11-20',
    'two pointers in one bracket, reading backward',
  ],
  [
    'Applied 2026-11-20 and (via Ashby (US), row 51, row 52) applied 2026-09-20',
    '2026-11-20',
    'two pointers in one bracket, after a nested group',
  ],
  // The innermost group decides, so wrapping the note changes nothing.
  [
    '(Applied 2026-09-20 elsewhere (row 51), applied 2026-11-20 here)',
    '2026-11-20',
    'a wrapped note still attaches backward',
  ],
  [
    '(Applied 2026-11-20 and (row 51) applied 2026-09-20)',
    '2026-11-20',
    'a wrapped note still attaches forward',
  ],
  // Closing brackets of outer groups may stand before the verb. An opening one may not.
  [
    'Applied 2026-11-20 and ((row 51)) applied 2026-09-20',
    '2026-11-20',
    'a double-bracketed subject still attaches forward',
  ],
  [
    'Applied 2026-09-20 elsewhere ((row 51)), applied 2026-11-20 here',
    '2026-11-20',
    'a double-bracketed appositive still attaches backward',
  ],
  [
    'Applied 2026-09-20 elsewhere (row 51) (via Ashby) applied 2026-11-20',
    '2026-11-20',
    'a second group in the gap is not a climb out of an enclosing one',
  ],
  // A pointer after the date cites it only when bracketed: prose can merely compare with a sibling.
  [
    'APPLIED 2026-11-13 via the Ashby form (https://jobs.example.com/x), confirmed submitted, same day as #267',
    '2026-11-13',
    'an unbracketed trailing pointer is a comparison, not a citation',
  ],
  ['Applied 2026-08-06 (Req #1311)', '2026-08-06', 'labelled-hash parenthetical after the date'],
  // A bare #id in brackets after the date is a posting number, only "row N" is a citation.
  ['Applied 2026-08-06', '2026-08-06', 'bare-hash parenthetical after the date'],
  ['Applied 2026-11-20 (via Greenhouse, see notes)', '2026-11-20', 'bracket naming no row'],
  ['Applied 2026-11-20; (row 51 is the other one)', '2026-11-20', 'a separator blocks the forward scan'],
  [
    'Applied 2026-11-20 (via Greenhouse; see row 51 for a different role)',
    '2026-11-20',
    'a separator INSIDE the bracket ends the citation',
  ],
  ['Applied 2026-11-20 (compare with row 51', '2026-11-20', 'an unfinished bracket is not a citation'],
  // A line break is a hard clause boundary, like a sentence break: a pointer's
  // subject never carries across one.
  ['Applied 2026-09-20 elsewhere (row 51)\nApplied 2026-11-20', '2026-11-20', 'a line break ends the pointer\'s scope'],
  // "this role" names the current row.
  ['Sibling #154 is live; same ATS; Applied 2026-08-04 for this role', '2026-08-04', 'a pointer two clauses back does not carry'],

  // An undated pointer carries its subject across one semicolon, not a chain of them.
  [
    'Not row 39 (a different employer); no prior application there; one-active-application policy '
    + 'unverified; posted: 2026-10-29; Applied 2026-10-30 via Greenhouse (job 9000001, req 1000)',
    '2026-10-30',
    "a pointer's scope does not survive a chain of clauses",
  ],
];

// Cutting "2026-06-091" to fit would report it as a measured date.
const MALFORMED = [
  ['Applied 2026-06-091', 'a trailing digit'],
  ['Applied ~2026-06-091', 'a trailing digit after a tilde'],
  ['Applied 2026-06-09-foo', 'a hyphenated suffix'],
  ['Applied 2026-06-09foo', 'an unseparated word suffix'],
  ['Applied 2026-06-09_v2', 'an underscore suffix'],
  ['Applied 2026-06-09-2026-06-10', 'an ambiguous date range'],
  ['Applied 12026-06-09', 'a leading extra digit'],
];

test('a date cited about another row is not this row\'s', () => {
  for (const [notes, why] of FOREIGN) {
    assert.equal(parseAppliedDate(notes), null, `${why}: ${notes}`);
  }
});

test("a row's own date survives every exclusion", () => {
  for (const [notes, want, why] of OWN) {
    assert.equal(parseAppliedDate(notes), want, `${why}: ${notes}`);
  }
});

test('a malformed date is rejected, never truncated', () => {
  for (const [notes, why] of MALFORMED) {
    assert.equal(parseAppliedDate(notes), null, `${why}: ${notes}`);
  }
  assert.equal(
    parseAppliedDate('Applied 2026-06-091 (typo); Applied 2026-06-17 for real'),
    '2026-06-17',
    'the scan continues past a malformed candidate to a later valid one',
  );
});

// The impossible date of a citation must still be attributed to the other row.
test('an impossible date in a citation does not cost this row its own date', () => {
  const notes = 'row 51 applied 2026-02-30; Applied 2026-06-17';

  assert.equal(parseAppliedDate(notes, { requireValidCalendarDate: true }), '2026-06-17');
  assert.equal(parseAppliedDate(notes), '2026-06-17');

  // The validating caller gets null, the seeding caller sees the raw value and can refuse it.
  assert.equal(parseAppliedDate('Applied 2026-02-30 via Ashby', { requireValidCalendarDate: true }), null);
  assert.equal(parseAppliedDate('Applied 2026-02-30 via Ashby'), '2026-02-30');
});

test('"reapplied" is not "applied"', () => {
  assert.equal(parseAppliedDate('reapplied 2026-06-09 after rejection'), null);
  assert.equal(parseAppliedDate('reapplied ~2026-06-09 after rejection'), null);
});

test('no apply date at all', () => {
  assert.equal(parseAppliedDate('On-archetype fit; no submission yet'), null);
  assert.equal(parseAppliedDate(''), null);
  assert.equal(parseAppliedDate(undefined), null);
});

// The two dates differ, so each check shows which input was used.
test('a cross-reference-only note degrades to a labelled fallback', () => {
  const notes = 'Second application: applied 2026-09-20 to their other Staff req (row 51, 4.6/5).';

  assert.deepEqual(
    resolveAppliedDate({ notes, date: '2026-11-18' }, '2026-11-20'),
    { appliedDate: '2026-11-20', appDateSource: 'status-log' },
    'the ledger date is preferred over the evaluation date, and labelled as the ledger',
  );

  assert.deepEqual(
    resolveAppliedDate({ notes, date: '2026-11-18' }, null),
    { appliedDate: '2026-11-18', appDateSource: 'evaluation-date-fallback' },
    'with no ledger entry, the evaluation date is used and labelled as a fallback',
  );
});

test("a note stating this row's own date is reported as measured", () => {
  assert.deepEqual(
    resolveAppliedDate({ notes: 'Applied 2026-11-20 via Ashby', date: '2026-11-18' }, '2026-11-19'),
    { appliedDate: '2026-11-20', appDateSource: 'notes' },
    'the notes outrank both the ledger and the evaluation date',
  );
});

// Known limit: an undated pointer governs one clause, so "to that sibling" further on is not followed.
// Matching such words was tried and lost real dates.
test('known limit: a pointer that is referred back to in words is not followed', () => {
  for (const notes of [
    'Sibling #154 is live; same ATS; applied 2026-08-04 to that sibling',
    'Sibling #154 is live; same ATS; For that sibling, Applied 2026-08-04',
    'Sibling #154 is live; same ATS; Applied to that sibling on 2026-08-04',
  ]) {
    assert.equal(parseAppliedDate(notes), '2026-08-04', notes);
  }

  assert.equal(parseAppliedDate('Sibling #154 is live; applied 2026-08-04 to that sibling'), null);
});

// Known limit: these read like notes that mean the opposite, so the real date is kept.
test('known limit: a bracket can be read the other way round', () => {
  // With the bracket and the comma both gone, only prose could tell the two readings apart.
  assert.equal(
    parseAppliedDate('Applied 2026-09-20 elsewhere (row 51) applied 2026-11-20 here'),
    '2026-09-20',
    'with no punctuation after the bracket, the pointer is the next date\'s subject',
  );

  assert.equal(
    parseAppliedDate('applied 2026-09-20 to their other req (#51)'),
    '2026-09-20',
    'a bare-hash citation after the date is read as a posting id',
  );
  assert.equal(parseAppliedDate('applied 2026-09-20 to their other req (row 51)'), null);
});
