/**
 * add-entry.mjs: puts one entry of markdown into the CV, once. agent/grow.mjs writes it and asks the
 * person first. Nothing here makes up or rewrites a word.
 */

import { normalizeTextKey } from './tracker-parse.mjs';
import { boldLineText, headingText, isExperienceHeading, normalizePandocLine, parseCompanyHeading, toPlainText } from './lib/cv-markdown.mjs';
import { aliasSectionKey } from './lib/cv-section-aliases.mjs';

// "FraudShield", "Fraud-Shield" and "fraud shield" are one name. normalizeTextKey keeps every script:
// with [a-z0-9] alone, all headings of a Japanese CV would be the same empty key.
function normalizeKey(s) {
  return typeof s === 'string' ? normalizeTextKey(s) : '';
}

// Read like the rest of cv.md, so `## **[Projects]{.smallcaps}**` and `## Projects {#projects}` are the
// Projects section too.
const levelTwoHeading = (line) => headingText(normalizePandocLine(line), 2);

// The section a heading names, or null: "Work Experience" and "Experience" are one.
function sectionKind(text) {
  const title = String(text ?? '').trim().replace(/\s*[:\uFF1A]$/, '');
  if (isExperienceHeading(title)) return 'experience';
  return aliasSectionKey(title);
}

// The section with that name, else the first of the same kind: a role for `Work Experience` belongs under
// `## Experience`, where the roles are that it could repeat. Null when there is none.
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

// The names in a section: bold text and headings below it. Only these are compared, or a key such as "AI"
// would be found in "email".
function extractIdentifiers(body) {
  const ids = [];
  for (const m of body.matchAll(/\*\*([^*]+)\*\*/g)) ids.push(m[1]);
  for (const m of body.matchAll(/^#{3,}\s+(.*\S)\s*$/gm)) ids.push(m[1]);
  return ids;
}

// The title of a role: `**Senior Engineer**`, also with more behind it (`**Senior Engineer** · 2020 - 2022`).
function roleTitleText(line) {
  const whole = boldLineText(line);
  if (whole !== null) return whole;
  const m = line.match(/^(\*\*|__)(.+?)\1/);
  return m ? toPlainText(m[2]) : null;
}

const isHeadingUpToLevel3 = (line) => [1, 2, 3].some(level => headingText(line, level) !== null);

// The roles in a text: each `### Company — Location` with the titles under it. One company can have several.
function extractRoles(text) {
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

// Whether the section has this entry already. A role is compared by company and title together: a title
// alone also fits another employer's role, and a heading such as `### Globex — Remote` is never equal
// to "Globex". Without a title the company decides.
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

// Put the entry into its section, or into a new one at the end of the file.
function insertIntoCvSection(md, section, entry) {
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
 * The CV with the entry in its section, or null when it is already there. A CRLF file is worked on as LF
 * and goes back as CRLF, so its line endings do not get mixed.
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
