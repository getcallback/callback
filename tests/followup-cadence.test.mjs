/**
 * Which cadence computeNextFollowupDate picks.
 *
 * Run: node tests/test-all.mjs --only followup-cadence
 *      A direct run returns 0 even when assertions fail.
 */

import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { pass, fail } from './helpers.mjs';
import { parseDate } from '../engine/lib/parse-date.mjs';

console.log('\nfollowup-cadence.mjs — follow-up cadence');

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_CADENCE_PROFILE = join(ROOT, 'tests', 'fixtures', 'profile-default-cadence.yml');
const CUSTOM_CADENCE_PROFILE = join(ROOT, 'tests', 'fixtures', 'profile-custom-cadence.yml');

// followup-cadence.mjs reads CALLBACK_PROFILE when it is imported, so pin it first and import dynamically.
// Restored at once: suites share one process, and provider suites read the same variable.
const PRIOR_PROFILE_ENV = process.env.CALLBACK_PROFILE;
process.env.CALLBACK_PROFILE = DEFAULT_CADENCE_PROFILE;

let cadence;
try {
  cadence = await import('../engine/followup-cadence.mjs');
} finally {
  if (PRIOR_PROFILE_ENV === undefined) delete process.env.CALLBACK_PROFILE;
  else process.env.CALLBACK_PROFILE = PRIOR_PROFILE_ENV;
}

const {
  computeNextFollowupDate,
  addDays,
  DEFAULT_CADENCE,
  parseFollowups,
  analyzeFromContent,
  normalizeStatus,
  resolveCadenceConfig,
  loadProfileCadence,
} = cadence;


function eq(label, actual, expected) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a === e) pass(label);
  else fail(`${label} — expected ${e}, got ${a}`);
}

const APP = '2026-06-30';

eq(
  'responded, no prior follow-up uses responded_initial',
  computeNextFollowupDate('responded', APP, null, 0),
  addDays(parseDate(APP), DEFAULT_CADENCE.responded_initial),
);

eq(
  'responded, with prior follow-up uses responded_subsequent',
  computeNextFollowupDate('responded', APP, '2026-07-02', 1),
  addDays(parseDate('2026-07-02'), DEFAULT_CADENCE.responded_subsequent),
);

eq(
  'assessment, no prior follow-up uses responded_initial',
  computeNextFollowupDate('assessment', APP, null, 0),
  addDays(parseDate(APP), DEFAULT_CADENCE.responded_initial),
);

eq(
  'assessment, with prior follow-up uses responded_subsequent',
  computeNextFollowupDate('assessment', APP, '2026-07-02', 1),
  addDays(parseDate('2026-07-02'), DEFAULT_CADENCE.responded_subsequent),
);

// The next date must not fall after the row already counts as overdue.
eq(
  'initial next follow-up is not later than the overdue threshold',
  computeNextFollowupDate('responded', APP, null, 0) <=
    addDays(parseDate(APP), DEFAULT_CADENCE.responded_subsequent),
  true,
);

eq(
  'applied, no follow-ups uses applied_first',
  computeNextFollowupDate('applied', APP, null, 0),
  addDays(parseDate(APP), DEFAULT_CADENCE.applied_first),
);

const FOLLOWUPS_MD = `# Follow-ups

| num | appNum | date | company | role | channel | contact | notes |
|-----|--------|------|---------|------|---------|---------|-------|
| 1 | 42 | 2026-07-01 | Acme | Backend Eng | email | jane@acme.com | first nudge |
| 2 | 42 | 2026-07-08 | Acme | Backend Eng | email | jane@acme.com |  |
- next #42 2026-07-15 (set 2026-07-08)
| 3 | 55 | 2026-07-05 | Globex | SRE | linkedin |  |
`;

eq(
  'parseFollowups parses table rows, skipping header/separator',
  parseFollowups(FOLLOWUPS_MD).map(e => e.num),
  [1, 2, 3],
);

eq(
  'parseFollowups skips pin-directive lines (not treated as sent follow-ups)',
  parseFollowups(FOLLOWUPS_MD).some(e => e.date === '2026-07-15'),
  false,
);

eq(
  'parseFollowups full shape for a normal row',
  parseFollowups(FOLLOWUPS_MD)[0],
  {
    num: 1,
    appNum: 42,
    date: '2026-07-01',
    company: 'Acme',
    role: 'Backend Eng',
    channel: 'email',
    contact: 'jane@acme.com',
    notes: 'first nudge',
  },
);

eq(
  'parseFollowups tolerates missing trailing cells (empty notes)',
  parseFollowups(FOLLOWUPS_MD).find(e => e.num === 2).notes,
  '',
);

eq(
  'parseFollowups tolerates a row missing the contact cell entirely',
  parseFollowups(FOLLOWUPS_MD).find(e => e.num === 3).contact,
  '',
);

eq(
  'parseFollowups returns empty array for empty content',
  parseFollowups(''),
  [],
);

const trackerMd = [
  '| # | Date | Company | Role | Score | Status | PDF | Report | Notes |',
  '|---|------|---------|------|-------|--------|-----|--------|-------|',
  '| 1 | 2026-05-01 | Acme | Eng | 4.5/5 | Applied | ✅ | ❌ | note |',
  '| 2 | 2026-05-01 | Beta | Eng | 4.0/5 | Applied | ✅ | ❌ | note |',
].join('\n');
const followupsMd = [
  '| # | App | Date | Company | Role | Channel | Contact | Notes |',
  '|---|-----|------|---------|------|---------|---------|-------|',
  '| 1 | 1 | 2026-05-10 | Acme | Eng | email | jane | f1 |',
  '| 2 | 1 | 2026-05-20 | Acme | Eng | email | jane | f2 |',
].join('\n');

const withFollowups = analyzeFromContent(trackerMd, followupsMd);
eq(
  'analyzeFromContent classifies app #1 cold after applied_max_followups follow-ups, app #2 stays actionable',
  withFollowups.entries.filter((e) => e.urgency === 'cold').map((e) => e.num),
  [1],
);

const noFollowups = analyzeFromContent(trackerMd, '');
eq(
  'analyzeFromContent with no follow-ups content classifies nothing as cold',
  noFollowups.entries.some((e) => e.urgency === 'cold'),
  false,
);
const missingFollowupsArg = analyzeFromContent(trackerMd);
eq(
  'analyzeFromContent defaults followupsContent to empty string when omitted',
  missingFollowupsArg.entries.some((e) => e.urgency === 'cold'),
  false,
);

for (const raw of ['Hired', 'Accepted', 'accept', 'Contratado', 'contratada']) {
  eq(`normalizeStatus('${raw}') canonicalizes to hired`, normalizeStatus(raw), 'hired');
}
eq('normalizeStatus(Assessment) canonicalizes to assessment', normalizeStatus('Assessment'), 'assessment');
eq('normalizeStatus(online screening) canonicalizes to assessment', normalizeStatus('online screening'), 'assessment');

// The pin must not become ignoring the profile.
eq(
  'a fixture profile with no followup_cadence yields the defaults',
  loadProfileCadence(DEFAULT_CADENCE_PROFILE),
  {},
);
eq(
  'a customized profile is still read through profilePath',
  resolveCadenceConfig({ profilePath: CUSTOM_CADENCE_PROFILE }),
  {
    applied_first: 3,
    applied_subsequent: 30,
    applied_max_followups: 5,
    responded_initial: 2,
    responded_subsequent: 9,
    interview_thankyou: 4,
    interview_followups: true,
  },
);
eq(
  'the pinned default profile resolves to DEFAULT_CADENCE',
  resolveCadenceConfig({ profilePath: DEFAULT_CADENCE_PROFILE }),
  DEFAULT_CADENCE,
);

// A `#` after a requisition label is the row's own number, not a row reference.
console.log('\nfollowup-cadence.mjs — parseAppliedDate vs requisition hashes');
for (const label of ['R_#1311', 'r_#1311', 'req #1311', 'Req #1311']) {
  eq(`parseAppliedDate: ${label} is the row's own requisition, so its applied date is kept`,
    cadence.parseAppliedDate(`${label} Applied 2026-09-01`), '2026-09-01');
}
eq('parseAppliedDate: an unlabelled #N before the date is a row reference, so the date is not this row\'s',
  cadence.parseAppliedDate('Sibling #1311 Applied 2026-09-01'), null);
