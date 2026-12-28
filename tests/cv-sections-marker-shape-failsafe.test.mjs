// tests/cv-sections-marker-shape-failsafe.test.mjs: a custom template whose next section marker is written
// another way (<!--Skills-->) must not lose content. The empty section is kept: a bare header is better
// than a cut CV.
import { pass, fail } from './helpers.mjs';
import { stripEmptySections } from '../engine/cv-sections-core.mjs';

console.log('\ncv-sections-core.mjs — a marker the boundary does not know is not a truncated CV');

function check(label, actual, expected) {
  if (actual === expected) pass(label);
  else fail(`${label} — expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

const CLOSING = '</body></html>';

// HTML: an empty section before one whose marker is written differently.

const lowercaseMarker = `<html><body>
<!-- WORK EXPERIENCE -->
<div>{{EXPERIENCE}}</div>
<!--Skills-->
<div>{{SKILLS}}</div>
</body></html>
`;

const unspacedMarker = `<html><body>
<!-- PROJECTS -->
<div>{{PROJECTS}}</div>
<!--CERTIFICATIONS-->
<div>{{CERTIFICATIONS}}</div>
</body></html>
`;

const mixedCaseMarker = `<html><body>
<!-- CORE COMPETENCIES -->
<div>{{COMPETENCIES}}</div>
<!-- Awards -->
<div>{{AWARDS}}</div>
</body></html>
`;

const noFollowingMarker = `<html><body>
<!-- AWARDS -->
<div>{{AWARDS}}</div>
</body></html>
`;

const emptyExperience = { experience: [], skills: [{ category: 'S', items: 'Go' }] };
const emptyProjects = { projects: [], certifications: [{ title: 'CKA' }] };
const emptyCompetencies = { competencies: [], awards: [{ title: 'A' }] };
const emptyAwards = { awards: [] };

// The template comes out unchanged.
check('html: a lowercase following marker keeps the populated section',
  stripEmptySections(lowercaseMarker, emptyExperience), lowercaseMarker);
check('html: an unspaced following marker keeps the populated section',
  stripEmptySections(unspacedMarker, emptyProjects), unspacedMarker);
check('html: a mixed-case following marker keeps the populated section',
  stripEmptySections(mixedCaseMarker, emptyCompetencies), mixedCaseMarker);
check('html: a template that ends after the empty section is left whole',
  stripEmptySections(noFollowingMarker, emptyAwards), noFollowingMarker);

check('html: the populated section is still there',
  stripEmptySections(lowercaseMarker, emptyExperience).includes('{{SKILLS}}'), true);
check('html: the closing tags are still there',
  stripEmptySections(lowercaseMarker, emptyExperience).includes(CLOSING), true);

const shippedShape = `<html><body>
<!-- WORK EXPERIENCE -->
<div>{{EXPERIENCE}}</div>
<!-- SKILLS -->
<div>{{SKILLS}}</div>
<!-- END -->
</body></html>
`;

const shippedStripped = stripEmptySections(shippedShape, emptyExperience);
check('html: a recognised marker still strips the empty section',
  shippedStripped.includes('WORK EXPERIENCE'), false);
check('html: the populated section behind it survives the strip',
  shippedStripped.includes('{{SKILLS}}'), true);
check('html: the strip leaves the rest of the document alone',
  shippedStripped.includes('<!-- SKILLS -->') && shippedStripped.includes('<!-- END -->'), true);

const inBodyComment = `<html><body>
<!-- AWARDS -->
<div><!-- note to self -->{{AWARDS}}</div>
<!-- SKILLS -->
<div>{{SKILLS}}</div>
</body></html>
`;

const inBodyStripped = stripEmptySections(inBodyComment, { awards: [], skills: [{ items: 'Go' }] });
check('html: an in-body comment does not stop the strip early',
  inBodyStripped.includes('note to self'), false);
check('html: the section after an in-body comment is untouched',
  inBodyStripped.includes('{{SKILLS}}'), true);
