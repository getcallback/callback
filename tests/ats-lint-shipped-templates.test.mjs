// tests/ats-lint-shipped-templates.test.mjs — atsLint runs on the templates
// this project ships, on every PR.
//
// This is the CI half of the lint, and it is the point of the exercise: a rule
// the project's own templates violate is a rule the project does not actually
// hold. Discovering that here is cheap; discovering it after a user's CV has
// been parsed badly is not.
//
// It covers every template the resolver finds and the section partials that are
// composed into them: a rendered CV carries whatever those hold. A heading in a
// shipped template is a bare `{{SECTION_*}}` placeholder, so the rule on heading
// words has nothing to judge here; tests/ats-lint.test.mjs covers it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { join, dirname, resolve, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { atsLint, listTemplates, DEFAULT_TEMPLATES_DIR } from '../engine/cv-templates.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const templates = [
  ...listTemplates({ dir: DEFAULT_TEMPLATES_DIR }).map((t) => ({ path: t.path })),
].filter((t) => existsSync(t.path));

// Derived the way build-cv-html.mjs resolves them, from a sections/ directory
// co-located with each template, so a pack that ships its own is swept the day
// it lands and nobody has to remember this file.
const partials = [...new Set(templates.map((t) => join(dirname(t.path), 'sections')))]
  .filter((dir) => existsSync(dir))
  .flatMap((dir) => readdirSync(dir)
    .filter((f) => f.endsWith('.html'))
    .map((f) => ({ path: join(dir, f), partial: true })));

const shipped = [...templates, ...partials];

test('the sweep actually has templates to sweep', () => {
  // Without this, a resolver change that returns nothing turns every assertion
  // below into a loop over an empty list — green, and checking nothing.
  assert.ok(shipped.length >= 8, `expected the shipped template set, found ${shipped.length}`);
  const names = shipped.map((t) => relative(ROOT, t.path));
  assert.ok(names.includes(join('templates', 'cv-template.html')), 'the default CV template must be in the sweep');

  // The partial set has its own floor. Without it a rename of sections/ leaves
  // the templates asserted and the fragments silently unswept, which is the
  // state this suite was in before they were added.
  assert.ok(partials.length >= 7, `expected the shipped section partials, found ${partials.length}`);
  assert.ok(names.includes(join('templates', 'sections', 'experience.html')), 'the experience partial must be in the sweep');
});

for (const { path } of shipped) {
  const rel = relative(ROOT, path);
  test(`atsLint: ${rel}`, () => {
    const result = atsLint(path);
    assert.equal(result.error, null, `${rel}: atsLint could not read it — ${result.error}`);
    // A detector that silently stopped being dispatched would make this pass
    // for the wrong reason, so assert the lint actually ran some rules.
    assert.ok(
      result.findings.length + result.skipped.length > 0,
      `${rel}: no rule was evaluated at all — the rules file or the detector map is empty`
    );
    assert.deepEqual(
      result.findings,
      [],
      `${rel} breaks a rule in templates/ats-rules.yml:\n`
        + result.findings.map((f) => `  [${f.severity}] ${f.id}: ${f.detail}`).join('\n')
        + '\n\nFix the template, or the rule if it is wrong. Do not silence it in the detector.'
    );
  });
}
