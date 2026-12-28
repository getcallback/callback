// A sweep that the resolver stops (EAI_AGAIN) must keep its checkpoint for a resume, and one that ends normally
// (ENOTFOUND: dead boards) must delete it. The whole run goes with a stubbed dns.lookup.
import { mkdtempSync, mkdirSync, writeFileSync, readdirSync, readFileSync, existsSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { pathToFileURL } from 'url';
import { pass, fail, run, formatRunFailure, NODE, ROOT } from './helpers.mjs';

console.log('\nscan-ats-full — a resolver-outage stop keeps its checkpoint');

// Above RESOLVER_FAILURE_LIMIT (50) and below CHECKPOINT_EVERY (500), so only the outage path writes one.
const COMPANIES = 120;
const CHECKPOINT_REL = join('data', 'cache', 'ats-full-checkpoint.json');

/**
 * A data root with a script that stubs DNS and then starts the sweep.
 *
 * @returns {string} Sandbox directory.
 */
function makeSandbox() {
  const dir = mkdtempSync(join(tmpdir(), 'callback-outage-'));
  // main() exits early without a portals.yml.
  writeFileSync(join(dir, 'portals.yml'), 'title_filter:\n  positive:\n    - director\n', 'utf-8');

  // A fresh dataset cache, so no download.
  mkdirSync(join(dir, 'data', 'cache', 'ats-companies'), { recursive: true });
  writeFileSync(
    join(dir, 'data', 'cache', 'ats-companies', 'greenhouse.json'),
    JSON.stringify(Array.from({ length: COMPANIES }, (_, i) => `sandbox-co-${i}`)),
    'utf-8',
  );

  // dns.lookup is patched before the import: _dns-cache.mjs captures it then. argv[1] makes the scanner's
  // "invoked directly?" check pass, without the --import flag that older Node lacks.
  const scanUrl = pathToFileURL(join(ROOT, 'engine/scan-ats-full.mjs')).href;
  // Every lookup fails, so every board would wait between its tries (RETRY_DEFAULTS in engine/providers/_http.mjs). Those
  // waits run at once, and longer timers keep their real delay.
  writeFileSync(join(dir, 'launch.mjs'), `
const realSetTimeout = globalThis.setTimeout;
globalThis.setTimeout = (fn, ms, ...args) => realSetTimeout(fn, ms < 2000 ? 0 : ms, ...args);
import dns from 'node:dns';
const code = process.env.STUB_DNS_CODE;
dns.lookup = (hostname, options, callback) => {
  const cb = typeof options === 'function' ? options : callback;
  const err = new Error('getaddrinfo ' + code + ' ' + hostname);
  err.code = code;
  err.syscall = 'getaddrinfo';
  err.hostname = hostname;
  process.nextTick(cb, err);
};
process.argv[1] = ${JSON.stringify(join(ROOT, 'engine/scan-ats-full.mjs'))};
await import(${JSON.stringify(scanUrl)});
`, 'utf-8');
  return dir;
}

/**
 * @param {string} dir - Sandbox directory.
 * @param {string} dnsCode - Error code every dns.lookup call fails with.
 * @param {string[]} [extraArgs=[]] - Additional scanner flags.
 * @param {string} [full] - Part of the path of a file that the disk has no room for.
 * @returns {string|null} Trimmed stdout, or null when the child failed.
 */
function sweep(dir, dnsCode, extraArgs = [], full) {
  return run(NODE, [...(full ? ['--require', join(ROOT, 'tests/helpers/full-disk.cjs')] : []), join(dir, 'launch.mjs'), '--ats', 'greenhouse', '--json', ...extraArgs], {
    cwd: dir,
    // CALLBACK_ROOT isolates the sweep. cwd is pinned too, so a path that follows the shell again is still
    // caught by scan-data-paths-under-data-root.test.mjs.
    env: {
      ...process.env,
      CALLBACK_ROOT: dir,
      CALLBACK_DATA_DIR: '',
      STUB_DNS_CODE: dnsCode,
      CALLBACK_TEST_FULL: full ?? '',
      CALLBACK_DNS_LOOKUPS_PER_MIN: '0', CALLBACK_HOST_PACING: '0',
    },
    timeout: 120_000,
  });
}

{
  const dir = makeSandbox();
  try {
    const out = sweep(dir, 'EAI_AGAIN');
    const cpPath = join(dir, CHECKPOINT_REL);
    let resumeAt = null;
    if (out === null) {
      fail(`outage sweep did not complete${formatRunFailure()}`);
    } else if (!existsSync(cpPath)) {
      fail('a resolver-outage stop deleted its own checkpoint — the next run has nothing to read');
    } else {
      const cp = JSON.parse(readFileSync(cpPath, 'utf-8'));
      const incomplete = !(cp.completedSources || []).includes('greenhouse');
      // resumeAt is the lowest unfinished index: everything below it is done.
      const at = cp.current?.resumeAt;
      const usable = cp.current?.name === 'greenhouse'
        && Number.isInteger(at) && at > 0 && at < COMPANIES;
      if (incomplete && usable) {
        resumeAt = at;
        pass(`outage checkpoint survives and resumes at ${at}/${COMPANIES} with greenhouse still open`);
      } else {
        fail(`outage checkpoint unusable: incomplete=${incomplete} current=${JSON.stringify(cp.current)}`);
      }
      // greenhouse starts at offset 0, so the reported count, the stored count and resumeAt are one number.
      const result = JSON.parse(out);
      const stored = cp.counters?.totalCompaniesScanned;
      if (result.companiesScanned === at && stored === at) {
        pass(`interrupted run counts only what it attempted (${result.companiesScanned} = checkpoint ${stored} = resumeAt ${at})`);
      } else {
        fail(`interrupted counters disagree: companiesScanned=${result.companiesScanned} checkpoint=${stored} resumeAt=${at}`);
      }

      if (result.stoppedByOutage === true && result.outageCheckpointWritten === true) {
        pass('--json reports the run as stopped by the resolver breaker, with a checkpoint written');
      } else {
        fail(`--json hides the outage stop: stoppedByOutage=${result.stoppedByOutage} outageCheckpointWritten=${result.outageCheckpointWritten}`);
      }
    }

    // A resume must count COMPANIES, not COMPANIES + resumeAt.
    if (resumeAt !== null) {
      const resumed = sweep(dir, 'ENOTFOUND', ['--resume-if-compatible']);
      if (resumed === null) {
        fail(`a resume after an outage stop failed${formatRunFailure()}`);
      } else {
        const { companiesScanned, resumed: wasResumed } = JSON.parse(resumed);
        if (!wasResumed || companiesScanned !== COMPANIES) {
          fail(`resumed run miscounted: resumed=${wasResumed} companiesScanned=${companiesScanned}, expected ${COMPANIES}`);
        } else if (existsSync(cpPath)) {
          // A cleanup can fail on the resume path alone.
          fail('a completed resumed sweep left its checkpoint behind');
        } else {
          pass(`a resume continues the stopped source (${companiesScanned} scanned across both runs, no double count)`);
        }
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

{
  const dir = makeSandbox();
  try {
    const out = sweep(dir, 'ENOTFOUND');
    const cpPath = join(dir, CHECKPOINT_REL);
    const parsed = out === null ? null : JSON.parse(out);
    if (out === null) {
      fail(`clean sweep did not complete${formatRunFailure()}`);
    } else if (existsSync(cpPath)) {
      fail('a completed sweep left its checkpoint behind — the next run would try to continue it');
    } else if (parsed.stoppedByOutage !== false || parsed.outageCheckpointWritten !== false) {
      fail(`a completed sweep reported stoppedByOutage=${parsed.stoppedByOutage} outageCheckpointWritten=${parsed.outageCheckpointWritten}`);
    } else {
      pass('a completed sweep still deletes its checkpoint and reports no outage stop');
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

{
  const dir = makeSandbox();
  try {
    writeFileSync(
      join(dir, 'data', 'dead-boards.tsv'),
      `ats\tboard\tmisses\tlast_checked\ngreenhouse\thttps://job-boards.greenhouse.io/sandbox-co-0\t3\t${new Date().toISOString()}\n`,
      'utf-8',
    );
    const out = sweep(dir, 'ENOTFOUND');
    if (out === null) {
      fail(`retired-board count sweep did not complete${formatRunFailure()}`);
    } else {
      const result = JSON.parse(out);
      if (result.companiesScanned === COMPANIES - 1 && result.retiredBoardsSkipped === 1) {
        pass(`retired boards are excluded from companiesScanned (${result.companiesScanned}) and reported separately`);
      } else {
        fail(`retired-board counts are wrong: companiesScanned=${result.companiesScanned}, retiredBoardsSkipped=${result.retiredBoardsSkipped}`);
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

{
  const dir = makeSandbox();
  try {
    const out = sweep(dir, 'ENOTFOUND', [], 'dead-boards');
    if (out === null) {
      fail(`dead-board cache failure aborted the sweep${formatRunFailure()}`);
    } else if (
      JSON.parse(out).companiesScanned === COMPANIES
      && !readdirSync(join(dir, 'data')).some((name) => name.includes('dead-boards'))
    ) {
      pass('dead-board cache failure is best-effort and does not abort the sweep');
    } else {
      fail(`dead-board cache failure changed the scan count: ${JSON.parse(out).companiesScanned}`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
