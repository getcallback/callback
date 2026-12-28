// `.edu-location` ends an unbreakable .edu-item. `break-after: avoid` on it chains Education
// to the sections after it, which then all move to the next page together.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const TEMPLATES = join(ROOT, 'templates');

const shipped = readdirSync(TEMPLATES)
  .filter((f) => /^cv-template(\.[\w-]+)?\.html$/.test(f));

function cssRules(html) {
  const css = [...html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)].map((m) => m[1]).join('\n')
    .replace(/\/\*[\s\S]*?\*\//g, '');
  return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({
    selectors: m[1].split(',').map((s) => s.trim()).filter(Boolean),
    body: m[2],
  }));
}

test('the shipped template set is discovered', () => {
  assert.ok(shipped.includes('cv-template.html'), `templates found: ${shipped.join(', ')}`);
});

for (const file of shipped) {
  test(`${file}: .edu-location is not in a break-after: avoid rule`, () => {
    const offending = cssRules(readFileSync(join(TEMPLATES, file), 'utf8'))
      .filter((r) => /(?:^|;)\s*(?:page-)?break-after\s*:\s*avoid\b/i.test(r.body))
      .filter((r) => r.selectors.includes('.edu-location'));
    assert.deepEqual(offending.map((r) => r.selectors.join(', ')), []);
  });
}
