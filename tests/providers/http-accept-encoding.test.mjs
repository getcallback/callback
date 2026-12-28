// Left unset, Node asks for zstd, and the zstd answer of amazon.jobs arrives cut at 1024 bytes with a 200.
import { join } from 'path';
import { pathToFileURL } from 'url';
import { pass, fail, ROOT } from '../helpers.mjs';

console.log('\nProvider — _http accept-encoding');

const { fetchJson, fetchText } = await import(pathToFileURL(join(ROOT, 'engine/providers/_http.mjs')).href);

const realFetch = globalThis.fetch;
let seen = null;
globalThis.fetch = async (_url, init) => {
  seen = new Headers(init?.headers);
  return new Response('{"ok":true}', { status: 200, headers: { 'content-type': 'application/json' } });
};

// The exact set: 'gzip' alone would also avoid zstd but lose brotli and deflate.
const PINNED = 'gzip, deflate, br';

try {
  await fetchJson('https://example.com/jobs.json');
  const enc = seen?.get('accept-encoding') ?? '';
  if (enc === PINNED) pass(`fetchJson pins accept-encoding to exactly "${PINNED}"`);
  else fail(`fetchJson accept-encoding should be exactly "${PINNED}", got "${enc}"`);

  await fetchText('https://example.com/jobs.html');
  const textEnc = seen?.get('accept-encoding') ?? '';
  if (textEnc === PINNED) pass(`fetchText pins accept-encoding to exactly "${PINNED}"`);
  else fail(`fetchText accept-encoding should be exactly "${PINNED}", got "${textEnc}"`);

  await fetchJson('https://example.com/jobs.json', { headers: { 'accept-encoding': 'identity' } });
  if (seen?.get('accept-encoding') === 'identity') pass('a caller-supplied accept-encoding overrides the default');
  else fail(`caller override lost: got "${seen?.get('accept-encoding')}"`);

  if (seen?.get('user-agent')) pass('default user-agent is still sent alongside the pinned encoding');
  else fail('user-agent header went missing');

  // Header names are case-insensitive: a capitalized one must replace the default, not join it.
  await fetchJson('https://example.com/jobs.json', { headers: { 'Accept-Encoding': 'identity' } });
  if (seen?.get('accept-encoding') === 'identity') pass('a capitalized Accept-Encoding override replaces the default');
  else fail(`capitalized Accept-Encoding override merged instead of replacing: got "${seen?.get('accept-encoding')}"`);

  await fetchText('https://example.com/jobs.html', { headers: { 'User-Agent': 'Mozilla/5.0 (test)' } });
  if (seen?.get('user-agent') === 'Mozilla/5.0 (test)') pass('a capitalized User-Agent override replaces the default');
  else fail(`capitalized User-Agent override merged instead of replacing: got "${seen?.get('user-agent')}"`);

  // Spreading a Headers instance yields {}.
  await fetchJson('https://example.com/jobs.json', { headers: new Headers({ accept: 'application/json' }) });
  if (seen?.get('accept') === 'application/json' && seen?.get('accept-encoding') === enc) {
    pass('a Headers instance keeps its entries and still gets the pinned encoding');
  } else {
    fail(`Headers instance mishandled: accept="${seen?.get('accept')}", accept-encoding="${seen?.get('accept-encoding')}"`);
  }
} catch (e) {
  fail(`accept-encoding test threw: ${e.message}`);
} finally {
  globalThis.fetch = realFetch;
}
