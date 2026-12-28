// The workflows run code from a pull request of anyone. That code never finds the token of the job, and nobody can
// put a command into a branch name or a title.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { load } from 'js-yaml';
import { trackedFiles } from '../engine/lib/mjs-files.mjs';

const files = trackedFiles(join(import.meta.dirname, '..'), (rel) => /^\.github\/workflows\/[^/]+\.ya?ml$/.test(rel));
const steps = files.flatMap((file) => Object.values(load(readFileSync(file, 'utf8')).jobs)
  .flatMap((job) => job.steps ?? []).map((step) => ({ ...step, at: `${basename(file)}: ${step.name ?? step.uses ?? step.run}` })));
const names = (list) => list.map((step) => step.at);

test('every checkout keeps the token out of .git/config', () => {
  const checkouts = steps.filter((step) => step.uses?.startsWith('actions/checkout'));
  assert.ok(checkouts.length > 0);
  assert.deepEqual(names(checkouts.filter((step) => step.with?.['persist-credentials'] !== false)), []);
});

test('no command holds a value of the event: it goes through env, where the shell reads it as text', () => {
  const fromEvent = /\$\{\{[^}]*\bgithub\b/i;
  assert.match('echo ${{ github.event.pull_request.title }}', fromEvent);
  assert.deepEqual(names(steps.filter((step) => fromEvent.test(step.run ?? ''))), []);
});
