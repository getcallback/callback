// The pipeline.md writers and readers agree on the Pending and Processed
// headings every modes/*/pipeline.md tells an agent to write.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { appendToPipeline } from '../engine/scan.mjs';

const DONE = 'https://jobs.example.com/done';
const OPEN = 'https://jobs.example.com/open';

function sandbox(t, pipelineText) {
  const root = mkdtempSync(join(tmpdir(), 'callback-sections-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const dir of ['data', 'batch', 'reports']) mkdirSync(join(root, dir));
  const pipeline = join(root, 'data', 'pipeline.md');
  writeFileSync(pipeline, pipelineText);
  return { root, pipeline };
}

function section(text, heading) {
  const lines = text.split('\n');
  const start = lines.indexOf(heading);
  assert.notEqual(start, -1, `missing ${heading} in:\n${text}`);
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => line.startsWith('## '));
  return rest.slice(0, end < 0 ? undefined : end).filter((line) => line.startsWith('- ['));
}

const pipelineIn = (pending, processed) =>
  `# Pipeline\n\n## ${pending}\n\n- [ ] ${DONE} | Acme | Engineer\n- [ ] ${OPEN} | Initech | Analyst\n${processed ? `\n## ${processed}\n\n` : ''}`;

test('scan adds new postings to a German Offen section, not a second Pending section', async (t) => {
  const { pipeline } = sandbox(t, pipelineIn('Offen', 'Verarbeitet'));
  await appendToPipeline([{ url: 'https://jobs.example.com/new', company: 'Globex', title: 'Data Engineer', location: 'Remote' }], { pipelinePath: pipeline });
  const out = readFileSync(pipeline, 'utf8');
  assert.doesNotMatch(out, /^## Pending$/m);
  assert.equal(section(out, '## Offen').length, 3);
  assert.match(section(out, '## Offen')[2], /jobs\.example\.com\/new \| Globex \| Data Engineer/);
});

test('scan starts a Pending section before a localized processed section', async (t) => {
  const { pipeline } = sandbox(t, '# Pipeline\n\n## Verwerkt\n\n- [x] #1 | https://jobs.example.com/old | Acme | Engineer | 3.0/5 | PDF ❌\n');
  await appendToPipeline([{ url: 'https://jobs.example.com/new', company: 'Globex', title: 'Data Engineer', location: 'Remote' }], { pipelinePath: pipeline });
  const out = readFileSync(pipeline, 'utf8');
  assert.ok(out.indexOf('## Pending') < out.indexOf('## Verwerkt'), out);
  assert.equal(section(out, '## Verwerkt').length, 1);
});

