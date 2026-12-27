// Direct, provider-independent coverage for engine/providers/_safe-url.mjs. The
// cross-provider behaviour — each JSON provider dropping one bad posting rather
// than aborting the page — is in url-encoding-surrogate.test.mjs.
import { pass, fail, ROOT } from '../helpers.mjs';
import { join } from 'path';
import { pathToFileURL } from 'url';

console.log('\nProvider — _safe-url (encodeURIComponent that never throws)');

try {
  const { assertTrustedUrl, httpsLink, safeEncodeURIComponent } = await import(pathToFileURL(join(ROOT, 'engine/providers/_safe-url.mjs')).href);

  const eq = (label, actual, expected) => {
    if (actual === expected) pass(label);
    else fail(`${label} — got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
  };

  // ── A lone surrogate yields null, not a URIError ──
  // encodeURIComponent throws URIError on any UTF-16 code unit in 0xD800-0xDFFF
  // that is not part of a valid pair. A JSON string can hold one
  // (JSON.parse('"\\uD800x"') keeps it), which is how it reaches a provider.
  eq('a lone high surrogate → null', safeEncodeURIComponent('\uD800'), null);
  eq('a lone low surrogate → null', safeEncodeURIComponent('\uDFFF'), null);
  eq('a lone surrogate mid-string → null', safeEncodeURIComponent(`req-\uD834-42`), null);
  // A high surrogate NOT followed by a low one (here followed by 'A').
  eq('an unpaired high surrogate before a BMP char → null', safeEncodeURIComponent('\uD800A'), null);

  // ── Otherwise identical to encodeURIComponent ──
  eq('an ordinary string encodes exactly as encodeURIComponent',
    safeEncodeURIComponent('a b/c?d=e'), encodeURIComponent('a b/c?d=e'));
  eq('an empty string → ""', safeEncodeURIComponent(''), '');
  eq('reserved chars are percent-encoded', safeEncodeURIComponent('#&+ /'), '%23%26%2B%20%2F');

  // A valid surrogate PAIR (😀 = U+D83D U+DE00) is well-formed UTF-16 and must
  // survive — the null path is for LONE surrogates only.
  eq('a valid surrogate pair (emoji) is preserved',
    safeEncodeURIComponent('r\u{1F600}le'), encodeURIComponent('r\u{1F600}le'));

  // Non-strings are coerced with String(), same as encodeURIComponent does.
  eq('a number is String()-coerced', safeEncodeURIComponent(42), '42');
  eq('null is String()-coerced (not treated as the failure signal)',
    safeEncodeURIComponent(null), 'null');

  // Coercion happens before the try, so a URIError from the value's OWN toString
  // is a caller bug that propagates — not swallowed as "unencodable → null".
  {
    let threw = null;
    try {
      safeEncodeURIComponent({ toString() { throw new URIError('from toString'); } });
    } catch (e) { threw = e; }
    if (threw instanceof URIError && threw.message === 'from toString') {
      pass('a URIError thrown by the value\'s own toString propagates, not null');
    } else {
      fail(`expected the toString URIError to propagate, got ${threw === null ? 'a null return' : threw}`);
    }
  }

  // ── The address of a request ──
  const check = (url) => {
    try {
      return assertTrustedUrl(url, 'acme-reader', (host) => /^[a-z0-9-]+\.board\.example$/.test(host), '<name>.board.example');
    } catch (e) { return e.message.startsWith('acme-reader: ') ? 'refused' : e; }
  };
  for (const url of ['https://acme.board.example/api?x=1', 'https://ACME.board.example', 'https://acme.board.example:443/api']) eq(`${url} may be sent, unchanged`, check(url), url);
  for (const url of ['http://acme.board.example/', 'ftp://acme.board.example/', 'https://acme.board.example:8443/', 'https://name:word@acme.board.example/', 'https://name@acme.board.example/',
    'https://acme.board.example.evil.example/', 'https://evilboard.example/', 'https://acme.board.example@evil.example/', 'https://evil.example/acme.board.example', 'https://127.0.0.1/', '//acme.board.example/', 'not a url', '', null]) eq(`${url} is refused`, check(url), 'refused');

  // ── A link that is kept ──
  eq('an https link is kept, without its spaces', httpsLink(' https://jobs.example/1 '), 'https://jobs.example/1');
  eq('a link on the host is kept', httpsLink('https://board.example/1', 'board.example'), 'https://board.example/1');
  eq('a link below the host is kept', httpsLink('https://www.board.example/1', 'board.example'), 'https://www.board.example/1');
  for (const [raw, host] of [['https://evilboard.example/1', 'board.example'], ['https://board.example.evil.example/1', 'board.example'], ['http://jobs.example/1'], ['javascript:alert(1)'], ['/jobs/1'], [''], [null], [42]]) eq(`${raw} is dropped`, httpsLink(raw, host), '');
} catch (e) {
  fail(`_safe-url tests crashed: ${e.message}`);
}
