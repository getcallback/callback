// generate-pdf.mjs must not freeze the workspace root at import: a sibling test's
// CALLBACK_TRACKER would then anchor the path guard to its temp folder.
import { mkdtempSync, mkdirSync, writeFileSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { pass, fail } from './helpers.mjs';
import { getCallbackRoot } from '../engine/path-resolver.mjs';

console.log('\ngenerate-pdf-workspace-root.test.mjs — the containment root is read at use time');

const original = process.env.CALLBACK_TRACKER;
const foreign = mkdtempSync(join(tmpdir(), 'cops-foreign-'));
mkdirSync(join(foreign, 'output'), { recursive: true });
writeFileSync(join(foreign, 'applications.md'), '# Applications Tracker\n');

let failures = 0;
try {
  process.env.CALLBACK_TRACKER = join(foreign, 'applications.md');
  const mod = await import('../engine/generate-pdf.mjs');
  if (original === undefined) delete process.env.CALLBACK_TRACKER;
  else process.env.CALLBACK_TRACKER = original;

  // The workspace is the data root, which the suite points away from the checkout.
  const repoPath = join(getCallbackRoot(), 'output', 'workspace-root-probe.html');
  try {
    const rel = mod.workspaceRelativeManifestPath(repoPath);
    if (typeof rel === 'string' && rel.length > 0 && !rel.startsWith('..')) {
      pass('a repo path resolves against the real workspace after a sibling restored CALLBACK_TRACKER');
    } else {
      fail(`repo path resolved to "${rel}" — the root is still anchored to the foreign fixture`);
      failures++;
    }
  } catch (err) {
    fail(`repo path rejected after restore: ${err.message}`);
    failures++;
  }
} finally {
  if (original === undefined) delete process.env.CALLBACK_TRACKER;
  else process.env.CALLBACK_TRACKER = original;
}

if (failures) process.exitCode = 1;
