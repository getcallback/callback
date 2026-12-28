// Every provider's HTTP goes through _http.mjs, where the SSRF controls are (redirect refused, body cap, private
// address checks). A provider that calls the global fetch gets none, so it must be listed here with a reason.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { codeMask } from './helpers.mjs';
import { fetchJson } from '../engine/providers/_http.mjs';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const PROVIDERS_DIR = join(ROOT, 'engine', 'providers');
const TRANSPORT = '_http.mjs';

/** Files that may reach the network without the shared transport; each needs a reason. */
const EXEMPT = new Set([TRANSPORT]);

/**
 * The global `fetch(`, also as globalThis, window or self. A method call (leading dot) and an
 * `async fetch(` declaration do not count.
 */
const BARE_FETCH_RE = /(?:(?<![\w.$])fetch|(?<![\w.$])(?:globalThis|window|self)\s*\.\s*fetch)\s*\(/g;

/**
 * `redirect: 'follow'`, key quoted or not. The match starts at `r` so that codeMask sees code, not the key.
 */
const FOLLOW_RE = /redirect['"]?\s*:\s*['"]follow['"]/g;

/**
 * Offending lines of one file. Exported so the self test can drive it.
 *
 * @param {string} source
 * @returns {{bareFetch: number[], follow: number[]}} One based line numbers.
 */
export function transportViolations(source) {
  const isCode = codeMask(source);
  const lineOf = (index) => source.slice(0, index).split('\n').length;

  const bareFetch = [];
  for (const match of source.matchAll(BARE_FETCH_RE)) {
    if (!isCode[match.index]) continue;
    // The whole prefix: `async` can be far from `fetch` (two spaces, a newline).
    if (/(?:^|[^\w$])async\s+$/.test(source.slice(0, match.index))) continue; // `async fetch(entry, ctx)` declaration
    bareFetch.push(lineOf(match.index));
  }

  const follow = [];
  for (const match of source.matchAll(FOLLOW_RE)) {
    // The colon after the key is code in a real option and never in a comment or string, quoted key or not.
    const colonIndex = match.index + match[0].indexOf(':');
    if (!isCode[colonIndex]) continue;
    follow.push(lineOf(match.index));
  }

  return { bareFetch, follow };
}

test('the detector fires on a real call and ignores declarations and comments', () => {
  const source = [
    'export default {',
    '  id: "x",',
    '  async fetch(entry, ctx) {',
    '  async  fetch(entry, ctx) {', // two spaces after async is the same declaration
    '    const r = await fetch(`https://example.com/${entry.slug}`);',
    '    const g = globalThis.fetch(url);',
    '    // a comment mentioning fetch( and redirect: \'follow\' is not a violation',
    '    const note = "fetch( in a string is not a call";',
    '    return ctx.fetchJson(URL, { \'redirect\': \'follow\' });',
    '  },',
    '};',
  ].join('\n');
  const found = transportViolations(source);
  assert.deepEqual(found.bareFetch, [5, 6], 'the bare call and the qualified global call are both caught, and neither declaration is');
  assert.deepEqual(found.follow, [9], 'a quoted redirect key is caught, the comment is not');
});

test('no provider bypasses the shared transport', () => {
  const files = readdirSync(PROVIDERS_DIR).filter((f) => f.endsWith('.mjs') && !EXEMPT.has(f));
  assert.ok(files.length > 50, `expected the provider fleet, found ${files.length} files — the guard would pass vacuously`);

  const bare = [];
  const follow = [];
  for (const file of files) {
    const found = transportViolations(readFileSync(join(PROVIDERS_DIR, file), 'utf8'));
    for (const line of found.bareFetch) bare.push(`${file}:${line}`);
    for (const line of found.follow) follow.push(`${file}:${line}`);
  }

  assert.deepEqual(bare, [],
    `Provider HTTP must go through ctx.fetchJson / ctx.fetchText / fetchResponse, which is where the redirect, body-cap and resolved-address controls live. Use the transport, or add the file to EXEMPT with a reason:\n  ${bare.join('\n  ')}`);
  assert.deepEqual(follow, [],
    `A provider must not follow redirects: pass a per-call option to the transport instead (the family default is redirect: 'error'). A deliberate exception belongs in EXEMPT, with its reason:\n  ${follow.join('\n  ')}`);
});

test('the transport still owns the safe default the convention rests on', () => {
  const source = readFileSync(join(PROVIDERS_DIR, TRANSPORT), 'utf8');
  assert.match(source, /redirect\s*=\s*'error'/,
    "the shared transport must keep 'error' as the default redirect policy — the provider guard means nothing without it");
});

test('the shared transport forwards that policy to fetch', { skip: process.env.CALLBACK_TRUST_PROXY_EGRESS === '1' ? 'proxy egress configured, so the transport dials through undici fetch instead of the global one' : false }, async () => {
  // The literal above would stay if the default stopped being forwarded to fetch.
  const calls = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    calls.push({ url: String(url), redirect: init.redirect });
    return new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } });
  };
  try {
    // Distinct URLs: the transport caches a body per URL.
    await fetchJson('https://example.com/jobs/default');
    assert.equal(calls.at(-1)?.redirect, 'error', 'the family default must reach fetch');
    await fetchJson('https://example.com/jobs/override', { redirect: 'follow' });
    assert.equal(calls.at(-1)?.redirect, 'follow', 'a per-call policy must reach fetch too');
  } finally {
    globalThis.fetch = realFetch;
  }
});