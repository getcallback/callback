// A ledger whose last row has no newline must not swallow the next row, which readers would skip unseen.
import { pass, fail, ROOT, NODE, rmSync } from './helpers.mjs';
import assert from 'node:assert';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { describeSpawn, exitedNonZero } from './helpers/describe-spawn.mjs';

const ok = (name, fn) => { try { fn(); pass(name); } catch (e) { fail(`${name} — ${e.message}`); } };
const href = (m) => pathToFileURL(join(ROOT, m)).href;
const lines = (s) => s.split('\n').filter(Boolean);

const root = mkdtempSync(join(tmpdir(), 'ledger-newline-'));
const dataDir = join(root, 'data');
mkdirSync(dataDir, { recursive: true });

function node(script) {
  const r = spawnSync(NODE, ['--input-type=module', '-e', script], {
    cwd: root,
    encoding: 'utf-8',
    env: { ...process.env, CALLBACK_ROOT: root, CALLBACK_TRACKER: '' },
  });
  if (r.status !== 0) throw new Error(`child failed: ${r.stderr.trim().split('\n').pop()}`);
  return r.stdout;
}

try {
  ok('appendLedgerRows closes an unterminated last row first', () => {
    const f = join(root, 'plain.tsv');
    writeFileSync(f, 'a\tb\nc\td');
    node(`import { appendLedgerRows } from '${href('engine/tracker-utils.mjs')}'; appendLedgerRows(${JSON.stringify(f)}, 'e\\tf\\n');`);
    assert.equal(readFileSync(f, 'utf-8'), 'a\tb\nc\td\ne\tf\n');
  });

  ok('a failed append puts the ledger back to the size it had before', () => {
    const f = join(root, 'rollback.tsv');
    writeFileSync(f, 'kept\n');
    // This child writes the row and then throws, like a failed close. The refusal is
    // injected, because chmod does not stop a read on Windows or a privileged process.
    const denied = spawnSync(NODE, ['--experimental-test-module-mocks', '--input-type=module', '-e', `
      import { mock } from 'node:test';
      import fs from 'node:fs';
      const realAppend = fs.appendFileSync;
      mock.module('fs', { namedExports: { ...fs, appendFileSync(path, data, enc) {
        if (String(path).endsWith('rollback.tsv')) {
          const err = new Error('EACCES: permission denied');
          err.code = 'EACCES';
          throw err;
        }
        return realAppend(path, data, enc);
      } } });
      const { appendLedgerRows } = await import('${href('engine/tracker-utils.mjs')}');
      appendLedgerRows(${JSON.stringify(f)}, 'new\\n');
    `], { cwd: root, encoding: 'utf-8', env: { ...process.env, CALLBACK_ROOT: root, CALLBACK_TRACKER: '' } });
    assert.ok(exitedNonZero(denied), describeSpawn(denied, 'a read-only ledger must fail the append'));
    assert.equal(readFileSync(f, 'utf-8'), 'kept\n');

    const child = spawnSync(NODE, ['--experimental-test-module-mocks', '--input-type=module', '-e', `
      import { mock } from 'node:test';
      import fs from 'node:fs';
      const real = fs.appendFileSync;
      mock.module('fs', { namedExports: { ...fs, appendFileSync(path, data, enc) {
        real(path, data, enc);
        throw new Error('close failed');
      } } });
      const { appendLedgerRows } = await import('${href('engine/tracker-utils.mjs')}');
      try {
        appendLedgerRows(${JSON.stringify(f)}, 'new\\n');
        console.log('NO_THROW');
      } catch (err) {
        console.log('THREW ' + err.message);
      }
    `], { cwd: root, encoding: 'utf-8', env: { ...process.env, CALLBACK_ROOT: root, CALLBACK_TRACKER: '' } });
    assert.equal(child.status, 0, child.stderr);
    assert.match(child.stdout, /THREW close failed/);
    assert.equal(readFileSync(f, 'utf-8'), 'kept\n');
  });

  ok('a ledger that cannot be read is left untouched', () => {
    const f = join(root, 'write-only.tsv');
    writeFileSync(f, 'kept\n');
    // chmod 0o222 leaves a file readable on Windows, so open is refused by the mock.
    const denied = spawnSync(NODE, ['--experimental-test-module-mocks', '--input-type=module', '-e', `
      import { mock } from 'node:test';
      import fs from 'node:fs';
      const realOpen = fs.openSync;
      mock.module('fs', { namedExports: { ...fs, openSync(path, flag) {
        if (String(path).endsWith('write-only.tsv')) {
          const err = new Error('EACCES: permission denied');
          err.code = 'EACCES';
          throw err;
        }
        return realOpen(path, flag);
      } } });
      const { appendLedgerRows } = await import('${href('engine/tracker-utils.mjs')}');
      appendLedgerRows(${JSON.stringify(f)}, 'new\\n');
    `], { cwd: root, encoding: 'utf-8', env: { ...process.env, CALLBACK_ROOT: root, CALLBACK_TRACKER: '' } });
    assert.ok(exitedNonZero(denied), describeSpawn(denied, 'a write-only ledger must fail before the append'));
    assert.match(`${denied.stderr}\n${denied.stdout}`, /EACCES/);
    assert.equal(readFileSync(f, 'utf-8'), 'kept\n');
  });

  ok('a failed restore is reported', () => {
    const f = join(root, 'restore-fails.tsv');
    writeFileSync(f, 'kept\n');
    const child = spawnSync(NODE, ['--experimental-test-module-mocks', '--input-type=module', '-e', `
      import { mock } from 'node:test';
      import fs from 'node:fs';
      const realAppend = fs.appendFileSync;
      mock.module('fs', { namedExports: { ...fs,
        appendFileSync(path, data, enc) {
          realAppend(path, data, enc);
          const err = new Error('close failed');
          err.code = 'EIO';
          throw err;
        },
        truncateSync() {
          const err = new Error('truncate failed');
          err.code = 'EIO';
          throw err;
        },
      } });
      const { appendLedgerRows } = await import('${href('engine/tracker-utils.mjs')}');
      try {
        appendLedgerRows(${JSON.stringify(f)}, 'new\\n');
        console.log('NO_THROW');
      } catch (err) {
        console.log('THREW ' + err.message);
      }
    `], { cwd: root, encoding: 'utf-8', env: { ...process.env, CALLBACK_ROOT: root, CALLBACK_TRACKER: '' } });
    assert.equal(child.status, 0, child.stderr);
    assert.match(child.stdout, /could not be put back/);
    assert.match(readFileSync(f, 'utf-8'), /^kept\nnew\n$/);
  });

  ok('appendLedgerRows leaves a terminated, CRLF, empty or missing file alone', () => {
    const cases = {
      terminated: ['a\n', 'a\nx\n'],
      crlf: ['a\r\n', 'a\r\nx\n'],
      empty: ['', 'x\n'],
      missing: [null, 'x\n'],
    };
    for (const [label, [before, after]] of Object.entries(cases)) {
      const f = join(root, `${label}.tsv`);
      if (before !== null) writeFileSync(f, before);
      node(`import { appendLedgerRows } from '${href('engine/tracker-utils.mjs')}'; appendLedgerRows(${JSON.stringify(f)}, 'x\\n');`);
      assert.equal(readFileSync(f, 'utf-8'), after, label);
    }
  });

  ok('scan-history: the new row lands on its own line', () => {
    const f = join(dataDir, 'scan-history.tsv');
    writeFileSync(f, 'url\tfirst_seen\tportal\ttitle\tcompany\tstatus\tlocation\n'
      + 'https://boards.greenhouse.io/acme/jobs/1\t2026-09-01\tgreenhouse\tEngineer\tAcme\tadded\tRemote');
    node(`import { appendToScanHistory } from '${href('engine/scan.mjs')}';
      await appendToScanHistory([{ url: 'https://boards.greenhouse.io/beta/jobs/2', source: 'greenhouse', title: 'Dev', company: 'Beta', location: 'Berlin' }], '2026-10-10', 'added');`);
    const rows = lines(readFileSync(f, 'utf-8')).slice(1).map(l => l.split('\t'));
    assert.equal(rows.length, 2, 'two data rows, not one fused row');
    assert.equal(rows[0][6], 'Remote', 'the earlier row is intact');
    assert.equal(rows[1][0], 'https://boards.greenhouse.io/beta/jobs/2');
  });

  ok('status-log: set-status appends its transition on its own line', () => {
    const tracker = join(dataDir, 'applications.md');
    writeFileSync(tracker, '# Applications Tracker\n\n| # | Date | Company | Role | Score | Status | PDF | Report | Notes |\n'
      + '|---|------|---------|------|-------|--------|-----|--------|-------|\n'
      + '| 1 | 2026-01-01 | Acme | Engineer | 4.0/5 | Evaluated | ❌ | — | n |\n');
    const log = join(dataDir, 'status-log.tsv');
    writeFileSync(log, '7\t2026-01-05\t-\tEvaluated\tcorrection\t');
    const r = spawnSync(NODE, [join(ROOT, 'engine/set-status.mjs'), '--row', '1', 'Applied'], {
      cwd: root, encoding: 'utf-8', env: { ...process.env, CALLBACK_ROOT: root, CALLBACK_TRACKER: '' },
    });
    assert.equal(r.status, 0, describeSpawn(r));
    const rows = lines(readFileSync(log, 'utf-8')).map(l => l.split('\t'));
    assert.equal(rows.length, 2);
    assert.deepEqual(rows[0].slice(0, 5), ['7', '2026-01-05', '-', 'Evaluated', 'correction']);
    assert.deepEqual([rows[1][0], rows[1][2], rows[1][3]], ['1', 'Evaluated', 'Applied']);
  });

} finally {
  rmSync(root, { recursive: true, force: true });
}
