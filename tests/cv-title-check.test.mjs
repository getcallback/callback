// The rules of cv-title-check.mjs: a job title in the CV is the title in cv.md, and an
// entry that cannot be compared is reported, never passed over.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { checkTitles, diagnoseUnverified, normalizeDates, parseCvExperience, parseTailoredExperience } from '../engine/cv-title-check.mjs';

const SCRIPT = fileURLToPath(new URL('../engine/cv-title-check.mjs', import.meta.url));
const check = (label, actual, expected) => test(label, () => assert.deepEqual(actual, expected));

const cvText = `
# CV -- Jane Doe

## Work Experience

### Acme Corp -- Remote

**Senior Software Engineer**
2020-2024

- Did things

### Globex Inc. -- Austin, TX

**Engineer**
2018-2020

- Did other things

## Projects

### Not A Job -- should be ignored
`;

const cvEntries = parseCvExperience(cvText);
check('parses two experience entries from cv.md', cvEntries.length, 2);
check('does not parse ### headings outside Work Experience', cvEntries.some(e => e.company === 'Not A Job'), false);
const inlineDatesCv = [
  "# CV -- Jane Doe",
  "",
  "## Experience",
  "",
  "### Сбербанк — Москва",
  "**Главный инженер по разработке** (Июнь 2026 – настоящее время)",
  "",
  "- Did things",
  "",
  "### Acme Corp -- Remote",
  "**Engineer** (2018-2020)",
  ""
].join("\n");

const inlineEntries = parseCvExperience(inlineDatesCv);
check('parses entries whose dates sit on the title line', inlineEntries.length, 2);
check('reads the bold title before the parenthesised dates', inlineEntries[0]?.title, 'Главный инженер по разработке');
check('reads the parenthesised dates from the title line', inlineEntries[0]?.dates, 'Июнь 2026 – настоящее время');

const invertedCv = [
  "# CV -- Jane Doe",
  "",
  "## Professional Experience",
  "",
  "### Delivery Manager / CTO — Acme Agency",
  "**Lyon | January 2021 – December 2025** *(contract signed in October 2020)*",
  "",
  "- Led delivery for a 25-person agency.",
  "",
  "### Chief Digital Officer — Beta Engineering",
  "**Lyon | September 2019 – June 2020**",
  "",
  "- Owned the digital roadmap.",
  ""
].join("\n");
const invertedEntries = parseCvExperience(invertedCv);
check('parses an inverted ### Title — Employer heading', invertedEntries.length, 2);
check('takes the employer from the second half of an inverted heading', invertedEntries[0]?.company, 'Acme Agency');
check('takes the job title from the first half of an inverted heading', invertedEntries[0]?.title, 'Delivery Manager / CTO');
check('reads the dates from the bold line of an inverted entry', invertedEntries[0]?.dates, 'January 2021 – December 2025');
check('parses a bold dates line that ends in an italic note', invertedEntries[0]?.company, 'Acme Agency');
const invertedPayload = { experience: [{ company: 'Acme Agency', role: 'Chief Information Officer', dates: 'January 2021 – December 2025' }] };
const invertedResult = checkTitles(invertedEntries, parseTailoredExperience(invertedPayload));
check('an inverted cv.md entry pairs with its payload entry', invertedResult.mismatches.length, 1);
check('the pairing reports the cv.md title of the inverted entry', invertedResult.mismatches[0]?.cvTitle, 'Delivery Manager / CTO');

const unchangedPayload = { experience: [{ company: 'Acme Corp', role: 'Senior Software Engineer', dates: '2020-2024' }] };
const unchangedResult = checkTitles(cvEntries, parseTailoredExperience(unchangedPayload));
check('unchanged title produces zero mismatches', unchangedResult.mismatches.length, 0);
check('unchanged title is reported as matched', unchangedResult.matched.length, 1);

const driftedPayload = { experience: [{ company: 'Acme Corp', role: 'Engineering Lead', dates: '2020-2024' }] };
const driftedResult = checkTitles(cvEntries, parseTailoredExperience(driftedPayload));
check('drifted title produces one mismatch', driftedResult.mismatches.length, 1);
check('mismatch carries the cv.md canonical title', driftedResult.mismatches[0]?.cvTitle, 'Senior Software Engineer');
check('mismatch carries the tailored CV title', driftedResult.mismatches[0]?.tailoredTitle, 'Engineering Lead');

const formattingPayload = { experience: [{ company: '  Globex   Inc  ', role: 'Engineer', dates: '2018 - 2020' }] };
const formattingResult = checkTitles(cvEntries, parseTailoredExperience(formattingPayload));
check('company formatting differences still pair the entry', formattingResult.mismatches.length + formattingResult.matched.length, 1);
check('formatting-only differences do not produce a false mismatch', formattingResult.mismatches.length, 0);
check('formatting-only differences still match', formattingResult.matched.length, 1);

const unmatchedPayload = { experience: [{ company: 'Brand New Co', role: 'Founder', dates: '2024-Present' }] };
const unmatchedResult = checkTitles(cvEntries, parseTailoredExperience(unmatchedPayload));
check('an entry with no cv.md counterpart is unmatched, not a mismatch', unmatchedResult.unmatchedTailored.length, 1);
check('an unmatched entry never appears as a mismatch', unmatchedResult.mismatches.length, 0);

const caseOnlyPayload = { experience: [{ company: 'Acme Corp', role: '  senior software engineer ', dates: '2020-2024' }] };
const caseOnlyResult = checkTitles(cvEntries, parseTailoredExperience(caseOnlyPayload));
check('case/whitespace-only title differences are not a mismatch', caseOnlyResult.mismatches.length, 0);

const throwsFor = (label, payload) => test(label, () => assert.throws(() => parseTailoredExperience(payload)));
throwsFor('an entry missing dates throws instead of being dropped', {
  experience: [{ company: 'Acme Corp', role: 'Senior Software Engineer' }],
});
throwsFor('an entry missing role throws instead of being dropped', {
  experience: [{ company: 'Acme Corp', dates: '2020-2024' }],
});
throwsFor('an entry missing company throws instead of being dropped', {
  experience: [{ role: 'Senior Software Engineer', dates: '2020-2024' }],
});
throwsFor('one incomplete entry throws even alongside an otherwise-valid entry (no partial comparison)', {
  experience: [
    { company: 'Acme Corp', role: 'Senior Software Engineer', dates: '2020-2024' },
    { company: 'Globex Inc.', role: 'Engineer' },
  ],
});
test('the error names the entry and the missing field', () => assert.throws(
  () => parseTailoredExperience({ experience: [{ company: 'Acme Corp', role: 'Senior Software Engineer' }] }),
  /experience\[0\].*dates/,
));

throwsFor('a payload with no experience key throws instead of defaulting to []', {});
throwsFor('a non-array experience value (object) throws', { experience: {} });
throwsFor('a non-array experience value (string) throws', { experience: 'none' });
check('an explicit empty experience array is still valid (no experience entries)',
  parseTailoredExperience({ experience: [] }).length, 0);

const dupCvText = `
# CV -- Jane Doe

## Work Experience

### Acme Corp -- Remote

**Senior Software Engineer**
2020-2024

- Did things

### Acme Corp -- Remote

**Contractor**
2020-2024

- Did other things
`;
const dupCvEntries = parseCvExperience(dupCvText);
check('parses both duplicate-key cv.md entries (neither is dropped)', dupCvEntries.length, 2);
const dupCvPayload = { experience: [{ company: 'Acme Corp', role: 'Senior Software Engineer', dates: '2020-2024' }] };
const dupCvResult = checkTitles(dupCvEntries, parseTailoredExperience(dupCvPayload));
check('a cv.md-side duplicate key is reported as ambiguous', dupCvResult.ambiguous.length, 1);
check('an ambiguous cv.md-side key is not silently matched', dupCvResult.matched.length, 0);
check('an ambiguous cv.md-side key is not silently reported as a mismatch either', dupCvResult.mismatches.length, 0);
check('the ambiguous group carries both cv.md titles', dupCvResult.ambiguous[0]?.cvTitles.sort(), ['Contractor', 'Senior Software Engineer']);

const dupTailoredPayload = {
  experience: [
    { company: 'Acme Corp', role: 'Senior Software Engineer', dates: '2020-2024' },
    { company: 'Acme Corp', role: 'Engineering Lead', dates: '2020-2024' },
  ],
};
const dupTailoredResult = checkTitles(cvEntries, parseTailoredExperience(dupTailoredPayload));
check('a tailored-CV-side duplicate key is reported as ambiguous', dupTailoredResult.ambiguous.length, 1);
check('an ambiguous tailored-CV-side key is not silently matched', dupTailoredResult.matched.length, 0);
check('an ambiguous tailored-CV-side key is not silently reported as a mismatch either', dupTailoredResult.mismatches.length, 0);
check('the ambiguous group carries both tailored titles', dupTailoredResult.ambiguous[0]?.tailoredTitles.sort(), ['Engineering Lead', 'Senior Software Engineer']);

const pandocCv = [
  '# Jane Example',
  '',
  '## **[Technical Platforms & Tools]{.smallcaps}**',
  '',
  '- Cloud: AWS, Kubernetes, Terraform',
  '',
  '## **[Professional Experience]{.smallcaps}**',
  '',
  '### **Acme Health, Inc.** --- New York, NY (Remote)',
  '',
  '**Senior Director, Platform Engineering**\\',
  '**09/2021 -- Present**',
  '',
  '- Owned the cloud platform.',
  '',
  '### **Globex Corp.** --- Stamford, CT',
  '',
  '**Principal Infrastructure Engineer**\\',
  '**03/2015 -- 08/2021**',
  '',
  '- Built the data platform.',
].join('\n');
const pandocEntries = parseCvExperience(pandocCv);
check('Pandoc cv.md: parses both experience entries', pandocEntries, [
  { company: 'Acme Health, Inc.', title: 'Senior Director, Platform Engineering', dates: '09/2021 – Present' },
  { company: 'Globex Corp.', title: 'Principal Infrastructure Engineer', dates: '03/2015 – 08/2021' },
]);
const inflatedPayload = { experience: [
  { company: 'Acme Health, Inc.', role: 'VP, Platform Engineering', dates: '09/2021 - Present' },
  { company: 'Globex Corp.', role: 'Principal Infrastructure Engineer', dates: '03/2015 - 08/2021' },
] };
const pandocResult = checkTitles(pandocEntries, parseTailoredExperience(inflatedPayload));
check('Pandoc cv.md: the planted title inflation is caught', pandocResult.mismatches.map(m => m.tailoredTitle), ['VP, Platform Engineering']);
check('Pandoc cv.md: the unchanged title still matches', pandocResult.matched.length, 1);
check('Pandoc cv.md: a conclusive run is not flagged unverified',
  diagnoseUnverified(pandocEntries, parseTailoredExperience(inflatedPayload), pandocResult), null);

const oneEntry = (h2, h3, title, dates) => parseCvExperience(`${h2}\n\n${h3}\n\n${title}\n${dates}\n`);
const plainEntry = [{ company: 'Co', title: 'Engineer', dates: '2020-2024' }];
for (const heading of ['Experience', 'Work Experience', 'Professional Experience', 'Employment History', 'Work History']) {
  check(`"## ${heading}" is a recognized Experience section`, oneEntry(`## ${heading}`, '### Co -- City', '**Engineer**', '2020-2024'), plainEntry);
}
check('a bold + span h2 is recognized', oneEntry('## **[Experience]{.smallcaps}**', '### Co -- City', '**Engineer**', '2020-2024'), plainEntry);
check('a Pandoc {#id} attribute on the h2 is ignored', oneEntry('## Experience {#experience}', '### Co -- City', '**Engineer**', '2020-2024'), plainEntry);
check('"---" between company and location splits like "--"', oneEntry('## Experience', '### Co --- City', '**Engineer**', '2020-2024'), plainEntry);
check('a bold company heading is unwrapped', oneEntry('## Experience', '### **Co** -- City', '**Engineer**', '2020-2024'), plainEntry);
check('a trailing hard-break backslash on the title line is dropped', oneEntry('## Experience', '### Co -- City', '**Engineer**\\', '2020-2024'), plainEntry);
check('escaped characters in a title are unescaped', oneEntry('## Experience', '### Co -- City', '**C\\# \\| Engineer**', '2020-2024')[0]?.title, 'C# | Engineer');
check('an unrelated "## Skills" section is still not Experience', oneEntry('## Skills', '### Co -- City', '**Engineer**', '2020-2024'), []);

check('"--" dates equal "-" dates', normalizeDates('09/2021 -- Present'), normalizeDates('09/2021 - Present'));
check('"–" dates equal "-" dates', normalizeDates('09/2021 – Present'), normalizeDates('09/2021 - Present'));
check('"—" dates equal "-" dates', normalizeDates('09/2021 — Present'), normalizeDates('09/2021-Present'));

const someTailored = parseTailoredExperience(inflatedPayload);
check('zero parsed cv.md entries is unverified (cv-unparsed)',
  diagnoseUnverified([], someTailored, checkTitles([], someTailored))?.reason, 'cv-unparsed');
const strangers = parseTailoredExperience({ experience: [{ company: 'Initech', role: 'Engineer', dates: '1999' }] });
check('parsed cv.md entries with no pairs is unverified (no-pairs)',
  diagnoseUnverified(cvEntries, strangers, checkTitles(cvEntries, strangers))?.reason, 'no-pairs');
check('an empty payload is not flagged (nothing to check)',
  diagnoseUnverified(cvEntries, [], checkTitles(cvEntries, []))?.reason ?? null, null);
const ambiguousOnly = checkTitles(dupCvEntries, parseTailoredExperience(dupCvPayload));
check('an ambiguous-only run is reported as ambiguous, not as unverified',
  diagnoseUnverified(dupCvEntries, parseTailoredExperience(dupCvPayload), ambiguousOnly), null);

test('the command stops on a payload it cannot compare, and says when the check did not run', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cv-title-check-'));
  const cv = (section, title = 'Senior Software Engineer') => `# CV -- Jane Doe\n\n## ${section}\n\n### Acme Corp -- Remote\n\n**${title}**\n2020-2024\n`;
  const run = (text, payload, args = ['--summary']) => {
    if (text === null) rmSync(join(dir, 'cv.md'), { force: true });
    else writeFileSync(join(dir, 'cv.md'), text);
    writeFileSync(join(dir, 'payload.json'), typeof payload === 'string' ? payload : JSON.stringify({ experience: payload }));
    return spawnSync(process.execPath, [SCRIPT, 'payload.json', ...args], { cwd: dir, encoding: 'utf8', env: { ...process.env, CALLBACK_ROOT: dir } });
  };
  const lead = [{ company: 'Acme Corp', role: 'Engineering Lead', dates: '2020-2024' }];
  try {
    assert.equal(run(null, []).status, 1, 'no cv.md');
    assert.equal(run(cv('Experience'), '{ not json').status, 1, 'a broken payload');
    const partial = run(cv('Experience'), [...lead, { company: 'Globex Inc.', role: 'Engineer' }]);
    assert.equal(partial.status, 1, 'an entry with no dates');
    assert.doesNotMatch(partial.stdout, /No title drift found/i);
    const drift = run(cv('Experience'), lead);
    assert.equal(drift.status, 0);
    assert.match(drift.stdout, /title mismatch/i);
    const unread = run(cv('Career'), lead);
    assert.equal(unread.status, 0);
    assert.doesNotMatch(unread.stdout, /✅/);
    assert.match(unread.stdout, /title check did not run/);
    assert.equal(JSON.parse(run(cv('Career'), lead, []).stdout).unverified.reason, 'cv-unparsed');
    const twice = run(`${cv('Experience')}\n### Acme Corp -- Remote\n\n**Contractor**\n2020-2024\n`, lead);
    assert.match(twice.stdout, /ambiguous/i);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
