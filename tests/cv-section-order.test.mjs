// Guards the `cv.sections` order from config/profile.yml, checked on rendered HTML.
import { pass, fail, linkRepoPackage, ownRootEnv, ROOT, NODE, SANDBOX_DATA_ROOT } from './helpers.mjs';
import { spawnSync } from 'child_process';
import { join } from 'path';
import { pathToFileURL } from 'url';
import { copyFileSync, existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync, mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';

console.log('\nCV section order from config/profile.yml');

// Far above the linear scan (milliseconds), far below a superlinear one (seconds).
const TIME_BUDGET_MS = 2000;

// Mirrors DEFAULT_SECTION_TITLES in build-cv-html.mjs.
const RENDERED_TITLES = {
  SECTION_SUMMARY: 'Professional Summary',
  SECTION_COMPETENCIES: 'Core Competencies',
  SECTION_EXPERIENCE: 'Work Experience',
  SECTION_PROJECTS: 'Projects',
  SECTION_EDUCATION: 'Education',
  SECTION_CERTIFICATIONS: 'Certifications',
  SECTION_AWARDS: 'Awards & Honors',
  SECTION_INTERESTS: 'Interests',
  SECTION_SKILLS: 'Skills',
};

// The comment with a tag in it must not be read as markup.
const FIXTURE = `<!DOCTYPE html>
<html lang="en">
<head><title>Test</title></head>
<body>
<div class="cv">
  <!-- HEADER -->
  <div class="header">
    <h1>Test Candidate</h1>
    <img src="x.png" alt="">
  </div>

  <!-- PROFESSIONAL SUMMARY -->
  <div class="section">
    <div class="section-title">Professional Summary</div>
    <div class="summary-text">Summary body.</div>
  </div>

  <!-- WORK EXPERIENCE -->
  <div class="section">
    <div class="section-title">Work Experience</div>
    <div class="job">
      <div class="job-header"><span class="job-company">Acme</span></div>
      <ul><li>Did the thing<br>and another</li></ul>
    </div>
  </div>

  <!-- PROJECTS -->
  <div class="section">
    <div class="section-title">Projects</div>
    <!-- a comment mentioning <div class="section"> must not confuse the scanner -->
    <div class="project">P</div>
  </div>

  <!-- EDUCATION -->
  <div class="section">
    <div class="section-title">Education</div>
    <div class="edu-item">E</div>
  </div>

  <!-- CERTIFICATIONS -->
  <div class="section">
    <div class="section-title">Certifications</div>
    <div class="cert-table">C</div>
  </div>

  <!-- SKILLS -->
  <div class="section">
    <div class="section-title">Skills</div>
    <div class="skills-grid">K</div>
  </div>
</div>
</body>
</html>
`;

function renderedTitles(html) {
  return [...html.matchAll(/class="section-title">([^<]*)</g)].map(m => m[1].trim());
}

function captureWarnings(fn) {
  const original = console.warn;
  const lines = [];
  console.warn = (...args) => lines.push(args.join(' '));
  try {
    return { value: fn(), warnings: lines };
  } finally {
    console.warn = original;
  }
}

try {
  const { cvSectionOrderFrom, readCvSectionOrder } =
    await import(pathToFileURL(join(ROOT, 'engine/theme-style.mjs')).href);
  const { reorderCvSections, CV_SECTION_KEYS, validateCvSectionOrder, sectionKey } =
    await import(pathToFileURL(join(ROOT, 'engine/generate-pdf.mjs')).href);

  const parsed = cvSectionOrderFrom({ sections: [' Skills ', 'EDUCATION', 42, '', null] });
  if (JSON.stringify(parsed) === JSON.stringify(['skills', 'education'])) {
    pass('cvSectionOrderFrom trims + lowercases entries and drops non-strings');
  } else {
    fail(`cvSectionOrderFrom => ${JSON.stringify(parsed)}`);
  }
  if (cvSectionOrderFrom(undefined).length === 0 && cvSectionOrderFrom({}).length === 0
      && cvSectionOrderFrom({ sections: 'skills' }).length === 0
      && cvSectionOrderFrom({ sections: {} }).length === 0) {
    pass('cvSectionOrderFrom returns [] for an absent, scalar or mapping `sections`');
  } else {
    fail('cvSectionOrderFrom should return [] unless `sections` is a list');
  }

  const dir = mkdtempSync(join(tmpdir(), 'callback-sections-'));
  try {
    const profile = join(dir, 'profile.yml');
    writeFileSync(profile, 'candidate:\n  full_name: X\ncv:\n  sections: [skills, education]\n');
    if (JSON.stringify(readCvSectionOrder(profile)) === JSON.stringify(['skills', 'education'])) {
      pass('readCvSectionOrder reads cv.sections from a profile file');
    } else {
      fail(`readCvSectionOrder => ${JSON.stringify(readCvSectionOrder(profile))}`);
    }
    const noCv = join(dir, 'nocv.yml');
    writeFileSync(noCv, 'candidate:\n  full_name: X\n');
    const broken = join(dir, 'broken.yml');
    writeFileSync(broken, 'cv:\n  sections: [unclosed\n');
    if (readCvSectionOrder(join(dir, 'missing.yml')).length === 0
        && readCvSectionOrder(noCv).length === 0
        && readCvSectionOrder(broken).length === 0) {
      pass('readCvSectionOrder returns [] for a missing, cv-less or unparseable profile');
    } else {
      fail('readCvSectionOrder should return [] for a missing, cv-less or unparseable profile');
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }

  const single = captureWarnings(() => reorderCvSections(FIXTURE, ['skills']));
  if (reorderCvSections(FIXTURE, []) === FIXTURE
      && reorderCvSections(FIXTURE, undefined) === FIXTURE
      && single.value === FIXTURE) {
    pass('reorderCvSections is byte-identical with no order, an empty order, or a single name');
  } else {
    fail('reorderCvSections should be a no-op without at least two named sections');
  }
  if (single.warnings.some(w => w.includes('skills'))
      && captureWarnings(() => reorderCvSections(FIXTURE, [])).warnings.length === 0) {
    pass('a one-name order reports that it states no relationship; an empty one is silent');
  } else {
    fail(`single-name handling: ${JSON.stringify(single.warnings)}`);
  }

  const alreadyInOrder = reorderCvSections(FIXTURE, ['education', 'skills']);
  if (alreadyInOrder === FIXTURE) {
    pass('reorderCvSections is byte-identical when the configured order already holds');
  } else {
    fail('reorderCvSections changed a document that already matched the configured order');
  }

  const swapped = reorderCvSections(FIXTURE, ['skills', 'education']);
  const order = renderedTitles(swapped);
  const expected = ['Professional Summary', 'Work Experience', 'Projects', 'Skills', 'Certifications', 'Education'];
  if (JSON.stringify(order) === JSON.stringify(expected)) {
    pass('named sections swap into each other\'s slots; unnamed sections never move');
  } else {
    fail(`reordered => ${JSON.stringify(order)}, expected ${JSON.stringify(expected)}`);
  }

  // Certifications is not named, so it must stay where it was.
  if (order[4] === 'Certifications' && renderedTitles(FIXTURE)[4] === 'Certifications') {
    pass('an unnamed section between two moved ones keeps its slot');
  } else {
    fail('an unnamed section between two moved ones did not keep its slot');
  }

  const bodies = ['Summary body.', 'class="job-company">Acme', 'class="project">P', 'class="edu-item">E', 'class="cert-table">C', 'class="skills-grid">K'];
  const intact = bodies.every(b => swapped.split(b).length === 2)
    && swapped.includes('<h1>Test Candidate</h1>')
    && swapped.trimEnd().endsWith('</html>');
  if (intact) {
    pass('reordering preserves every section body exactly once, plus header and document tail');
  } else {
    fail('reordering lost, duplicated or truncated document content');
  }

  // A three-way rotation: a pairwise swap alone would pass with two names.
  const rotated = renderedTitles(reorderCvSections(FIXTURE, ['skills', 'projects', 'education']));
  const expectedRotation = ['Professional Summary', 'Work Experience', 'Skills', 'Projects', 'Certifications', 'Education'];
  if (JSON.stringify(rotated) === JSON.stringify(expectedRotation)) {
    pass('a three-section order rotates all three through their own slots');
  } else {
    fail(`three-way => ${JSON.stringify(rotated)}, expected ${JSON.stringify(expectedRotation)}`);
  }

  if (reorderCvSections(swapped, ['skills', 'education']) === swapped) {
    pass('reorderCvSections is idempotent — a second pass changes nothing');
  } else {
    fail('reorderCvSections is not idempotent');
  }

  const typo = captureWarnings(() => reorderCvSections(FIXTURE, ['sklls', 'skills', 'education']));
  const typoOrder = renderedTitles(typo.value);
  if (JSON.stringify(typoOrder) === JSON.stringify(expected)
      && typo.warnings.some(w => w.includes('sklls'))) {
    pass('an unrecognized section name warns by name and is skipped, leaving the rest applied');
  } else {
    fail(`unrecognized name: order=${JSON.stringify(typoOrder)} warnings=${JSON.stringify(typo.warnings)}`);
  }

  // Written out, not CV_SECTION_KEYS: the message is built from that list.
  const EXPECTED_KEYS = ['summary', 'competencies', 'experience', 'projects', 'education', 'certifications', 'awards', 'interests', 'skills'];
  if (typo.warnings.some(w => EXPECTED_KEYS.every(k => w.includes(k)))) {
    pass('the unrecognized-name warning lists all nine recognized section keys');
  } else {
    fail(`the warning should list the recognized keys: ${JSON.stringify(typo.warnings)}`);
  }
  if (EXPECTED_KEYS.every(k => CV_SECTION_KEYS.includes(k)) && CV_SECTION_KEYS.length === EXPECTED_KEYS.length) {
    pass('CV_SECTION_KEYS is exactly the nine canonical sections the alias table produces');
  } else {
    fail(`CV_SECTION_KEYS => ${JSON.stringify(CV_SECTION_KEYS)}`);
  }

  const dup = captureWarnings(() => reorderCvSections(FIXTURE, ['skills', 'education', 'skills']));
  if (JSON.stringify(renderedTitles(dup.value)) === JSON.stringify(expected)
      && dup.warnings.some(w => w.toLowerCase().includes('skills'))) {
    pass('a repeated section name warns and keeps only its first position');
  } else {
    fail(`duplicate name: order=${JSON.stringify(renderedTitles(dup.value))} warnings=${JSON.stringify(dup.warnings)}`);
  }

  // A recognized section the CV does not carry is ordinary: no warning.
  const absent = captureWarnings(() => reorderCvSections(FIXTURE, ['skills', 'awards', 'education']));
  if (JSON.stringify(renderedTitles(absent.value)) === JSON.stringify(expected)
      && absent.warnings.length === 0) {
    pass('a recognized section absent from this CV is skipped silently');
  } else {
    fail(`absent section: order=${JSON.stringify(renderedTitles(absent.value))} warnings=${JSON.stringify(absent.warnings)}`);
  }

  // A stray closing tag makes the section's extent unknowable, so it must not be moved.
  const malformed = FIXTURE.replace(
    '  <!-- SKILLS -->\n',
    '  <!-- SKILLS -->\n  </span>\n',
  );
  const malformedRun = captureWarnings(() => reorderCvSections(malformed, ['skills', 'education']));
  if (malformedRun.value === malformed && malformedRun.warnings.some(w => w.includes('skills'))) {
    pass('a section whose extent cannot be determined is left out of the reorder, not truncated, and is reported');
  } else {
    fail(`a malformed section was reordered anyway, or went unreported: ${JSON.stringify(malformedRun.warnings)}`);
  }

  // A bare heading with a sibling body: the heading must not travel alone, the order guard
  // compares headings only.
  const unwrapped = `<html><body><div class="cv">
  <!-- EDUCATION -->
  <h2 class="section-title">Education</h2>
  <div class="edu-item">BSc Computer Science</div>

  <!-- SKILLS -->
  <h2 class="section-title">Skills</h2>
  <div class="skills-grid">Node.js, Python</div>
</div></body></html>`;
  const unwrappedRun = captureWarnings(() => reorderCvSections(unwrapped, ['skills', 'education']));
  const pairedCorrectly = /Skills<\/h2>\s*<div class="skills-grid">Node\.js, Python<\/div>/.test(unwrappedRun.value)
    && /Education<\/h2>\s*<div class="edu-item">BSc Computer Science<\/div>/.test(unwrappedRun.value);
  if (pairedCorrectly && unwrappedRun.value.indexOf('Skills') < unwrappedRun.value.indexOf('Education')) {
    pass('a heading-marked section moves together with its sibling body, in the requested order');
  } else {
    fail(`a heading-only section was separated from its body:\n${unwrappedRun.value}`);
  }
  if (unwrappedRun.warnings.length === 0) {
    pass('a heading-marked template needs no warning — it is supported, not merely tolerated');
  } else {
    fail(`unexpected warnings for a heading-marked template: ${JSON.stringify(unwrappedRun.warnings)}`);
  }

  // A `</div>` inside <style> or <script> closes nothing.
  const rawText = `<html><body><div class="cv">
  <!-- EDUCATION -->
  <div class="section"><div class="section-title">Education</div><div class="edu-item">BSc</div></div>

  <!-- SKILLS -->
  <div class="section"><div class="section-title">Skills</div><style>/* </div> */</style></div>
</div></body></html>`;
  const rawOut = reorderCvSections(rawText, ['skills', 'education']);
  const sorted = (s) => s.split('').sort().join('');
  if (sorted(rawOut) === sorted(rawText)
      && rawOut.includes('<style>/* </div> */</style>')
      && /<!-- SKILLS -->[\s\S]*?Skills[\s\S]*?<\/style><\/div>/.test(rawOut)
      && /<!-- EDUCATION -->[\s\S]*?Education[\s\S]*?edu-item">BSc/.test(rawOut)
      && rawOut.indexOf('SKILLS') < rawOut.indexOf('EDUCATION')) {
    pass('a </div> inside <style> does not truncate its section: both move whole, output is a permutation of the input');
  } else {
    fail(`raw-text handling corrupted the document:\n${rawOut}`);
  }

  // Swapping with a section outside its container loses nothing but breaks the layout.
  const containered = `<html><body><div class="cv">
  <div class="education-layout">
  <!-- EDUCATION -->
  <div class="section"><div class="section-title">Education</div><div class="edu-item">BSc</div></div>
  </div>

  <!-- SKILLS -->
  <div class="section"><div class="section-title">Skills</div><div class="skills-grid">Node.js</div></div>
</div></body></html>`;
  const containeredRun = captureWarnings(() => reorderCvSections(containered, ['skills', 'education']));
  if (containeredRun.value === containered
      && containeredRun.warnings.some(w => w.includes('education'))) {
    pass('a section wrapped in a container of its own is left alone and reported, not swapped out of it');
  } else {
    fail(`a section was moved into another section's container:\n${containeredRun.value}\n${JSON.stringify(containeredRun.warnings)}`);
  }

  // Complete comments made a regex scanner exponential, unterminated ones quadratic.
  // The fixtures are sized to take such a scanner seconds, not to hang the suite.
  for (const [label, filler] of [
    ['complete comments', '<!-- x --> '.repeat(30) + 'y'],
    ['unterminated comments', '<!--'.repeat(96000)],
  ]) {
    const noisy = FIXTURE.replace('  <!-- EDUCATION -->', `  ${filler}\n  <!-- EDUCATION -->`);
    const started = Date.now();
    reorderCvSections(noisy, ['skills', 'education']);
    const elapsed = Date.now() - started;
    if (elapsed < TIME_BUDGET_MS) {
      pass(`a run of ${label} is scanned linearly (${elapsed}ms)`);
    } else {
      fail(`scanning a run of ${label} took ${elapsed}ms — superlinear scanning is back`);
    }
  }

  // `>` is legal inside an attribute value, and can make an unbalanced slice look balanced.
  const quotedAngle = `<html><body><div class="cv"><div class="education-layout">
<!-- EDUCATION -->
<h2 class="section-title">Education</h2><span data-x="> <div>">BSc</span>
</div>
<!-- SKILLS -->
<div class="section"><h2 class="section-title">Skills</h2>Node.js</div>
</div></body></html>`;
  if (reorderCvSections(quotedAngle, ['skills', 'education']) === quotedAngle) {
    pass('a `>` inside an attribute value cannot forge a balanced slice');
  } else {
    fail(`attribute-quoted markup forged a balance and a section was relocated:\n${reorderCvSections(quotedAngle, ['skills', 'education'])}`);
  }

  // Marker comments quoted inside a script are text.
  const markerInScript = `<html><head><script>const fixture = '<!-- EDUCATION --><div class="section-title">Education</div><!-- SKILLS --><div class="section-title">Skills</div><div><div>';</script></head><body><div class="cv"><p>Actual body</p></div></body></html>`;
  if (reorderCvSections(markerInScript, ['skills', 'education']) === markerInScript) {
    pass('marker comments quoted inside a script are text, not section boundaries');
  } else {
    fail(`a script body was reordered as if it were CV sections:\n${reorderCvSections(markerInScript, ['skills', 'education'])}`);
  }

  // So are headings quoted inside a script.
  const fakeTitle = `<html><body><div class="cv">
<!-- EDUCATION -->
<div class="section"><script>var t = '<x class="section-title">Education</x>';</script><div class="edu-item">BSc</div></div>
<!-- SKILLS -->
<div class="section"><div class="section-title">Skills</div>Node.js</div>
</div></body></html>`;
  if (reorderCvSections(fakeTitle, ['skills', 'education']) === fakeTitle) {
    pass('a section title quoted inside a script does not name a section');
  } else {
    fail('a script-quoted title was used to identify a section');
  }

  // Other raw-text elements, and `<script/>`, which still opens raw text. The samples sit at
  // the end of the container so that reading them as markup gives two balanced sections.
  const fakeSections = '<!-- EDUCATION --><div class="section-title">Education</div><!-- SKILLS --><div class="section-title">Skills</div>';
  const rawTextHosts = ['script', 'style', 'textarea', 'title', 'xmp', 'iframe', 'noembed', 'noframes'];
  const leaked = rawTextHosts.filter((tag) => {
    const doc = `<html><body><div class="cv">\n<p>Real body</p>\n<${tag}>${fakeSections}</${tag}>\n</div></body></html>`;
    return reorderCvSections(doc, ['skills', 'education']) !== doc;
  });
  // <plaintext> has no end tag, so the sample sits after a literal `</plaintext>`.
  const plaintextDoc = `<html><body><div class="cv">\n<p>Real body</p>\n<plaintext>still text</plaintext>${fakeSections}\n</div></body></html>`;
  if (leaked.length === 0 && reorderCvSections(plaintextDoc, ['skills', 'education']) === plaintextDoc) {
    pass(`markup-shaped text stays out of the structure in all ${rawTextHosts.length + 1} raw-text elements`);
  } else {
    fail(`raw-text contents were reordered as CV sections in: ${leaked.join(', ') || 'plaintext'}`);
  }

  const selfClosedScript = `<html><body><div class="cv">
<p>Real body</p>
<script/><!-- EDUCATION --><div class="section-title">Education</div><!-- SKILLS --><div class="section-title">Skills</div></script>
</div></body></html>`;
  if (reorderCvSections(selfClosedScript, ['skills', 'education']) === selfClosedScript) {
    pass('<script/> opens raw text rather than standing alone, so its contents stay out of the structure');
  } else {
    fail(`<script/> contents were reordered as CV sections:\n${reorderCvSections(selfClosedScript, ['skills', 'education'])}`);
  }

  // Ranges and lookups must both grow, or a linear lookup is not seen.
  {
    const many = '<script></script><!-- EXPERIENCE -->'.repeat(48000)
      + '<div class="cv"><!-- EDUCATION --><div class="section"><div class="section-title">Education</div>E</div>'
      + '<!-- SKILLS --><div class="section"><div class="section-title">Skills</div>K</div></div>';
    const started = Date.now();
    const shuffled = reorderCvSections(many, ['skills', 'education']);
    const elapsed = Date.now() - started;
    if (elapsed < TIME_BUDGET_MS && shuffled.indexOf('Skills') < shuffled.indexOf('Education')) {
      pass(`raw-text ranges are consulted by search, not by scan (48k ranges and markers in ${elapsed}ms)`);
    } else if (elapsed >= TIME_BUDGET_MS) {
      fail(`48k interleaved ranges and markers took ${elapsed}ms — a lookup is linear again`);
    } else {
      fail('the scaling fixture stopped reordering, so it no longer measures the lookup path');
    }
  }

  // No alias ships for Finnish, so these real, movable sections match no name.
  const unknownTitles = `<html><body><div class="cv">
  <!-- EDUCATION -->
  <div class="section"><div class="section-title">Koulutus</div><div>Uni</div></div>

  <!-- SKILLS -->
  <div class="section"><div class="section-title">Taidot</div><div>Node.js</div></div>
</div></body></html>`;
  const unknownRun = captureWarnings(() => reorderCvSections(unknownTitles, ['skills', 'education']));
  if (unknownRun.value === unknownTitles
      && unknownRun.warnings.some(w => w.includes('Koulutus') && w.includes('Taidot'))) {
    pass('a CV whose titles are outside the alias table says so, instead of quietly doing nothing');
  } else {
    fail(`unrecognized rendered titles went unreported: ${JSON.stringify(unknownRun.warnings)}`);
  }

  // Two of three names resolve and are already in order: a count of moved sections stays silent.
  const partial = `<html><body><div class="cv">
  <!-- PROJECTS -->
  <div class="section"><div class="section-title">Projects</div><div>P</div></div>
  <!-- EDUCATION -->
  <div class="section"><div class="section-title">Education</div><div>E</div></div>
  <!-- SKILLS -->
  <div class="section"><div class="section-title">Taidot</div><div>K</div></div>
</div></body></html>`;
  const partialRun = captureWarnings(() => reorderCvSections(partial, ['skills', 'projects', 'education']));
  if (partialRun.value === partial
      && partialRun.warnings.some(w => w.includes('"skills"') && w.includes('Taidot'))) {
    pass('a partly-resolving order that changes nothing still names what it could not resolve');
  } else {
    fail(`partial resolution went unreported: ${JSON.stringify(partialRun.warnings)}`);
  }

  // The title goes to a terminal, so it is untrusted: escapes and unbounded length.
  const ESC = String.fromCharCode(27);
  const hostileTitle = unknownTitles
    .replace('Koulutus', `${ESC}[31mFAKE ERROR${ESC}[0m`)
    .replace('Taidot', 'X'.repeat(500));
  const hostileRun = captureWarnings(() => reorderCvSections(hostileTitle, ['skills', 'education']));
  const emitted = hostileRun.warnings.join('\n');
  if (emitted.includes(ESC)) {
    fail('control characters from a rendered title survived into a warning');
  } else if (emitted.length >= 700) {
    fail(`a 500-character title produced a ${emitted.length}-character warning — it is not being truncated`);
  } else {
    pass('a rendered title is stripped of control characters and truncated before it reaches a warning');
  }

  // U+202E reverses the line, and cutting by UTF-16 unit can split a surrogate pair.
  const RTL_OVERRIDE = '‮';
  const bidiAndAstral = unknownTitles
    .replace('Koulutus', `${RTL_OVERRIDE}sutuluoK`)
    .replace('Taidot', '😀'.repeat(80));
  const bidiRun = captureWarnings(() => reorderCvSections(bidiAndAstral, ['skills', 'education']));
  const bidiText = bidiRun.warnings.join('\n');
  const hasLoneSurrogate = [...bidiText].some(ch => {
    const code = ch.charCodeAt(0);
    return code >= 0xd800 && code <= 0xdfff && ch.length === 1;
  });
  if (!bidiText.includes(RTL_OVERRIDE) && !hasLoneSurrogate) {
    pass('bidi overrides are stripped and truncation never splits a surrogate pair');
  } else {
    fail(`title sanitization leaked ${bidiText.includes(RTL_OVERRIDE) ? 'a bidi override' : 'a lone surrogate'}`);
  }

  // The warning must not depend on whether the document changed.
  const alreadySatisfied = FIXTURE.replace('>Certifications<', '>Portfolio<');
  const satisfiedRun = captureWarnings(() => reorderCvSections(alreadySatisfied, ['education', 'skills', 'awards']));
  const swapRun = captureWarnings(() => reorderCvSections(alreadySatisfied, ['skills', 'education', 'awards']));
  const namesAwardsAndPortfolio = (w) => w.includes('"awards"') && w.includes('Portfolio') && !w.includes('changed nothing');
  if (satisfiedRun.value === alreadySatisfied && swapRun.value !== alreadySatisfied
      && JSON.stringify(satisfiedRun.warnings) === JSON.stringify(swapRun.warnings)
      && satisfiedRun.warnings.some(namesAwardsAndPortfolio)) {
    pass('the unresolved-name report is identical whether the order was already satisfied or had to be applied');
  } else {
    fail(`report depends on whether bytes changed: satisfied=${JSON.stringify(satisfiedRun.warnings)} swapped=${JSON.stringify(swapRun.warnings)}`);
  }

  const allResolved = captureWarnings(() => reorderCvSections(alreadySatisfied, ['skills', 'education']));
  if (allResolved.warnings.length === 0) {
    pass('no report when every configured name resolved, whatever else the CV renders');
  } else {
    fail(`spurious report when all names resolved: ${JSON.stringify(allResolved.warnings)}`);
  }

  const quiet = captureWarnings(() => reorderCvSections(FIXTURE, ['skills', 'awards']));
  if (quiet.warnings.length === 0) {
    pass('a recognized-but-absent section still warns about nothing');
  } else {
    fail(`unexpected warning for an ordinary absent section: ${JSON.stringify(quiet.warnings)}`);
  }

  const mixed = FIXTURE.replace('>Certifications<', '>Sertifikaatit<');
  const mixedRun = captureWarnings(() => reorderCvSections(mixed, ['skills', 'education']));
  if (JSON.stringify(renderedTitles(mixedRun.value)) === JSON.stringify(
        ['Professional Summary', 'Work Experience', 'Projects', 'Skills', 'Sertifikaatit', 'Education'])
      && mixedRun.warnings.length === 0) {
    pass('an unrecognized title elsewhere is silent when the configured sections did resolve');
  } else {
    fail(`spurious warning or wrong order with a mixed-language CV: ${JSON.stringify(mixedRun.warnings)} ${JSON.stringify(renderedTitles(mixedRun.value))}`);
  }

  const letter = '<html><body><p>Dear hiring manager,</p><p>Regards</p></body></html>';
  if (reorderCvSections(letter, ['skills', 'education']) === letter) {
    pass('a document with no CV sections (e.g. a cover letter) is returned unchanged');
  } else {
    fail('reorderCvSections modified a document that has no CV sections');
  }

  const renderTemplate = (file) => {
    let html = readFileSync(join(ROOT, 'templates', file), 'utf-8');
    for (const [placeholder, title] of Object.entries(RENDERED_TITLES)) {
      html = html.replaceAll(`{{${placeholder}}}`, title);
    }
    return html;
  };

  // Reverse all of them: swapping one pair would pass with the others unreachable.
  const rendered = renderTemplate('cv-template.html');
  const shippedOrder = renderedTitles(rendered);
  const allKeys = ['summary', 'competencies', 'experience', 'projects', 'education', 'certifications', 'awards', 'interests', 'skills'];
  const reversed = renderedTitles(reorderCvSections(rendered, [...allKeys].reverse()));
  if (shippedOrder.length === 9 && JSON.stringify(reversed) === JSON.stringify([...shippedOrder].reverse())) {
    pass('every one of the shipped template\'s nine sections is movable (full reversal)');
  } else {
    fail(`shipped template reversal: before=${JSON.stringify(shippedOrder)} after=${JSON.stringify(reversed)}`);
  }

  for (const file of ['cv-template.html']) {
    const html = renderTemplate(file);
    const after = renderedTitles(reorderCvSections(html, ['skills', 'education', 'certifications', 'awards']));
    const skillsAt = after.indexOf('Skills');
    const eduAt = after.indexOf('Education');
    if (skillsAt !== -1 && eduAt !== -1 && skillsAt < eduAt
        && after.length === renderedTitles(html).length) {
      pass(`${file}: the documented cv.sections example puts Skills before Education`);
    } else {
      fail(`${file}: ${JSON.stringify(after)}`);
    }
  }

  // Skills has to move up past two sections, so the displaced ones are named too. FIXTURE is
  // not the "before": it is the modes/pdf.md tailoring order, which the guard accepts.
  const cvMarkdown = [
    '# Candidate', '', '## Professional Summary', 'x', '', '## Work Experience', 'x', '',
    '## Projects', 'x', '', '## Skills', 'x', '', '## Education', 'x', '', '## Certifications', 'x', '',
  ].join('\n');
  const scrambledHtml = `<!DOCTYPE html>
<html lang="en">
<head><title>Test</title></head>
<body>
<div class="cv">
  <!-- HEADER -->
  <div class="header"><h1>Test Candidate</h1></div>

  <!-- PROFESSIONAL SUMMARY -->
  <div class="section">
    <div class="section-title">Professional Summary</div>
    <div class="summary-text">Summary body.</div>
  </div>

  <!-- EDUCATION -->
  <div class="section">
    <div class="section-title">Education</div>
    <div class="edu-item">E</div>
  </div>

  <!-- CERTIFICATIONS -->
  <div class="section">
    <div class="section-title">Certifications</div>
    <div class="cert-table">C</div>
  </div>

  <!-- WORK EXPERIENCE -->
  <div class="section">
    <div class="section-title">Work Experience</div>
    <div class="job"><div class="job-header"><span class="job-company">Acme</span></div><ul><li>Did the thing</li></ul></div>
  </div>

  <!-- PROJECTS -->
  <div class="section">
    <div class="section-title">Projects</div>
    <div class="project">P</div>
  </div>

  <!-- SKILLS -->
  <div class="section">
    <div class="section-title">Skills</div>
    <div class="skills-grid">K</div>
  </div>
</div>
</body>
</html>
`;

  let threwBefore = false;
  try {
    validateCvSectionOrder(scrambledHtml, cvMarkdown);
  } catch {
    threwBefore = true;
  }
  let threwAfter = false;
  try {
    validateCvSectionOrder(
      reorderCvSections(scrambledHtml, ['experience', 'projects', 'skills', 'education', 'certifications']),
      cvMarkdown,
    );
  } catch (e) {
    threwAfter = true;
    fail(`the guard still rejected the reordered CV: ${e.message}`);
  }
  if (threwBefore && !threwAfter) {
    pass('a cv.md ordered Skills-before-Education fails the guard untouched and passes once cv.sections declares it');
  } else if (!threwBefore) {
    fail('the fixture no longer diverges from cv.md and the canonical order — the end-to-end assertion proves nothing');
  }

  const titlesToHtml = titles => titles.map(t => `<div class="section-title">${t}</div>`).join('\n');

  const typicalCvMd = [
    '# Candidate', '', '## Summary', 'x', '', '## Education', 'x', '',
    '## Experience', 'x', '', '## Projects', 'x', '', '## Skills', 'x', '',
  ].join('\n');

  // FIXTURE's order is the one modes/pdf.md documents.
  const pdfMdOrderRun = captureWarnings(() => validateCvSectionOrder(FIXTURE, typicalCvMd));
  if (pdfMdOrderRun.warnings.length === 0) {
    pass('a CV rendered in the documented modes/pdf.md tailoring order passes with no warning and no --allow-reorder, even though it diverges from a typical cv.md');
  } else {
    fail(`the canonical modes/pdf.md order should need no warning: ${JSON.stringify(pdfMdOrderRun.warnings)}`);
  }

  // Neither cv.md's order nor the modes/pdf.md one.
  const trulyScrambled = titlesToHtml(['Skills', 'Professional Summary', 'Projects', 'Education', 'Work Experience']);

  let scrambledThrew = false;
  try {
    validateCvSectionOrder(trulyScrambled, typicalCvMd);
  } catch {
    scrambledThrew = true;
  }
  if (scrambledThrew) {
    pass('a genuinely scrambled order (matching neither cv.md nor the canonical modes/pdf.md order) still throws by default (regression check)');
  } else {
    fail('a genuinely scrambled order should still be rejected — an earlier change must not have disabled the guard entirely');
  }

  const scrambledAllowRun = captureWarnings(() => {
    try {
      validateCvSectionOrder(trulyScrambled, typicalCvMd, { allowReorder: true });
      return false;
    } catch {
      return true;
    }
  });
  if (scrambledAllowRun.value === false && scrambledAllowRun.warnings.length > 0) {
    pass('--allow-reorder still downgrades a genuinely scrambled order from a thrown error to a warning');
  } else {
    fail(`--allow-reorder should warn instead of throwing on a genuinely scrambled order: threw=${scrambledAllowRun.value} warnings=${JSON.stringify(scrambledAllowRun.warnings)}`);
  }

  // Chinese titles (modes/zh-TW, modes/zh). Marker comments stay English: they come from
  // the template.
  const zhSection = (marker, title, body) =>
    `  <!-- ${marker} -->\n  <div class="section">\n    <div class="section-title">${title}</div>\n    ${body}\n  </div>\n`;
  const zhDocument = sections => `<!DOCTYPE html>
<html lang="zh-Hant">
<head><title>Test</title></head>
<body>
<div class="cv">
  <!-- HEADER -->
  <div class="header"><h1>Test Candidate</h1></div>

${sections.join('\n')}</div>
</body>
</html>
`;

  const zhTwScrambled = zhDocument([
    zhSection('PROFESSIONAL SUMMARY', '專業摘要', '<div class="summary-text">Summary body.</div>'),
    zhSection('EDUCATION', '學歷', '<div class="edu-item">E</div>'),
    zhSection('CERTIFICATIONS', '證照', '<div class="cert-table">C</div>'),
    zhSection('WORK EXPERIENCE', '工作經歷', '<div class="job">J</div>'),
    zhSection('PROJECTS', '專案', '<div class="project">P</div>'),
    zhSection('SKILLS', '技能', '<div class="skills-grid">K</div>'),
  ]);
  const zhCnScrambled = zhDocument([
    zhSection('PROFESSIONAL SUMMARY', '专业摘要', '<div class="summary-text">Summary body.</div>'),
    zhSection('EDUCATION', '学历', '<div class="edu-item">E</div>'),
    zhSection('CERTIFICATIONS', '证书', '<div class="cert-table">C</div>'),
    zhSection('WORK EXPERIENCE', '工作经历', '<div class="job">J</div>'),
    zhSection('PROJECTS', '项目', '<div class="project">P</div>'),
    zhSection('SKILLS', '技能', '<div class="skills-grid">K</div>'),
  ]);

  const zhOrder = ['experience', 'projects', 'skills', 'education', 'certifications'];
  const zhCases = [
    ['Traditional (modes/zh-TW)', zhTwScrambled, ['專業摘要', '工作經歷', '專案', '技能', '學歷', '證照']],
    ['Simplified (modes/zh)', zhCnScrambled, ['专业摘要', '工作经历', '项目', '技能', '学历', '证书']],
  ];

  for (const [label, html, expectedTitles] of zhCases) {
    const run = captureWarnings(() => reorderCvSections(html, zhOrder));
    if (run.value === html) {
      fail(`${label}: cv.sections left the CV byte-identical — the order is still a no-op`);
      continue;
    }
    const got = renderedTitles(run.value);
    if (JSON.stringify(got) !== JSON.stringify(expectedTitles)) {
      fail(`${label}: reordered => ${JSON.stringify(got)}, expected ${JSON.stringify(expectedTitles)}`);
      continue;
    }
    const zhIntact = ['Summary body.', 'class="edu-item">E', 'class="cert-table">C', 'class="job">J', 'class="project">P', 'class="skills-grid">K']
      .every(b => run.value.split(b).length === 2);
    if (!zhIntact) {
      fail(`${label}: reordering lost or duplicated a section body`);
      continue;
    }
    if (run.warnings.some(w => w.includes('matched no section'))) {
      fail(`${label}: still reported names that matched no section: ${JSON.stringify(run.warnings)}`);
      continue;
    }
    let zhThrewBefore = false;
    try {
      validateCvSectionOrder(html, cvMarkdown);
    } catch {
      zhThrewBefore = true;
    }
    if (!zhThrewBefore) {
      fail(`${label}: the scrambled CV was not rejected — the end-to-end assertion proves nothing`);
      continue;
    }
    try {
      validateCvSectionOrder(run.value, cvMarkdown);
    } catch (e) {
      fail(`${label}: the guard still rejected the reordered CV: ${e.message}`);
      continue;
    }
    pass(`${label}: cv.sections reorders a Chinese CV and the section-order guard then accepts it`);
  }

  const zhKeyCases = [
    ['個人簡介', 'summary'], ['个人简介', 'summary'],
    ['核心競爭力', 'competencies'], ['核心竞争力', 'competencies'],
    ['工作經驗', 'experience'], ['工作经验', 'experience'],
    ['專案經驗', 'projects'], ['项目经验', 'projects'],
    ['教育背景', 'education'], ['教育经历', 'education'],
    ['專業證照', 'certifications'], ['资格认证', 'certifications'],
    ['獲獎', 'awards'], ['荣誉', 'awards'],
    ['技術能力', 'skills'], ['专长', 'skills'],
    ['興趣', 'interests'], ['兴趣', 'interests'],
    // NFD folding must leave Han characters unchanged.
    ['專業摘要', 'summary'],
  ];
  const ZH_TITLES = [
    ['个人简介', 'summary'], ['核心能力', 'competencies'], ['工作经历', 'experience'],
    ['精选项目', 'projects'], ['教育经历', 'education'], ['认证', 'certifications'],
    ['技术栈', 'skills'],
  ];
  zhKeyCases.push(...ZH_TITLES);

  const zhKeyFailures = zhKeyCases.filter(([title, expected]) => sectionKey(title) !== expected);
  if (zhKeyFailures.length === 0) {
    pass(`sectionKey resolves all ${zhKeyCases.length} Traditional/Simplified heading spellings`);
  } else {
    fail(`sectionKey missed: ${zhKeyFailures.map(([t, e]) => `"${t}" => "${sectionKey(t)}" (expected "${e}")`).join(', ')}`);
  }
} catch (e) {
  fail(`cv-section-order tests crashed: ${e.message}`);
}


// cv.sections is read from the workspace profile, not the one beside the script. Only the
// external workspace has a profile here.
{
  // Not the checkout's output/: an interrupted run would leave the fixture there.
  const outputRoot = join(SANDBOX_DATA_ROOT, 'output');
  mkdirSync(outputRoot, { recursive: true });
  // realpathSync: a symlinked output/ makes generate-pdf.mjs's isMain guard false.
  const sandbox = realpathSync(mkdtempSync(join(outputRoot, 'section-order-anchor-')));
  try {
    const script = join(sandbox, 'engine/generate-pdf.mjs');
    mkdirSync(join(sandbox, 'engine', 'lib'), { recursive: true });
    for (const f of [
      'engine/generate-pdf.mjs', 'engine/cv-experience-order.mjs', 'engine/theme-style.mjs', 'engine/tracker-utils.mjs',
      'engine/tracker-parse.mjs', 'engine/tracker-aliases.json', 'engine/pipeline-lock.mjs',
      'engine/cv-sections-core.mjs',
    ]) {
      copyFileSync(join(ROOT, f), join(sandbox, f));
    }
    // The copy needs what generate-pdf.mjs imports beside it.
    copyFileSync(join(ROOT, 'engine/path-resolver.mjs'), join(sandbox, 'engine/path-resolver.mjs'));
    copyFileSync(join(ROOT, 'engine', 'lib', 'is-main-module.mjs'), join(sandbox, 'engine', 'lib', 'is-main-module.mjs'));
    copyFileSync(join(ROOT, 'engine', 'lib', 'page-format.mjs'), join(sandbox, 'engine', 'lib', 'page-format.mjs'));
    copyFileSync(join(ROOT, 'engine', 'lib', 'cv-section-aliases.mjs'), join(sandbox, 'engine', 'lib', 'cv-section-aliases.mjs'));
    copyFileSync(join(ROOT, 'engine', 'lib', 'cv-markdown.mjs'), join(sandbox, 'engine', 'lib', 'cv-markdown.mjs'));
    copyFileSync(join(ROOT, 'engine', 'lib', 'browser-launch.mjs'), join(sandbox, 'engine', 'lib', 'browser-launch.mjs'));
    copyFileSync(join(ROOT, 'engine', 'lib', 'dir-lock.mjs'), join(sandbox, 'engine', 'lib', 'dir-lock.mjs'));
    copyFileSync(join(ROOT, 'engine', 'lib', 'rename-retry.mjs'), join(sandbox, 'engine', 'lib', 'rename-retry.mjs'));
    copyFileSync(join(ROOT, 'engine', 'lib', 'lock-path.mjs'), join(sandbox, 'engine', 'lib', 'lock-path.mjs'));
    copyFileSync(join(ROOT, 'engine', 'lib', 'yaml-document.mjs'), join(sandbox, 'engine', 'lib', 'yaml-document.mjs'));
    copyFileSync(join(ROOT, 'engine', 'lib', 'local-today.mjs'), join(sandbox, 'engine', 'lib', 'local-today.mjs'));

    // js-yaml is found from the sandbox's real path, which may be outside the checkout.
    linkRepoPackage(sandbox, 'js-yaml');

    const ws = join(sandbox, 'ws');
    mkdirSync(join(ws, 'data'), { recursive: true });
    mkdirSync(join(ws, 'config'), { recursive: true });
    writeFileSync(join(ws, 'data', 'applications.md'), '# Applications Tracker\n', 'utf-8');
    writeFileSync(join(ws, 'data', 'pdf-index.tsv'), '', 'utf-8');
    writeFileSync(
      join(ws, 'config', 'profile.yml'),
      'cv:\n  sections:\n    - education\n    - experience\n',
      'utf-8',
    );
    writeFileSync(join(ws, 'in.html'), FIXTURE, 'utf-8');

    const playwrightStub = join(sandbox, 'node_modules', 'playwright');
    mkdirSync(playwrightStub, { recursive: true });
    writeFileSync(join(playwrightStub, 'package.json'), JSON.stringify({
      name: 'playwright', type: 'module', exports: './index.js',
    }), 'utf-8');
    writeFileSync(join(playwrightStub, 'index.js'), `
import { readFile } from 'fs/promises';
function twoPagePdf(markerText) {
  const marker = Buffer.from(markerText, 'utf-8').toString('base64');
  return Buffer.from(\`%PDF-1.7
1 0 obj
<< /Type /Catalog /Pages 2 0 R >>
endobj
2 0 obj
<< /Type /Pages /Count 2 /Kids [3 0 R 4 0 R] >>
endobj
3 0 obj
<< /Type /Page /Parent 2 0 R /Marker (\${marker}) >>
endobj
4 0 obj
<< /Type /Page /Parent 2 0 R >>
endobj
%%EOF\`, 'latin1');
}
function makePage() {
  let rendered = '';
  return {
    async goto(url) { rendered = await readFile(new URL(url), 'utf-8'); },
    async evaluate() {},
    async pdf() { return twoPagePdf(rendered); },
    async close() {},
  };
}
export const chromium = {
  async launch() {
    return {
      async newContext() {
        return { async newPage() { return makePage(); }, async close() {} };
      },
      async newPage() { return makePage(); },
      async close() {},
    };
  },
};
`, 'utf-8');

    const run = spawnSync(NODE, [script, 'in.html', 'out/in.pdf'], {
      cwd: sandbox,
      encoding: 'utf-8',
      timeout: 60_000,
      env: ownRootEnv({ CALLBACK_TRACKER: join(ws, 'data', 'applications.md') }),
    });
    const outPdf = join(ws, 'out', 'in.pdf');

    if (!existsSync(outPdf)) {
      fail(`workspace-anchored render produced no PDF: ${(run.stdout || '') + (run.stderr || '')}`);
    } else {
      const pdf = readFileSync(outPdf).toString('latin1');
      const m = pdf.match(/\/Marker \(([^)]*)\)/);
      const printed = m ? Buffer.from(m[1], 'base64').toString('utf-8') : '';
      const titles = renderedTitles(printed);
      const iEdu = titles.indexOf('Education');
      const iExp = titles.indexOf('Work Experience');
      if (existsSync(join(sandbox, 'config', 'profile.yml'))) {
        fail('a profile exists beside the script — the __dirname anchor would find it and the assertion would prove nothing');
      } else if (iEdu === -1 || iExp === -1) {
        fail(`could not read both section titles back out (got ${titles.join(' -> ') || 'nothing'})`);
      } else if (iEdu < iExp) {
        pass('cv.sections is read from the workspace profile when CALLBACK_TRACKER moves the workspace off __dirname');
      } else {
        fail(`the workspace profile was ignored: printed order was ${titles.join(' -> ')}`);
      }
    }
  } catch (e) {
    fail(`workspace-anchor test crashed: ${e.message}`);
  } finally {
    rmSync(sandbox, { recursive: true, force: true });
  }
}


// Configured names reach the terminal too. Every warning site an arbitrary name can reach is
// exercised; the others only ever see a canonical key. The hostile names are built at
// runtime so this file is safe to cat.
{
  const { reorderCvSections: reorder } =
    await import(pathToFileURL(join(ROOT, 'engine/generate-pdf.mjs')).href);

  const esc = String.fromCharCode(0x1b);
  const ESC = esc + '[31mFAKE-ERROR' + esc + '[0m';
  const RTL = 'testing' + String.fromCharCode(0x202e);
  const LONG = 'z'.repeat(200);
  // With a double quote: the shape that defeats a lazy extractor.
  const QLONG = 'aa"' + 'z'.repeat(200);

  const CONTROLS = new RegExp('[\u0000-\u001f\u007f-\u009f]');
  const BIDI = new RegExp('[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]');
  // Mirrors DISPLAY_TITLE_MAX. "The full name is absent" alone passes with any truncation.
  const NAME_MAX = 60;
  const quotedName = (w) => {
    // Greedy to the last quote: a name may carry one, and each warning quotes it once.
    const m = w.match(/lists (?:only )?"(.*)"/);
    return m ? [...m[1]] : null;   // spread: code points, not UTF-16 units
  };

  const sites = [
    // Returns early through its own warning.
    { site: 'single-name', order: [ESC] },
    // The first ESC is not a section, the second is a duplicate: both sites fire.
    { site: 'duplicate-name', order: ['skills', ESC, ESC] },
    { site: 'not-a-CV-section', order: ['skills', ESC, RTL, LONG, QLONG] },
  ];

  const failures = [];
  for (const { site, order } of sites) {
    const { warnings } = captureWarnings(() => reorder(FIXTURE, order));
    if (warnings.length === 0) {
      failures.push(site + ' emitted no warning (nothing was asserted)');
      continue;
    }
    // Each warning on its own: joining adds a newline, which the control check would report.
    const leaks = [];
    if (warnings.some(w => CONTROLS.test(w))) leaks.push('C0/C1 control');
    if (warnings.some(w => BIDI.test(w))) leaks.push('bidi override');
    if (warnings.some(w => w.includes(LONG))) leaks.push('untruncated name');

    // A site that quotes no name counts as a failure.
    const quoted = warnings.map(quotedName).filter(Boolean);
    if (quoted.length === 0) {
      leaks.push('no quoted name found (length bound asserted nothing)');
    } else {
      const over = quoted.map(cp => cp.length).filter(n => n > NAME_MAX);
      if (over.length > 0) leaks.push('name over ' + NAME_MAX + ' code points (' + over.join(', ') + ')');
    }
    if (leaks.length > 0) failures.push(site + ': ' + leaks.join(', '));
  }

  if (failures.length === 0) {
    pass('cv.sections names are sanitized and length-bounded at every warning site a config string can reach');
  } else {
    fail('configured name reached a warning unsanitized -- ' + failures.join(' | '));
  }
}
