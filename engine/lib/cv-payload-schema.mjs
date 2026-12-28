/**
 * The keys that build-cv-html.mjs reads. A wrong key would give a CV with a section missing and no error, so it is refused
 * by name here.
 */

// `known`: the keys the builder reads. `required`: without them the entry shows no line.
export const ENTRY_FIELD_SPECS = {
  experience: {
    required: ['company', 'role'],
    known: ['company', 'role', 'location', 'context', 'dates', 'period', 'bullets'],
  },
  projects: {
    required: ['name'],
    known: ['name', 'badge', 'description', 'bullets', 'tech', 'url'],
  },
  education: {
    required: ['title'],
    known: ['title', 'org', 'location', 'year', 'description'],
  },
  certifications: { required: ['title'], known: ['title', 'org', 'year', 'url'] },
  awards: { required: ['title'], known: ['title', 'org', 'year', 'url'] },
  // Without a category the line has no prefix.
  skills: { required: ['items'], known: ['category', 'items'], rules: { items: hasRenderableItems } },
};

// A misspelled section ("educations") is in no spec, so it is found only by this list.
const KNOWN_ROOT_KEYS = [
  'lang', 'page_format', 'candidate', 'sections', 'order', 'summary', 'competencies',
  'experience', 'projects', 'education', 'certifications', 'awards',
  'interests', 'skills', 'consent', 'more', 'hidden', 'moved', 'design', 'marks',
];

/**
 * Sections with content that the template has no place for: the builder would leave them out in silence.
 *
 * @param {object} payload
 * @param {string} template - Text of the template.
 * @param {Record<string, string>} slots - Section → the {{TOKEN}} that shows it.
 * @param {string} [templateName] - For the message.
 * @returns {string[]}
 */
export function templateSlotWarnings(payload, template, slots, templateName = 'the template') {
  const warnings = [];
  for (const [section, token] of Object.entries(slots)) {
    const what = populatedContent(payload?.[section]);
    if (what && !String(template).includes(`{{${token}}}`)) {
      warnings.push(`${section}: ${templateName} has no ${section} section — ${what} will not appear in the output`);
    }
  }
  return warnings;
}

/** Text that is not blank. Text only, because escapeHtml() gives '' for an object, and the block would be empty. */
function hasText(value) {
  return typeof value === 'string' && value.trim() !== '';
}

/**
 * A text, or a list in which every item is text: the builder joins the whole list, so one object would print as
 * "[object Object]".
 */
function hasRenderableItems(value) {
  if (Array.isArray(value)) return value.length > 0 && value.every(item => hasText(item));
  return hasText(value);
}

/**
 * What a key holds, in words for a warning, or ''. Not hasText(): a number shows nothing either, but somebody put it there.
 */
function populatedContent(value) {
  if (Array.isArray(value)) {
    return value.length > 0 ? `${value.length} entr${value.length > 1 ? 'ies' : 'y'}` : '';
  }
  if (value && typeof value === 'object') {
    return Object.keys(value).length > 0 ? 'its content' : '';
  }
  if (value === null || value === undefined) return '';
  return typeof value === 'string' ? (value.trim() !== '' ? 'its content' : '') : 'its content';
}

function fieldPresent(entry, field, spec) {
  const rule = (spec.rules && spec.rules[field]) || hasText;
  return rule(entry[field]);
}

/** The builder leaves an entry out that would show no line. */
export function hasRequiredFields(entry, section) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return false;
  const spec = ENTRY_FIELD_SPECS[section];
  if (!spec) return true;
  return spec.required.every(field => fieldPresent(entry, field, spec));
}

/**
 * @returns {{errors: string[], warnings: string[]}} With an error the caller must not render. A warning names a key or a
 *   section that will be ignored.
 */
export function validatePayload(payload) {
  const errors = [];
  const warnings = [];
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    errors.push('expected the CV payload to be an object, got '
      + (Array.isArray(payload) ? 'an array' : payload === null ? 'null' : typeof payload));
    return { errors, warnings };
  }
  const plural = (list) => (list.length > 1 ? 's' : '');

  for (const [section, spec] of Object.entries(ENTRY_FIELD_SPECS)) {
    const entries = payload ? payload[section] : undefined;
    if (entries === undefined || entries === null) continue;
    if (!Array.isArray(entries)) {
      errors.push(`${section}: expected an array, got ${typeof entries}`);
      continue;
    }
    entries.forEach((entry, i) => {
      const where = `${section}[${i}]`;
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
        errors.push(`${where}: expected an object with keys ${spec.known.join(', ')}`);
        return;
      }
      const missing = spec.required.filter(field => !fieldPresent(entry, field, spec));
      const unknown = Object.keys(entry).filter(key => !spec.known.includes(key));
      if (missing.length) {
        errors.push(
          `${where}: missing required field${plural(missing)} ${missing.join(', ')}`
          + (unknown.length
            ? ` — unrecognised key${plural(unknown)} present: ${unknown.join(', ')}`
            : '')
          + ` (known keys: ${spec.known.join(', ')})`
        );
      } else if (unknown.length) {
        warnings.push(
          `${where}: unrecognised key${plural(unknown)} ${unknown.join(', ')} `
          + `will be ignored (known keys: ${spec.known.join(', ')})`
        );
      }
    });
  }

  // Only a warning, because the rest still renders. An empty one would have shown nothing anyway.
  for (const key of Object.keys(payload)) {
    if (KNOWN_ROOT_KEYS.includes(key)) continue;
    const what = populatedContent(payload[key]);
    if (!what) continue;
    const near = KNOWN_ROOT_KEYS.filter(k => k.startsWith(key.slice(0, 4)) || key.startsWith(k.slice(0, 4)));
    warnings.push(
      `${key}: not a section the builder reads, so ${what} will not `
      + `appear in the output`
      + (near.length ? ` — did you mean ${near.join(' or ')}?` : '')
      + ` (known keys: ${KNOWN_ROOT_KEYS.join(', ')})`
    );
  }

  return { errors, warnings };
}
