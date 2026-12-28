// --resume-if-compatible starts afresh when the --ats list or portals.yml changed, or the checkpoint is old.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { pass, fail, rmSync, ROOT, NODE } from './helpers.mjs';

function childEnv(dir) {
  return {
    ...process.env,
    CALLBACK_ROOT: dir,
    CALLBACK_DATA_DIR: '',
    CALLBACK_PROFILE: '',
    CALLBACK_PORTALS: '',
    CALLBACK_PIPELINE: '',
    CALLBACK_SCAN_HISTORY: '',
    CALLBACK_TRACKER: '',
    CALLBACK_DNS_LOOKUPS_PER_MIN: '0', CALLBACK_HOST_PACING: '0',
  };
}

function prepare(dir) {
  writeFileSync(join(dir, 'portals.yml'), 'title_filter:\n  positive:\n    - director\n', 'utf-8');
  mkdirSync(join(dir, 'data', 'cache', 'ats-companies'), { recursive: true });
  writeFileSync(join(dir, 'data', 'cache', 'ats-companies', 'greenhouse.json'), JSON.stringify(['sandbox-co-0']), 'utf-8');
  writeFileSync(join(dir, 'data', 'pipeline.md'), '# Pipeline\n\n## Pendientes\n', 'utf-8');
  const fetched = join(dir, 'fetched.txt');
  writeFileSync(fetched, '', 'utf-8');
  const preload = join(dir, 'preload.mjs');
  writeFileSync(preload, `
import { appendFileSync } from 'node:fs';
import provider from ${JSON.stringify(pathToFileURL(join(ROOT, 'engine', 'providers', 'greenhouse.mjs')).href)};
provider.fetchListing = undefined;
provider.fetch = async (entry) => {
  appendFileSync(${JSON.stringify(fetched)}, entry.name + '\\n');
  return [{ title: 'Director', url: 'https://jobs.example/' + entry.name, company: entry.name, location: 'Remote', postedAt: Date.now() - 3 * 86_400_000 }];
};
globalThis.fetch = async () => { throw new Error('Unexpected network request'); };
`, 'utf-8');
  return { preload, fetched };
}

function writeCheckpoint(dir, body) {
  writeFileSync(join(dir, 'data', 'cache', 'ats-full-checkpoint.json'), JSON.stringify(body), 'utf-8');
}

function run(dir, preload, args) {
  return spawnSync(NODE, [
    '--import', pathToFileURL(preload).href,
    join(ROOT, 'engine/scan-ats-full.mjs'),
    '--ats', 'greenhouse', '--limit', '1', '--since', '7', '--json',
    ...args,
  ], { cwd: dir, encoding: 'utf-8', timeout: 30_000, env: childEnv(dir) });
}

const baseCheckpoint = {
  version: 1,
  limit: 1,
  current: { name: 'greenhouse', resumeAt: 0, datasetLen: 1 },
};

function assertFresh(label, checkpoint) {
  const dir = mkdtempSync(join(tmpdir(), 'ats-full-soft-resume-'));
  try {
    const { preload, fetched } = prepare(dir);
    writeCheckpoint(dir, checkpoint);
    const result = run(dir, preload, ['--resume-if-compatible']);
    const names = readFileSync(fetched, 'utf-8').split('\n').filter(Boolean);
    const warned = /Starting a fresh sweep/.test(result.stderr || '');
    const refused = /Error: checkpoint was written with different settings|changed since the checkpoint/.test(result.stderr || '');
    if (result.status === 0 && warned && !refused && names.includes('sandbox-co-0')) {
      pass(label);
    } else {
      fail(`${label}: status=${result.status} warned=${warned} refused=${refused} fetched=${names.join(',')}\n${(result.stderr || '').slice(-700)}`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

assertFresh(
  '--resume-if-compatible starts fresh when the checkpoint lists a different ATS',
  { ...baseCheckpoint, ats: ['lever'], current: { name: 'lever', resumeAt: 0, datasetLen: 1 } },
);

assertFresh(
  '--resume-if-compatible starts fresh when portals.yml filters changed',
  { ...baseCheckpoint, ats: ['greenhouse'], filters: { title_filter: 'stale-fingerprint' } },
);

assertFresh(
  '--resume-if-compatible starts fresh when the company list changed',
  {
    ...baseCheckpoint,
    ats: ['greenhouse'],
    current: { name: 'greenhouse', resumeAt: 0, datasetLen: 2, datasetHash: '0123456789abcdef' },
  },
);

assertFresh(
  '--resume-if-compatible starts fresh when the checkpoint is more than two days old',
  {
    ...baseCheckpoint,
    ats: ['greenhouse'],
    current: { name: 'greenhouse', resumeAt: 1, datasetLen: 1 },
    savedAt: new Date(Date.now() - 49 * 3_600_000).toISOString(),
  },
);

const matchDir = mkdtempSync(join(tmpdir(), 'ats-full-soft-match-'));
try {
  const { preload, fetched } = prepare(matchDir);
  writeCheckpoint(matchDir, {
    ...baseCheckpoint,
    ats: ['greenhouse'],
    current: { name: 'greenhouse', resumeAt: 1, datasetLen: 1 },
    savedAt: new Date(Date.now() - 47 * 3_600_000).toISOString(),
  });
  const matched = run(matchDir, preload, ['--resume-if-compatible']);
  const names = readFileSync(fetched, 'utf-8').split('\n').filter(Boolean);
  const resumed = /resuming at 1/.test(matched.stderr || '');
  const fresh = /Starting a fresh sweep/.test(matched.stderr || '');
  if (matched.status === 0 && resumed && !fresh && names.length === 0) {
    pass('--resume-if-compatible continues a checkpoint that matches this run');
  } else {
    fail(`matching checkpoint was not resumed: status=${matched.status} resumed=${resumed} fresh=${fresh} fetched=${names.join(',')}\n${(matched.stderr || '').slice(-700)}`);
  }
} finally {
  rmSync(matchDir, { recursive: true, force: true });
}

// A discarded checkpoint must not keep its date window.
const cutoffDir = mkdtempSync(join(tmpdir(), 'ats-full-cutoff-reset-'));
try {
  const { preload, fetched } = prepare(cutoffDir);
  const staleCutoff = Date.now() - 86_400_000;
  writeCheckpoint(cutoffDir, {
    ...baseCheckpoint,
    ats: ['greenhouse'],
    cutoffMs: staleCutoff,
    current: { name: 'greenhouse', resumeAt: 0, datasetLen: 2, datasetHash: '0123456789abcdef' },
  });
  const result = run(cutoffDir, preload, ['--resume-if-compatible']);
  const names = readFileSync(fetched, 'utf-8').split('\n').filter(Boolean);
  const { postingsKept } = JSON.parse(result.stdout || '{}');
  const companyList = /greenhouse company list/.test(result.stderr || '');
  const warned = /Starting a fresh sweep/.test(result.stderr || '');
  if (result.status === 0 && companyList && warned && names.includes('sandbox-co-0') && postingsKept === 1) {
    pass('--resume-if-compatible resets the date window when the company list discards the checkpoint');
  } else {
    fail(`discarded checkpoint kept a stale cutoff: status=${result.status} companyList=${companyList} warned=${warned} fetched=${names.join(',')} postingsKept=${postingsKept}\n${(result.stderr || '').slice(-700)}`);
  }
} finally {
  rmSync(cutoffDir, { recursive: true, force: true });
}

// A failed download with no cache is an empty list, which must not read as a changed dataset.
function unavailableList() {
  const flag = '--resume-if-compatible';
  const dir = mkdtempSync(join(tmpdir(), 'ats-full-list-missing-'));
  try {
    const { preload, fetched } = prepare(dir);
    unlinkSync(join(dir, 'data', 'cache', 'ats-companies', 'greenhouse.json'));
    const offer = 'https://example.test/role';
    writeCheckpoint(dir, {
      ...baseCheckpoint,
      ats: ['greenhouse'],
      offers: [{ url: offer, title: 'Director', company: 'Acme', source: 'greenhouse-full' }],
      current: { name: 'greenhouse', resumeAt: 0, datasetLen: 1, datasetHash: '0123456789abcdef' },
    });
    const result = run(dir, preload, [flag]);
    const kept = JSON.parse(readFileSync(join(dir, 'data', 'cache', 'ats-full-checkpoint.json'), 'utf-8'));
    const names = readFileSync(fetched, 'utf-8').split('\n').filter(Boolean);
    const unavailable = /company list unavailable/.test(result.stderr || '');
    const discarded = /Starting a fresh sweep|company dataset changed/.test(result.stderr || '');
    if (result.status === 1 && unavailable && !discarded && kept?.offers?.[0]?.url === offer && names.length === 0) {
      pass(`${flag} keeps the checkpoint when the company list cannot be read`);
    } else {
      fail(`${flag} did not keep an unreadable company list: status=${result.status} unavailable=${unavailable} discarded=${discarded} fetched=${names.join(',')}\n${(result.stderr || '').slice(-700)}`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

unavailableList();
