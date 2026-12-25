// The rules of verify-cv-structure.mjs: the jobs keep the order and the places of cv.md,
// and a check that compared nothing never passes.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { parseCvMdExperience as parse, verifyStructure } from '../engine/verify-cv-structure.mjs';

const SCRIPT = fileURLToPath(new URL('../engine/verify-cv-structure.mjs', import.meta.url));
const parseCvMdExperience = (text) => parse(text).map(({ company, location }) => ({ company, location }));
const check = (label, actual, expected) => test(label, () => assert.deepEqual(actual, expected));

const cvMd = [
  '## Experience',
  '',
  '### Acme Corp — Austin, TX · Series B fintech',
  '',
  '**VP of Engineering** · Feb 2023 – present',
  '',
  '### Career Break — Lake Tahoe, CA',
  '',
  '**Sabbatical** · Jul 2021 – Feb 2023',
  '',
  '### Beta Industries — Chicago, IL · Series A last-mile logistics SaaS',
  '',
  '**Co-founder & Chief Technology Officer** · Mar 2011 – Jul 2021',
  '',
  '### Early Career — Columbus, OH / Dayton, OH',
  '',
  '## Education',
  '',
  '### Decoy University — Springfield, IL',
  '',
  '**B.S. Computer Science** · 2005 – 2009',
].join('\n');

const correctOrder = [
  { company: 'Acme Corp', location: 'Austin, TX · Series B fintech' },
  { company: 'Career Break', location: 'Lake Tahoe, CA' },
  { company: 'Beta Industries', location: 'Chicago, IL · Series A last-mile logistics SaaS' },
  { company: 'Early Career — Globex Inc, Initech, Umbrella Corp', location: 'Columbus, OH / Dayton, OH' },
];
check('correct order, all descriptors present: no violations',
  verifyStructure({ experience: correctOrder }, cvMd),
  { verdict: 'pass', orderViolations: [], descriptorViolations: [] });

const nothingMatched = verifyStructure({ experience: [] }, cvMd);
check('empty payload experience against a parsed cv.md: unverified, not a false pass',
  nothingMatched.verdict, 'unverified');
check('the empty-payload case says why', nothingMatched.reason, 'no-match');
check('renamed companies that match nothing: unverified',
  verifyStructure({ experience: [{ company: 'Gamma Labs', location: 'Remote' }, { company: 'Delta Works', location: 'Remote' }] }, cvMd).verdict,
  'unverified');
check('one matched entry is a comparison: pass',
  verifyStructure({ experience: [{ company: 'Acme Corp', location: 'Austin, TX · Series B fintech' }] }, cvMd).verdict,
  'pass');

const swappedOrder = [
  { company: 'Acme Corp', location: 'Austin, TX · Series B fintech' },
  { company: 'Beta Industries', location: 'Chicago, IL · Series A last-mile logistics SaaS' },
  { company: 'Career Break', location: 'Lake Tahoe, CA' },
];
const swappedResult = verifyStructure({ experience: swappedOrder }, cvMd);
check('swapped Career Break/Beta Industries: order violation caught', swappedResult.verdict, 'warn');
check('swapped order names both entries',
  swappedResult.orderViolations,
  ['"Beta Industries" is rendered before "Career Break", but cv.md has them in the opposite order']);

const missingDescriptor = [
  { company: 'Acme Corp', location: 'Austin, TX' },
  { company: 'Career Break', location: 'Lake Tahoe, CA' },
  { company: 'Beta Industries', location: 'Chicago, IL · Series A last-mile logistics SaaS' },
];
const missingResult = verifyStructure({ experience: missingDescriptor }, cvMd);
check('dropped descriptor: violation caught', missingResult.verdict, 'warn');
check('dropped descriptor names the entry and the missing text',
  missingResult.descriptorViolations,
  ['"Acme Corp" is missing its cv.md descriptor "Series B fintech" (payload location: "Austin, TX")']);

const subsetOmitted = [
  { company: 'Acme Corp', location: 'Austin, TX · Series B fintech' },
  { company: 'Beta Industries', location: 'Chicago, IL · Series A last-mile logistics SaaS' },
];
check('a legitimately omitted entry (Career Break dropped for space) is not a violation',
  verifyStructure({ experience: subsetOmitted }, cvMd).verdict, 'pass');

const noDescriptorInSource = [
  { company: 'Career Break', location: 'Lake Tahoe, CA, near the shoreline' },
];
check('an entry cv.md never gave a descriptor has nothing to check',
  verifyStructure({ experience: noDescriptorInSource }, cvMd).verdict, 'pass');

const unrecognizedCvMd = '## Experience\n\nWorked at a company for a while.\n';
const unverifiedResult = verifyStructure({ experience: correctOrder }, unrecognizedCvMd);
check('cv.md with no recognized headers: reports unverified, not a false pass',
  unverifiedResult.verdict, 'unverified');
check('unverified result names no violations (nothing was actually checked)',
  unverifiedResult.orderViolations.length + unverifiedResult.descriptorViolations.length, 0);

const shippedCvMd = readFileSync(new URL('../templates/cv-example.md', import.meta.url), 'utf-8');
const shippedEntries = parseCvMdExperience(shippedCvMd);
check('shipped example parses both Work Experience entries',
  shippedEntries.map((e) => e.company), ['TechFin Corp', 'DataStartup Inc']);
check('shipped example format produces a real structural verdict',
  verifyStructure({ experience: shippedEntries }, shippedCvMd).verdict, 'pass');

const pandocCvMd = [
  '## **[Technical Platforms & Tools]{.smallcaps}**',
  '',
  '### **Not A Job** --- Should Be Ignored',
  '',
  '## **[Professional Experience]{.smallcaps}**',
  '',
  '### **Acme Health, Inc.** --- New York, NY (Remote) · Series B healthtech',
  '',
  '**Senior Director, Platform Engineering**\\',
  '**09/2021 -- Present**',
  '',
  '### **Globex Corp.** --- Stamford, CT',
  '',
  '**Principal Infrastructure Engineer**\\',
  '**03/2015 -- 08/2021**',
].join('\n');
check('Pandoc cv.md: entries parse from a bold + span Professional Experience section',
  parseCvMdExperience(pandocCvMd), [
    { company: 'Acme Health, Inc.', location: 'New York, NY (Remote) · Series B healthtech' },
    { company: 'Globex Corp.', location: 'Stamford, CT' },
  ]);
check('Pandoc cv.md: a swapped pair is caught instead of UNVERIFIED',
  verifyStructure({ experience: [
    { company: 'Globex Corp.', location: 'Stamford, CT' },
    { company: 'Acme Health, Inc.', location: 'New York, NY (Remote) · Series B healthtech' },
  ] }, pandocCvMd).verdict, 'warn');
check('Pandoc cv.md: a dropped descriptor is caught instead of UNVERIFIED',
  verifyStructure({ experience: [
    { company: 'Acme Health, Inc.', location: 'New York, NY (Remote)' },
    { company: 'Globex Corp.', location: 'Stamford, CT' },
  ] }, pandocCvMd).descriptorViolations.length, 1);
for (const heading of ['Professional Experience', 'Employment History', 'Work History']) {
  check(`"## ${heading}" is a recognized Experience section`,
    parseCvMdExperience(`## ${heading}\n\n### Co — City\n`), [{ company: 'Co', location: 'City' }]);
}
check('an en-dash company/location separator is recognized',
  parseCvMdExperience('## Experience\n\n### Co – City\n'), [{ company: 'Co', location: 'City' }]);

const twoSectionCvMd = [
  '## Professional Experience', '', '### Acme — Austin, TX · Series B fintech', '',
  '## Education', '', '### State University — Austin, TX', '',
  '## Work History', '', '### Beta — Chicago, IL · logistics SaaS', '',
].join('\n');
check('every recognized Experience section is parsed, in file order (Education skipped)',
  parseCvMdExperience(twoSectionCvMd).map((e) => e.company), ['Acme', 'Beta']);
check('a dropped descriptor in the second section is caught',
  verifyStructure({ experience: [
    { company: 'Acme', location: 'Austin, TX · Series B fintech' },
    { company: 'Beta', location: 'Chicago, IL' },
  ] }, twoSectionCvMd).descriptorViolations.length, 1);

const singleHyphenCvMd = [
  '## Experience',
  '',
  '### Single Hyphen Co - Remote · developer tools',
].join('\n');
check('single-hyphen company/location separator is recognized',
  parseCvMdExperience(singleHyphenCvMd),
  [{ company: 'Single Hyphen Co', location: 'Remote · developer tools' }]);

const decoyEntries = parseCvMdExperience(cvMd);
check('Education section header is excluded from parsed experience entries',
  decoyEntries.some((e) => e.company.includes('Decoy University')), false);
check('Experience section still yields its 4 real entries despite the Education decoy',
  decoyEntries.length, 4);

const prefixCollisionCvMd = [
  '## Experience',
  '',
  '### Acme — City One, ST',
  '',
  '**Engineer** · Jan 2018 – Jan 2020',
  '',
  '### Acme Corp — City Two, ST',
  '',
  '**Senior Engineer** · Jan 2020 – present',
].join('\n');
const prefixCollisionSwapped = [
  { company: 'Acme Corp', location: 'City Two, ST' },
  { company: 'Acme', location: 'City One, ST' },
];
const prefixCollisionResult = verifyStructure({ experience: prefixCollisionSwapped }, prefixCollisionCvMd);
check('exact match beats fuzzy prefix: swapped "Acme"/"Acme Corp" is still caught',
  prefixCollisionResult.verdict, 'warn');
check('prefix-collision order violation names the correct pair',
  prefixCollisionResult.orderViolations,
  ['"Acme Corp" is rendered before "Acme", but cv.md has them in the opposite order']);

const omittedPrefixCvMd = [
  '## Experience',
  '',
  '### Acme — City One, ST · consumer marketplace',
  '',
  '**Engineer** · Jan 2018 – Jan 2020',
  '',
  '### Acme Labs — City Two, ST · AI tooling',
  '',
  '**Senior Engineer** · Jan 2020 – present',
].join('\n');
const onlyAcmeLabs = [
  { company: 'Acme Labs', location: 'City Two, ST · AI tooling' },
];
check('omitted Acme does not fuzzy-match retained Acme Labs',
  verifyStructure({ experience: onlyAcmeLabs }, omittedPrefixCvMd),
  { verdict: 'pass', orderViolations: [], descriptorViolations: [] });

test('the command refuses a payload or a source it cannot check, and reads the source from the data folder', () => {
  const dir = mkdtempSync(join(tmpdir(), 'verify-cv-structure-'));
  try {
    const root = join(dir, 'data');
    const elsewhere = join(dir, 'elsewhere');
    mkdirSync(join(root, 'a-folder'), { recursive: true });
    mkdirSync(elsewhere);
    writeFileSync(join(root, 'cv.md'), cvMd);
    writeFileSync(join(dir, 'outside.md'), cvMd);
    const run = (payload, source) => {
      const file = join(dir, 'payload.json');
      writeFileSync(file, JSON.stringify(payload));
      return spawnSync(process.execPath, [SCRIPT, file, '--source', source], { cwd: elsewhere, env: { ...process.env, CALLBACK_ROOT: root } }).status;
    };
    const good = { experience: correctOrder };
    assert.equal(run(good, 'cv.md'), 0);
    assert.equal(run(null, 'cv.md'), 1, 'no payload');
    assert.equal(run({ experience: [null, ...correctOrder] }, 'cv.md'), 1, 'an empty entry');
    assert.equal(run({ experience: null }, 'cv.md'), 1, 'no list of jobs');
    assert.equal(run(good, 'a-folder'), 1, 'a folder as the source');
    assert.equal(run(good, join(root, 'cv.md')), 1, 'an absolute source');
    assert.equal(run(good, '../outside.md'), 1, 'a source outside the data folder');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

const nonArrayExperienceResult = verifyStructure({ experience: 'not an array' }, cvMd);
check('verifyStructure never reports pass for a non-array experience value',
  nonArrayExperienceResult.verdict === 'pass', false);

check('verifyStructure(null, cvMd) reports unverified instead of throwing',
  verifyStructure(null, cvMd),
  { verdict: 'unverified', orderViolations: [], descriptorViolations: [] });
check('verifyStructure with a null experience entry reports unverified instead of throwing',
  verifyStructure({ experience: [null, ...correctOrder] }, cvMd),
  { verdict: 'unverified', orderViolations: [], descriptorViolations: [] });
