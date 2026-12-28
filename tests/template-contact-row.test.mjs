// No wrapped line of the contact row may start with "|".
// The separator is `::after` content on the item before it: an element of its own, or
// `::before` on the next item, can open a line.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SHIPPED_DESIGNS } from './helpers/shipped-designs.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function contactRowTemplates() {
  return SHIPPED_DESIGNS
    .map(({ path }) => ({ path, rel: relative(ROOT, path).replace(/\\/g, '/'), src: readFileSync(path, 'utf-8') }))
    .filter((t) => t.src.includes('class="contact-row"'));
}

const TEMPLATES = contactRowTemplates();

test('contact-row templates are discovered', () => {
  assert.ok(TEMPLATES.length > 0, 'no HTML templates with a .contact-row were discovered');
});

for (const t of TEMPLATES) {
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

// The builder replaces the whole row, so its output is what Chromium gets.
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
    // An absent field drops its whole item.
    const items = row[1].match(/<\/a>|<\/span>/g) || [];
    assert.equal(items.length, 5,
      `expected one item per contact field, got ${items.length}: ${row[1].trim()}`);
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});
