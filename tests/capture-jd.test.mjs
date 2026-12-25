import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, readdirSync, rmSync, symlinkSync, lstatSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { atomicWrite, appendPendingRow, urlAlreadyPresent } from '../engine/capture-jd.mjs';

const sandbox = mkdtempSync(path.join(tmpdir(), 'capture-jd-suite-'));
test.after(() => rmSync(sandbox, { recursive: true, force: true }));

function scratch({ pipeline = '# Pipeline\n\n## Pending\n\n## Processed\n' } = {}) {
  const root = mkdtempSync(path.join(sandbox, 'data-'));
  mkdirSync(path.join(root, 'data'), { recursive: true });
  writeFileSync(path.join(root, 'data', 'pipeline.md'), pipeline);
  return root;
}

const add = (root, url) => appendPendingRow(path.join(root, 'data', 'pipeline.md'), `- [ ] ${url} | Acme | Engineer`, url);
const readPipeline = (root) => readFileSync(path.join(root, 'data', 'pipeline.md'), 'utf-8');
const rowLines = (root) => readPipeline(root).split(/\r?\n/).filter((l) => /^\s*-\s*\[[ xX!]\]/.test(l));

test('the same URL twice is a no-op, with a slash at the end or without', async () => {
  const root = scratch();
  await add(root, 'https://acme.test/jobs/3');
  for (const again of ['https://acme.test/jobs/3', 'https://acme.test/jobs/3/']) {
    assert.deepEqual(await add(root, again), { appended: false, duplicate: true });
  }
  assert.equal(rowLines(root).length, 1);
});

test('one URL added many times at once is one row', async () => {
  const root = scratch();
  const results = await Promise.all(Array.from({ length: 6 }, () => add(root, 'https://acme.test/jobs/race')));
  assert.equal(results.filter((r) => r.appended).length, 1);
  assert.equal(rowLines(root).length, 1);
});

test('a row creates the data folder and the file when they are missing', async () => {
  const root = path.join(scratch(), 'new-root');
  assert.equal((await add(root, 'https://acme.test/jobs/new-root')).appended, true);
  assert.equal(rowLines(root).length, 1);
});

test('rows are appended one per line, under the Pending heading', async () => {
  const root = scratch();
  await add(root, 'https://a.test/1');
  await add(root, 'https://b.test/2');
  assert.match(readPipeline(root), /## Pending\n\n- \[ \] https:\/\/a\.test\/1 \| Acme \| Engineer\n- \[ \] https:\/\/b\.test\/2 \| Acme \| Engineer\n\n## Processed/);
});

test('a pipeline with no Pending section gets one, above Processed', async () => {
  const root = scratch({ pipeline: '# Pipeline\n\n## Processed\n\n- [x] old\n' });
  await add(root, 'https://a.test/9');
  const text = readPipeline(root);
  assert.ok(text.indexOf('## Pending') < text.indexOf('## Processed'));
  assert.match(text, /## Pending\n\n- \[ \] https:\/\/a\.test\/9/);
});

test('a localized Pending heading is used as-is', async () => {
  const root = scratch({ pipeline: '# Pipeline\n\n## Pendientes\n\n## Procesadas\n' });
  await add(root, 'https://a.test/10');
  const text = readPipeline(root);
  assert.match(text, /## Pendientes\n\n- \[ \] https:\/\/a\.test\/10 \| Acme \| Engineer\n\n## Procesadas/);
});

test('urlAlreadyPresent ignores Processed rows mismatch and matches exact cells', () => {
  const text = '- [x] https://a.test/1 | A\n- [ ] https://a.test/2 | B\n';
  assert.equal(urlAlreadyPresent(text, 'https://a.test/1'), true);
  assert.equal(urlAlreadyPresent(text, 'https://a.test/2'), true);
  assert.equal(urlAlreadyPresent(text, 'https://a.test/3'), false);
  assert.equal(urlAlreadyPresent(text, 'https://a.test/'), false);
});

for (const row of [
  '- [x] #143 | https://acme.test/jobs/processed | Acme | Engineer | 4.2/5 | PDF ✅',
  '- [x] ~~https://acme.test/jobs/processed | Acme | Engineer~~ — posting expired (liveness sweep)',
]) {
  test(`documented Processed row is a genuine no-op: ${row}`, async () => {
    const root = scratch({ pipeline: `# Pipeline\n\n## Pending\n\n## Processed\n\n${row}\n` });
    const before = readPipeline(root);
    const result = await add(root, 'https://acme.test/jobs/processed/');
    assert.equal(result.duplicate, true);
    assert.equal(readPipeline(root), before);
  });
}

test('pipeline atomic writing retains intentional symlink semantics', async (t) => {
  const root = scratch();
  const pipeline = path.join(root, 'data', 'pipeline.md');
  const target = path.join(root, 'pipeline-target.md');
  writeFileSync(target, readPipeline(root));
  rmSync(pipeline);
  try {
    symlinkSync(target, pipeline);
  } catch (error) {
    if (['EACCES', 'EPERM', 'ENOSYS', 'UNKNOWN'].includes(error.code)) {
      t.skip(`symlinks unavailable: ${error.code}`);
      return;
    }
    throw error;
  }
  const result = await add(root, 'https://acme.test/jobs/pipeline-link');
  assert.equal(result.appended, true);
  assert.equal(lstatSync(pipeline).isSymbolicLink(), true);
  const targetRowUrls = readFileSync(target, 'utf8').split(/\r?\n/)
    .map((line) => /^\s*-\s*\[[ xX!]\]\s+(\S+)/.exec(line)?.[1])
    .filter(Boolean);
  assert.deepEqual(targetRowUrls, ['https://acme.test/jobs/pipeline-link'], 'the row was written through the symlink');
});

test('a failed atomic write leaves no temp file behind', () => {
  const root = scratch();
  const target = path.join(root, 'jds');
  mkdirSync(target);
  assert.throws(() => atomicWrite(target, 'text'));
  assert.deepEqual(readdirSync(root).filter((name) => name.includes('.tmp-')), []);
});

test('URL dedup trims trailing slashes from the path only, never from the query or fragment', () => {
  assert.equal(urlAlreadyPresent('- [ ] https://acme.test/jobs/4/ | Acme | Eng\n', 'https://acme.test/jobs/4'), true);
  assert.equal(urlAlreadyPresent('- [ ] https://acme.test/jobs/4 | Acme | Eng\n', 'https://acme.test/jobs/4/'), true);
  assert.equal(urlAlreadyPresent('- [ ] https://acme.test/jobs?id=alpha/ | Acme | Eng\n', 'https://acme.test/jobs?id=alpha'), false);
  assert.equal(urlAlreadyPresent('- [ ] https://acme.test/jobs#a/ | Acme | Eng\n', 'https://acme.test/jobs#a'), false);
});

test('a Pending row lands before the next heading even when it uses a tab after ##', async () => {
  const root = scratch({ pipeline: '# Pipeline\n\n## Pending\n\n##\tProcessed\n\n- [x] https://acme.test/jobs/old | Acme | Old\n' });
  await add(root, 'https://acme.test/jobs/tab');
  assert.match(readPipeline(root), /acme\.test\/jobs\/tab \| Acme \| Engineer\n\n##\tProcessed/);
});
