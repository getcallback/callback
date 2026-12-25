// tests/providers/example-portals-routable.test.mjs: every example in
// templates/portals.example.yml works when a person takes the # away.
//
// An entry that no reader claims is passed over on every run while it still
// looks as if it is read, so an example like that teaches a mistake.
//
// Run:  node --test tests/providers/example-portals-routable.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as yaml from 'js-yaml';
import { ROOT } from '../helpers.mjs';
import { loadProviders, resolveProvider } from '../../engine/providers/_registry.mjs';

const TEMPLATE = readFileSync(join(ROOT, 'templates', 'portals.example.yml'), 'utf-8');

/** The entries written as comments in one section, up to the key they belong to. */
function examples(section, key) {
  const from = TEMPLATE.indexOf(`# -- ${section} --`);
  const lines = TEMPLATE.slice(from, TEMPLATE.indexOf(`\n${key}:`, from)).split('\n').map((line) => line.replace(/^#/, ''));
  const entries = [];
  for (const line of lines) {
    if (/^ {3}- name:/.test(line)) entries.push([line]);
    else if (/^ {5}/.test(line)) entries.at(-1)?.push(line);
  }
  return entries.map((entry) => yaml.load(entry.join('\n'))[0]);
}

test('a reader claims every example company and board', async () => {
  const providers = await loadProviders(join(ROOT, 'engine', 'providers'));
  const companies = examples('Companies', 'tracked_companies');
  const boards = examples('Job boards', 'job_boards');
  assert.ok(companies.length >= 10 && boards.length >= 6, `found only ${companies.length} companies and ${boards.length} boards`);
  const read = [...companies, ...boards].filter((entry) => entry.scan_method !== 'local_parser');
  assert.deepEqual(read.filter((entry) => !resolveProvider(entry, providers)?.provider).map(({ name }) => name), []);
});

test('the file itself follows no company and no board', () => {
  const { tracked_companies: companies, job_boards: boards } = yaml.load(TEMPLATE);
  assert.deepEqual([companies, boards], [[], []]);
});
