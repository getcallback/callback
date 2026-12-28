// An optional CV section with no entries must go, header and all (cv-sections-core.mjs cuts from marker to marker).
// Skills is last in the shipped templates and the summary first, so neither may run to the end of the file:
// they stop only at a following marker, and without one the template stays as it is.
import { readFileSync, readdirSync } from 'fs';
import { join } from 'path';
import { pass, fail, ROOT } from './helpers.mjs';
import { stripEmptySections, isEmptySection, isEmptyRenderedSection, stripEmptyRenderedSections } from '../engine/cv-sections-core.mjs';

console.log('\ncv-sections-core.mjs — optional sections leave no bare header');

const EMPTY = { summary: '', competencies: [], experience: [], projects: [], education: [], certifications: [], awards: [], interests: [], skills: [] };
const FULL = {
  summary: 'Summary.',
  competencies: ['Tag'],
  experience: [{ company: 'E' }],
  projects: [{ name: 'P' }],
  education: [{ degree: 'D' }],
  certifications: [{ title: 'C' }],
  awards: [{ title: 'A' }],
  interests: ['Chess'],
  skills: [{ category: 'S', items: 'x' }],
};

function check(label, actual, expected) {
  if (actual === expected) pass(label);
  else fail(`${label} — expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

// The shipped templates, so a renamed or moved marker fails here. `after` must survive every strip.
// (now-strippable) SKILLS marker or its content.
const TEMPLATES = [
  { file: 'templates/cv-template.html', after: '<!-- END -->', hasCertifications: true, hasCompetencies: true, hasInterests: true },
];

// A shipped CV template (one with {{EXPERIENCE}}) must not be left out of the hand written list.
// known by the `{{EXPERIENCE}}` placeholder.
const shippedCvTemplates = readdirSync(join(ROOT, 'templates'))
  .filter((f) => f.endsWith('.html'))
  .filter((f) => readFileSync(join(ROOT, 'templates', f), 'utf-8').includes('{{EXPERIENCE}}'))
  .map((f) => `templates/${f}`)
  .sort();
const covered = new Set(TEMPLATES.map((t) => t.file));
const uncovered = shippedCvTemplates.filter((f) => !covered.has(f));
const phantom = [...covered].filter((f) => !shippedCvTemplates.includes(f));

if (uncovered.length === 0) pass(`every shipped CV template is in the matrix (${shippedCvTemplates.length} on disk)`);
else fail(`shipped CV templates missing from TEMPLATES — they run zero assertions: ${uncovered.join(', ')}`);

if (phantom.length === 0) pass('every template in the matrix exists on disk');
else fail(`TEMPLATES names templates that are not on disk: ${phantom.join(', ')}`);

for (const { file, after, hasCertifications, hasCompetencies, hasInterests } of TEMPLATES) {
  const template = readFileSync(join(ROOT, file), 'utf-8');
  const name = file.split('/').pop();
  const closingSkeleton = '</body>\n</html>';

  const stripped = stripEmptySections(template, EMPTY);
  const projectsMarker = '<!-- PROJECTS -->';
  const educationMarker = '<!-- EDUCATION -->';
  const certificationsMarker = '<!-- CERTIFICATIONS -->';
  const competenciesMarker = '<!-- CORE COMPETENCIES -->';
  const awardsMarker = '<!-- AWARDS -->';
  const interestsMarker = '<!-- INTERESTS -->';
  const skillsMarker = '<!-- SKILLS -->';
  const experienceMarker = '<!-- WORK EXPERIENCE -->';

  check(`${name}: empty payload removes the projects block`, stripped.includes(projectsMarker), false);
  check(`${name}: empty payload removes the education block`, stripped.includes(educationMarker), false);
  if (hasCertifications) {
    check(`${name}: empty payload removes the certifications block`, stripped.includes(certificationsMarker), false);
  }
  if (hasCompetencies) {
    check(`${name}: empty payload removes the competencies block`, stripped.includes(competenciesMarker), false);
  }
  check(`${name}: empty payload removes the awards block`, stripped.includes(awardsMarker), false);
  if (hasInterests) {
    check(`${name}: empty payload removes the interests block`, stripped.includes(interestsMarker), false);
  }
  check(`${name}: empty payload removes the skills block`, stripped.includes(skillsMarker), false);
  check(`${name}: empty payload removes the work-experience block`, stripped.includes(experienceMarker), false);
  check(`${name}: the trailing sentinel survives`, stripped.includes(after), true);
  check(`${name}: the closing document skeleton survives`, stripped.trimEnd().endsWith(closingSkeleton), true);
  check(`${name}: empty payload removes {{EXPERIENCE}} with its block`, stripped.includes('{{EXPERIENCE}}'), false);
  const summaryMarker = '<!-- PROFESSIONAL SUMMARY -->';
  check(`${name}: empty payload removes the summary block`, stripped.includes(summaryMarker), false);
  check(`${name}: empty payload removes the summary heading with its block`, stripped.includes('{{SECTION_SUMMARY}}'), false);
  check(`${name}: empty payload removes {{SUMMARY_TEXT}} with its block`, stripped.includes('{{SUMMARY_TEXT}}'), false);

  check(`${name}: populated payload leaves the template unchanged`,
    stripEmptySections(template, FULL) === template, true);

  const onlyEdu = stripEmptySections(template, { ...FULL, education: [] });
  check(`${name}: empty education alone keeps projects`, onlyEdu.includes(projectsMarker), true);
  check(`${name}: empty education alone drops education`, onlyEdu.includes(educationMarker), false);
  check(`${name}: empty education alone keeps awards`, onlyEdu.includes(awardsMarker), true);
  check(`${name}: empty education alone keeps skills`, onlyEdu.includes(skillsMarker), true);
  if (hasCompetencies) {
    check(`${name}: empty education alone keeps competencies`, onlyEdu.includes(competenciesMarker), true);
  }
  if (hasCertifications) {
    check(`${name}: empty education alone keeps certifications`, onlyEdu.includes(certificationsMarker), true);

    const onlyCert = stripEmptySections(template, { ...FULL, certifications: [] });
    check(`${name}: empty certifications alone keeps projects`, onlyCert.includes(projectsMarker), true);
    check(`${name}: empty certifications alone keeps education`, onlyCert.includes(educationMarker), true);
    check(`${name}: empty certifications alone drops certifications`, onlyCert.includes(certificationsMarker), false);
    check(`${name}: empty certifications alone keeps awards`, onlyCert.includes(awardsMarker), true);
    check(`${name}: empty certifications alone keeps skills`, onlyCert.includes(skillsMarker), true);
  }

  const onlyAwards = stripEmptySections(template, { ...FULL, awards: [] });
  check(`${name}: empty awards alone keeps projects`, onlyAwards.includes(projectsMarker), true);
  check(`${name}: empty awards alone keeps education`, onlyAwards.includes(educationMarker), true);
  check(`${name}: empty awards alone drops awards`, onlyAwards.includes(awardsMarker), false);
  check(`${name}: empty awards alone keeps the section after it`, onlyAwards.includes(after), true);
  check(`${name}: empty awards alone keeps skills`, onlyAwards.includes(skillsMarker), true);
  if (hasCertifications) {
    check(`${name}: empty awards alone keeps certifications`, onlyAwards.includes(certificationsMarker), true);
  }
  if (hasInterests) {
    check(`${name}: empty awards alone keeps interests`, onlyAwards.includes(interestsMarker), true);
  }

  // Interests sits right before Skills, the last section.
  if (hasInterests) {
    const onlyInterests = stripEmptySections(template, { ...FULL, interests: [] });
    check(`${name}: empty interests alone keeps awards`, onlyInterests.includes(awardsMarker), true);
    check(`${name}: empty interests alone drops interests`, onlyInterests.includes(interestsMarker), false);
    check(`${name}: empty interests alone keeps skills`, onlyInterests.includes(skillsMarker), true);
    check(`${name}: empty interests alone keeps the closing document skeleton`,
      onlyInterests.trimEnd().endsWith(closingSkeleton), true);

    const withoutInterests = { ...FULL };
    delete withoutInterests.interests;
    const omittedInterests = stripEmptySections(template, withoutInterests);
    check(`${name}: omitted interests key removes the interests block`, omittedInterests.includes(interestsMarker), false);
    check(`${name}: omitted interests key keeps skills`, omittedInterests.includes(skillsMarker), true);
    check(`${name}: omitted interests key keeps the closing document skeleton`,
      omittedInterests.trimEnd().endsWith(closingSkeleton), true);
  }

  for (const [label, summary] of [['empty', ''], ['whitespace-only', ' \n\t '], ['omitted', undefined]]) {
    const payload = { ...FULL, summary };
    if (summary === undefined) delete payload.summary;
    const onlySummary = stripEmptySections(template, payload);
    check(`${name}: ${label} summary alone drops the summary block`, onlySummary.includes(summaryMarker), false);
    check(`${name}: ${label} summary alone keeps the header`, onlySummary.includes('<!-- HEADER -->'), true);
    check(`${name}: ${label} summary alone keeps competencies`, onlySummary.includes(competenciesMarker), true);
    check(`${name}: ${label} summary alone keeps {{EXPERIENCE}}`, onlySummary.includes('{{EXPERIENCE}}'), true);
    check(`${name}: ${label} summary alone keeps the closing document skeleton`,
      onlySummary.trimEnd().endsWith(closingSkeleton), true);
  }

  check(`${name}: a numeric summary keeps the summary block`,
    stripEmptySections(template, { ...FULL, summary: 2026 }).includes(summaryMarker), true);
  check(`${name}: a summary of 0 keeps the summary block`,
    stripEmptySections(template, { ...FULL, summary: 0 }).includes(summaryMarker), true);

  const noOpening = stripEmptySections(template, { ...FULL, summary: '', competencies: [] });
  check(`${name}: empty summary+competencies drops the summary`, noOpening.includes(summaryMarker), false);
  check(`${name}: empty summary+competencies drops competencies`, noOpening.includes(competenciesMarker), false);
  check(`${name}: empty summary+competencies keeps the work-experience marker`, noOpening.includes(experienceMarker), true);
  check(`${name}: empty summary+competencies keeps {{EXPERIENCE}}`, noOpening.includes('{{EXPERIENCE}}'), true);

  if (hasCompetencies) {
    const onlyComp = stripEmptySections(template, { ...FULL, competencies: [] });
    check(`${name}: empty competencies alone drops competencies`, onlyComp.includes(competenciesMarker), false);
    check(`${name}: empty competencies alone keeps the work-experience marker`, onlyComp.includes('<!-- WORK EXPERIENCE -->'), true);
    check(`${name}: empty competencies alone keeps {{EXPERIENCE}}`, onlyComp.includes('{{EXPERIENCE}}'), true);
    check(`${name}: empty competencies alone keeps projects`, onlyComp.includes(projectsMarker), true);
    check(`${name}: empty competencies alone keeps awards`, onlyComp.includes(awardsMarker), true);
    check(`${name}: empty competencies alone keeps skills`, onlyComp.includes(skillsMarker), true);
  }

  // Every neighbour is checked, not only the next one.
  const onlyExp = stripEmptySections(template, { ...FULL, experience: [] });
  check(`${name}: empty experience alone drops the work-experience marker`, onlyExp.includes(experienceMarker), false);
  check(`${name}: empty experience alone drops {{EXPERIENCE}}`, onlyExp.includes('{{EXPERIENCE}}'), false);
  check(`${name}: empty experience alone keeps projects`, onlyExp.includes(projectsMarker), true);
  check(`${name}: empty experience alone keeps education`, onlyExp.includes(educationMarker), true);
  check(`${name}: empty experience alone keeps awards`, onlyExp.includes(awardsMarker), true);
  check(`${name}: empty experience alone keeps skills`, onlyExp.includes(skillsMarker), true);
  check(`${name}: empty experience alone keeps the closing document skeleton`,
    onlyExp.trimEnd().endsWith(closingSkeleton), true);
  if (hasCompetencies) {
    check(`${name}: empty experience alone keeps competencies`, onlyExp.includes(competenciesMarker), true);
  }
  if (hasCertifications) {
    check(`${name}: empty experience alone keeps certifications`, onlyExp.includes(certificationsMarker), true);
  }

  // A student's CV: two empty sections side by side, so the second loses the marker it would stop at.
  if (hasCompetencies) {
    const newGrad = stripEmptySections(template, { ...FULL, competencies: [], experience: [] });
    check(`${name}: new-grad payload drops competencies`, newGrad.includes(competenciesMarker), false);
    check(`${name}: new-grad payload drops work experience`, newGrad.includes(experienceMarker), false);
    check(`${name}: new-grad payload keeps projects`, newGrad.includes(projectsMarker), true);
    check(`${name}: new-grad payload keeps education`, newGrad.includes(educationMarker), true);
    check(`${name}: new-grad payload keeps skills`, newGrad.includes(skillsMarker), true);
    check(`${name}: new-grad payload keeps the closing document skeleton`,
      newGrad.trimEnd().endsWith(closingSkeleton), true);
  }

  const withoutExperience = { ...FULL };
  delete withoutExperience.experience;
  const omittedExperience = stripEmptySections(template, withoutExperience);
  check(`${name}: omitted experience key removes the work-experience block`,
    omittedExperience.includes(experienceMarker), false);
  check(`${name}: omitted experience key keeps projects`, omittedExperience.includes(projectsMarker), true);
  check(`${name}: omitted experience key keeps the closing document skeleton`,
    omittedExperience.trimEnd().endsWith(closingSkeleton), true);

  const onlySkills = stripEmptySections(template, { ...FULL, skills: [] });
  check(`${name}: empty skills alone keeps projects`, onlySkills.includes(projectsMarker), true);
  check(`${name}: empty skills alone keeps education`, onlySkills.includes(educationMarker), true);
  check(`${name}: empty skills alone keeps awards`, onlySkills.includes(awardsMarker), true);
  check(`${name}: empty skills alone drops skills`, onlySkills.includes(skillsMarker), false);
  check(`${name}: empty skills alone keeps the closing document skeleton`,
    onlySkills.trimEnd().endsWith(closingSkeleton), true);
  if (hasCompetencies) {
    check(`${name}: empty skills alone keeps competencies`, onlySkills.includes(competenciesMarker), true);
  }
  if (hasCertifications) {
    check(`${name}: empty skills alone keeps certifications`, onlySkills.includes(certificationsMarker), true);
  }
  if (hasInterests) {
    check(`${name}: empty skills alone keeps interests`, onlySkills.includes(interestsMarker), true);

    const bothEmpty = stripEmptySections(template, { ...FULL, interests: [], skills: [] });
    check(`${name}: empty interests+skills drops interests`, bothEmpty.includes(interestsMarker), false);
    check(`${name}: empty interests+skills drops skills`, bothEmpty.includes(skillsMarker), false);
    check(`${name}: empty interests+skills keeps awards`, bothEmpty.includes(awardsMarker), true);
    check(`${name}: empty interests+skills keeps the closing document skeleton`,
      bothEmpty.trimEnd().endsWith(closingSkeleton), true);
  }

  const withoutSkills = { ...FULL };
  delete withoutSkills.skills;
  const omittedSkills = stripEmptySections(template, withoutSkills);
  check(`${name}: omitted skills key removes the skills block`, omittedSkills.includes(skillsMarker), false);
  check(`${name}: omitted skills key keeps the closing document skeleton`,
    omittedSkills.trimEnd().endsWith(closingSkeleton), true);

  // A template pack without the Skills sentinel is valid: the strip must do nothing. `after` is the sentinel.
  const noSentinel = template.replace(after, '');
  check(`${name}: fixture actually dropped the sentinel`, noSentinel.includes(after), false);
  const strippedNoSentinel = stripEmptySections(noSentinel, { ...FULL, skills: [] });
  check(`${name}: no sentinel + empty skills leaves the template untouched (fail-safe)`,
    strippedNoSentinel === noSentinel, true);
  check(`${name}: no sentinel + empty skills keeps the closing document skeleton`,
    strippedNoSentinel.trimEnd().endsWith(closingSkeleton), true);
  check(`${name}: no sentinel + empty skills keeps {{EXPERIENCE}}`,
    strippedNoSentinel.includes('{{EXPERIENCE}}'), true);
}

// An ordinary comment in a section is not a boundary.
const internalComment = [
  '<!-- PROJECTS -->',
  '<div class="section">',
  '  <!-- Main block -->',
  '  <div class="section-title">Projects</div>',
  '</div>',
  '<!-- EDUCATION -->',
  'keep me',
].join('\n');
// Only projects is empty: with EDUCATION empty too, a strip that ran too far would look right.
check('an ordinary comment inside the body is not treated as a boundary',
  stripEmptySections(internalComment, { projects: [], education: [{ degree: 'D' }] }),
  '<!-- EDUCATION -->\nkeep me');

// A last section has only the end of input to stop at.
check('html: a trailing optional section is removed at end of template',
  stripEmptySections('<!-- HEADER -->\nkeep\n<!-- PROJECTS -->\n<div>drop</div>\n', EMPTY).trim(),
  '<!-- HEADER -->\nkeep');

const SKILLS_WITH_SENTINEL = '<html><body><div>\n  <!-- SKILLS -->\n  <div>skills</div>\n  <!-- END -->\n</div></body></html>';
const SKILLS_NO_SENTINEL = '<html><body><div>\n  <!-- SKILLS -->\n  <div>skills</div>\n</div></body></html>';

const withSentinel = stripEmptySections(SKILLS_WITH_SENTINEL, EMPTY);
check('html: with the sentinel, empty skills is stripped', withSentinel.includes('<!-- SKILLS -->'), false);
check('html: with the sentinel, the closing skeleton survives', withSentinel.includes('</body></html>'), true);

const withoutSentinel = stripEmptySections(SKILLS_NO_SENTINEL, EMPTY);
check('html: with no sentinel, empty skills is a no-op (fail-safe, bare header beats truncation)',
  withoutSentinel, SKILLS_NO_SENTINEL);
check('html: with no sentinel, the closing skeleton survives', withoutSentinel.includes('</body></html>'), true);

// Nothing is marked after the summary, so stripping to the end would take the experience with it.
const SUMMARY_NO_FOLLOWING_MARKER = [
  '<html><body>',
  '<!-- PROFESSIONAL SUMMARY -->',
  '<div>{{SUMMARY_TEXT}}</div>',
  '<div>{{EXPERIENCE}}</div>',
  '</body></html>',
].join('\n');
check('html: an empty summary with no following marker leaves the template untouched (fail-safe)',
  stripEmptySections(SUMMARY_NO_FOLLOWING_MARKER, { ...FULL, summary: '' }), SUMMARY_NO_FOLLOWING_MARKER);
// With a marker after it the summary does strip.
check('html: the same summary with a following marker is stripped up to that marker',
  stripEmptySections(
    SUMMARY_NO_FOLLOWING_MARKER.replace('<div>{{EXPERIENCE}}', '<!-- WORK EXPERIENCE -->\n<div>{{EXPERIENCE}}'),
    { ...FULL, summary: '' }),
  '<html><body>\n<!-- WORK EXPERIENCE -->\n<div>{{EXPERIENCE}}</div>\n</body></html>');

// The END sentinel is not a section: stopping there would take an unmarked experience block too.
const SUMMARY_THEN_UNMARKED_EXPERIENCE = [
  '<html><body>',
  '<!-- PROFESSIONAL SUMMARY -->',
  '<div>{{SUMMARY_TEXT}}</div>',
  '<div>{{EXPERIENCE}}</div>',
  '<!-- END -->',
  '</body></html>',
].join('\n');
check('html: an empty summary does not run on to <!-- END --> and take an unmarked {{EXPERIENCE}} with it',
  stripEmptySections(SUMMARY_THEN_UNMARKED_EXPERIENCE, { ...FULL, summary: '' }), SUMMARY_THEN_UNMARKED_EXPERIENCE);
check('html: the same template with a section marker before <!-- END --> still strips the summary',
  stripEmptySections(
    SUMMARY_THEN_UNMARKED_EXPERIENCE.replace('<div>{{EXPERIENCE}}', '<!-- WORK EXPERIENCE -->\n<div>{{EXPERIENCE}}'),
    { ...FULL, summary: '' }),
  '<html><body>\n<!-- WORK EXPERIENCE -->\n<div>{{EXPERIENCE}}</div>\n<!-- END -->\n</body></html>');

check('isEmptySection: a numeric 0 summary is content', isEmptySection({ summary: 0 }, 'summary'), false);
check('isEmptySection: null, undefined, an object and blank text are empty',
  [null, undefined, {}, '', '  \n'].every((summary) => isEmptySection({ summary }, 'summary')), true);

// With Skills above Education, its boundary is the next section marker, not the sentinel far below.

const SKILLS_NOT_LAST_HTML = [
  '<html><body><div>',
  '<!-- SKILLS -->',
  '<div>{{SKILLS}}</div>',
  '<!-- EDUCATION -->',
  '<div>keep my degree</div>',
  '<!-- END -->',
  '</div></body></html>',
].join('\n');

const skillsNotLast = stripEmptySections(
  SKILLS_NOT_LAST_HTML, { ...FULL, skills: [] });
check('html: skills above education — the empty skills block goes',
  skillsNotLast.includes('<!-- SKILLS -->'), false);
check('html: skills above education — the populated education block survives',
  skillsNotLast.includes('keep my degree'), true);
check('html: skills above education — the sentinel survives',
  skillsNotLast.includes('<!-- END -->'), true);
check('html: skills above education — the closing skeleton survives',
  skillsNotLast.trimEnd().endsWith('</div></body></html>'), true);

const bothEmpty = [
  '<!-- PROJECTS -->',
  '<div>projects body</div>',
  '<!-- EDUCATION -->',
  '<div>education body</div>',
  '<!-- SKILLS -->',
  'skills',
  '<!-- END -->',
].join('\n');
check('both projects and education empty: neither body survives, skills and the sentinel do',
  stripEmptySections(bothEmpty, { projects: [], education: [], skills: [{ category: 'S', items: 'x' }] }),
  '<!-- SKILLS -->\nskills\n<!-- END -->');

check('projects, education, and skills all empty: only the sentinel survives',
  stripEmptySections(bothEmpty, EMPTY),
  '<!-- END -->');

check('an absent projects key is treated as empty',
  stripEmptySections(bothEmpty, {}),
  '<!-- END -->');

// The web PDF path has finished HTML and no payload: isEmptyRenderedSection reads it with the same patterns.

// The shipped template with every placeholder filled, projects, awards and interests left empty.
const AGENT_FILLED = {
  COMPETENCIES: '<span class="tag">Rust</span>',
  EXPERIENCE: '<div class="job"><div class="job-title">Engineer</div></div>',
  PROJECTS: '',
  EDUCATION: '<div class="edu">BSc, 2015</div>',
  CERTIFICATIONS: '<div class="cert">AWS SA</div>',
  AWARDS: '',
  INTERESTS: '',
  SKILLS: '<div class="skill">Languages: Rust, Go</div>',
};
const agentHtml = readFileSync(join(ROOT, 'templates/cv-template.html'), 'utf-8')
  .replace(/\{\{([A-Z_]+)\}\}/g, (whole, key) => {
    if (Object.hasOwn(AGENT_FILLED, key)) return AGENT_FILLED[key];
    // The headings must stay non empty, or an empty section would pass for the wrong reason.
    return key.startsWith('SECTION_') ? key.slice('SECTION_'.length) : 'x';
  });

for (const section of ['projects', 'awards', 'interests']) {
  check(`isEmptyRenderedSection: an agent-emitted ${section} section with nothing under its header reads empty`,
    isEmptyRenderedSection(agentHtml, section), true);
}
for (const section of ['summary', 'competencies', 'experience', 'education', 'certifications', 'skills']) {
  check(`isEmptyRenderedSection: a populated ${section} section does not read empty`,
    isEmptyRenderedSection(agentHtml, section), false);
}

const agentHtmlNoSummary = agentHtml.replace('<div class="summary-text">x</div>', '<div class="summary-text"></div>');
check('fixture actually emptied the agent-emitted summary', agentHtmlNoSummary !== agentHtml, true);
check('isEmptyRenderedSection: an agent-emitted summary with nothing under its header reads empty',
  isEmptyRenderedSection(agentHtmlNoSummary, 'summary'), true);
const strippedNoSummary = stripEmptyRenderedSections(agentHtmlNoSummary);
check('stripEmptyRenderedSections: an empty summary is removed from an agent-emitted CV',
  strippedNoSummary.includes('<!-- PROFESSIONAL SUMMARY -->'), false);
check('stripEmptyRenderedSections: removing the summary keeps the header and competencies',
  strippedNoSummary.includes('<!-- HEADER -->') && strippedNoSummary.includes('<!-- CORE COMPETENCIES -->'), true);

check('isEmptyRenderedSection: the section title alone is not content',
  isEmptyRenderedSection('<!-- PROJECTS -->\n<div class="section"><div class="section-title">Projects</div></div>\n<!-- EDUCATION -->', 'projects'), true);
check('isEmptyRenderedSection: a single-quoted section title alone is not content',
  isEmptyRenderedSection("<!-- PROJECTS -->\n<div class='section'><div class='section-title'>Projects</div></div>\n<!-- EDUCATION -->", 'projects'), true);
check('isEmptyRenderedSection: a plain heading tag alone is not content',
  isEmptyRenderedSection('<!-- PROJECTS -->\n<section><h2>Projects</h2></section>\n<!-- EDUCATION -->', 'projects'), true);
check('isEmptyRenderedSection: text under the heading is content',
  isEmptyRenderedSection('<!-- PROJECTS -->\n<section><h2>Projects</h2><p>Rescued a CLI</p></section>\n<!-- EDUCATION -->', 'projects'), false);
check('isEmptyRenderedSection: an absent section does not read empty',
  isEmptyRenderedSection('<!-- EDUCATION -->\n<div>Education</div>\n<!-- END -->', 'projects'), false);

const strippedRendered = stripEmptyRenderedSections(agentHtml);
for (const marker of ['<!-- PROJECTS -->', '<!-- AWARDS -->', '<!-- INTERESTS -->']) {
  check(`stripEmptyRenderedSections: ${marker} is removed from an agent-emitted CV`,
    strippedRendered.includes(marker), false);
}
for (const marker of ['<!-- PROFESSIONAL SUMMARY -->', '<!-- CORE COMPETENCIES -->', '<!-- WORK EXPERIENCE -->', '<!-- EDUCATION -->', '<!-- CERTIFICATIONS -->', '<!-- SKILLS -->']) {
  check(`stripEmptyRenderedSections: ${marker} survives with its content`,
    strippedRendered.includes(marker), true);
}
check('stripEmptyRenderedSections: the populated sections keep their bodies',
  ['Rust</span>', 'Engineer', 'BSc, 2015', 'AWS SA', 'Languages: Rust, Go'].every((t) => strippedRendered.includes(t)), true);
check('stripEmptyRenderedSections: the closing document skeleton survives',
  strippedRendered.includes('</body>\n</html>'), true);
check('stripEmptyRenderedSections: a CV with nothing empty comes out byte-identical',
  stripEmptyRenderedSections(strippedRendered), strippedRendered);
