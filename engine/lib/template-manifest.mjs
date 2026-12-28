// The <!-- callback-template --> block of a CV or letter design, and the sections it may name.

import { readFileSync } from 'fs';

export function parseMeta(path) {
  let text;
  try {
    text = readFileSync(path, 'utf-8');
  } catch {
    return {};
  }
  const block = text.match(/<!--\s*callback-template\s*([\s\S]*?)-->/);
  if (!block) return {};
  const meta = {};
  for (const line of block[1].split(/\r?\n/)) {
    // An empty value is kept as '', so that a bare `sections:` is reported and not taken for no key at all.
    const kv = line.match(/^\s*([a-zA-Z_]+)\s*:\s*(.*?)\s*$/);
    if (kv) meta[kv[1].toLowerCase()] = kv[2];
  }
  return meta;
}

// The sections that a design can draw with its own sections/<name>.html.
export const PARTIAL_SECTIONS = Object.freeze([
  'competencies', 'experience', 'projects', 'education', 'certifications', 'awards', 'skills',
]);

// The sections that a design says it draws itself:
//
//   <!-- callback-template
//   name: ATS Friendly
//   sections: all                      or: experience, education
//   -->
//
// A missing or broken file for one of them is then an error, not a quiet use of the built-in markup. null when the design
// says nothing. An empty or unknown name throws.
export function declaredSections(meta) {
  const raw = meta?.sections;
  if (raw === undefined || raw === null) return null;
  const value = String(raw).trim();
  if (value.toLowerCase() === 'all') return new Set(PARTIAL_SECTIONS);
  const names = value.split(/[\s,]+/).filter(Boolean).map((n) => n.toLowerCase());
  if (names.length === 0) {
    throw new Error('manifest key "sections" is empty — write "all" or a list of section names');
  }
  const unknown = names.filter((n) => !PARTIAL_SECTIONS.includes(n));
  if (unknown.length) {
    throw new Error(
      `manifest key "sections" names unknown section${unknown.length > 1 ? 's' : ''}: ${unknown.join(', ')} `
        + `(known: ${PARTIAL_SECTIONS.join(', ')}, or "all")`
    );
  }
  return new Set(names);
}
