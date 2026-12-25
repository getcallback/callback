// On a resume, scan-ats-full compares the checkpoint with the company list of
// the source it stopped in. The sweep must use that same list. Here the list
// cannot be written to the cache, so a second download would happen, and the
// list is different on every download. With a second download, the sweep would see a list that does
// not match the checkpoint and start again from the first board.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { pass, fail, rmSync, ROOT, NODE } from './helpers.mjs';

const dir = mkdtempSync(join(tmpdir(), 'ats-full-compared-list-'));
try {
  writeFileSync(join(dir, 'portals.yml'), 'title_filter:\n  positive:\n    - director\n', 'utf-8');
  const cacheDir = join(dir, 'data', 'cache', 'ats-companies');
  // A directory where the cache file goes: the download cannot be cached.
  mkdirSync(join(cacheDir, 'greenhouse.json'), { recursive: true });
  writeFileSync(join(dir, 'data', 'pipeline.md'), '# Pipeline\n\n## Pendientes\n', 'utf-8');
  writeFileSync(join(dir, 'data', 'cache', 'ats-full-checkpoint.json'), JSON.stringify({
    version: 1,
    cutoffMs: Date.now() - 86_400_000,
    ats: ['greenhouse'],
    limit: 5,
    current: { name: 'greenhouse', resumeAt: 0, datasetLen: 1 },
  }), 'utf-8');

  const downloads = join(dir, 'downloads.txt');
  writeFileSync(downloads, '', 'utf-8');
  const preload = join(dir, 'preload.mjs');
  writeFileSync(preload, `
import { appendFileSync, readFileSync } from 'node:fs';
import provider from ${JSON.stringify(pathToFileURL(join(ROOT, 'engine', 'providers', 'greenhouse.mjs')).href)};
provider.fetchListing = undefined;
provider.fetch = async () => [];
globalThis.fetch = async (url) => {
  const u = String(url);
  if (!u.endsWith('greenhouse_companies.json')) throw new Error('Unexpected network request: ' + u);
  appendFileSync(${JSON.stringify(downloads)}, u + '\\n');
  const n = readFileSync(${JSON.stringify(downloads)}, 'utf-8').split('\\n').filter(Boolean).length;
  const slugs = n === 1 ? ['acme'] : ['acme', 'newco'];
  return Response.json(slugs);
};
`, 'utf-8');

  const result = spawnSync(NODE, [
    '--import', pathToFileURL(preload).href,
    join(ROOT, 'engine/scan-ats-full.mjs'),
    '--ats', 'greenhouse', '--limit', '5', '--since', '7', '--json', '--resume-if-compatible',
  ], {
    cwd: dir,
    encoding: 'utf-8',
    timeout: 30_000,
    env: {
      ...process.env,
      CALLBACK_ROOT: dir,
      CALLBACK_DATA_DIR: '',
      CALLBACK_PROFILE: '',
      CALLBACK_PORTALS: '',
      CALLBACK_PIPELINE: '',
      CALLBACK_SCAN_HISTORY: '',
      CALLBACK_TRACKER: '',
      CALLBACK_DNS_LOOKUPS_PER_MIN: '0', CALLBACK_HOST_PACING: '0',
      CALLBACK_NO_DNS_CACHE: '1',
    },
  });
  const asked = readFileSync(downloads, 'utf-8').split('\n').filter(Boolean);
  const changed = /changed since the checkpoint/.test(result.stderr || '');
  // A checkpoint this run does not accept is dropped before the comparison,
  // and the test would then pass without testing anything.
  const dropped = /Starting a fresh sweep|different settings/.test(result.stderr || '');
  if (result.status === 0 && !changed && !dropped && asked.length === 1) {
    pass('a resume sweeps the company list it compared with the checkpoint, without a second download');
  } else {
    fail(`resume compared-list wrong: status=${result.status}, downloads=${asked.length}, stderr=${(result.stderr || '').slice(0, 400)}`);
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
