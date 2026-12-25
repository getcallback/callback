// tests/workflow-checkout-credentials.test.mjs — a checkout never keeps the token.
//
// `actions/checkout` leaves the job's token in `.git/config`, where any code the
// job runs can read it. For a `pull_request` workflow that is fork code, and for
// every other workflow it is unnecessary exposure: no workflow here pushes over
// git, so every checkout must set `persist-credentials: false`.
//
// Run:  node --test tests/workflow-checkout-credentials.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { sep } from 'node:path';
import { load } from 'js-yaml';
import { ROOT } from './helpers.mjs';
import { trackedFiles } from '../engine/lib/mjs-files.mjs';

// trackedFiles reads the git index and returns absolute paths, so a workflow is
// checked from the commit that adds it; the rules use the basename.
const workflowFiles = trackedFiles(ROOT, (p) => /^\.github\/workflows\/[^/]+\.ya?ml$/.test(p.split(sep).join('/')));

/** Every `uses: actions/checkout` step in a parsed workflow, with its inputs. */
function checkoutSteps(node, out = []) {
  if (Array.isArray(node)) {
    for (const item of node) checkoutSteps(item, out);
  } else if (node && typeof node === 'object') {
    if (typeof node.uses === 'string' && node.uses.startsWith('actions/checkout')) {
      out.push(node);
    }
    for (const value of Object.values(node)) checkoutSteps(value, out);
  }
  return out;
}

test('every checkout keeps the token out of .git/config', () => {
  const offenders = [];
  for (const abs of workflowFiles) {
    const name = abs.split(sep).pop();
    const text = readFileSync(abs, 'utf8');
    const steps = checkoutSteps(load(text));
    for (const step of steps) {
      const persisted = step.with?.['persist-credentials'];
      if (persisted === false) continue;
      offenders.push(`${name}: ${step.name || step.uses}`);
    }
  }
  assert.deepEqual(offenders, [],
    `these checkouts keep the token: ${offenders.join(', ')}`);
});