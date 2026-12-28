// What the H-1B check shares: the guarded download install.mjs uses, and the
// rules by which index.mjs and agent/sponsor.mjs match a company name.

const DEFAULT_TIMEOUT_MS = 10_000;
const MAX_TIMER_MS = 2_147_483_647;
const MAX_REDIRECTS = 3;
const MAX_REDIRECTS_CAP = 10;

function normalizeTimeoutMs(raw) {
  return Number.isFinite(raw) && raw > 0 && raw <= MAX_TIMER_MS ? Math.ceil(raw) : DEFAULT_TIMEOUT_MS;
}

// Sends every request through one egress guard: a redirect never leaves the
// allowed origins.
//
// allowedOrigins names where the request may end up: a GitHub release download
// is answered by a different host than the one that serves its metadata.
//
// consume runs INSIDE the abort-timer window: a server that sends headers and
// then stalls the body would otherwise hang the caller forever, because the
// timer is cleared before the caller could parse. Callers that read the body
// must pass consume; the no-consume form returns the raw Response and is only
// safe when the body is never read.
export async function fetchWithTimeout(url, { headers = {}, timeoutMs = DEFAULT_TIMEOUT_MS, maxRedirects = MAX_REDIRECTS, allowedOrigins }, consume) {
  const safeTimeoutMs = normalizeTimeoutMs(timeoutMs);
  const safeMaxRedirects = Number.isInteger(maxRedirects) && maxRedirects >= 0
    ? Math.min(maxRedirects, MAX_REDIRECTS_CAP)
    : MAX_REDIRECTS;
  const controller = new AbortController();
  const t = setTimeout(() => controller.abort(), safeTimeoutMs);
  const allowed = allowedOrigins.map(o => new URL(o));
  try {
    // Egress guard: redirects are followed manually so an off-host target is
    // rejected BEFORE the request (and its query string) is issued to it.
    // Letting fetch follow redirects itself would send the request first and
    // only let us notice afterwards.
    let requestUrl = url;
    for (let hop = 0; ; hop++) {
      const res = await fetch(requestUrl, { headers, signal: controller.signal, redirect: 'manual' });
      if (res.status < 300 || res.status > 399) {
        return consume ? await consume(res) : res;
      }

      const loc = res.headers.get('location');
      // A 3xx without a Location header is not actionable (e.g. 304): hand it
      // back to the caller unchanged.
      if (!loc) return consume ? await consume(res) : res;

      // Drain/cancel the unread redirect response stream before throwing or hopping.
      await res.body?.cancel?.().catch(() => {});

      let next;
      try {
        next = new URL(loc, requestUrl);
      } catch {
        const e = new Error('the H-1B download redirected to an invalid URL');
        e.code = 'REDIRECT_OFF_HOST';
        throw e;
      }
      // Reject embedded credentials as well as scheme/host changes on redirects.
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
 * Read a response body with a hard byte ceiling.
 *
 * `res.text()` and `res.json()` buffer the whole body first, so a size check
 * after the fact rejects an oversized value but never bounds what was already
 * allocated. This streams instead: it counts bytes as they arrive and cancels
 * the moment the total would exceed `maxBytes`, so peak memory stays bounded no
 * matter what the server sends. A Content-Length that already exceeds the cap
 * short-circuits the read, but the streaming count still runs because that
 * header can be absent or wrong.
 *
 * `maxBytes` is required and inclusive: a body of exactly `maxBytes` comes
 * back, one byte more does not. Returns `{ text }` when the body was read
 * whole, else `{ oversized: true }`, which marks a refused body, covering both
 * one past the ceiling and a chunk that cannot report a usable size, since
 * neither yields text a caller may trust. Read failures (including an
 * AbortError from the caller's timeout) propagate to the caller.
 */
export async function readBoundedText(res, maxBytes) {
  const declared = Number(res.headers?.get?.('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) {
    // Nothing here will be read, so release the body instead of leaving the
    // connection pinned until garbage collection.
    try { await res.body?.cancel?.(); } catch { /* nothing to release */ }
    return { oversized: true };
  }
  if (!res.body || typeof res.body.getReader !== 'function') {
    // Nothing to stream: a 204, or a response shim without a body. Measure the
    // buffered text in BYTES rather than UTF-16 units, because a length check
    // in code units lets a multibyte body past a byte ceiling, which is the
    // defect this function exists to close.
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
      // A chunk that cannot report its own size would make the running total
      // NaN, and NaN never trips the ceiling below, so the read would run to
      // completion and hand back a truncated body as if it were whole. Refuse
      // it instead.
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

  // Decode once over the joined bytes. Decoding per chunk would corrupt any
  // multibyte character split across a chunk boundary.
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

// Long legal-form words folded to their short form, so "corporation" and
// "corp" become one token. Deleting the suffix instead was wrong: it collapsed
// "Acme LLC" and "Acme Inc" to a bare "acme" and matched two distinct entities.
// Canonicalizing keeps the form as a token, so different forms (llc vs inc)
// stay different while a single form's long and short spellings unify, which is
// exactly what the maintainer asked for (fold corp/corporation, nothing more).
const SUFFIX_CANON = new Map([
  ['corporation', 'corp'],
  ['incorporated', 'inc'],
  ['limited', 'ltd'],
  ['company', 'co'],
]);

// A filer can write more than one name on its form, "Counsel AI Corporation
// d/b/a Harvey", and people know it by the second one. Each name counts.
export const namesIn = name => {
  const parts = String(name || '').split(/\b(?:d\/?b\/?a|f\/?k\/?a|a\/?k\/?a)\b/i).map(part => part.replace(/^[^\p{L}\p{N}]+|[\s,;:([]+$/gu, '')).filter(Boolean);
  return parts.length ? parts : [String(name || '')];
};

// A fallback (non-exact) match is accepted only when one name's token list is
// a prefix of the other's, token for token: "IBM" matches "IBM Corporation", and "Microsoft Corporation"
// matches "Microsoft", but "Meta" does not match "Metabolic Diagnostics Inc"
// (substring tests did, which cached a confidently wrong employer for 90
// days). No plausible candidate -> no match, and the CLI reports unknown.
export function plausibleMatch(query, candidateName) {
  return namesIn(candidateName).some(part => sameStart(query, part));
}

function sameStart(query, candidateName) {
  // Normalize both names, then compare token for token, one list against the
  // start of the other. A leading "the" is dropped ("Home Depot" must match
  // "The Home Depot"). A trailing long-form legal word is folded to its short
  // form, so "Acme Corp" matches "Acme Corporation" (the JD spells the short
  // form where DOL records the long one, and that miss used to stick in the
  // 30-day negative cache). Folding rather than deleting keeps the form as a
  // token, so "Apple Inc" does not swallow "Apple Bank" and "Acme LLC" stays
  // distinct from "Acme Inc"; the exact-normalized check in pickBestMatch still
  // catches two identical names first.
  const tokens = s => {
    const t = String(s || '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
    // A dotted or spaced initialism arrives as a run of one-letter tokens
    // ("I.B.M." splits to i, b, m) while the filer spells it joined ("IBM
    // Corporation"), so a run of two or more one-letter tokens folds into
    // one. A lone one-letter token stays as it is: "Meta 4 LLC" keeps its 4
    // and "AT&T" its trailing t, so the fold unifies initialisms without
    // loosening anything else.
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
  // 1. Exact normalized match.
  const exact = results.find(r => r && normalize(r.name) === target)
    ?? results.find(r => r && namesIn(r.name).some(part => normalize(part) === target));
  if (exact) return exact;
  // 2. First PLAUSIBLE result, wherever it sits in the list. plausibleMatch is
  // what keeps this honest: an implausible candidate is still refused no matter
  // where it sits.
  const plausible = results.find(r => r && plausibleMatch(name, r.name));
  if (plausible) return plausible;
  return null;
}

// Number(null) === 0 and Number(' ') === 0, so a null or blank field would
// otherwise look like a real zero.
export function num(v) {
  if (v === null || v === undefined || (typeof v === 'string' && v.trim() === '')) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}
