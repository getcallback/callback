// engine/providers/_safe-url.mjs on its own. The providers are covered in url-encoding-surrogate.test.mjs.
import { pass, fail, ROOT } from '../helpers.mjs';
import { join } from 'path';
import { pathToFileURL } from 'url';

console.log('\nProvider — _safe-url (encodeURIComponent that never throws)');

try {
  const { assertTrustedUrl, entryUrls, httpsLink, safeEncodeURIComponent } = await import(pathToFileURL(join(ROOT, 'engine/providers/_safe-url.mjs')).href);

  const eq = (label, actual, expected) => {
    if (actual === expected) pass(label);
    else fail(`${label} — got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
  };

  // encodeURIComponent throws on a lone surrogate, which a JSON string can hold.
  eq('a lone high surrogate → null', safeEncodeURIComponent('\uD800'), null);
  eq('a lone low surrogate → null', safeEncodeURIComponent('\uDFFF'), null);
  eq('a lone surrogate mid-string → null', safeEncodeURIComponent(`req-\uD834-42`), null);
  eq('an unpaired high surrogate before a BMP char → null', safeEncodeURIComponent('\uD800A'), null);

  eq('an ordinary string encodes exactly as encodeURIComponent',
    safeEncodeURIComponent('a b/c?d=e'), encodeURIComponent('a b/c?d=e'));
  eq('an empty string → ""', safeEncodeURIComponent(''), '');
  eq('reserved chars are percent-encoded', safeEncodeURIComponent('#&+ /'), '%23%26%2B%20%2F');

  eq('a valid surrogate pair (emoji) is preserved',
    safeEncodeURIComponent('r\u{1F600}le'), encodeURIComponent('r\u{1F600}le'));

  eq('a number is String()-coerced', safeEncodeURIComponent(42), '42');
  eq('null is String()-coerced (not treated as the failure signal)',
    safeEncodeURIComponent(null), 'null');

  // A URIError from the value's own toString is a caller bug and propagates.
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

  const check = (url) => {
    try {
      return assertTrustedUrl(url, 'acme-reader', (host) => /^[a-z0-9-]+\.board\.example$/.test(host), '<name>.board.example');
    } catch (e) { return e.message.startsWith('acme-reader: ') ? 'refused' : e; }
  };
  for (const url of ['https://acme.board.example/api?x=1', 'https://ACME.board.example', 'https://acme.board.example:443/api']) eq(`${url} may be sent, unchanged`, check(url), url);
  for (const url of ['http://acme.board.example/', 'ftp://acme.board.example/', 'https://acme.board.example:8443/', 'https://name:word@acme.board.example/', 'https://name@acme.board.example/',
    'https://acme.board.example.evil.example/', 'https://evilboard.example/', 'https://acme.board.example@evil.example/', 'https://evil.example/acme.board.example', 'https://127.0.0.1/', '//acme.board.example/', 'not a url', '', null]) eq(`${url} is refused`, check(url), 'refused');

  const addresses = (entry) => [...entryUrls(entry)].map((url) => url.href).join(' ');
  eq('api comes before careers_url', addresses({ careers_url: 'https://acme.example/jobs', api: ' https://board.example/acme ' }), 'https://board.example/acme https://acme.example/jobs');
  eq('an address that cannot be used is skipped, and the next one is still read', addresses({ api: 'not a url', careers_url: 'https://acme.example/jobs' }), 'https://acme.example/jobs');
  for (const entry of [null, {}, { api: 'http://board.example/acme', careers_url: 42 }, { api: '', careers_url: '/jobs' }]) eq(`${JSON.stringify(entry)} has no https address`, addresses(entry), '');

  eq('an https link is kept, without its spaces', httpsLink(' https://jobs.example/1 '), 'https://jobs.example/1');
  eq('a link on the host is kept', httpsLink('https://board.example/1', 'board.example'), 'https://board.example/1');
  eq('a link below the host is kept', httpsLink('https://www.board.example/1', 'board.example'), 'https://www.board.example/1');
  for (const [raw, host] of [['https://evilboard.example/1', 'board.example'], ['https://board.example.evil.example/1', 'board.example'], ['http://jobs.example/1'], ['javascript:alert(1)'], ['/jobs/1'], [''], [null], [42]]) eq(`${raw} is dropped`, httpsLink(raw, host), '');
} catch (e) {
  fail(`_safe-url tests crashed: ${e.message}`);
}
