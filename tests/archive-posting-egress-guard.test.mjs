import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { pass, fail, ROOT } from './helpers.mjs';


// archive-posting.mjs drives a browser at a pasted or scanned URL. These pin that it uses
// liveness-browser.mjs's egress guard.
try {
  const { archiveUrl, installEgressGuard } = await import(
    pathToFileURL(join(ROOT, 'engine/archive-posting.mjs')).href
  );
  const { setHostResolver } = await import(
    pathToFileURL(join(ROOT, 'engine/liveness-browser.mjs')).href
  );

  // Stop at navigation: after goto() come the PDF and a write into jds/.
  const STOP = 'archive-guard-test-stop';

  function makeMockBrowser({ landedUrl = 'https://example.com/job/1' } = {}) {
    const state = { routeCallback: null, contextCreated: false, closed: false };
    const context = {
      async route(pattern, callback) {
        state.pattern = pattern;
        state.routeCallback = callback;
      },
      async newPage() {
        return {
          async goto() {
            if (state.stopAtGoto) throw new Error(STOP);
            return { status: () => 200 };
          },
          url: () => landedUrl,
          async waitForTimeout() { throw new Error(STOP); },
          async title() { return ''; },
          async $eval() { return ''; },
        };
      },
      async close() { state.closed = true; },
    };
    const browser = {
      async newContext() {
        state.contextCreated = true;
        return context;
      },
    };
    return { browser, state };
  }

  async function runGuard(requestUrl) {
    const { browser, state } = makeMockBrowser();
    state.stopAtGoto = true;
    await archiveUrl(browser, 'https://example.com/job/1', { askRobots: async () => {} }).catch(() => {});
    if (!state.routeCallback) return { registered: false };
    let verdict = null;
    await state.routeCallback({
      request: () => ({ url: () => requestUrl }),
      abort: async (code) => { verdict = { action: 'abort', code }; },
      continue: async () => { verdict = { action: 'continue' }; },
    });
    return { registered: true, verdict, pattern: state.pattern };
  }

  const { browser: preBrowser, state: preState } = makeMockBrowser();
  let preError = null;
  await archiveUrl(preBrowser, 'http://169.254.169.254/latest/meta-data/')
    .catch((err) => { preError = err; });
  if (preError && /restricted destination/.test(preError.message) && !preState.contextCreated) {
    pass('archive-posting refuses a private-IP target before opening a browser context');
  } else {
    fail(`archive-posting pre-navigation guard failed: error=${preError?.message ?? 'none'}, contextCreated=${preState.contextCreated}`);
  }

  // On the context, so it covers every request, not only the first page.
  const registration = await runGuard('https://example.com/assets/logo.png');
  if (registration.registered && registration.pattern === '**/*') {
    pass('archive-posting registers the egress guard on the context for all requests');
  } else {
    fail(`archive-posting did not register a context-wide route: ${JSON.stringify(registration)}`);
  }

  if (registration.verdict?.action === 'continue') {
    pass('archive-posting egress guard allows legitimate public requests');
  } else {
    fail(`archive-posting egress guard blocked a legitimate request: ${JSON.stringify(registration.verdict)}`);
  }

  const literalHop = await runGuard('http://10.0.0.5/internal');
  if (literalHop.verdict?.action === 'abort' && literalHop.verdict.code === 'blockedbyclient') {
    pass('archive-posting egress guard blocks a redirect hop to a literal private IP');
  } else {
    fail(`archive-posting egress guard let a private-IP hop through: ${JSON.stringify(literalHop.verdict)}`);
  }

  // A public name that resolves to loopback needs the DNS layer.
  const restoreArchiveResolver = setHostResolver(async (hostname) => (
    hostname === 'ssrf-blocked-host.example' ? ['127.0.0.1'] : ['93.184.216.34']
  ));
  try {
    const dnsHop = await runGuard('http://ssrf-blocked-host.example/sensitive-internal');
    if (dnsHop.verdict?.action === 'abort' && dnsHop.verdict.code === 'blockedbyclient') {
      pass('archive-posting egress guard blocks a hostname that resolves to loopback');
    } else {
      fail(`archive-posting egress guard missed a DNS-resolved private target: ${JSON.stringify(dnsHop.verdict)}`);
    }
  } finally {
    restoreArchiveResolver();
  }

  // The settled URL is checked too, not only the first hop.
  const { browser: landedBrowser } = makeMockBrowser({ landedUrl: 'http://169.254.169.254/latest/meta-data/' });
  let landedError = null;
  await archiveUrl(landedBrowser, 'https://example.com/job/1', { askRobots: async () => {} })
    .catch((err) => { landedError = err; });
  if (landedError && /after redirect/.test(landedError.message)) {
    pass('archive-posting refuses to render a page that landed on a private address');
  } else {
    fail(`archive-posting landed-URL guard failed: ${landedError?.message ?? 'no error'}`);
  }

  if (typeof installEgressGuard !== 'function') {
    fail('archive-posting does not export installEgressGuard');
  }
} catch (e) {
  fail(`archive-posting egress guard tests crashed: ${e.message}`);
}
