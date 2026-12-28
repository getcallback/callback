import { pass, fail, ROOT } from './helpers.mjs';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, utimesSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { pathToFileURL } from 'url';

const { captureSlug, findCaptureForReport, reportPrefix } = await import(pathToFileURL(join(ROOT, 'engine/jd-capture.mjs')).href);

console.log('\njd-capture.mjs — report-keyed capture lookup');

function check(desc, condition, details = '') {
  if (condition) pass(desc);
  else fail(`${desc}${details ? ` (${details})` : ''}`);
}

const testDir = mkdtempSync(join(tmpdir(), 'cops-jdcapture-'));
const jds = join(testDir, 'jds');
mkdirSync(jds, { recursive: true });

function writeCapture(name, body = 'JD body', ageSeconds = 0) {
  const p = join(jds, name);
  writeFileSync(p, body);
  if (ageSeconds) {
    const t = Date.now() / 1000 - ageSeconds;
    utimesSync(p, t, t);
  }
  return p;
}

try {
  check('reportPrefix pads to three digits', reportPrefix(64) === '064');
  check('reportPrefix leaves 3-digit numbers alone', reportPrefix(563) === '563');
  check('captureSlug matches archive-posting punctuation semantics', captureSlug('Foo&Bar Inc.') === 'foobar-inc');
  check('reportPrefix does not truncate 4-digit numbers', reportPrefix(1024) === '1024');
  check('reportPrefix accepts a numeric string', reportPrefix('64') === '064');

  writeCapture('064-acme.txt');
  const padded = findCaptureForReport(jds, 64);
  check('finds a zero-padded capture', padded?.filename === '064-acme.txt');
  check('reports the resolved extension', padded?.ext === '.txt');

  writeCapture('01-beta-systems.txt');
  check('finds a two-digit unpadded legacy capture', findCaptureForReport(jds, 1)?.filename === '01-beta-systems.txt');

  writeCapture('7-gamma.txt');
  check('finds a one-digit unpadded legacy capture', findCaptureForReport(jds, 7)?.filename === '7-gamma.txt');

  writeCapture('563-delta-head-of-growth.md');
  const asMd = findCaptureForReport(jds, 563);
  check('finds an .md capture', asMd?.filename === '563-delta-head-of-growth.md');
  check('reports .md extension', asMd?.ext === '.md');

  writeCapture('640-epsilon.txt');
  check('does not confuse report 64 with report 640', findCaptureForReport(jds, 64)?.filename === '064-acme.txt');
  check('resolves report 640 to its own capture', findCaptureForReport(jds, 640)?.filename === '640-epsilon.txt');

  writeCapture('li-0640-zeta-cmo.txt');
  check('ignores a report number embedded mid-filename', findCaptureForReport(jds, 640)?.filename === '640-epsilon.txt');

  check('returns null when no capture matches', findCaptureForReport(jds, 999) === null);

  writeCapture('theta-vp-marketing.md');
  check('ignores captures with no numeric prefix', findCaptureForReport(jds, 0) === null);

  // Known limit: a slug starting with digits looks like a report number. The companySlug hint resolves it.
  writeCapture('360-learning-cmo.txt');
  check('digit-leading company slug is matched (known ambiguity)', findCaptureForReport(jds, 360)?.filename === '360-learning-cmo.txt');

  writeCapture('070-iota-old.txt', 'older', 600);
  writeCapture('070-iota-new.pdf', 'newer', 0);
  const multi = findCaptureForReport(jds, 70);
  check('surfaces every candidate for the report', multi?.candidates?.length === 2);
  check('defaults to the most recent capture', multi?.filename === '070-iota-new.pdf');

  const hinted = findCaptureForReport(jds, 70, { companySlug: 'iota-old' });
  check('companySlug hint overrides the recency default', hinted?.filename === '070-iota-old.txt');

  // Falling back to the newest capture would hand over another company's posting.
  const hintMiss = findCaptureForReport(jds, 70, { companySlug: 'nomatch' });
  check('unmatched companySlug reports no capture rather than guessing', hintMiss === null);

  // A wrong capture is worse than none: outcome.mjs keeps it for good and never archives the real one.
  writeCapture('04-mission-preborn-vp-marketing.txt');
  check('companySlug matching no candidate returns null rather than another company\'s capture',
    findCaptureForReport(jds, 4, { companySlug: 'weave' }) === null);

  // The company comes right after the number and date. A match elsewhere in the name does not count.
  writeCapture('004-2026-08-11_weave_chief-marketing-officer.pdf');
  check('company field matches in the dated underscore grammar',
    findCaptureForReport(jds, 4, { companySlug: 'weave' })?.filename === '004-2026-08-11_weave_chief-marketing-officer.pdf');
  check('company field matches in the hand-named hyphen grammar',
    findCaptureForReport(jds, 4, { companySlug: 'mission-preborn' })?.filename === '04-mission-preborn-vp-marketing.txt');
  check('a role word does not stand in for the company',
    findCaptureForReport(jds, 4, { companySlug: 'marketing' }) === null);
  check('a role abbreviation does not stand in for the company',
    findCaptureForReport(jds, 4, { companySlug: 'vp' }) === null);
  check('a mid-name role word does not stand in for the company',
    findCaptureForReport(jds, 4, { companySlug: 'chief' }) === null);

  check('empty companySlug is treated as supplied and matches nothing',
    findCaptureForReport(jds, 4, { companySlug: '' }) === null);

  // A leading year is not a report number.
  writeCapture('2026-11-27_kappa_head-of-growth_0123456789abcdef.pdf');
  check('a date-only capture is not report 2026', findCaptureForReport(jds, 2026) === null);
  writeCapture('2026-kappa-cmo.txt');
  check('a real 4-digit report prefix still matches beside a date-only capture',
    findCaptureForReport(jds, 2026)?.filename === '2026-kappa-cmo.txt');

  check('missing jds dir returns null instead of throwing', findCaptureForReport(join(testDir, 'nope'), 64) === null);
  check('non-numeric report returns null', findCaptureForReport(jds, 'abc') === null);
} finally {
  rmSync(testDir, { recursive: true, force: true });
}
