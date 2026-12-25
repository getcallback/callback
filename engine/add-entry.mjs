/**
 * add-entry.mjs: puts one entry of markdown into the CV, once.
 *
 * Its caller (agent/grow.mjs) writes the entry, shows it and asks before anything
 * is saved. This only finds the section and leaves out what is already there. It
 * never makes up or rewrites a word.
 */

import { normalizeTextKey } from './tracker-parse.mjs';
import { boldLineText, headingText, isExperienceHeading, normalizePandocLine, parseCompanyHeading, toPlainText } from './lib/cv-markdown.mjs';
import { aliasSectionKey } from './lib/cv-section-aliases.mjs';

// Normalize a title/heading for duplicate detection: lowercase, collapse to
// letters and digits. "FraudShield", "Fraud-Shield", "fraud shield" all match.
//
// Delegates to the shared normalizeTextKey rather than keeping a private
// `[a-z0-9]` strip. That strip deleted every non-Latin character, so a CV
// written in Japanese, Russian or Hindi keyed EVERY heading and dedup key to
// '' — which made `add` unusable rather than inaccurate: the non-empty-dedupKey
// guard below rejected a key the user had actually supplied, and two different
// section headings both keying to '' matched each other, so an entry could land
// under the wrong heading.
//
// Latin behaviour is unchanged except that an accented word now keys
// faithfully: "Café" was truncated to "caf" (it never matched "Cafe" either
// way), and now keys as "café".
function normalizeKey(s) {
  return typeof s === 'string' ? normalizeTextKey(s) : '';
}

// Split a markdown doc into the block belonging to a `## <section>` heading:
// { before, heading, body, after }. `body` runs up to the next `## ` heading
// (or EOF). Returns null when the section is absent. Headings are read the
// way engine/lib/cv-markdown.mjs reads cv.md, so a Pandoc-converted
// `## **[Projects]{.smallcaps}**` or `## Projects {#projects}` is the
// Projects section rather than a reason to append a second one, and a heading
// indented up to three spaces both starts and ends a section.
const levelTwoHeading = (line) => headingText(normalizePandocLine(line), 2);

// The canonical section a heading names ('experience', 'projects', …), or
// null. "## Work Experience", "## Professional Experience" and "## Experience"
// are one section to the rest of the CV tooling, so they are one here too.
function sectionKind(text) {
  const title = String(text ?? '').trim().replace(/\s*[:\uFF1A]$/, '');
  if (isExperienceHeading(title)) return 'experience';
  return aliasSectionKey(title);
}

// A heading with the same name wins; failing that, the first heading that names
// the same section. The caller sends a role to `Work Experience`, and a CV
// whose section is `## Experience` got a second experience section at the end
// of the file, with the role dedup never seeing the roles already there.
export function locateSection(md, section) {
  const target = normalizeKey(section);
  const kind = sectionKind(section);
  const lines = md.split('\n');
  const headings = lines.map(levelTwoHeading);
  let i = headings.findIndex(h => h !== null && normalizeKey(h) === target);
  if (i === -1 && kind) i = headings.findIndex(h => h !== null && sectionKind(h) === kind);
  if (i === -1) return null;
  let end = i + 1;
  while (end < lines.length && headings[end] === null) end++;
  return {
    before: lines.slice(0, i).join('\n'),
    heading: lines[i],
    body: lines.slice(i + 1, end).join('\n'),
    after: lines.slice(end).join('\n'),
  };
}

// The identifiers an entry can be recognized by within a section: bold spans
// (**Name**) and any sub-headings (### / ####). Matching dedup against these
// discrete names — not the raw section text — stops a short key like "AI" from
// colliding with an unrelated substring (e.g. the "ai" inside "email").
export function extractIdentifiers(body) {
  const ids = [];
  for (const m of body.matchAll(/\*\*([^*]+)\*\*/g)) ids.push(m[1]);
  for (const m of body.matchAll(/^#{3,}\s+(.*\S)\s*$/gm)) ids.push(m[1]);
  return ids;
}

// A role's title line: `**Senior Engineer**`, or the bold run that opens
// `**Senior Engineer** · 2020 - 2022`. Null for any other line.
function roleTitleText(line) {
  const whole = boldLineText(line);
  if (whole !== null) return whole;
  const m = line.match(/^(\*\*|__)(.+?)\1/);
  return m ? toPlainText(m[2]) : null;
}

const isHeadingUpToLevel3 = (line) => [1, 2, 3].some(level => headingText(line, level) !== null);

// The roles in a block of cv.md lines: each `### Company — Location` heading
// with the titles under it, up to the next heading of level 3 or above. One
// employer block can hold several titles (a promotion), so `titles` is a list.
export function extractRoles(text) {
  const lines = text.split('\n').map(normalizePandocLine);
  const roles = [];
  let current = null;
  for (const line of lines) {
    const parsed = parseCompanyHeading(line);
    if (parsed) {
      current = { company: parsed.company, titles: [] };
      roles.push(current);
      continue;
    }
    if (isHeadingUpToLevel3(line)) { current = null; continue; }
    if (!current) continue;
    const title = roleTitleText(line.trim());
    if (title !== null) current.titles.push(title);
  }
  return roles;
}

// Does the named CV section already contain an entry matching dedupKey?
// Compares the key against each entry's identifier (normalized equality), not a
// substring of the whole section body.
//
// A role entry (`### Company — Location` then `**Title**`) is matched on the
// company and the title together instead. The whole heading never equals a
// dedupKey of "Globex" when the CV says `### Globex — Remote`, so the role was
// added twice; and a title alone matches another employer's role with the
// same title, so a new role was dropped as a duplicate. With no title in the
// entry, the company alone decides.
export function cvHasEntry(md, section, dedupKey, entry) {
  const key = normalizeKey(dedupKey);
  if (!key) return false;
  const loc = locateSection(md, section);
  if (!loc) return false;
  const [role] = typeof entry === 'string' ? extractRoles(entry) : [];
  if (role) {
    const company = normalizeKey(role.company);
    const title = role.titles.length ? normalizeKey(role.titles[0]) : null;
    return extractRoles(loc.body).some(existing =>
      normalizeKey(existing.company) === company
      && (title === null || existing.titles.some(t => normalizeKey(t) === title)));
  }
  return extractIdentifiers(loc.body).some(id => normalizeKey(id) === key);
}

// Insert a pre-formatted entry under `## <section>`, creating the section at
// end-of-file when absent. Trailing whitespace inside the section is trimmed so
// entries stack cleanly with a single blank line between the heading and body.
export function insertIntoCvSection(md, section, entry) {
  const block = entry.replace(/\s+$/, '');
  const loc = locateSection(md, section);
  if (!loc) {
    const base = md.replace(/\s+$/, '');
    return `${base}\n\n## ${section}\n\n${block}\n`;
  }
  const body = loc.body.replace(/\s+$/, '');
  const newBody = body ? `${body}\n${block}` : block;
  const parts = [loc.before, loc.heading, '', newBody, ''];
  const after = loc.after.replace(/^\n+/, '');
  const rebuilt = parts.join('\n') + (after ? `\n${after}` : '');
  return rebuilt.replace(/\n{3,}/g, '\n\n');
}

/**
 * The CV with the entry in its section, or null when it is already there.
 * A CRLF cv.md is edited as LF and written back as CRLF, so the inserted lines
 * match the file instead of leaving mixed line endings.
 */
export function addEntry(cv, { section, dedupKey, entry }) {
  if (typeof section !== 'string' || !section.trim() || /[\r\n]/.test(section) || typeof entry !== 'string' || !entry.trim()) {
    throw new Error('An entry needs the name of its section, on one line, and a text.');
  }
  // dedupKey is what keeps the same entry from being added twice.
  if (!normalizeKey(dedupKey)) throw new Error('An entry needs a non-empty dedupKey.');
  const lf = cv.replace(/\r\n/g, '\n');
  if (cvHasEntry(lf, section, dedupKey, entry)) return null;
  const out = insertIntoCvSection(lf, section, entry);
  return cv.includes('\r\n') ? out.replace(/\r?\n/g, '\r\n') : out;
}
