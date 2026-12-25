// CALLBACK_PIPELINE moves a search lane's inbox to its own file, and scan.mjs
// writes new postings there. Its closing line has to name that same file.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pipelineRunHint } from '../engine/scan.mjs';

test('the scan hint names the lane inbox when CALLBACK_PIPELINE is set', () => {
  const hint = pipelineRunHint('data/pipeline.bridge.md');
  assert.match(hint, / data\/pipeline\.bridge\.md /);
});

test('the scan hint names the main inbox without a lane', () => {
  // '' and not undefined: undefined takes the default, process.env.CALLBACK_PIPELINE,
  // so a developer with a lane set would see this fail.
  assert.equal(pipelineRunHint(''), '→ The new offers wait in data/pipeline.md until they are read.');
  assert.equal(pipelineRunHint('   '), '→ The new offers wait in data/pipeline.md until they are read.');
});

