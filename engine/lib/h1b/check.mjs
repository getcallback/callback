#!/usr/bin/env node
// CLI entrypoint for the H-1B sponsor check.
// Usage: node engine/lib/h1b/check.mjs <company-name> [--cache-dir <path>]
// Env: H1B_INDEX_PATH (optional; relocates the local index).
//
// Answers from the local index (data/h1b/) that install.mjs puts there, and
// sends nothing: which employers someone checks discloses that they need a visa
// and who they are applying to. Without an index the CLI reports `unknown` and
// says how to install it.
//
// Output format (JSON):
//   { found, employerId, displayName, hasSponsorshipHistory,
//     totals: { n_lca, n_certified, n_pwd, n_perm, first_year, last_year, does_gc },
//     redFlags: { staffing_shop: {...} | null },
//     friendlinessTier, source, fetchedAt }
// n_lca counts what the employer FILED. n_certified is how much of it came
// back certified, reported beside it and never in place of it: a denial is
// USCIS's decision and a withdrawal is usually the candidate taking another
// offer, so neither is evidence the employer will not sponsor. It is null when
// the index does not carry it, which is not the same as 0.

import { num } from './api.mjs';
import { getEmployerProfile, hasIndex, indexSource, resolveEmployer } from './index.mjs';
import { readCache, writeCache } from './cache.mjs';
import { classifyTier } from './tier.mjs';

// The index build that answers: its digest, so a cached answer is tied to the
// exact data that produced it and a refreshed index invalidates the old numbers.
// Null until main() has found one, which the error envelope reports as it is.
let source = null;

// The cache is an optimization: a failed write (read-only FS, full disk, a
// --cache-dir typo) must never discard a lookup that already succeeded.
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
      // Not coerced through `|| 0` like the counts above: 0 certified is a
      // real answer about an employer that filed, and null means the index
      // does not carry the number at all.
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
  const cacheOpts = cacheDir ? { cacheDir } : {};

  const cached = await readCache(name, cacheOpts);
  // An entry from another index build, or one that does not say which, is a
  // miss: a quarterly refresh changes every number an employer has.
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
  // A null profile is unreadable on the way back out (the cache-hit guard
  // requires a truthy profile), so writing it would only burn a file slot.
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
  // Emit the full documented envelope even on error so consumers reading
  // totals/redFlags without checking `error` first do not crash.
  const { name } = parseArgs(process.argv.slice(2));
  emit({ ...notFoundResult(name || 'unknown company'), error: String((err && err.message) ? err.message : err) });
  // process.exit() does not wait for a pending stdout write to flush, so on a
  // piped stdout it can truncate the envelope right when a caller most needs
  // it. With exitCode the process exits once the write completes.
  process.exitCode = 1;
});
