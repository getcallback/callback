import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash, randomBytes } from 'node:crypto';
import { lstat, mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { gunzip, gzip } from 'node:zlib';

const [pack, unpack] = [promisify(gzip), promisify(gunzip)];
const storage = new AsyncLocalStorage();

const DEFAULT_TTL_MS = 15 * 60 * 1000;
const MAX_TIMER_MS = 2_147_483_647;
// So a board that left portals.yml does not stay on disk for ever. Seven days still help a weekly scan.
const RETAIN_MS = 7 * 24 * 60 * 60 * 1000;
// A piece of a large file (see cachedText) helps only until that file is built again, which is daily.
const PIECE = '.piece';
const RETAIN_PIECE_MS = 24 * 60 * 60 * 1000;

// 0 is usable and means never fresh, so a GET rechecks every time.
export function resolveHttpCacheTtlMs(raw, fallback = DEFAULT_TTL_MS) {
  if (raw === undefined || raw === null || typeof raw === 'boolean' || String(raw).trim() === '') return fallback;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > MAX_TIMER_MS) return fallback;
  return parsed;
}

export function formatHttpCacheWindow(ttlMs) {
  if (ttlMs >= 60_000 && ttlMs % 60_000 === 0) {
    const minutes = ttlMs / 60_000;
    return `${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`;
  }
  if (ttlMs >= 1_000 && ttlMs % 1_000 === 0) {
    const seconds = ttlMs / 1_000;
    return `${seconds} ${seconds === 1 ? 'second' : 'seconds'}`;
  }
  return `${ttlMs} ms`;
}

async function prune(dir, now) {
  let names;
  try {
    names = await readdir(dir);
  } catch {
    return;
  }
  await Promise.all(names.map(async (name) => {
    const cutoff = now - (name.endsWith(PIECE) ? RETAIN_PIECE_MS : RETAIN_MS);
    const kept = /^[a-f0-9]{64}(?:\.piece)?$/.test(name) || name.endsWith('.tmp');
    if (!kept) return;
    const full = join(dir, name);
    try {
      const info = await lstat(full);
      if (!info.isSymbolicLink() && info.isFile() && info.mtimeMs < cutoff) {
        await rm(full, { force: true });
      }
    } catch {}
  }));
}

export function withHttpCache(options, fn) {
  const store = {
    dir: options.dir,
    ttlMs: options.ttlMs,
    now: options.now ?? (() => Date.now()),
    write: options.write !== false,
    memory: new Map(),
    inflight: new Map(),
    stats: { hits: 0, misses: 0, revalidated: 0 },
  };
  const run = () => storage.run(store, fn);
  if (!store.write) return run();
  return prune(store.dir, store.now()).then(run);
}

export function httpCacheStats() {
  const store = storage.getStore();
  if (!store) return null;
  return { ...store.stats };
}

function bodyText(body) {
  if (body == null) return '';
  if (typeof body === 'string') return body;
  if (Buffer.isBuffer(body) || body instanceof Uint8Array) return Buffer.from(body).toString('utf8');
  if (body instanceof URLSearchParams) return body.toString();
  return null;
}

// Every header counts, because a header can choose the board: adp-myjobs.mjs reads all employers from one address and
// names them in `orgoid`. A split too many only costs one more request.
function headerMaterial(headers) {
  const parts = [];
  for (const [name, value] of new Headers(headers || {}).entries()) {
    parts.push(`${name}=${value}`);
  }
  parts.sort();
  return parts.join('\n');
}

function cacheKey(method, url, opts, body) {
  // A smaller maxBytes must not get a body that was saved under a larger one.
  const maxBytes = opts.maxBytes == null ? '' : String(opts.maxBytes);
  const key = createHash('sha256').update(`${method}\n${url}\n${headerMaterial(opts.headers)}\n${maxBytes}\n${body}`).digest('hex');
  // The charset is hashed as a field of its own, so that no body can end in the same text.
  const whole = opts.charset ? createHash('sha256').update(JSON.stringify([key, String(opts.charset)])).digest('hex') : key;
  return opts.version ? `${createHash('sha256').update(JSON.stringify([whole, String(opts.version)])).digest('hex')}${PIECE}` : whole;
}

function isFresh(entry, store) {
  if (!entry || !(store.ttlMs > 0)) return false;
  const age = store.now() - entry.storedAt;
  // A time ahead of the clock is not fresh.
  return age >= 0 && age < store.ttlMs;
}

// Saved with the body, because a caller may look at them (a Cloudflare check, for example). Never anything secret.
const UNSAFE_HEADER = /^(?:set-cookie2?|cookie|authorization|proxy-authorization)$/i;

function storableHeaders(headers) {
  const out = {};
  if (!headers) return out;
  for (const [name, value] of new Headers(headers).entries()) {
    if (!UNSAFE_HEADER.test(name)) out[name] = value;
  }
  return out;
}

function parseEntry(raw) {
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || typeof parsed.body !== 'string' || !Number.isFinite(parsed.storedAt) || parsed.storedAt < 0) return null;
  const etag = typeof parsed.etag === 'string' && parsed.etag ? parsed.etag : null;
  const status = Number.isInteger(parsed.status) && parsed.status >= 100 && parsed.status <= 599 ? parsed.status : 200;
  return { storedAt: parsed.storedAt, body: parsed.body, etag, status, headers: storableHeaders(parsed.headers) };
}

// A piece is bytes, held as one character each. As base64 it takes half the disk that JSON would.
const packed = (key, body) => (key.endsWith(PIECE) ? Buffer.from(body, 'latin1').toString('base64') : body);
const unpacked = (key, entry) => (key.endsWith(PIECE) ? { ...entry, body: Buffer.from(entry.body, 'base64').toString('latin1') } : entry);
// All the pieces of a day are too much to hold in memory at once.
const remember = (store, key, entry) => { if (!key.endsWith(PIECE)) store.memory.set(key, entry); };

async function readEntry(store, key) {
  const memorized = store.memory.get(key);
  if (memorized) return memorized;
  try {
    const target = join(store.dir, key);
    const st = await lstat(target);
    if (st.isSymbolicLink() || !st.isFile()) return null;
    const raw = await readFile(target);
    const entry = parseEntry(raw[0] === 0x1f ? (await unpack(raw)).toString('utf8') : raw.toString('utf8')); // a file from before 1.8 is not packed
    if (!entry) return null;
    remember(store, key, entry);
    return unpacked(key, entry);
  } catch {
    return null;
  }
}

async function writeEntry(store, key, entry) {
  if (!store.write) return;
  const target = join(store.dir, key);
  const tmp = join(store.dir, `.${key}.${randomBytes(4).toString('hex')}.tmp`);
  try {
    await mkdir(store.dir, { recursive: true });
    let targetSt = null;
    try { targetSt = await lstat(target); } catch (err) {
      if (err?.code !== 'ENOENT') return;
    }
    if (targetSt && (targetSt.isSymbolicLink() || !targetSt.isFile())) return;
    // Without the address: it can carry a token.
    await writeFile(tmp, await pack(JSON.stringify({
      storedAt: entry.storedAt,
      body: packed(key, entry.body),
      etag: entry.etag,
      status: entry.status ?? 200,
      headers: storableHeaders(entry.headers),
    }), { level: 1 }), { flag: 'wx' });
    await rename(tmp, target);
  } catch {
    await rm(tmp, { force: true }).catch(() => {});
  }
}

function savedResponse(entry) {
  return {
    status: Number.isInteger(entry?.status) ? entry.status : 200,
    headers: new Headers(entry?.headers ?? {}),
    fromCache: true,
  };
}

async function plain(url, opts, load) {
  const loaded = await load(url, opts, {});
  if (loaded?.notModified) {
    const err = new Error('HTTP 304');
    err.status = 304;
    throw err;
  }
  return loaded.body;
}

/** Whether an answer is the whole piece of that version. The page of a network that wants a login, or half a piece, must not be kept as one. */
function isPiece({ status, etag, headers, body }, version) {
  const [, from, to] = headers['content-range']?.match(/^bytes (\d+)-(\d+)\//) ?? [];
  return status === 206 && etag === version && body.length === to - from + 1;
}

async function fulfill(store, key, url, opts, load, method) {
  const entry = await readEntry(store, key);
  // A piece belongs to one version of its file, so it never grows old.
  if (isFresh(entry, store) || (entry && opts.version)) {
    store.stats.hits++;
    opts.onResponse?.(savedResponse(entry));
    return { text: entry.body, entry };
  }
  // A site gives one or the other. The ETag is the exact one, so it goes first.
  const conditional = method !== 'GET' || !entry ? {}
    : entry.etag ? { ifNoneMatch: entry.etag } : { ifModifiedSince: entry.headers?.['last-modified'] };
  const loaded = await load(url, opts, conditional);
  if (loaded?.notModified) {
    if (!entry) {
      const err = new Error('HTTP 304');
      err.status = 304;
      throw err;
    }
    entry.storedAt = store.now();
    store.memory.set(key, entry);
    store.stats.revalidated++;
    await writeEntry(store, key, entry);
    return { text: entry.body, entry };
  }
  const saved = {
    storedAt: store.now(),
    body: loaded.body,
    etag: typeof loaded.etag === 'string' && loaded.etag ? loaded.etag : null,
    status: Number.isInteger(loaded.status) ? loaded.status : 200,
    headers: storableHeaders(loaded.headers),
  };
  store.stats.misses++;
  // Not saved, but the callers that wait for this answer still need its status and headers.
  if (loaded.noStore || (opts.version && !isPiece(saved, opts.version))) return { text: saved.body, entry: saved };
  remember(store, key, saved);
  await writeEntry(store, key, saved);
  return { text: saved.body, entry: saved };
}

// `load` returns `{ body, etag, status, headers, noStore }` or `{ notModified: true }`. The promise is kept before the
// first await, so that two calls at the same time make one request.
export function cachedText(url, opts, load) {
  const store = storage.getStore();
  if (!store) return plain(url, opts, load);
  const method = String(opts.method || 'GET').toUpperCase();
  const body = bodyText(opts.body);
  if (body === null || (method !== 'GET' && method !== 'POST')) return plain(url, opts, load);
  // One piece of a large file (the open job index) is kept only when the caller names the version it is from.
  if (!opts.version && new Headers(opts.headers || {}).has('range')) return plain(url, opts, load);
  const key = cacheKey(method, url, opts, body);
  const pending = store.inflight.get(key);
  if (pending) {
    return pending.then(({ text, entry }) => {
      opts.onResponse?.(savedResponse(entry));
      return text;
    });
  }
  const work = fulfill(store, key, url, opts, load, method);
  store.inflight.set(key, work);
  return work.then(({ text }) => text).finally(() => {
    if (store.inflight.get(key) === work) store.inflight.delete(key);
  });
}
