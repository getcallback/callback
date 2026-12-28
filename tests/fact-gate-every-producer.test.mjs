// Every script that renders a PDF for an employer runs verify-cv-facts.mjs. Renderers are found, not listed.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

const GATED_RENDERERS = ['engine/generate-pdf.mjs'];

// Renderers of documents that no candidate sends, each with the reason.
const NOT_CANDIDATE_DOCUMENTS = new Map([
  ['engine/archive-posting.mjs', 'archives a job posting the candidate is reading, not a document they send'],
]);
const RENDERS_PDF_RE = /\.pdf\(|renderHtmlToPdf/;
const IMPORTS_GATE_RE = /from\s+['"]\.\/verify-cv-facts\.mjs['"]|import\(\s*['"]\.\/verify-cv-facts\.mjs['"]\s*\)/;

test('every script that renders a candidate-facing PDF imports the fact gate', () => {
  const renderers = readdirSync(join(ROOT, 'engine')).map(name => `engine/${name}`)
    .filter(name => name.endsWith('.mjs') && !NOT_CANDIDATE_DOCUMENTS.has(name))
    .filter(name => RENDERS_PDF_RE.test(readFileSync(join(ROOT, name), 'utf-8')));
  assert.deepEqual([...renderers].sort(), [...GATED_RENDERERS].sort(),
    'a script renders a PDF without being listed as gated or as not a candidate document');
  for (const name of renderers) {
    assert.match(readFileSync(join(ROOT, name), 'utf-8'), IMPORTS_GATE_RE, `${name} renders a PDF and never imports verify-cv-facts.mjs`);
  }
  for (const name of NOT_CANDIDATE_DOCUMENTS.keys()) {
    assert.ok(existsSync(join(ROOT, name)), `${name} is exempted but no longer exists; drop it from the list`);
  }
});
