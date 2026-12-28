// appendToScanHistory() writes under the same lock as appendToPipeline(): unlocked, the create branch can
// truncate rows and appends can interleave, both silently. A held lock must block the write; racing for it
// is too rarely lost to test. The writer is a child process: scan.mjs may already be imported with its path.
import { pass, fail, NODE } from './helpers.mjs';
import { execFile } from 'child_process';
import { mkdtempSync, rmSync, readFileSync, existsSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { promisify } from 'util';
import { acquirePipelineLock } from '../engine/pipeline-lock.mjs';

const execFileAsync = promisify(execFile);

console.log('\nscan-history.tsv writes — appendToScanHistory holds the shared lock');

const HEADER_PREFIX = 'url\tfirst_seen\t';
const LOCK_TIMEOUT_MS = 600;
const URL_BASE = 'https://example.test/';

const urlColumn = (rows) => rows.map(l => l.split('\t')[0]);

const root = mkdtempSync(join(tmpdir(), 'callback-scan-history-'));
const historyPath = join(root, 'data', 'scan-history.tsv');

// argv is read from the end: its layout after -e differs from a script run.
const writerSource = `
  const [scanUrl, writer] = process.argv.slice(-2);
  const { appendToScanHistory } = await import(scanUrl);
  await appendToScanHistory([{
    url: '${URL_BASE}' + writer,
    source: 'testportal',
    title: 'Engineer',
    company: 'Acme',
    location: 'Remote',
  }], '2026-08-09', 'added');
`;

// cwd is the scratch root, so a writer that ignored CALLBACK_SCAN_HISTORY does not reach the real data/.
const runWriter = (writer) =>
  execFileAsync(NODE, ['--input-type=module', '-e', writerSource, '--', new URL('../engine/scan.mjs', import.meta.url).href, writer], {
    cwd: root,
    env: {
      ...process.env,
      CALLBACK_SCAN_HISTORY: historyPath,
      CALLBACK_PIPELINE_LOCK_TIMEOUT_MS: String(LOCK_TIMEOUT_MS),
      CALLBACK_PIPELINE_LOCK_RETRY_MS: '20',
    },
  });

try {
  const held = await acquirePipelineLock(historyPath, { timeoutMs: 2000, retryMs: 20 });
  let blocked = false;
  try {
    await runWriter('blocked');
    blocked = false;
  } catch {
    blocked = true; // LockTimeoutError propagates as a non-zero exit
  } finally {
    const wroteAnyway = existsSync(historyPath)
      && new Set(urlColumn(readFileSync(historyPath, 'utf-8').split('\n').filter(Boolean))).has(`${URL_BASE}blocked`);
    wroteAnyway
      ? fail('wrote scan-history.tsv while another process held its lock — the append is unlocked')
      : pass('a held lock blocks the scan-history write instead of letting it through');
    if (!wroteAnyway && !blocked) {
      fail('writer exited cleanly without writing — expected it to wait for the lock and time out');
    }
    held.release();
  }

  await runWriter('free');
  const lines = readFileSync(historyPath, 'utf-8').split('\n').filter(Boolean);
  const headers = lines.filter(l => l.startsWith(HEADER_PREFIX));
  const rows = lines.filter(l => !l.startsWith(HEADER_PREFIX));

  // The url column exactly: CodeQL flags a substring test on a URL.
  headers.length === 1 && rows.length === 1 && urlColumn(rows)[0] === `${URL_BASE}free`
    ? pass('once the lock is free the row is written, under a single header')
    : fail(`expected 1 header + 1 row after release, got ${headers.length} header(s) and ${rows.length} row(s)`);

  await runWriter('second');
  const after = readFileSync(historyPath, 'utf-8').split('\n').filter(Boolean);
  const urls = new Set(urlColumn(after.filter(l => !l.startsWith(HEADER_PREFIX))));
  after.filter(l => l.startsWith(HEADER_PREFIX)).length === 1
    && urls.has(`${URL_BASE}free`)
    && urls.has(`${URL_BASE}second`)
    ? pass('a later write appends under the existing header instead of rewriting it')
    : fail(`expected both rows under one header, got ${JSON.stringify(after)}`);
} catch (err) {
  fail(`scan-history lock test threw: ${err?.message ?? err}`);
} finally {
  rmSync(root, { recursive: true, force: true });
}
