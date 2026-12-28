// "$'000" or "$&500K" in a bullet must not act as a String.replace pattern when the template is filled.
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

  run('engine/build-cv-html.mjs', payload, out);
  const html = readFileSync(out, 'utf-8');

  assert.doesNotMatch(html, /\{\{[A-Z_]+\}\}/, 'no placeholder may survive the fill');
  assert.match(html, /Delivered cost savings of \$&amp;500K across the org/);
});

