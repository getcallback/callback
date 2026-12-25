// tests/cv-dollar-pattern.test.mjs — candidate text containing a JS
// String.replace $-pattern must not be interpreted during template fill.
//
// The CV builder filled placeholders by passing the escaped value as the
// STRING replacement argument. JS scans that argument for $&, $', $` and $$,
// and escapeHtml does not neutralize those two-character sequences.
//
// So a perfectly ordinary bullet corrupted the document:
//   "$'000"  -> $' means "everything after the match", splicing the remainder
//              of the TEMPLATE into the CV.
//   "$&500K" -> $& means "the matched text", re-inserting {{BULLETS}} itself,
//              which then tripped build-cv-html's unresolved-placeholder guard
//              and failed the build with a misattributed error.
//
// Money amounts in bullets are exactly where this shows up, which is to say:
// on real CVs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const tmp = () => mkdtempSync(join(tmpdir(), 'cv-dollar-'));

const run = (script, payload, out) =>
  execFileSync(process.execPath, [join(ROOT, script), payload, out], {
    cwd: ROOT,
    encoding: 'utf-8',
    maxBuffer: 10 * 1024 * 1024,
  });

test('build-cv-html: a $& in a bullet does not re-insert the placeholder', () => {
  const dir = tmp();
  const payload = join(dir, 'p.json');
  const out = join(dir, 'out.html');
  writeFileSync(payload, JSON.stringify({
    lang: 'en',
    page_format: 'letter',
    candidate: { name: 'Test Candidate', email: 't@example.com' },
    summary: 'Backend engineer.',
    competencies: ['Cloud'],
    projects: [], education: [], certifications: [], awards: [], skills: [],
    experience: [{
      company: 'Test Corp', role: 'Engineer', dates: '2024',
      bullets: ['Delivered cost savings of $&500K across the org'],
    }],
  }));

  // Before the fix this exited non-zero with "Unresolved placeholders: {{BULLETS}}".
  run('engine/build-cv-html.mjs', payload, out);
  const html = readFileSync(out, 'utf-8');

  assert.doesNotMatch(html, /\{\{[A-Z_]+\}\}/, 'no placeholder may survive the fill');
  assert.match(html, /Delivered cost savings of \$&amp;500K across the org/);
});

