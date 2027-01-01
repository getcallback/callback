#!/usr/bin/env node

// Builds the HTML of a CV: a small JSON file from Claude goes into the template (templates/cv-template.html, or another
// design). The tags, classes and escaping are all here, so Claude writes only the words. generate-pdf.mjs makes the PDF.
//
// A design can bring its own markup for a section in a sections/ folder beside the template (sections/experience.html).
// Without such a file the built-in markup is used. But a section that the template's manifest declares
// (lib/template-manifest.mjs) never falls back: a missing or broken file stops the build.

import { readFile, writeFile, stat, mkdir } from 'fs/promises';
import { existsSync, readFileSync, realpathSync } from 'fs';
import { resolve, dirname, basename, join, extname, isAbsolute } from 'path';
import { fileURLToPath } from 'url';
import { styleOf } from '../web/src/lib/cv-page/design.mjs';
import { placed, shortPlace, shownUrl, withBars } from '../web/src/lib/cv-page/one-row.mjs';
import { datesAlike } from '../web/src/lib/cv-page/periods.mjs';
import { loadYaml } from './lib/yaml-document.mjs';
import { isMainModule } from './lib/is-main-module.mjs';
import { stripEmptySections } from './cv-sections-core.mjs';
import { getCallbackRoot, getProfilePath } from './path-resolver.mjs';
import { validateLockedSections, sectionKey } from './generate-pdf.mjs';
import { readLockedSections } from './theme-style.mjs';
import { hasRequiredFields, templateSlotWarnings, validatePayload } from './lib/cv-payload-schema.mjs';
import { resolveTrackerPath, resolveWorkspaceRoot } from './tracker-utils.mjs';
import { PAGE_WIDTHS, resolvePageFormat } from './lib/page-format.mjs';
import { PARTIAL_SECTIONS, declaredSections, parseMeta } from './lib/template-manifest.mjs';

const CODE_ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const TEMPLATE_PATH = resolve(CODE_ROOT, 'templates', 'cv-template.html');
const CONTACT_ROW_RE = /<div class="contact-row">[\s\S]*?<\/div>/;
const TITLE_BLOCK_RE = /\n([ \t]*)\{\{TITLE_BLOCK\}\}/g;

const PHOTO_MIME_BY_EXT = new Map([
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.webp', 'image/webp'],
  ['.gif', 'image/gif'],
]);
const PHOTO_STYLES = new Set(['rounded', 'circle', 'square']);
const IMAGE_DATA_URL_RE = /^data:image\/(?:png|jpeg|webp|gif);base64,[a-z0-9+/=\s]+$/i;

const DEFAULT_SECTION_TITLES = {
  summary: 'Professional Summary',
  competencies: 'Core Competencies',
  experience: 'Work Experience',
  projects: 'Projects',
  education: 'Education',
  certifications: 'Certifications',
  awards: 'Awards & Honors',
  interests: 'Interests',
  skills: 'Skills',
};

// Braces too: a bullet that quotes {{ .Values.x }} must not become a placeholder.
function escapeHtml(text) {
  // Only a missing value or an object is blank. A number, like `year: 2024`, must show.
  if (text === null || text === undefined || typeof text === 'object') return '';
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/\{/g, '&#123;')
    .replace(/\}/g, '&#125;');
}

// Allows only the schemes of the contact row, completes a bare email or domain, and gives '' for the rest (javascript:).
function normalizeUrl(url) {
  if (typeof url !== 'string') return '';
  url = url.trim();
  if (!url) return '';
  // A line break in the href would split the tag, and the fact check in generate-pdf.mjs takes out tags line by line.
  if (/[\u0000-\u001f\u007f]/.test(url)) return '';
  const allowedSchemes = ['mailto:', 'tel:', 'http:', 'https:'];
  const lower = url.toLowerCase();
  const hasScheme = allowedSchemes.some(s => lower.startsWith(s));
  if (!hasScheme) {
    if (/^[a-z][a-z0-9+.-]*:/i.test(url)) {
      return '';
    }
    if (url.includes('@') && !url.includes('/')) {
      url = 'mailto:' + url;
    } else {
      url = 'https://' + url;
    }
  }
  return url;
}

function sanitizeUrl(url) {
  return escapeHtml(normalizeUrl(url));
}

function sanitizeImageSrc(src) {
  if (typeof src !== 'string') return '';
  const value = src.trim();
  if (IMAGE_DATA_URL_RE.test(value)) return escapeHtml(value);
  if (/^https?:\/\//i.test(value)) return sanitizeUrl(value);
  return '';
}

// Claude writes the payload after it read an untrusted posting, so a photo on this computer is read only when its path is
// the one in config/profile.yml.
function profilePhotoValue() {
  try {
    const doc = loadYaml(readFileSync(getProfilePath(), 'utf-8'));
    const value = doc?.candidate?.photo;
    return typeof value === 'string' ? value.trim() : '';
  } catch {
    return '';
  }
}

// Beside the profile first, then in the program's own folder, for a photo that stayed there when the data moved.
function resolveProfileRelative(photo) {
  const fromDataRoot = resolve(getCallbackRoot(), photo);
  if (existsSync(fromDataRoot)) return fromDataRoot;
  const fromCheckout = resolve(CODE_ROOT, photo);
  return existsSync(fromCheckout) ? fromCheckout : fromDataRoot;
}

async function prepareCandidatePhoto(candidate) {
  const c = candidate && typeof candidate === 'object' ? { ...candidate } : {};
  const photo = typeof c.photo === 'string' ? c.photo.trim() : '';
  const style = c.photo_style || c.photoStyle || 'rounded';

  if (!PHOTO_STYLES.has(style)) {
    throw new Error(`Unsupported profile photo style: ${style} (expected rounded, circle, or square)`);
  }
  c.photo_style = style;
  if (!photo) {
    c.photo = '';
    return c;
  }

  if (photo.startsWith('data:')) {
    if (!IMAGE_DATA_URL_RE.test(photo)) {
      throw new Error('Unsupported profile photo data URL (expected base64 PNG, JPEG, WebP, or GIF)');
    }
    c.photo = photo;
    return c;
  }

  if (/^https?:\/\//i.test(photo)) {
    c.photo = photo;
    return c;
  }

  if (/^[a-z][a-z0-9+.-]+:/i.test(photo)) {
    throw new Error(`Unsupported profile photo URL scheme: ${photo.split(':', 1)[0]}`);
  }

  if (photo !== profilePhotoValue()) {
    throw new Error(`Profile photo path ${photo} does not match candidate.photo in config/profile.yml; a local photo path is read only from the profile`);
  }

  const photoPath = isAbsolute(photo) ? photo : resolveProfileRelative(photo);
  const mime = PHOTO_MIME_BY_EXT.get(extname(photoPath).toLowerCase());
  if (!mime) {
    throw new Error(`Unsupported profile photo format: ${photo} (expected PNG, JPEG, WebP, or GIF)`);
  }

  let bytes;
  try {
    bytes = await readFile(photoPath);
  } catch (err) {
    throw new Error(`Profile photo not found or unreadable: ${photo} (${err.code || err.message})`);
  }
  if (bytes.length === 0) {
    throw new Error(`Profile photo is empty: ${photo}`);
  }
  c.photo = `data:${mime};base64,${bytes.toString('base64')}`;
  return c;
}

function joinItems(items) {
  if (Array.isArray(items)) return items.join(', ');
  return typeof items === 'string' ? items : '';
}

// A token goes from {{ to the }} outside inner braces. With unbalanced braces it ends at the first }}. An empty token
// counts too: it must be reported.
function* templateTokens(source) {
  let start = source.indexOf('{{');
  while (start !== -1) {
    const firstClose = source.indexOf('}}', start + 2);
    if (firstClose === -1) return;

    let end = firstClose + 2;
    let depth = 0;
    for (let i = start + 2; i < source.length - 1; i++) {
      if (source[i] === '{') depth++;
      if (source[i] !== '}') continue;
      if (depth > 0) {
        depth--;
      } else if (source[i + 1] === '}') {
        end = i + 2;
        break;
      }
    }

    yield { start, end, key: source.slice(start + 2, end - 2) };
    start = source.indexOf('{{', end);
  }
}

function fillTemplateTokens(source, fields) {
  let out = '';
  let offset = 0;
  for (const { start, end, key } of templateTokens(source)) {
    if (!Object.hasOwn(fields, key)) continue;
    out += source.slice(offset, start) + fields[key];
    offset = end;
  }
  return out + source.slice(offset);
}

// The file of a section:
//
//   <!--ENTRY--> the markup of one entry, with {{PLACEHOLDER}} fields <!--/ENTRY-->
//
// Text outside ENTRY is only for people. Inside it, <!--NAME_BLOCK--><tag>{{NAME}}</tag><!--/NAME_BLOCK--> defines a part
// that goes where {{NAME_BLOCK}} stands, and is left out when the field is empty. <!--NAME_EMPTY--> gives markup for that
// case.
function parsePartial(source) {
  const entryZoneMatch = /<!--ENTRY-->([\s\S]*?)<!--\/ENTRY-->/.exec(source);
  if (!entryZoneMatch) {
    throw new Error('Malformed partial: missing <!--ENTRY-->...<!--/ENTRY--> tags');
  }
  const entryZone = entryZoneMatch[1];

  const blockRe = /<!--([A-Z][A-Z0-9_]+)-->([\s\S]*?)<!--\/\1-->/g;
  const blocks = new Map();
  const definitionStrings = [];
  // All definitions first: an _EMPTY one may stand before the block it belongs to.
  const definitions = new Map();
  let m;
  while ((m = blockRe.exec(entryZone)) !== null) {
    const name = m[1];
    const content = m[2];
    if (name === 'ENTRY') continue;
    definitionStrings.push(m[0]);
    definitions.set(name, content);
  }

  const EMPTY_SUFFIX = '_EMPTY';
  for (const [name, content] of definitions) {
    if (name.endsWith(EMPTY_SUFFIX)) continue;
    const existing = blocks.get(name) || { present: '', absent: '' };
    blocks.set(name, { ...existing, present: content });
  }
  // <!--ORG_EMPTY--> and <!--ORG_BLOCK_EMPTY--> both belong to ORG_BLOCK. Without such a block, FOO_EMPTY belongs to FOO.
  for (const [name, content] of definitions) {
    if (!name.endsWith(EMPTY_SUFFIX)) continue;
    const stem = name.slice(0, -EMPTY_SUFFIX.length);
    const base = definitions.has(`${stem}_BLOCK`) ? `${stem}_BLOCK` : stem;
    const existing = blocks.get(base) || { present: '', absent: '' };
    blocks.set(base, { ...existing, absent: content });
  }

  // Exact strings, not a pattern for HTML comments: CodeQL reports such a pattern as an unsafe way to clean HTML.
  let entryTemplate = entryZone;
  for (const def of definitionStrings) {
    entryTemplate = entryTemplate.split(def).join('');
  }
  entryTemplate = entryTemplate.trim();

  return { entryTemplate, blocks };
}

function fillEntry(entryTemplate, blocks, fields, blockValues) {
  let out = entryTemplate;

  if (blockValues) {
    for (const [name, { value, present }] of blockValues) {
      const block = blocks.get(name);
      if (!block) continue;
      const scalarKey = name.endsWith('_BLOCK') ? name.slice(0, -6) : name;
      const markup = present
        ? fillTemplateTokens(block.present, { [name]: value, [scalarKey]: value })
        : block.absent;
      out = fillTemplateTokens(out, { [name]: markup });
    }
  }

  return fillTemplateTokens(out, fields);
}

// Reads the section files of a template. A declared section that is missing, broken or empty is an error: the built-in
// markup would replace the design without a word. All problems are named at once.
function loadSectionPartials(templatePath) {
  const sectionsDir = join(dirname(templatePath), 'sections');
  let declared;
  try {
    declared = declaredSections(parseMeta(templatePath));
  } catch (err) {
    throw new Error(`Template ${templatePath}: ${err.message}`);
  }
  const owned = declared || new Set();
  const partials = new Map();
  const problems = [];

  for (const name of PARTIAL_SECTIONS) {
    const partialPath = join(sectionsDir, `${name}.html`);
    const rel = `sections/${name}.html`;
    if (!existsSync(partialPath)) {
      if (owned.has(name)) problems.push(`${rel} is declared but does not exist`);
      continue;
    }
    let parsed;
    try {
      parsed = parsePartial(readFileSync(partialPath, 'utf-8'));
    } catch (err) {
      if (owned.has(name)) problems.push(`${rel} is declared but malformed: ${err.message}`);
      continue;
    }
    if (owned.has(name) && !parsed.entryTemplate) {
      problems.push(`${rel} is declared but its ENTRY zone is empty`);
      continue;
    }
    partials.set(name, parsed);
  }

  if (problems.length) {
    throw new Error(
      `Template ${templatePath} declares sections it cannot render:\n`
        + problems.map((p) => `  - ${p}`).join('\n')
        + '\nA declared section must ship a partial that parses — fix the file, or drop it from the manifest\'s "sections" list.'
    );
  }
  return partials;
}

function buildCompetencies(entries, partial) {
  if (!Array.isArray(entries) || entries.length === 0) return '';
  if (!partial) {
    return entries
      .filter(Boolean)
      .map(tag => `<span class="competency-tag">${escapeHtml(String(tag))}</span>`)
      .join('\n      ');
  }
  const { entryTemplate, blocks } = partial;
  return entries
    .filter(Boolean)
    .map(tag => fillEntry(entryTemplate, blocks, { TAG: escapeHtml(String(tag)) }, null))
    .join('\n      ');
}

/** "IIT (BHU), Varanasi": a place does not stand in brackets right after brackets. The app's page of the CV does the same. */
const oneBracket = (html) => html.replace(/\)<\/span> (<span class="(?:job|edu)-location">)\((<span class="place">[^<]*<\/span>)\)/g, ')</span>$1, $2');

const bulletItems = (bullets) => (Array.isArray(bullets) ? bullets.filter(Boolean).map(b => `<li>${escapeHtml(b)}</li>`).join('\n    ') : '');

function buildExperience(entries, partial) {
  if (!Array.isArray(entries) || entries.length === 0) return '';
  if (!partial) {
    return entries.filter(e => hasRequiredFields(e, 'experience')).map(e => {
      const bullets = Array.isArray(e.bullets)
        ? e.bullets.filter(Boolean).map(b => `        <li>${escapeHtml(b)}</li>`).join('\n')
        : '';
      const location = e.location
        ? `\n    <div class="job-location">${escapeHtml(e.location)}</div>`
        : '';
      const context = e.context
        ? `\n    <div class="job-context">${escapeHtml(e.context)}</div>`
        : '';
      return `<div class="job">
    <div class="job-header">
      <span class="job-company">${escapeHtml(e.company)}</span>
      <span class="job-period">${escapeHtml(e.dates || e.period || '')}</span>
    </div>
    <div class="job-role">${escapeHtml(e.role)}</div>${context}${location}
    <ul>
${bullets}
    </ul>
  </div>`;
    }).join('\n  ');
  }

  const { entryTemplate, blocks } = partial;
  return entries.filter(e => hasRequiredFields(e, 'experience')).map(e => {
    const bullets = bulletItems(e.bullets);
    const blockValues = new Map([
      ['LOCATION_BLOCK', { value: escapeHtml(e.location || ''), present: Boolean(e.location) }],
      ['CONTEXT_BLOCK', { value: escapeHtml(e.context || ''), present: Boolean(e.context) }],
    ]);
    return fillEntry(entryTemplate, blocks, {
      COMPANY: escapeHtml(e.company || ''),
      PERIOD: escapeHtml(e.dates || e.period || ''),
      ROLE: escapeHtml(e.role || ''),
      LOCATION: escapeHtml(e.location || ''),
      CONTEXT: escapeHtml(e.context || ''),
      BULLETS: bullets,
    }, blockValues);
  }).map(oneBracket).join('\n  ');
}

function buildProjects(entries, partial) {
  if (!Array.isArray(entries) || entries.length === 0) return '';
  if (!partial) {
    return entries.filter(e => hasRequiredFields(e, 'projects')).map(e => {
      const badge = e.badge
        ? `<span class="project-badge">${escapeHtml(e.badge)}</span>`
        : '';
      const nameText = escapeHtml(e.name || '');
      const url = sanitizeUrl(e.url);
      const nameHtml = url
        ? `<a href="${url}">${nameText}</a>`
        : nameText;
      // A payload with bullets and no description still shows, as one line.
      const descText = e.description
        || (Array.isArray(e.bullets) ? e.bullets.filter(Boolean).join(' ') : '');
      const desc = descText
        ? `\n    <div class="project-desc">${escapeHtml(descText)}</div>`
        : '';
      const points = e.description ? bulletItems(e.bullets) : '';
      const list = points && `\n    <ul>\n    ${points}\n    </ul>`;
      const tech = e.tech
        ? `\n    <div class="project-tech">${escapeHtml(e.tech)}</div>`
        : '';
      return `<div class="project">
    <div class="project-title">${nameHtml}${badge}</div>${desc}${list}${tech}
  </div>`;
    }).join('\n  ');
  }

  const { entryTemplate, blocks } = partial;
  const hasList = blocks.has('BULLETS_BLOCK');
  return entries.filter(e => hasRequiredFields(e, 'projects')).map(e => {
    const points = Array.isArray(e.bullets) ? e.bullets.filter(Boolean) : [];
    const descText = e.description && hasList ? e.description : [e.description, ...points].filter(Boolean).join(' ');
    const listed = e.description ? bulletItems(points) : '';
    const blockValues = new Map([
      ['BADGE_BLOCK', { value: escapeHtml(e.badge || ''), present: Boolean(e.badge) }],
      ['DESC_BLOCK',  { value: escapeHtml(descText),      present: Boolean(descText) }],
      ['BULLETS_BLOCK', { value: listed, present: Boolean(listed) }],
      ['TECH_BLOCK',  { value: escapeHtml(e.tech || ''),  present: Boolean(e.tech) }],
    ]);
    const nameText = escapeHtml(e.name || '');
    const url = sanitizeUrl(e.url);
    const nameHtml = url
      ? `<a href="${url}">${nameText}</a>`
      : nameText;
    // Two bullets or more without a description: one DESC_BLOCK for each.
    let entryBlocks = blocks;
    const multi = e.description ? [] : points;
    const descBlock = blocks.get('DESC_BLOCK');
    if (multi.length > 1 && descBlock) {
      const present = multi
        .map(b => {
          const value = escapeHtml(b);
          return fillTemplateTokens(descBlock.present, { DESC_BLOCK: value, DESC: value });
        })
        .join('\n  ');
      entryBlocks = new Map(blocks);
      entryBlocks.set('DESC_BLOCK', { ...descBlock, present });
    }
    return fillEntry(entryTemplate, entryBlocks, {
      NAME:  nameHtml,
      BADGE: escapeHtml(e.badge || ''),
      DESC:  escapeHtml(descText),
      BULLETS: listed,
      TECH:  escapeHtml(e.tech || ''),
    }, blockValues);
  }).join('\n  ');
}

function buildEducation(entries, partial) {
  if (!Array.isArray(entries) || entries.length === 0) return '';
  if (!partial) {
    return entries.filter(e => hasRequiredFields(e, 'education')).map(e => {
      const org = e.org
        ? ` <span class="edu-org">${escapeHtml(e.org)}</span>`
        : '';
      const location = e.location
        ? `\n    <div class="edu-location">${escapeHtml(e.location)}</div>`
        : '';
      const desc = e.description
        ? `\n    <div class="edu-desc">${escapeHtml(e.description)}</div>`
        : '';
      return `<div class="edu-item">
    <div class="edu-header">
      <div class="edu-title">${escapeHtml(e.title)}${org}</div>
      <div class="edu-year">${escapeHtml(e.year || '')}</div>
    </div>${location}${desc}
  </div>`;
    }).join('\n  ');
  }

  const { entryTemplate, blocks } = partial;
  return entries.filter(e => hasRequiredFields(e, 'education')).map(e => {
    const blockValues = new Map([
      ['ORG_BLOCK',      { value: escapeHtml(e.org || ''),         present: Boolean(e.org) }],
      ['LOCATION_BLOCK', { value: escapeHtml(e.location || ''),    present: Boolean(e.location) }],
      ['DESC_BLOCK',     { value: escapeHtml(e.description || ''), present: Boolean(e.description) }],
    ]);
    return fillEntry(entryTemplate, blocks, {
      TITLE:    escapeHtml(e.title || ''),
      ORG:      escapeHtml(e.org || ''),
      LOCATION: escapeHtml(e.location || ''),
      YEAR:     escapeHtml(e.year || ''),
      DESC:     escapeHtml(e.description || ''),
    }, blockValues);
  }).map(oneBracket).join('\n  ');
}

function linkedTitle(entry) {
  const text = escapeHtml(entry.title || '');
  const url = sanitizeUrl(entry.url);
  return url ? `<a href="${url}">${text}</a>` : text;
}

// Certifications and awards: a title, who gave it and the year. `css` starts the names of their classes.
function buildTitleOrgYear(section, css, entries, partial) {
  if (!Array.isArray(entries) || entries.length === 0) return '';
  if (!partial) {
    return entries.filter(e => hasRequiredFields(e, section)).map(e => {
      const org = e.org ? `<span class="${css}-org">${escapeHtml(e.org)}</span>` : `<span class="${css}-org"></span>`;
      const year = e.year ? `<span class="${css}-year">${escapeHtml(e.year)}</span>` : `<span class="${css}-year"></span>`;
      return `<div class="${css}-item">
      <span class="${css}-title">${linkedTitle(e)}</span>
      ${org}
      ${year}
    </div>`;
    }).join('\n    ');
  }

  const { entryTemplate, blocks } = partial;
  return entries.filter(e => hasRequiredFields(e, section)).map(e => {
    const blockValues = new Map([
      // An empty field gives the _EMPTY markup, so the columns stay in line.
      ['ORG_BLOCK',  { value: escapeHtml(e.org || ''),  present: Boolean(e.org) }],
      ['YEAR_BLOCK', { value: escapeHtml(e.year || ''), present: Boolean(e.year) }],
    ]);
    return fillEntry(entryTemplate, blocks, {
      TITLE: linkedTitle(e),
      ORG:   escapeHtml(e.org || ''),
      YEAR:  escapeHtml(e.year || ''),
    }, blockValues);
  }).join('\n    ');
}

// One line, not a list of entries, so a section file has nothing to fill.
function buildInterests(items) {
  if (!Array.isArray(items) || items.length === 0) return '';
  return items
    .filter(Boolean)
    .map(String)
    .map((item, idx) => (idx === 0 ? item : item.charAt(0).toLowerCase() + item.slice(1)))
    .map(item => escapeHtml(item))
    .join(', ');
}

function buildSkills(categories, partial) {
  if (!Array.isArray(categories) || categories.length === 0) return '';
  if (!partial) {
    const kept = categories.filter(c => hasRequiredFields(c, 'skills'));
    if (kept.length === 0) return '';
    const items = kept.map(c => {
      const cat = c.category
        ? `<span class="skill-category">${escapeHtml(c.category)}:</span> `
        : '';
      return `    <div class="skill-item">${cat}${escapeHtml(joinItems(c.items))}</div>`;
    }).join('\n');
    return `<div class="skills-grid">\n${items}\n  </div>`;
  }

  const { entryTemplate, blocks } = partial;
  const kept = categories.filter(c => hasRequiredFields(c, 'skills'));
  if (kept.length === 0) return '';
  const items = kept.map(c => {
    const blockValues = new Map([
      ['CATEGORY_BLOCK', { value: escapeHtml(c.category || ''), present: Boolean(c.category) }],
    ]);
    return fillEntry(entryTemplate, blocks, {
      CATEGORY:    escapeHtml(c.category || ''),
      ITEMS_TEXT:  withBars(escapeHtml(joinItems(c.items))),
    }, blockValues);
  }).join('\n');
  return `<div class="skills-grid">\n${items}\n  </div>`;
}

// Built from what is there, so a missing field leaves no separator behind.
function buildContactRow(candidate) {
  const c = candidate || {};
  const items = [];
  if (c.location) {
    // The printer puts the short one there when the row does not fit on one line.
    items.push(`<span data-short="${escapeHtml(shortPlace(c.location))}">${escapeHtml(c.location)}</span>`);
  }
  if (c.email) {
    items.push(`<a href="${sanitizeUrl('mailto:' + c.email)}">${escapeHtml(c.email)}</a>`);
  }
  if (c.phone) {
    const tel = sanitizeUrl('tel:' + String(c.phone).replace(/\s+/g, ''));
    items.push(`<a href="${tel}">${escapeHtml(c.phone)}</a>`);
  }
  if (c.linkedin && c.linkedin.url) {
    items.push(`<a href="${sanitizeUrl(c.linkedin.url)}">${escapeHtml(shownUrl(c.linkedin.display || c.linkedin.url))}</a>`);
  }
  if (c.github && c.github.url) {
    const githubHref = sanitizeUrl(c.github.url);
    if (githubHref) {
      items.push(`<a href="${githubHref}">${escapeHtml(shownUrl(c.github.display || c.github.url))}</a>`);
    }
  }
  if (c.portfolio && c.portfolio.url) {
    items.push(`<a href="${sanitizeUrl(c.portfolio.url)}">${escapeHtml(shownUrl(c.portfolio.display || c.portfolio.url))}</a>`);
  }
  if (c.permit) {
    items.push(`<span class="permit">${escapeHtml(c.permit)}</span>`);
  }
  // CSS draws the separators. As elements of their own they could wrap to the start of a line.
  return `<div class="contact-row">\n      ${items.join('\n      ')}\n    </div>`;
}

function buildPhoto(candidate, name) {
  const photo = candidate && candidate.photo;
  if (!photo) return '';
  const style = PHOTO_STYLES.has(candidate.photo_style) ? candidate.photo_style : 'rounded';
  return `<img class="cv-photo cv-photo--${style}" src="${sanitizeImageSrc(photo)}" alt="${escapeHtml(name || '')}">`;
}

// The job title under the name.
function buildTitle(candidate) {
  const title = candidate && candidate.title != null ? String(candidate.title).trim() : '';
  return title ? `<div class="header-title">${escapeHtml(title)}</div>` : '';
}

function renderReport(given, partials) {
  const payload = datesAlike(given);
  const sectionTitles = { ...DEFAULT_SECTION_TITLES, ...(payload.sections || {}) };
  const candidate = payload.candidate || {};
  const inTowns = (list) => (Array.isArray(list) ? placed(list, candidate.location) : list);
  const pageWidth = PAGE_WIDTHS[resolvePageFormat(payload.page_format, { profilePath: getProfilePath() })];

  const substitutions = {
    LANG: escapeHtml(payload.lang || 'en'),
    PAGE_WIDTH: pageWidth,
    NAME: escapeHtml(candidate.name || ''),
    SECTION_SUMMARY: escapeHtml(sectionTitles.summary),
    SUMMARY_TEXT: escapeHtml(payload.summary),
    SECTION_COMPETENCIES: escapeHtml(sectionTitles.competencies),
    COMPETENCIES: buildCompetencies(payload.competencies, partials.get('competencies')),
    SECTION_EXPERIENCE: escapeHtml(sectionTitles.experience),
    EXPERIENCE: buildExperience(inTowns(payload.experience), partials.get('experience')),
    SECTION_PROJECTS: escapeHtml(sectionTitles.projects),
    PROJECTS: buildProjects(payload.projects, partials.get('projects')),
    SECTION_EDUCATION: escapeHtml(sectionTitles.education),
    EDUCATION: buildEducation(inTowns(payload.education), partials.get('education')),
    SECTION_CERTIFICATIONS: escapeHtml(sectionTitles.certifications),
    CERTIFICATIONS: buildTitleOrgYear('certifications', 'cert', payload.certifications, partials.get('certifications')),
    SECTION_AWARDS: escapeHtml(sectionTitles.awards),
    AWARDS: buildTitleOrgYear('awards', 'award', payload.awards, partials.get('awards')),
    SECTION_INTERESTS: escapeHtml(sectionTitles.interests),
    INTERESTS: buildInterests(payload.interests),
    SECTION_SKILLS: escapeHtml(sectionTitles.skills),
    SKILLS: buildSkills(payload.skills, partials.get('skills')),
    CONSENT: escapeHtml((payload.consent || '').trim()),
  };
  return { substitutions, candidate };
}

function checkTemplateTokens(source, isResolved = () => false) {
  const unresolved = new Set();
  for (const token of templateTokens(source)) {
    if (!isResolved(token)) unresolved.add(source.slice(token.start, token.end));
  }
  if (unresolved.size) {
    throw new Error(`Unresolved placeholders: ${[...unresolved].join(', ')}`);
  }
}

/** A section of their own, in the markup of the others. */
const ownSection = ({ name, lines }) => `<div class="section">
    <div class="section-title">${escapeHtml(name)}</div>
    <ul class="own">
    ${bulletItems(lines)}
    </ul>
  </div>

  `;

/** The sections in the `order` saved with the CV, which names all that can move. The summary, above them, stays where it is. */
function inOrder(html, order) {
  if (!Array.isArray(order)) return html;
  const parts = html.split(/(?=<!--\s+[A-Z][A-Z ]*-->)/);
  const from = [...new Set(order.map((key) => parts.findIndex((part) => part.includes(`{{SECTION_${String(key).toUpperCase()}}}`))))].filter((at) => at >= 0);
  const to = [...from].sort((a, b) => a - b);
  return parts.map((part, at) => (to.includes(at) ? parts[from[to.indexOf(at)]] : part)).join('');
}

function renderHtml(template, payload, templatePath) {
  const partials = templatePath ? loadSectionPartials(templatePath) : new Map();

  const { substitutions, candidate } = renderReport(payload, partials);
  substitutions.PHOTO = buildPhoto(candidate, candidate.name);

  // Checked before empty sections go. The contact row is replaced as a whole, and TITLE_BLOCK counts only at the start of
  // a line.
  const source = template.replace(CONTACT_ROW_RE, '');
  const titleSlots = new Set(Array.from(source.matchAll(TITLE_BLOCK_RE), (match) => match.index + 1 + match[1].length));
  checkTemplateTokens(source, ({ start, key }) => Object.hasOwn(substitutions, key) || titleSlots.has(start));

  let html = template.replace(CONTACT_ROW_RE, () => buildContactRow(candidate));
  // An empty title takes its whole line with it.
  const titleBlock = buildTitle(candidate);
  html = html.replace(TITLE_BLOCK_RE, (_, indent) => (titleBlock ? `\n${indent}${titleBlock}` : ''));

  // A section without entries goes, with its heading, and so does one they hid.
  const more = (Array.isArray(payload.more) ? payload.more : []).filter(({ id, name, lines } = {}) => /^own\d+$/.test(id) && name && Array.isArray(lines) && !payload.hidden?.includes?.(id));
  html = html.replace(/(?=<!--\s+END\s+-->)/, () => more.map(({ id }) => `<!-- OWN -->\n  {{SECTION_${id.toUpperCase()}}}`).join(''));
  for (const own of more) substitutions[`SECTION_${own.id.toUpperCase()}`] = ownSection(own);
  const hidden = Object.fromEntries((Array.isArray(payload.hidden) ? payload.hidden : []).map((key) => [key, key === 'summary' ? '' : []]));
  html = inOrder(stripEmptySections(html, { ...payload, ...hidden }), payload.order);

  html = fillTemplateTokens(html, substitutions);
  // Their design for this CV wins over the one in the profile, which goes in as a rule. `paint` in one-row.mjs reads the marks.
  const style = Object.entries(styleOf(payload.design)).map(([name, value]) => `${name}: ${value}`).join('; ');
  const marks = payload.marks && typeof payload.marks === 'object' && Object.keys(payload.marks).length ? JSON.stringify(payload.marks) : '';
  html = html.replace(/<html\b/, (tag) => `${tag}${style && ` style="${escapeHtml(style)}"`}${marks && ` data-marks="${escapeHtml(marks)}"`}`);
  // Only the markup of a section file can still hold a token: the words of the CV are escaped.
  checkTemplateTokens(html);
  return html;
}

function countBullets(payload) {
  const ex = Array.isArray(payload.experience)
    ? payload.experience.flatMap(e => (Array.isArray(e?.bullets) ? e.bullets : []))
    : [];
  return ex.length;
}

async function writeAndReport(html, absOutput, payload, warnings, console) {
  const outDir = dirname(absOutput);
  if (!existsSync(outDir)) await mkdir(outDir, { recursive: true });

  const lockedKeys = readLockedSections(getProfilePath(), sectionKey);
  const cvPath = resolve(resolveWorkspaceRoot(resolveTrackerPath(getCallbackRoot())), 'cv.md');
  const cvMarkdown = existsSync(cvPath) ? readFileSync(cvPath, 'utf-8') : '';
  validateLockedSections(html, cvMarkdown, lockedKeys);

  await writeFile(absOutput, html, 'utf-8');

  const fileInfo = await stat(absOutput);
  const report = {
    file: basename(absOutput),
    path: absOutput,
    sizeKB: parseFloat((fileInfo.size / 1024).toFixed(1)),
    counts: {
      competencies: (payload.competencies || []).length,
      experienceEntries: (payload.experience || []).length,
      projectEntries: (payload.projects || []).length,
      educationEntries: (payload.education || []).length,
      certificationEntries: (payload.certifications || []).length,
      awardEntries: (payload.awards || []).length,
      skillCategories: (payload.skills || []).length,
      totalBullets: countBullets(payload),
    },
    warnings,
    valid: true,
  };
  console.log(JSON.stringify(report, null, 2));
}

const HTML_SECTION_SLOTS = {
  summary: 'SUMMARY_TEXT', competencies: 'COMPETENCIES', experience: 'EXPERIENCE',
  projects: 'PROJECTS', education: 'EDUCATION', certifications: 'CERTIFICATIONS',
  awards: 'AWARDS', interests: 'INTERESTS', skills: 'SKILLS', consent: 'CONSENT',
};

/** Gives back the exit code. `console`: where it says what it did, for a program that calls it. */
export async function runCli(args = process.argv.slice(2), console = globalThis.console) {
  if (args.length === 0 || args.includes('--help')) {
    console.error('Usage:');
    console.error('  node engine/build-cv-html.mjs <input.json> <output.html> [template.html]');
    console.error('');
    console.error('  [template.html] defaults to templates/cv-template.html.');
    console.error('');
    console.error('  Section partials:');
    console.error('  If a sections/ directory exists alongside the template file,');
    console.error('  the builder loads per-section HTML partial files from it');
    console.error('  (e.g. sections/experience.html). Partials control the DOM');
    console.error('  structure, tag names, and class names for each section.');
    console.error('  When no partial file is found the built-in builder is used —');
    console.error('  unless the template manifest declares the section:');
    console.error('  `sections: all` or `sections: experience, education` in the');
    console.error('  <!-- callback-template --> block makes a missing or malformed');
    console.error('  partial fail the build instead of falling back.');
    return args.includes('--help') ? 0 : 1;
  }

  // Taken by position, a mistyped flag would become the name of the output file.
  const stray = args.find((arg) => arg.startsWith('-'));
  if (stray) {
    console.error(`Unknown flag: ${stray}`);
    console.error('Usage: node engine/build-cv-html.mjs <input.json> <output.html> [template.html]');
    return 1;
  }
  const [inputPath, outputPath, templateArg] = args;
  if (!inputPath || !outputPath) {
    console.error('Usage: node engine/build-cv-html.mjs <input.json> <output.html> [template.html]');
    return 1;
  }

  const absInput = resolve(inputPath);
  const absOutput = resolve(outputPath);
  const templatePath = templateArg ? resolve(templateArg) : TEMPLATE_PATH;

  if (!existsSync(absInput)) {
    console.error(`Input file not found: ${absInput}`);
    return 1;
  }
  const inputStat = await stat(absInput, { bigint: true });
  const outputStat = existsSync(absOutput) ? await stat(absOutput, { bigint: true }) : null;
  if (outputStat && (realpathSync.native(absOutput) === realpathSync.native(absInput)
    || (inputStat.ino !== 0n && inputStat.dev === outputStat.dev && inputStat.ino === outputStat.ino))) {
    console.error(`Output path is the input file: ${absOutput}`);
    return 1;
  }
  if (!existsSync(templatePath)) {
    console.error(`Template not found: ${templatePath}`);
    return 1;
  }

  let payload;
  try {
    payload = JSON.parse(await readFile(absInput, 'utf-8'));
    payload.candidate = await prepareCandidatePhoto(payload.candidate);
  } catch (err) {
    console.error(`Failed to prepare CV input: ${err.message}`);
    return 1;
  }

  const { errors, warnings } = validatePayload(payload);
  if (errors.length) {
    console.error('Invalid CV payload:');
    for (const message of errors) console.error(`  - ${message}`);
    console.error(JSON.stringify({ valid: false, errors, warnings }, null, 2));
    return 1;
  }

  const template = await readFile(templatePath, 'utf-8');
  warnings.push(...templateSlotWarnings(payload, template, HTML_SECTION_SLOTS, basename(templatePath)));
  for (const message of warnings) console.error(`Warning: ${message}`);

  let html;
  try {
    html = renderHtml(template, payload, templatePath);
  } catch (err) {
    console.error(err.message);
    return 1;
  }

  await writeAndReport(html, absOutput, payload, warnings, console);
  return 0;
}

if (isMainModule(import.meta.url)) process.exit(await runCli());
