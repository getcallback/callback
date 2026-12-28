// tests/providers/_employment-type.test.mjs — the shared employment-type
// normalizer (engine/providers/_employment-type.mjs).
//
// The raw strings below are the values each source actually sends, read from
// its public feed or API on 2026-11-10: Himalayas `employmentType`, We Work
// Remotely `<type>`, Remotive `job_type`, Ashby `employmentType`, Lever
// `categories.commitment`.
import { pass, fail, ROOT } from '../helpers.mjs';
import { join } from 'path';
import { pathToFileURL } from 'url';

console.log('\nProvider — _employment-type normalizer');

const {
  normalizeEmploymentType,
  employmentTypeField,
} = await import(pathToFileURL(join(ROOT, 'engine/providers/_employment-type.mjs')).href);

const check = (label, cases) => {
  const wrong = cases.filter(([raw, want]) => normalizeEmploymentType(raw) !== want);
  if (wrong.length === 0) pass(label);
  else fail(`${label}: ${JSON.stringify(wrong.map(([raw, want]) => ({ raw, want, got: normalizeEmploymentType(raw) })))}`);
};

check('Himalayas values normalize (Volunteer and Other stay unknown)', [
  ['Full Time', 'full_time'],
  ['Part Time', 'part_time'],
  ['Contractor', 'contract'],
  ['Temporary', 'temporary'],
  ['Intern', 'internship'],
  ['Volunteer', undefined],
  ['Other', undefined],
]);

check('We Work Remotely <type> values normalize', [
  ['Full-Time', 'full_time'],
  ['Contract', 'contract'],
  ['Part-Time', 'part_time'],
]);

check('Remotive job_type values normalize (freelance is a contract, other is unknown)', [
  ['full_time', 'full_time'],
  ['part_time', 'part_time'],
  ['contract', 'contract'],
  ['freelance', 'contract'],
  ['internship', 'internship'],
  ['other', undefined],
]);

check('Ashby employmentType values normalize', [
  ['FullTime', 'full_time'],
  ['PartTime', 'part_time'],
  ['Contract', 'contract'],
  ['Temporary', 'temporary'],
  ['Intern', 'internship'],
]);

check('Lever free-text commitments normalize; Permanent and Scholarship stay unknown', [
  ['Full-time', 'full_time'],
  ['Full Time', 'full_time'],
  ['Internship', 'internship'],
  ['Fixed-Term', 'temporary'],
  ['Short Term', 'temporary'],
  ['Contractor', 'contract'],
  ['Permanent', undefined],
  ['Scholarship', undefined],
]);

check('schema.org JobPosting values normalize, as a string or an array', [
  ['FULL_TIME', 'full_time'],
  ['CONTRACTOR', 'contract'],
  ['INTERN', 'internship'],
  [['FULL_TIME'], 'full_time'],
]);

check('a label naming two types keeps the more specific one', [
  ['Full-time Contract', 'contract'],
  ['Part-time, Temporary', 'temporary'],
  ['Contract-to-hire', 'contract'],
  [['FULL_TIME', 'PART_TIME'], 'part_time'],
  ['Summer Internship (Full-time)', 'internship'],
]);

check('whole words only: a type inside a longer word is not read', [
  ['Contractual', undefined],
  ['Internal Mobility', undefined],
  ['Temperature Controlled', undefined],
]);

check('a negated type is not read as that type', [
  ['Non-Contract', undefined],
  ['No contractors', undefined],
  ['non contract', undefined],
  ['Not a contract role', undefined],
  ['Not part-time', undefined],
  ['Without freelancers', undefined],
  // the negation covers only the term it precedes; another stated type still counts
  ['Full-time, non-contract', 'full_time'],
  ['Part-time, not temporary', 'part_time'],
  // "no" that negates nothing next to the type is not a negation
  ['Contract, no relocation', 'contract'],
  // the plural nouns a negated label uses also count when not negated
  ['Contractors', 'contract'],
  ['Freelancers', 'contract'],
]);

check('empty, blank and non-string input is unknown', [
  ['', undefined],
  ['   ', undefined],
  [null, undefined],
  [undefined, undefined],
  [42, undefined],
  [{ type: 'Contract' }, undefined],
  [[], undefined],
  [[null, 7], undefined],
]);

{
  const notIdempotent = ['internship', 'temporary', 'contract', 'part_time', 'full_time'].filter((t) => normalizeEmploymentType(t) !== t);
  if (notIdempotent.length === 0) pass('every canonical value normalizes to itself (safe to normalize twice)');
  else fail(`not idempotent: ${JSON.stringify(notIdempotent)}`);
}

{
  const known = employmentTypeField('Contractor');
  const unknown = employmentTypeField('Volunteer');
  if (known.employmentType === 'contract' && Object.keys(unknown).length === 0 && !('employmentType' in unknown)) {
    pass('employmentTypeField gives { employmentType } for a known type and {} (no key) otherwise');
  } else {
    fail(`employmentTypeField: known=${JSON.stringify(known)} unknown=${JSON.stringify(unknown)}`);
  }
}
