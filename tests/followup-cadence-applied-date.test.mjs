// parseAppliedDate() must read gapped phrasing such as "Applied via {ATS} {date}".
// Run: node tests/test-all.mjs --only followup-cadence-applied-date
import { pass, fail } from './helpers.mjs';
import { parseAppliedDate } from '../engine/followup-cadence.mjs';

console.log('\nfollowup-cadence.mjs — parseAppliedDate bounded-gap matching');

function expectDate(notes, expected, label) {
  const got = parseAppliedDate(notes, { requireValidCalendarDate: true });
  if (got === expected) {
    pass(label);
  } else {
    fail(`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(got)}`);
  }
}

expectDate(
  'Applied via Ashby 2026-08-31', '2026-08-31',
  '"Applied via Ashby {date}" matches',
);
expectDate(
  'Applied via the site form 2026-09-04', '2026-09-04',
  '"Applied via the site form {date}" matches',
);
expectDate(
  'Applied on 2026-08-25 via Ashby', '2026-08-25',
  '"Applied on {date} via Ashby" matches (date before the trailing channel mention)',
);
expectDate(
  'Applied 2026-09-04 via the CoE talents portal', '2026-09-04',
  '"Applied {date} via ..." (already adjacent) keeps matching — no regression',
);

expectDate('Applied 2026-08-06.', '2026-08-06', 'adjacent "Applied {date}." still matches');
expectDate('Applied via Ashby ~2026-08-31', '2026-08-31', 'estimated date ("~") survives a gap too');

// The gap must not cross a sentence or reach a later date.
expectDate(
  'Applied to a similar role. Their deadline was 2026-08-31', null,
  'a "." sentence break still stops the match — no reaching into the next sentence',
);
expectDate(
  'Applied, but this note rambles on for way more than forty characters before finally mentioning 2026-08-31',
  null,
  'a gap past the 40-char bound does not match — the fix does not become unbounded',
);
expectDate(
  'They said the JD was posted 2026-08-01, I have not applied yet', null,
  '"applied" with no date after it at all still returns null',
);

// Gap plus trailing space: at most 40 characters ({0,39} and one \s).
expectDate(
  `Applied${' '.repeat(40)}2026-08-31`, '2026-08-31',
  'a gap totalling exactly 40 chars (including the mandatory trailing space) still matches',
);
expectDate(
  `Applied${' '.repeat(41)}2026-08-31`, null,
  'a gap totalling 41 chars — one past the documented bound — no longer matches',
);

expectDate(
  'Applied via Ashby\rNote: something\r2026-08-31', null,
  'a bare "\\r" (no accompanying "\\n") still ends the gap',
);
expectDate(
  `Applied via Ashby${String.fromCharCode(0x2028)}Note${String.fromCharCode(0x2028)}2026-08-31`, null,
  'a Unicode line separator (U+2028) still ends the gap',
);
expectDate(
  `Applied via Ashby${String.fromCharCode(0x2029)}Note${String.fromCharCode(0x2029)}2026-08-31`, null,
  'a Unicode paragraph separator (U+2029) still ends the gap',
);

expectDate('Applied? 2026-08-31', null, 'a "?" sentence break still stops the match');
expectDate('Applied! 2026-08-31', null, 'a "!" sentence break still stops the match');

// \s matches line breaks too, so the separator itself must refuse them.
expectDate('Applied via Ashby\n2026-08-31', null, 'a "\\n" used AS the mandatory separator still stops the match');
expectDate('Applied via Ashby\r2026-08-31', null, 'a "\\r" used AS the mandatory separator still stops the match');
expectDate(
  `Applied via Ashby${String.fromCharCode(0x2028)}2026-08-31`, null,
  'a U+2028 used AS the mandatory separator still stops the match',
);
expectDate(
  `Applied via Ashby${String.fromCharCode(0x2029)}2026-08-31`, null,
  'a U+2029 used AS the mandatory separator still stops the match',
);

// The date of a cited row with a gap still counts as the citation's, so the next date is this row's.
{
  const notes = '#154 Sr PM (applied via Ashby 2026-08-04); applied via Ashby 2026-06-15';
  const got = parseAppliedDate(notes, { requireValidCalendarDate: true });
  if (got === '2026-06-15') {
    pass('a gapped citation date ends the reference\'s scope, so the date after ";" is read as this row\'s own');
  } else {
    fail(`gapped-citation cross-reference case: expected "2026-06-15" (this row's own date), got ${JSON.stringify(got)}`);
  }
}
{
  // No date in the citation yet: the semicolon does not end it, so this date is still the citation's.
  const notes = '#154 is already live via Ashby; applied via Ashby 2026-08-04';
  const got = parseAppliedDate(notes, { requireValidCalendarDate: true });
  if (got === null) {
    pass('a citation with no date yet still claims the date after ";" — parseAppliedDate returns null, not a foreign date');
  } else {
    fail(`citation-without-date case: expected null, got ${JSON.stringify(got)}`);
  }
}
