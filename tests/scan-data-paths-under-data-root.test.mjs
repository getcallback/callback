// The scanners' user files follow the data root, not the cwd: a wrong path is silently
// accepted, and a blacklist read from the wrong place is empty. Data root and cwd hold
// decoy copies.
import { pass, fail, ROOT, NODE } from './helpers.mjs';
import { execFileSync } from 'child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { pathToFileURL } from 'url';

console.log('\nscanners — user data follows the data root, not the cwd');

const dataRoot = mkdtempSync(join(tmpdir(), 'callback-scanroot-'));
const decoyCwd = mkdtempSync(join(tmpdir(), 'callback-scandecoy-'));
mkdirSync(join(dataRoot, 'data', 'cache'), { recursive: true });
mkdirSync(join(decoyCwd, 'data', 'cache'), { recursive: true });

function inChild(snippet) {
  return execFileSync(NODE, ['--input-type=module', '-e', snippet], {
    cwd: decoyCwd,
    encoding: 'utf-8',
    timeout: 60000,
    env: { ...process.env, CALLBACK_ROOT: dataRoot, CALLBACK_DATA_DIR: '' },
  }).trim();
}

const scanUrl = JSON.stringify(pathToFileURL(join(ROOT, 'engine/scan.mjs')).href);
const atsUrl = JSON.stringify(pathToFileURL(join(ROOT, 'engine/scan-ats-full.mjs')).href);

const blacklistRow = (company) =>
  `| Company | Since | Scope | Reason |\n|---|---|---|---|\n| ${company} | 2026-01-01 | company | fixture |\n`;

try {
  writeFileSync(join(dataRoot, 'data', 'blacklist.md'), blacklistRow('RealCo'), 'utf-8');
  writeFileSync(join(decoyCwd, 'data', 'blacklist.md'), blacklistRow('DecoyCo'), 'utf-8');
  const seen = inChild(`
    const m = await import(${scanUrl});
    console.log([...m.loadBlacklist().keys()].join(','));
  `);
  seen === 'realco'
    ? pass('loadBlacklist() reads the data root’s blacklist, not the cwd’s')
: fail(`loadBlacklist() read the wrong file — saw [${seen}], expected [realco]`);

  // The resume checkpoint: a copy from the cwd would restart a long sweep.
  const checkpoint = (tag) => JSON.stringify({ version: 1, current: null, tag });
  writeFileSync(join(dataRoot, 'data', 'cache', 'ats-full-checkpoint.json'), checkpoint('data-root'), 'utf-8');
  writeFileSync(join(decoyCwd, 'data', 'cache', 'ats-full-checkpoint.json'), checkpoint('cwd'), 'utf-8');
  const tag = inChild(`
    const m = await import(${atsUrl});
    console.log(m.loadCheckpoint()?.tag ?? 'none');
  `);
  tag === 'data-root'
    ? pass('loadCheckpoint() resumes from the data root’s checkpoint')
: fail(`loadCheckpoint() read the ${tag} checkpoint — a resume would restart or resume the wrong sweep`);

  // Sibling scanners must not derive their own copy of the paths.
  const shared = inChild(`
    const scan = await import(${scanUrl});
    const ats = await import(${atsUrl});
    console.log(JSON.stringify({ pipeline: scan.PIPELINE_PATH, portals: scan.PORTALS_PATH }));
  `);
  const paths = JSON.parse(shared);
  typeof paths.pipeline === 'string' && typeof paths.portals === 'string'
    && paths.pipeline.startsWith(dataRoot) && paths.portals.startsWith(dataRoot)
    ? pass('scan.mjs exports pipeline/portals paths anchored to the data root')
    : fail(`scan.mjs does not export pipeline/portals paths under the data root: ${shared}`);

  const offenders = [];
  for (const file of ['engine/scan.mjs', 'engine/scan-ats-full.mjs']) {
    const src = readFileSync(join(ROOT, file), 'utf-8');
    for (const m of src.matchAll(/^(?:export )?const\s+(\w+)\s*=\s*'((?:data|output)\/[^']*|portals\.yml)'/gm)) {
      offenders.push(`${file}: ${m[1]} = '${m[2]}'`);
    }
  }
  offenders.length === 0
    ? pass('no scanner declares a bare cwd-relative user-data path')
: fail(`cwd-relative user-data path(s) reintroduced: ${offenders.join('; ')}`);
} catch (e) {
  fail(`scan data-path suite crashed: ${e.message}`);
} finally {
  rmSync(dataRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  rmSync(decoyCwd, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
