#!/usr/bin/env node
// Does a company sponsor H-1B visas?
// Usage: node engine/lib/h1b/check.mjs <company-name> [--cache-dir <path>]
// Env: H1B_INDEX_PATH (optional: another place for the index)
//
// It reads the index that install.mjs put in data/h1b/ and sends nothing. Without one the answer is `unknown`.
//
// Output (JSON):
//   { found, employerId, displayName, hasSponsorshipHistory,
//     totals: { n_lca, n_certified, n_pwd, n_perm, first_year, last_year, does_gc },
//     redFlags: { staffing_shop: {...} | null },
//     friendlinessTier, source, installedAt, fetchedAt }
// installedAt is the day the index came to this computer, fetchedAt the moment of this answer.
// n_lca is what the employer filed. n_certified never takes its place: a refusal or a withdrawal does not say that the
// employer will not sponsor. null means that the index does not have the number, which is not 0.

import { num } from './api.mjs';
import { getEmployerProfile, hasIndex, indexSource, installedAt, resolveEmployer } from './index.mjs';
import { readCache, writeCache } from './cache.mjs';
import { classifyTier } from './tier.mjs';

// The index that answers, and since when it is here. null until main() found one.
let source = null;
let since = null;

// The cache only saves time: a write that fails must not lose the answer.
async function writeCacheSafe(name, data, opts) {
  try {
    await writeCache(name, data, opts);
  } catch (err) {
    const msg = (err && err.message) ? err.message : err;
    process.stderr.write(`h1b-sponsor: cache write failed (${msg}); continuing without cache\n`);
  }
}

const CHECK_USAGE = 'Usage: node engine/lib/h1b/check.mjs <company-name> [--cache-dir <path>]\n';

function parseArgs(argv) {
  const args = { name: null, cacheDir: null, help: false, error: null };
  const rest = [];
  const known = new Set(['--cache-dir', '--help', '-h']);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') args.help = true;
    else if (a === '--cache-dir' || a.startsWith('--cache-dir=')) {
      const next = a.startsWith('--cache-dir=') ? a.slice('--cache-dir='.length) : argv[i + 1];
      if (!a.startsWith('--cache-dir=')) i++;
      if (typeof next !== 'string' || !next.trim() || next.startsWith('-')) {
        args.error = 'Error: --cache-dir needs a path';
      } else args.cacheDir = next;
    } else if (a.startsWith('-')) {
      const name = a.split('=')[0];
      if (!known.has(name)) args.error = `Error: unrecognized flag: ${name}`;
      else if (a.includes('=')) args.error = `Error: ${name} does not take a value`;
    } else rest.push(a);
  }
  args.name = rest.join(' ').trim();
  return args;
}

function buildResult(displayName, employerId, profile, fetchedAt) {
  const tier = classifyTier(profile);
  const staffing = (profile && profile.red_flags && profile.red_flags.staffing_shop) || null;
  const nLca = Number(profile?.n_lca ?? 0) || 0;
  const nPwd = Number(profile?.n_pwd ?? 0) || 0;
  const nPerm = Number(profile?.n_perm ?? 0) || 0;
  return {
    found: true,
    employerId,
    displayName,
    hasSponsorshipHistory: (nLca + nPwd + nPerm) > 0,
    totals: {
      n_lca: nLca,
      // 0 is an answer, null means that the index does not have the number.
      n_certified: num(profile?.n_certified),
      n_pwd: nPwd,
      n_perm: nPerm,
      first_year: profile?.first_year ?? null,
      last_year: profile?.last_year ?? null,
      does_gc: profile?.does_gc === true,
    },
    redFlags: { staffing_shop: staffing },
    friendlinessTier: tier,
    source,
    installedAt: since,
    fetchedAt,
  };
}

function notFoundResult(name, fetchedAt = new Date().toISOString()) {
  return {
    found: false,
    employerId: null,
    displayName: name,
    hasSponsorshipHistory: false,
    totals: { n_lca: 0, n_certified: null, n_pwd: 0, n_perm: 0, first_year: null, last_year: null, does_gc: false },
    redFlags: { staffing_shop: null },
    friendlinessTier: 'unknown',
    source,
    installedAt: since,
    fetchedAt,
  };
}

function emit(obj) {
  process.stdout.write(JSON.stringify(obj, null, 2) + '\n');
}

async function main() {
  const { name, cacheDir, help, error } = parseArgs(process.argv.slice(2));
  if (error) {
    process.stderr.write(`${error}\n`);
    process.exit(1);
  }
  if (help) {
    process.stdout.write(CHECK_USAGE);
    process.exit(0);
  }
  if (!name) {
    process.stderr.write(CHECK_USAGE);
    process.exit(2);
  }

  if (!hasIndex()) {
    throw new Error(
      'no local H-1B index. Install it with: node engine/lib/h1b/install.mjs '
      + '(about 8 MiB of public DOL data; lookups then stay on this machine).',
    );
  }
  source = await indexSource();
  since = await installedAt();
  const cacheOpts = cacheDir ? { cacheDir } : {};

  const cached = await readCache(name, cacheOpts);
  // An answer from another index does not count: every number may have changed.
  if (cached?.data?.source === source) {
    if (cached.negative) {
      emit(notFoundResult(name, cached.fetchedAt));
      return;
    }
    const { displayName, employerId, profile } = cached.data;
    if (displayName && employerId && profile) {
      emit(buildResult(displayName, employerId, profile, cached.fetchedAt));
      return;
    }
  }

  const match = await resolveEmployer(name);
  if (!match) {
    const out = notFoundResult(name);
    await writeCacheSafe(name, { name, source }, { ...cacheOpts, negative: true, fetchedAt: out.fetchedAt });
    emit(out);
    return;
  }

  const profile = await getEmployerProfile(match.id);
  const now = new Date().toISOString();
  // The check above does not accept an empty profile, so it is not written.
  if (profile) {
    await writeCacheSafe(name, {
      displayName: match.displayName,
      employerId: match.id,
      profile,
      source,
    }, { ...cacheOpts, fetchedAt: now });
  }
  emit(buildResult(match.displayName, match.id, profile, now));
}

main().catch(err => {
  // The whole answer also on an error, for callers that do not look at `error` first.
  const { name } = parseArgs(process.argv.slice(2));
  emit({ ...notFoundResult(name || 'unknown company'), error: String((err && err.message) ? err.message : err) });
  // Not process.exit(): that can cut off the output on a pipe.
  process.exitCode = 1;
});
