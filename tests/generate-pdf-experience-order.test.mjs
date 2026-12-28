// Work Experience stays newest first: an entry promoted for relevance hides the latest role.

import { existsSync, readFileSync } from 'fs';
import { dirname, join, relative } from 'path';
import { validateCvExperienceOrder } from '../engine/cv-experience-order.mjs';
import { pass, fail, ROOT } from './helpers.mjs';
import { SHIPPED_DESIGNS } from './helpers/shipped-designs.mjs';

console.log('\n📄 generate-pdf: experience ordering guard');

function html(periods) {
  const jobs = periods.map(p => `
  <div class="job">
    <div class="job-header">
      <span class="job-company">Example Corp</span>
      <span class="job-period">${p}</span>
    </div>
    <div class="job-role">Engineer</div>
  </div>`).join('\n');
  return `<html><body><h2>Work Experience</h2>${jobs}</body></html>`;
}

function expectThrows(label, fn) {
  try {
    fn();
    fail(`${label} — expected a thrown error, none was raised`);
  } catch (err) {
    if (err && /chronolog/i.test(err.message)) pass(`${label} — ${err.message.slice(0, 72)}…`);
    else fail(`${label} — threw the wrong error: ${err && err.message}`);
  }
}

function expectOk(label, fn) {
  try { fn(); pass(label); }
  catch (err) { fail(`${label} — unexpected throw: ${err && err.message}`); }
}

expectThrows('rejects an older role promoted above a newer one', () =>
  validateCvExperienceOrder(html([
    'Jul 2008 – Nov 2014',
    'Jan 2021 – Apr 2022',
    'Jun 2017 – Jan 2021',
  ])));

expectThrows('rejects a simple two-entry inversion', () =>
  validateCvExperienceOrder(html(['2015 – 2018', '2019 – 2022'])));

expectThrows('rejects an out-of-order Present role', () =>
  validateCvExperienceOrder(html(['Jan 2020 – Dec 2021', 'Mar 2024 – Present'])));

expectOk('accepts strict reverse-chronological order', () =>
  validateCvExperienceOrder(html([
    'Jan 2025 – Present',
    'Feb 2023 – May 2026',
    'Jan 2021 – Apr 2022',
    'Jun 2017 – Jan 2021',
    'Jul 2008 – Nov 2014',
    'Sep 2005 – Jun 2008',
  ])));

expectOk('accepts year-only periods in descending order', () =>
  validateCvExperienceOrder(html(['2019 – 2022', '2015 – 2018', '2005 – 2008'])));

expectOk('accepts concurrent roles sharing a start month', () =>
  validateCvExperienceOrder(html(['Jan 2021 – Present', 'Jan 2021 – Apr 2022'])));

// Overlapping roles may go by start or end date, and side work after the jobs.

expectOk('accepts a finished internship under the PhD it was part of', () =>
  validateCvExperienceOrder(html(['July 2021 to present', 'May 2024 to August 2024'])));

expectOk('accepts year-only and "since" periods of a role still held above a finished one', () => {
  validateCvExperienceOrder(html(['2020 to present', '2022 to 2023']));
  validateCvExperienceOrder(html(['Since 2020', '2022 - 2023']));
  validateCvExperienceOrder(html(['Apr 2019 – till date', 'Jan 2022 – Mar 2023']));
});

expectOk('accepts side work that ended before the main job did', () =>
  validateCvExperienceOrder(html(['Jan 2018 - Dec 2024', '03/2020 - 06/2022'])));

expectOk('accepts a company of their own listed after every job', () =>
  validateCvExperienceOrder(html(['Mar 2021 – Present', '2018 – 2021', '2019 – Present'])));

expectThrows('rejects a finished role above the one held now, though the two overlap', () =>
  validateCvExperienceOrder(html(['Jan 2019 – Dec 2023', 'Jan 2022 – Present'])));

expectThrows('rejects finished roles out of order under a role still held', () =>
  validateCvExperienceOrder(html(['Jan 2019 – Present', '2015 – 2016', '2017 – 2018'])));

{
  let message = null;
  try { validateCvExperienceOrder(html(['2015 – 2018', '2019 – 2022'])); } catch (err) { message = err && err.message; }
  if (message && /newest-first/.test(message)) {
    pass('the error says to list the roles newest-first');
  } else {
    fail(`the error should say how to fix the order: ${JSON.stringify(message)}`);
  }
}

expectOk('no-ops on a single experience entry', () =>
  validateCvExperienceOrder(html(['Jan 2021 – Apr 2022'])));

expectOk('no-ops when the document has no job entries', () =>
  validateCvExperienceOrder('<html><body><h2>Skills</h2></body></html>'));

expectOk('no-ops when periods are unparseable', () =>
  validateCvExperienceOrder(html(['sometime', 'later on'])));

expectOk('ignores unparseable entries but still checks parseable neighbours', () =>
  validateCvExperienceOrder(html(['Jan 2025 – Present', 'ongoing', 'Jan 2021 – Apr 2022'])));

expectThrows('still catches an inversion around an unparseable entry', () =>
  validateCvExperienceOrder(html(['Jan 2015 – Dec 2016', 'ongoing', 'Jan 2022 – Present'])));

// An unreadable or missing month must not count as January.

expectOk('does not guess an unreadable month (Spanish) within the same year', () =>
  validateCvExperienceOrder(html(['Ago 2021 – Presente', 'Feb 2021 – Jul 2021'])));

expectOk('does not guess an unreadable month (German) within the same year', () =>
  validateCvExperienceOrder(html(['Dez 2022 – heute', 'Apr 2022 – Nov 2022'])));

expectOk('does not guess a missing month against a dated role in the same year', () =>
  validateCvExperienceOrder(html(['2021 – Present', 'Mar 2021 – Dec 2021'])));

expectThrows('an unreadable month still loses to a later year', () =>
  validateCvExperienceOrder(html(['Ago 2019 – Dic 2020', 'Feb 2021 – Presente'])));

expectThrows('reads a single-quoted job-period class', () =>
  validateCvExperienceOrder(
    "<span class='job-period'>2015 – 2018</span><span class='job-period'>2019 – 2022</span>"));

expectThrows('reads a job-period class with whitespace around the equals sign', () =>
  validateCvExperienceOrder(
    '<span class = "job-period">2015 – 2018</span><span class = "job-period">2019 – 2022</span>'));

expectThrows('reads a job-period class with leading whitespace inside the quotes', () =>
  validateCvExperienceOrder(
    '<span class=" job-period">2015 – 2018</span><span class=" job-period">2019 – 2022</span>'));

expectThrows('reads an unquoted job-period class', () =>
  validateCvExperienceOrder(
    '<span class=job-period>2015 – 2018</span><span class=job-period>2019 – 2022</span>'));

expectOk('does not read an unquoted class that only starts with job-period', () =>
  validateCvExperienceOrder(
    '<span class=job-periods>2015 – 2018</span><span class=job-periods>2019 – 2022</span>'));

expectThrows('reads a job-period element after a quoted attribute that contains ">"', () =>
  validateCvExperienceOrder(
    '<span title="a > b" class="job-period">2015 – 2018</span><span title="a > b" class="job-period">2019 – 2022</span>'));

expectThrows('reads a job-period element that contains a nested element with the same tag', () =>
  validateCvExperienceOrder(
    '<div class="job-period"><div class="badge"></div>2015 – 2018</div><div class="job-period"><div class="badge"></div>2019 – 2022</div>'));

expectOk('reads each nested job-period element up to its own closing tag', () =>
  validateCvExperienceOrder(
    '<div class="job-period"><div><div class="badge"></div></div>2019 – 2022</div><div class="job-period"><div class="badge"></div>2015 – 2018</div>'));

{
  const message = thrownMessage(() =>
    validateCvExperienceOrder(
      "<div class='job-period' data-note='a > b'>2015 – 2018</div><div class='job-period' data-note='a > b'>2019 – 2022</div>"));
  if (message?.includes('"2019 – 2022" appears after "2015 – 2018"')) {
    pass('reads the period from the end of the start tag, not from a ">" inside a quoted attribute');
  } else {
    fail(`the error should quote both periods without attribute text: ${JSON.stringify(message)}`);
  }
}

expectThrows('decodes a decimal entity between month and year before reading the month', () =>
  validateCvExperienceOrder(html(['Jan&#160;2021 – Dec 2021', 'Feb 2021 – Present'])));

expectThrows('decodes a hex entity between month and year before reading the month', () =>
  validateCvExperienceOrder(html(['Jan&#xA0;2021 – Dec 2021', 'Feb 2021 – Present'])));

// The period is quoted to a terminal, so escapes and bidi overrides are removed.

const CONTROL_OR_BIDI = /[\u0000-\u001f\u007f-\u009f؜‎‏‪-‮⁦-⁩]/;

function thrownMessage(fn) {
  try { fn(); } catch (err) { return err && err.message; }
  return null;
}

{
  const message = thrownMessage(() =>
    validateCvExperienceOrder(html(['2015\u001b[2K\u001b[1G – 2018‮', '2019 – 2022'])));
  if (message && /chronolog/i.test(message) && !CONTROL_OR_BIDI.test(message)) {
    pass('strips terminal controls and bidi overrides from the periods an error quotes');
  } else {
    fail(`the error should name the inversion without control or bidi characters: ${JSON.stringify(message)}`);
  }
}

{
  const message = thrownMessage(() =>
    validateCvExperienceOrder(html([`2015 – 2018 ${'x'.repeat(5000)}`, '2019 – 2022'])));
  if (message && /chronolog/i.test(message) && message.length < 600) {
    pass('caps a long period quoted in the error, so it cannot bury the message');
  } else {
    fail(`a 5000-character period should be truncated in the error (length ${message && message.length})`);
  }
}

// The ATS pack puts the period in a <div>, the default pack in a <span>.

function fromPartial(path, periods) {
  const entry = readFileSync(path, 'utf-8')
    .match(/<!--ENTRY-->([\s\S]*?)<!--\/ENTRY-->/)[1]
    .replace(/<!--LOCATION_BLOCK-->[\s\S]*?<!--\/LOCATION_BLOCK-->/, '');
  const fields = { COMPANY: 'Example Corp', ROLE: 'Engineer', LOCATION_BLOCK: '', BULLETS: '<li>Shipped it</li>' };
  const jobs = periods.map(period =>
    entry.replace(/\{\{(\w+)\}\}/g, (_, key) => (key === 'PERIOD' ? period : fields[key] ?? '')));
  return `<html><body><h2>Work Experience</h2>${jobs.join('\n')}</body></html>`;
}

const partials = [...new Set(SHIPPED_DESIGNS
  .map(t => join(dirname(t.path), 'sections', 'experience.html'))
  .filter(existsSync))];
if (partials.length >= 2) pass(`found ${partials.length} shipped experience partials`);
else fail(`expected at least the default and ATS experience partials, found ${partials.length}`);

for (const path of partials) {
  expectThrows(`reads the job periods rendered by ${relative(ROOT, path)}`, () =>
    validateCvExperienceOrder(fromPartial(path, ['2015 – 2018', '2019 – 2022'])));
}
