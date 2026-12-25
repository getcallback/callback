// tests/template-contact-row.test.mjs — the header contact separator must never
// be able to start a wrapped line.
//
// The contact row is a list of items (phone, email, LinkedIn, portfolio,
// location) with "|" between them. While each separator was its own element,
// it was its own box on both layout paths the templates use:
//
//   - flex rows make every child a flex item, and flex-wrap can place any item
//     first on a new line;
//   - inline rows separate the items by markup whitespace, which is a
//     line-break opportunity on both sides of the separator.
//
// Either way a wrap could put a bare "|" at the start of a line.
//
// The fix is structural rather than a nowrap patch: the separator is generated
// content on the item BEFORE it (`:not(:last-child)::after`). Generated content
// has no whitespace between it and the text it hangs off, so no break
// opportunity exists — the separator leaves with its item or not at all.
//
// `::after` and not `::before`: attaching it to the FOLLOWING item also keeps
// it glued to text, but that item is the one that wraps, so the new line still
// opens with "| Dhaka, Bangladesh" — the exact artifact being fixed. Only a
// separator trailing the preceding item cannot lead a line.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { listTemplates, DEFAULT_TEMPLATES_DIR } from '../engine/cv-templates.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** Every HTML template that renders a contact row. */
function contactRowTemplates() {
  return listTemplates({ dir: DEFAULT_TEMPLATES_DIR })
    
    .map((t) => t.path)
    .map((path) => ({ path, rel: relative(ROOT, path).replace(/\\/g, '/'), src: readFileSync(path, 'utf-8') }))
    .filter((t) => t.src.includes('class="contact-row"'));
}

const TEMPLATES = contactRowTemplates();

test('contact-row templates are discovered', () => {
  assert.ok(TEMPLATES.length > 0, 'no HTML templates with a .contact-row were discovered');
});

for (const t of TEMPLATES) {
  // The bug class itself: a separator that is its own element is a box the line
  // breaker can move on its own. Holds for every template including one that
  // renders no separator at all — it simply has nothing to match.
  test(`${t.rel}: renders no separator as its own element`, () => {
    assert.doesNotMatch(
      t.src,
      /<[a-z]+[^>]*class="[^"]*\bseparator\b[^"]*"/i,
      'a separator element is an independent box that a wrap can place first on a '
        + 'new line; generate it with `.contact-row > *:not(:last-child)::after` instead'
    );
  });

  const generates = /\.contact-row\s*>\s*\*:not\(:(first|last)-child\)::(before|after)/.test(t.src);

  test(`${t.rel}: generates a separator between contact items`, () => {
    assert.equal(generates, true,
      'no `.contact-row > *:not(:last-child)::after` rule, so this template renders a contact '
        + 'row with no separators at all.');
  });

  test(`${t.rel}: hangs the generated separator off the PRECEDING item`, () => {
    assert.match(
      t.src,
      /\.contact-row\s*>\s*\*:not\(:last-child\)::after/,
      '`:not(:first-child)::before` moves the separator to the item that wraps, so a '
        + 'wrapped line still opens with it; `:not(:last-child)::after` leaves it on the line above'
    );
    assert.doesNotMatch(
      t.src,
      /\.contact-row\s*>\s*\*:not\(:first-child\)::before/,
      'leads a wrapped line with the separator'
    );
  });
}

// Behavioural, and the half a source assertion cannot reach without a browser:
// run the real builder and look at the markup it emits. The builder owns the
// contact row outright — build-cv-html.mjs replaces the whole block via
// CONTACT_ROW_RE — so a template's own markup is only a structural reference and
// this is the output that actually reaches Chromium.
test('the builder emits contact items with no separator elements', () => {
  const dir = mkdtempSync(join(tmpdir(), 'co-contact-row-'));
  try {
    const payload = join(dir, 'payload.json');
    const html = join(dir, 'cv.html');
    writeFileSync(payload, JSON.stringify({
      lang: 'en',
      page_format: 'a4',
      candidate: {
        name: 'Jordan Lee',
        phone: '+1 555 010 2048',
        email: 'candidate@example.com',
        linkedin: { url: 'https://linkedin.com/in/candidate', display: 'linkedin.com/in/candidate' },
        portfolio: { url: 'https://candidate.example.com', display: 'candidate.example.com' },
        location: 'Toronto, Canada',
      },
      summary: 'Sample summary for layout testing; it describes no real candidate.',
      competencies: ['Sample Competency A'],
      experience: [],
      projects: [],
      education: [{ title: 'Example Degree', org: 'Example Institution', year: '2025' }],
      certifications: [],
      skills: [{ category: 'Sample Skills', items: ['Tool A'] }],
    }));
    execFileSync(process.execPath, ['engine/build-cv-html.mjs', payload, html,
      join(ROOT, 'templates', 'cv-template.html')], { cwd: ROOT, stdio: 'pipe' });

    const row = readFileSync(html, 'utf-8').match(/<div class="contact-row">([\s\S]*?)<\/div>/);
    assert.ok(row, 'builder emitted no .contact-row');

    assert.doesNotMatch(row[1], /class="[^"]*\bseparator\b/i,
      'the builder still emits separator elements');
    // Five contact fields in, five items out: the separator is not an item, and
    // an absent field must drop its whole item rather than leave a dangling one.
    const items = row[1].match(/<\/a>|<\/span>/g) || [];
    assert.equal(items.length, 5,
      `expected one item per contact field, got ${items.length}: ${row[1].trim()}`);
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});
