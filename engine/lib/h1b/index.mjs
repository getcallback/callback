// The index of the H-1B check: a file on this computer, made from public data of the US Department of Labor. Nothing here
// uses the network: the question alone would say that this person needs a visa, and where they want to work.

import { createReadStream, existsSync, statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { createGunzip } from 'node:zlib';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { normalize, num, pickBestMatch, plausibleMatch } from './api.mjs';
import { getCallbackRoot } from '../../path-resolver.mjs';

// Not in data/cache/, which may be deleted at any time: this is a download of 8 MiB, and without it the check is off.
const CHECKOUT_INDEX = fileURLToPath(new URL('../../../data/h1b/index.ndjson.gz', import.meta.url));

export const defaultIndexPath = () => join(getCallbackRoot(), 'data', 'h1b', 'index.ndjson.gz');

/**
 * The copy in the person's data folder, else the one in the program's folder, from before the data moved.
 *
 * @param {string} dataRootCopy
 * @param {string} checkoutCopy
 * @returns {string}
 */
export function preferredIndexPath(dataRootCopy, checkoutCopy) {
  if (existsSync(dataRootCopy) || !existsSync(checkoutCopy)) return dataRootCopy;
  return checkoutCopy;
}

// The staffing numbers of the index count jobs at a second place of work.
const STAFFING_BASIS = 'secondary_entity_share';

// A word like "American" matches thousands of employers.
const MAX_CANDIDATES = 500;

/**
 * First the employer with the most filings, then by name, then by key. The file is in order of name, and without this
 * "Meta" would find "META 4 LLC", which filed nothing, before "Meta Platforms, Inc".
 *
 * Counts what classifyTier() counts, green card steps too: many employers have nothing else.
 */
function evidence(rec) {
  return (num(rec && rec.filed) ?? 0) + (num(rec && rec.pwd) ?? 0) + (num(rec && rec.perm) ?? 0);
}

function byRank(a, b) {
  const av = evidence(a);
  const bv = evidence(b);
  if (av !== bv) return bv - av;
  const an = String((a && a.n) ?? '');
  const bn = String((b && b.n) ?? '');
  if (an !== bn) return an < bn ? -1 : 1;
  const ak = String((a && a.k) ?? '');
  const bk = String((b && b.k) ?? '');
  if (ak === bk) return 0;
  return ak < bk ? -1 : 1;
}

/**
 * Keeps the best `limit` records by byRank. Not the first ones: those are only first in the alphabet.
 */
function boundedTop(limit) {
  const items = [];
  const trim = () => {
    items.sort(byRank);
    if (items.length > limit) items.length = limit;
  };
  return {
    push(rec) {
      items.push(rec);
      if (items.length >= limit * 2) trim();
    },
    drain() {
      trim();
      return items;
    },
  };
}

/**
 * H1B_INDEX_PATH can name another file. Set but empty is an error, or an index the person thinks is replaced would answer.
 */
export function indexPath() {
  const raw = process.env.H1B_INDEX_PATH;
  if (raw === undefined) return preferredIndexPath(defaultIndexPath(), CHECKOUT_INDEX);
  const trimmed = String(raw).trim();
  if (!trimmed) {
    throw new Error('H1B_INDEX_PATH is set but empty. Unset it to use the default index location.');
  }
  return trimmed;
}

/** What install.mjs writes beside the index. */
export function metaPath(file = indexPath()) {
  return `${file}.meta.json`;
}

export function hasIndex(file = indexPath()) {
  return existsSync(file);
}

const SHA256_RE = /^[0-9a-f]{64}$/;
let cachedDigest = null;

/** What install.mjs wrote beside the index, or null. It counts only while the size is still the same. */
async function readMeta(file, size) {
  try {
    const meta = JSON.parse(await readFile(metaPath(file), 'utf8'));
    return Number(meta?.bytes) === size ? meta : null;
  } catch {
    return null;
  }
}

/** When this index came to this computer, as an ISO date. Without a note beside it, the date of the file. */
export async function installedAt(file = indexPath()) {
  const { size, mtime } = statSync(file);
  const noted = Date.parse((await readMeta(file, size))?.installedAt);
  return new Date(Number.isNaN(noted) ? mtime : noted).toISOString();
}

/** The hash of the index: the one install.mjs wrote down, or made here. */
async function indexDigest(file = indexPath()) {
  if (cachedDigest && cachedDigest.file === file) return cachedDigest.digest;

  let size;
  try {
    size = statSync(file).size;
  } catch {
    const e = new Error(`H-1B index not found: ${file}`);
    e.code = 'INDEX_MISSING';
    throw e;
  }

  const meta = await readMeta(file, size);
  let digest = SHA256_RE.test(String(meta?.sha256)) ? String(meta.sha256) : null;

  if (!digest) {
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(file)) hash.update(chunk);
    digest = hash.digest('hex');
  }

  cachedDigest = { file, digest };
  return digest;
}

/**
 * Names the index in an answer and in the cache. By its hash, so a new index makes the old answers invalid.
 */
export async function indexSource(file = indexPath()) {
  return `local:h1b-index@sha256-${(await indexDigest(file)).slice(0, 12)}`;
}

/**
 * Reads the index line by line. Always to the end: a better match can come later (see byRank), and the file is sorted by
 * another rule than ours. A text search before JSON.parse would lose "I.B.M." for "IBM", or be slower.
 *
 * A broken line is left out, and so is one without `filed`, the older form of the index, whose numbers mean something
 * else. A file that cannot be read is an error.
 */
async function* readRecords(file) {
  const source = createReadStream(file);
  const gunzip = createGunzip();
  // pipe() passes no errors on, so without this a missing file would hang here.
  source.on('error', err => gunzip.destroy(err));
  const rl = createInterface({ input: source.pipe(gunzip), crlfDelay: Infinity });
  try {
    for await (const line of rl) {
      if (!line) continue;
      let rec;
      try {
        rec = JSON.parse(line);
      } catch {
        continue;
      }
      if (rec && typeof rec === 'object' && typeof rec.n === 'string' && num(rec.filed) !== null) yield rec;
    }
  } catch (err) {
    const e = new Error(`H-1B index unreadable (${file}): ${err && err.message ? err.message : err}`);
    e.code = 'INDEX_UNREADABLE';
    throw e;
  } finally {
    // Also when the caller stops early. rl.close() alone leaves the file open.
    rl.close();
    gunzip.destroy();
    source.destroy();
  }
}

// What was already read, so a profile right after a name needs no second scan. By file too: a process can read two.
const seen = new Map();
const memoKey = (file, id) => `${file}\u0000${id}`;

function indexFile(opts) {
  return opts.indexPath || indexPath();
}

function recordToProfile(rec) {
  const nPwd = num(rec.pwd) ?? 0;
  const nPerm = num(rec.perm) ?? 0;
  return {
    n_lca: num(rec.filed) ?? 0,
    // null is "not reported", which is not 0.
    n_certified: num(rec.cert) ?? null,
    n_pwd: nPwd,
    n_perm: nPerm,
    // The counts too, in case the flag does not agree with them.
    does_gc: rec.gc === true || nPwd > 0 || nPerm > 0,
    first_year: num(rec.fy),
    last_year: num(rec.ly),
    red_flags: {
      staffing_shop: {
        value: rec.sv === true,
        share: typeof rec.sh === 'number' ? rec.sh : null,
        n_secondary: num(rec.ns),
        n_total: num(rec.filed),
        basis: STAFFING_BASIS,
      },
    },
    employer_name: rec.n ?? null,
    employer_id: rec.k ?? null,
  };
}

export async function resolveEmployer(name, opts = {}) {
  const q = String(name || '').trim();
  if (q.length < 2) return null;

  const file = indexFile(opts);
  const target = normalize(q);
  const exact = [];
  const plausible = boundedTop(MAX_CANDIDATES);
  // To the end, not to the first exact name: several employers share a name, and one of them has nearly all the filings.
  for await (const rec of readRecords(file)) {
    const isExact = normalize(rec.n) === target;
    if (!isExact && !plausibleMatch(q, rec.n)) continue;
    seen.set(memoKey(file, rec.k), rec);
    // An exact name is never cut, also with few filings: it wins over any other.
    if (isExact) exact.push(rec);
    else plausible.push(rec);
  }

  const candidates = [...exact, ...plausible.drain()].sort(byRank);
  const match = pickBestMatch(q, candidates.map(r => ({ id: String(r.k), name: String(r.n) })));
  if (!match || !match.id) return null;
  return { id: String(match.id), displayName: String(match.name || q) };
}

export async function getEmployerProfile(id, opts = {}) {
  const sanitized = String(id || '').trim();
  if (!sanitized) throw new Error('getEmployerProfile: id is required');

  const file = indexFile(opts);
  const memo = seen.get(memoKey(file, sanitized));
  if (memo) return recordToProfile(memo);

  for await (const rec of readRecords(file)) {
    if (String(rec.k) !== sanitized) continue;
    seen.set(memoKey(file, sanitized), rec);
    return recordToProfile(rec);
  }
  // Unknown, not an employer without filings.
  return null;
}
