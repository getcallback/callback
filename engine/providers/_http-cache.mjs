import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash, randomBytes } from 'node:crypto';
import { lstat, mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const storage = new AsyncLocalStorage();

const DEFAULT_TTL_MS = 15 * 60 * 1000;
const MAX_TIMER_MS = 2_147_483_647;
// A board dropped from portals.yml would otherwise leave its body on disk
// forever. Seven days covers a weekly scan that still wants the validator.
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

// Every request header is part of the key, not only the credentials. A header
// can choose the board: adp-myjobs.mjs reads all tenants from one list URL and
// names the tenant in `orgoid`, so a key without it answered each later ADP
// board in a scan with the first board's postings. Which header a host reads
// that way cannot be listed ahead of time, and a wrong split only costs one
// more request. Headers lowercases the names, so capitalization does not split
// an entry.
function headerMaterial(headers) {
  const parts = [];
  for (const [name, value] of new Headers(headers || {}).entries()) {
    parts.push(`${name}=${value}`);
  }
  parts.sort();
  return parts.join('\n');
}

function cacheKey(method, url, opts, body) {
  // The cap is part of the request. A smaller maxBytes must not be answered
  // with a body saved under a larger one.
  const maxBytes = opts.maxBytes == null ? '' : String(opts.maxBytes);
  const key = createHash('sha256').update(`${method}\n${url}\n${headerMaterial(opts.headers)}\n${maxBytes}\n${body}`).digest('hex');
  // So is the charset the body is decoded with. It is hashed with the key
  // above as a separate field, so no request body can end in the same text,
  // and only when set, so the keys of every UTF-8 request stay what they were.
  const whole = opts.charset ? createHash('sha256').update(JSON.stringify([key, String(opts.charset)])).digest('hex') : key;
  return opts.version ? `${createHash('sha256').update(JSON.stringify([whole, String(opts.version)])).digest('hex')}${PIECE}` : whole;
}

function isFresh(entry, store) {
  if (!entry || !(store.ttlMs > 0)) return false;
  const age = store.now() - entry.storedAt;
  // A storedAt ahead of the clock is not a fresh board. Recheck it.
  return age >= 0 && age < store.ttlMs;
}

// Response headers a caller may have branched on (a Cloudflare challenge
// marker, a vendor truncation header) belong with the stored body; a live
// fetch passes them through onResponse, so a cache hit must replay them or a
// consumer reads "no header" on the second fetch. Credentials are not part of
// a board answer and are never written to a cache file.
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
    const entry = parseEntry(await readFile(target, 'utf8'));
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
    // The file does not hold the URL. Query strings on board requests can carry tokens.
    await writeFile(tmp, JSON.stringify({
      storedAt: entry.storedAt,
      body: packed(key, entry.body),
      etag: entry.etag,
      status: entry.status ?? 200,
      headers: storableHeaders(entry.headers),
    }), { encoding: 'utf8', flag: 'wx' });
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
  // A noStore response is not written anywhere, but its caller (and any
  // request that coalesced onto this one) still needs the real status and
  // headers, so the transient entry travels back with the body.
  if (loaded.noStore) return { text: saved.body, entry: saved };
  remember(store, key, saved);
  await writeEntry(store, key, saved);
  return { text: saved.body, entry: saved };
}

// `load` returns `{ body, etag, status, headers, noStore }` or `{ notModified: true }`.
// The shared promise is registered before the first await so two overlapping
// calls collapse onto one request. It resolves to `{ text, entry }`: the entry
// carries the status and headers a coalesced caller replays through onResponse.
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
