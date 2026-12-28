// What the H-1B check shares: the guarded download for install.mjs, and how index.mjs and
// agent/sponsor.mjs match a company name.

const DEFAULT_TIMEOUT_MS = 10_000;
const MAX_TIMER_MS = 2_147_483_647;
const MAX_REDIRECTS = 3;
const MAX_REDIRECTS_CAP = 10;

function normalizeTimeoutMs(raw) {
  return Number.isFinite(raw) && raw > 0 && raw <= MAX_TIMER_MS ? Math.ceil(raw) : DEFAULT_TIMEOUT_MS;
}

// A redirect never leaves allowedOrigins. There can be several: GitHub serves a release download from
// another host than its metadata.
//
// consume runs before the timer is cleared: a server that stalls after its headers would else hang the
// caller forever. Whoever reads the body must pass it.
export async function fetchWithTimeout(url, { headers = {}, timeoutMs = DEFAULT_TIMEOUT_MS, maxRedirects = MAX_REDIRECTS, allowedOrigins }, consume) {
  const safeTimeoutMs = normalizeTimeoutMs(timeoutMs);
  const safeMaxRedirects = Number.isInteger(maxRedirects) && maxRedirects >= 0
    ? Math.min(maxRedirects, MAX_REDIRECTS_CAP)
    : MAX_REDIRECTS;
  const controller = new AbortController();
  const t = setTimeout(() => controller.abort(), safeTimeoutMs);
  const allowed = allowedOrigins.map(o => new URL(o));
  try {
    // Redirects are followed by hand, so another host is refused BEFORE it gets the request.
    let requestUrl = url;
    for (let hop = 0; ; hop++) {
      const res = await fetch(requestUrl, { headers, signal: controller.signal, redirect: 'manual' });
      if (res.status < 300 || res.status > 399) {
        return consume ? await consume(res) : res;
      }

      const loc = res.headers.get('location');
      // Without a Location (a 304, for example) there is nothing to follow.
      if (!loc) return consume ? await consume(res) : res;

      // The body is not read, so its connection is given back.
      await res.body?.cancel?.().catch(() => {});

      let next;
      try {
        next = new URL(loc, requestUrl);
      } catch {
        const e = new Error('the H-1B download redirected to an invalid URL');
        e.code = 'REDIRECT_OFF_HOST';
        throw e;
      }
      if (next.username || next.password || !allowed.some(a => a.host === next.host && a.protocol === next.protocol)) {
        const e = new Error(`the H-1B download redirected off-host: ${next.protocol}//${next.host}`);
        e.code = 'REDIRECT_OFF_HOST';
        throw e;
      }
      if (hop >= safeMaxRedirects) {
        const e = new Error(`the H-1B download exceeded ${safeMaxRedirects} redirects: ${url}`);
        e.code = 'REDIRECT_LOOP';
        throw e;
      }
      requestUrl = next.href;
    }
  } finally {
    clearTimeout(t);
  }
}

/**
 * Read a body of at most `maxBytes` bytes. It counts while it reads, because res.text() would first
 * take everything into memory, and Content-Length can be missing or wrong.
 *
 * Returns `{ text }`, or `{ oversized: true }` for a body that is refused. Read errors go to the caller.
 */
export async function readBoundedText(res, maxBytes) {
  const declared = Number(res.headers?.get?.('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) {
    // The body is not read, so its connection is given back.
    try { await res.body?.cancel?.(); } catch { /* nothing to release */ }
    return { oversized: true };
  }
  if (!res.body || typeof res.body.getReader !== 'function') {
    // Nothing to stream (a 204, for example). Counted in bytes, not in characters.
    const text = typeof res.text === 'function' ? await res.text() : '';
    const bytes = new TextEncoder().encode(text).byteLength;
    return bytes > maxBytes ? { oversized: true } : { text };
  }

  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      const size = Number(value.byteLength);
      // A chunk without a size would make the total NaN, and NaN never reaches the limit.
      if (!Number.isFinite(size)) {
        await reader.cancel().catch(() => {});
        return { oversized: true };
      }
      total += size;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        return { oversized: true };
      }
      chunks.push(value);
    }
  } finally {
    try { reader.releaseLock(); } catch { /* already released by cancel */ }
  }

  // Decoded as a whole: a chunk can end in the middle of a character.
  const joined = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    joined.set(c, at);
    at += c.byteLength;
  }
  return { text: new TextDecoder('utf-8').decode(joined) };
}

export function normalize(str) {
  return String(str || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
}

// The long legal forms become short ones. They are not deleted: "Acme LLC" and "Acme Inc" are two companies.
const SUFFIX_CANON = new Map([
  ['corporation', 'corp'],
  ['incorporated', 'inc'],
  ['limited', 'ltd'],
  ['company', 'co'],
]);

// A form can hold more than one name, "Counsel AI Corporation d/b/a Harvey", and people know the second.
export const namesIn = name => {
  const parts = String(name || '').split(/\b(?:d\/?b\/?a|f\/?k\/?a|a\/?k\/?a)\b/i).map(part => part.replace(/^[^\p{L}\p{N}]+|[\s,;:([]+$/gu, '')).filter(Boolean);
  return parts.length ? parts : [String(name || '')];
};

// A match that is not exact counts only when one name starts with all the words of the other: "IBM" is
// "IBM Corporation", but "Meta" is not "Metabolic Diagnostics Inc".
export function plausibleMatch(query, candidateName) {
  return namesIn(candidateName).some(part => sameStart(query, part));
}

function sameStart(query, candidateName) {
  // Without a leading "the" ("Home Depot" is "The Home Depot"), and with a long legal form made short.
  // The form stays a word of its own, so "Apple Inc" does not match "Apple Bank".
  const tokens = s => {
    const t = String(s || '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
    // "I.B.M." gives i, b, m, and two or more such letters go together. One alone stays: "Meta 4 LLC"
    // keeps its 4.
    const merged = [];
    for (let i = 0; i < t.length; i++) {
      let j = i;
      while (t[j].length === 1 && j + 1 < t.length && t[j + 1].length === 1) j++;
      if (j > i) { merged.push(t.slice(i, j + 1).join('')); i = j; } else { merged.push(t[i]); }
    }
    const out = merged[0] === 'the' ? merged.slice(1) : merged.slice();
    if (out.length > 0) {
      const canon = SUFFIX_CANON.get(out[out.length - 1]);
      if (canon) out[out.length - 1] = canon;
    }
    return out;
  };
  const q = tokens(query);
  const c = tokens(candidateName);
  if (q.length === 0 || c.length === 0) return false;
  const isPrefix = (shorter, longer) =>
    shorter.length <= longer.length && shorter.every((t, i) => t === longer[i]);
  return isPrefix(q, c) || isPrefix(c, q);
}

export function pickBestMatch(name, results) {
  if (!Array.isArray(results) || results.length === 0) return null;
  const target = normalize(name);
  const exact = results.find(r => r && normalize(r.name) === target)
    ?? results.find(r => r && namesIn(r.name).some(part => normalize(part) === target));
  if (exact) return exact;
  const plausible = results.find(r => r && plausibleMatch(name, r.name));
  if (plausible) return plausible;
  return null;
}

// Number(null) and Number(' ') are 0, so an empty field would look like a real zero.
export function num(v) {
  if (v === null || v === undefined || (typeof v === 'string' && v.trim() === '')) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}
