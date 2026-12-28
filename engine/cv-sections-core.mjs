// Takes an empty section out of a CV with its heading, for build-cv-html.mjs and generate-pdf.mjs.
//
// A section runs from its own marker to the next one. A marker is a comment in capitals
// (`<!-- WORK EXPERIENCE -->`); any other comment can stand inside a section and must not end it. No
// pattern names the section that follows, because that one can be gone already.
//
// Skills is last in every shipped template. Running to the end of the file would take `</body></html>`
// with it, so Skills ends only at a marker, and a template needs `<!-- END -->` after its last section
// (templates/README.md). Without one the bare heading stays, which is better than half a CV: never add
// `|$` to the Skills pattern.

// The next marker, or the end of the file.
const BOUNDARY = String.raw`(?=<!--\s+[A-Z][A-Z ]*-->|$)`;

// The next marker only, for Skills, see above.
const END_SENTINEL = String.raw`(?=<!--\s+[A-Z][A-Z ]*-->)`;
// For the summary, which comes first: the next section, not `<!-- END -->`, which can follow an
// experience section without a marker. That one would then go too.
const SECTION_ONLY = String.raw`(?=<!--\s+(?!END\s*-->)[A-Z][A-Z ]*-->)`;

const PATTERNS = {
  summary: new RegExp(String.raw`<!--\s+PROFESSIONAL SUMMARY\s+-->[\s\S]*?` + SECTION_ONLY),
  competencies: new RegExp(String.raw`<!--\s+CORE COMPETENCIES\s+-->[\s\S]*?` + BOUNDARY),
  experience: new RegExp(String.raw`<!--\s+WORK EXPERIENCE\s+-->[\s\S]*?` + BOUNDARY),
  projects: new RegExp(String.raw`<!--\s+PROJECTS\s+-->[\s\S]*?` + BOUNDARY),
  education: new RegExp(String.raw`<!--\s+EDUCATION\s+-->[\s\S]*?` + BOUNDARY),
  certifications: new RegExp(String.raw`<!--\s+CERTIFICATIONS\s+-->[\s\S]*?` + BOUNDARY),
  awards: new RegExp(String.raw`<!--\s+AWARDS\s+-->[\s\S]*?` + BOUNDARY),
  skills: new RegExp(String.raw`<!--\s+SKILLS\s+-->[\s\S]*?` + END_SENTINEL),
  interests: new RegExp(String.raw`<!--\s+INTERESTS\s+-->[\s\S]*?` + BOUNDARY),
};

const OPTIONAL_SECTIONS = ['summary', 'competencies', 'experience', 'projects', 'education', 'certifications', 'awards', 'interests', 'skills'];

// What a populated section has in it. A template may write a marker another way (`<!--Skills-->`), which
// ends no section here, so the pattern runs on into the next ones. Text that holds another populated
// section is therefore never removed: the bare heading stays, and so does the rest of the CV.
// The names mirror HTML_SECTION_SLOTS in build-cv-html.mjs.
const SECTION_TOKENS = {
  summary: 'SUMMARY_TEXT',
  competencies: 'COMPETENCIES',
  experience: 'EXPERIENCE',
  projects: 'PROJECTS',
  education: 'EDUCATION',
  certifications: 'CERTIFICATIONS',
  awards: 'AWARDS',
  interests: 'INTERESTS',
  skills: 'SKILLS',
};

// To find the marker of a following section in any case and spacing.
const SECTION_TITLES = {
  summary: 'PROFESSIONAL SUMMARY',
  competencies: 'CORE COMPETENCIES',
  experience: 'WORK EXPERIENCE',
  projects: 'PROJECTS',
  education: 'EDUCATION',
  certifications: 'CERTIFICATIONS',
  awards: 'AWARDS',
  interests: 'INTERESTS',
  skills: 'SKILLS',
};

// Only the start of the marker, because a pattern can stop in the middle of it.
const looseStartMarker = (section) => new RegExp(`<!--\\s*${SECTION_TITLES[section]}\\b`, 'i');

// Text with this in it is the end of the file and not a section.
const CLOSING_SKELETON = /<\/(?:body|html)\s*>/i;

function swallowsPopulatedSection(block, section, payload) {
  if (CLOSING_SKELETON.test(block)) return true;
  for (const other of OPTIONAL_SECTIONS) {
    if (other === section || isEmptySection(payload, other)) continue;
    if (block.includes(`{{${SECTION_TOKENS[other]}}}`)) return true;
    if (looseStartMarker(other).test(block)) return true;
  }
  return false;
}

// Text and not a list of entries.
const TEXT_SECTIONS = new Set(['summary']);

// stripEmptyRenderedSections() gives every section as a list, so that is checked first. Text is empty when
// it prints nothing; a number prints, 0 too.
export function isEmptySection(payload, section) {
  const value = payload?.[section];
  if (Array.isArray(value)) return value.length === 0;
  if (TEXT_SECTIONS.has(section)) return value == null || typeof value === 'object' || String(value).trim() === '';
  return true;
}

export function stripEmptySections(template, payload) {
  let out = template;
  for (const section of OPTIONAL_SECTIONS) {
    if (isEmptySection(payload, section)) {
      out = out.replace(PATTERNS[section], (block) =>
        (swallowsPopulatedSection(block, section, payload) ? block : ''));
    }
  }
  return out;
}

// For a finished page there is no payload to ask, so the page itself says what is empty. The same
// PATTERNS find a section and take it out.

// A section's title is no content. The shipped templates use `<div class="section-title">`, others a plain
// heading. Only the first one is taken out, so a heading inside the section counts as content.
const SECTION_HEADING_RE = new RegExp(
  String.raw`<(div|h[1-6])\b[^>]*class=["'][^"']*\bsection-title\b[^"']*["'][^>]*>[\s\S]*?<\/\1>` +
  String.raw`|<(h[1-6])\b[^>]*>[\s\S]*?<\/\2>`,
  'i',
);

// Whether the section is a title with nothing under it. False when the page has no such section.
export function isEmptyRenderedSection(html, section) {
  const block = html.match(PATTERNS[section]);
  if (!block) return false;
  const text = block[0]
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(SECTION_HEADING_RE, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;|\u00a0/g, ' ');
  return text.trim() === '';
}

// Judged on the page as it came in, so taking one section out does not change the answer for the next.
export function stripEmptyRenderedSections(html) {
  const derived = {};
  for (const section of OPTIONAL_SECTIONS) {
    derived[section] = isEmptyRenderedSection(html, section) ? [] : [section];
  }
  return stripEmptySections(html, derived);
}
