// Guards browser-extract.mjs on a posting page that navigates after it loads (careers.ibm.com
// sends a closed posting to /closedjob). The CLI runs against a fake `playwright`, loaded by
// a module hook that also replaces hardened-chromium.mjs: its launch() would open a proxy
// socket. The child cannot listen on anything.
import { pass, fail, rmSync, ROOT, NODE } from './helpers.mjs';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

console.log('\nbrowser-extract.mjs — a page that navigates on its own after it loads');

const dir = mkdtempSync(join(tmpdir(), 'browser-extract-navigation-'));
const fake = join(dir, 'fake-playwright.mjs');
writeFileSync(fake, `
const page = JSON.parse(process.env.FAKE_PAGE);
let url = page.url;
// The document the page shows, as its own Navigation Timing entry reports it:
// the URL it was loaded from and its HTTP status.
// Every new document gets a later time origin.
let origin = 1000;
let doc = { url: page.url, status: page.status, type: 'navigate', timeOrigin: origin };
let calls = 0;
let hydrated = false;
const land = () => {
  url = page.landedUrl;
  origin += 1000;
  doc = { url: page.landedUrl, status: page.landedStatus, type: 'navigate', timeOrigin: origin };
  // The landed page rewrites its own URL with history.replaceState(): the
  // address changes, the document does not.
  if (page.replaceStateTo) url = page.replaceStateTo;
};
const tab = {
  goto: async () => {
    // A script redirect that commits before DOMContentLoaded: goto() resolves
    // on the landed page but still returns the posting's response.
    if (page.redirectBeforeGotoResolves) land();
    // The page reloads itself after goto() resolves but before browser-extract
    // reads the posting document's time origin: the baseline is the reload's.
    if (page.reloadBeforeBaseline) { origin += 1000; doc = { url: page.url, status: page.reloadBeforeBaseline, type: 'reload', timeOrigin: origin }; }
    // A navigation response that never replaced the page (a 204, a download),
    // then a hash change: the address moves, the document stays the posting's.
    if (page.nonCommitting) url = page.url + '#apply';
    return { status: () => page.status, url: () => page.url };
  },
  waitForTimeout: async () => {
    if (page.hydrationNavigation && !hydrated) { hydrated = true; land(); }
    // A single-page app rewriting its address with pushState(): the document
    // is still the posting's.
    if (page.pushStateTo) url = page.pushStateTo;
    // The page reloads itself onto the same URL: a new document there.
    if (page.reloadStatus && !hydrated) { hydrated = true; origin += 1000; doc = { url: page.url, status: page.reloadStatus, type: 'reload', timeOrigin: origin }; }
  },
  url: () => url,
  evaluate: async (fn) => {
    // browser-extract reads the posting document's time origin right after
    // goto(); readDom() is the evaluate that reads text.
    if (!String(fn).includes('innerText')) return doc.timeOrigin;
    calls += 1;
    process.stderr.write('evaluate#' + calls + '\\n');
    if (calls <= page.navigations) {
      land();
      throw new Error(page.error || 'page.evaluate: Execution context was destroyed, most likely because of a navigation');
    }
    return { ...page.raw, document: page.noNavigationTiming ? null : doc };
  },
};
export const chromium = {
  launch: async () => ({
    newContext: async () => ({ route: async () => {}, newPage: async () => tab }),
    close: async () => {},
  }),
};
`);
const hooks = join(dir, 'hooks.mjs');
writeFileSync(hooks, `
const FAKE = ${JSON.stringify(pathToFileURL(fake).href)};
export async function resolve(specifier, context, nextResolve) {
  // Playwright itself, and the hardened wrapper browser-extract.mjs launches
  // through: its launch() starts the egress proxy first.
  if (specifier === 'playwright' || specifier === './lib/hardened-chromium.mjs') return { url: FAKE, shortCircuit: true };
  return nextResolve(specifier, context);
}
`);
const register = join(dir, 'register.mjs');
writeFileSync(register, `import { register } from 'node:module';
import net from 'node:net';
register(${JSON.stringify(pathToFileURL(hooks).href)});
// These cases need no socket; one opened anyway is a test that depends on the host.
net.Server.prototype.listen = function listen() { throw new Error('browser-extract navigation test: a socket was opened'); };
`);

const URL_ = 'https://careers.example.com/careers/JobDetail?jobId=12345';
const CLOSED_URL = 'https://careers.example.com/en_US/closedjob';
const LANDED_JD_URL = 'https://careers.example.com/en_US/careers/JobDetail?jobId=12345';
// Over the 200-character floor: only the landed-page check can tell it is not a JD.
const CLOSED_BODY = `Sorry, this job is closed and we are no longer accepting applications.\n\n${'Stay connected by joining our talent network to hear about roles that match your interests. '.repeat(4)}`;
// Under the floor, so jdFailure() classifies it.
const SHORT_CLOSED_BODY = 'Sorry, this job is closed and we are no longer accepting applications.';
const JD_BODY = `Senior Platform Engineer\n\n${'You will own the infrastructure that runs our payments platform, from provisioning to deployment. '.repeat(5)}`;
// A closure sentence inside a live JD: the page stayed on the posting, so it is kept.
const QUOTING_BODY = `${JD_BODY}\nOur 2025 graduate programme is no longer accepting applications; this role is separate and open now.`;
const CHALLENGE_BODY = `Humans only\n\n${'Please wait while we check that your browser can reach careers.example.com securely. '.repeat(9)}`;

function dom(title, body, pageTitle = title) {
  return { title, text: body, anchors: [], jsonLdDescription: '', jsonLdTitle: '', bodyText: body, pageTitle };
}

function extract({
  url = URL_, status = 200, navigations = 0, hydrationNavigation = false, landedUrl = CLOSED_URL, landedStatus = 200,
  raw = dom('Let\'s connect!', CLOSED_BODY), error, nonCommitting = false, args = [],
  redirectBeforeGotoResolves = false, replaceStateTo = null, noNavigationTiming = false, pushStateTo = null, reloadStatus = 0,
  reloadBeforeBaseline = 0,
}) {
  const r = spawnSync(NODE, ['--import', pathToFileURL(register).href, join(ROOT, 'engine/browser-extract.mjs'), url, ...args], {
    cwd: dir, encoding: 'utf8', timeout: 60000,
    env: {
      ...process.env,
      FAKE_PAGE: JSON.stringify({
        url, status, landedUrl, landedStatus, navigations, hydrationNavigation, error, raw, nonCommitting,
        redirectBeforeGotoResolves, replaceStateTo, noNavigationTiming, pushStateTo, reloadStatus, reloadBeforeBaseline,
      }),
    },
  });
  // The first JSON line: newer Node adds a deprecation warning after it.
  let parsedError = null;
  try { parsedError = JSON.parse(r.stderr.split('\n').find((l) => l.startsWith('{')) || 'null'); } catch { /* not JSON */ }
  const evaluates = r.stderr.split('\n').filter((l) => l.startsWith('evaluate#')).length;
  let emitted = null;
  try { emitted = r.status === 0 ? JSON.parse(r.stdout) : null; } catch { /* not JSON */ }
  return { status: r.status, stdout: r.stdout, emitted, error: parsedError, evaluates };
}

const describe = (r) => `exit ${r.status}, evaluates ${r.evaluates}, stdout ${JSON.stringify(r.stdout.slice(0, 160))}, error ${JSON.stringify(r.error)}`;
const check = (name, ok, r) => (ok ? pass(name) : fail(`${name}: ${describe(r)}`));

try {
  {
    const r = extract({ navigations: 1 });
    check('a closure redirect that lands mid-read fails as unavailable, though the page clears the length floor',
      r.status === 1 && r.stdout === '' && r.error?.code === 'unavailable' && r.error.url === CLOSED_URL && r.evaluates === 2, r);
  }
  {
    const r = extract({ hydrationNavigation: true });
    check('a closure redirect that lands before the read (during the hydration wait) fails as unavailable too',
      r.status === 1 && r.stdout === '' && r.error?.code === 'unavailable' && r.evaluates === 1, r);
  }

  {
    const r = extract({ redirectBeforeGotoResolves: true });
    check('a closure redirect that commits before goto() resolves is judged from goto()\'s own response URL',
      r.status === 1 && r.error?.code === 'unavailable' && r.evaluates === 1, r);
  }
  {
    const r = extract({ hydrationNavigation: true, replaceStateTo: `${CLOSED_URL}?locale=en` });
    check('a closure page that rewrites its URL with replaceState() is still judged',
      r.status === 1 && r.error?.code === 'unavailable', r);
  }
  {
    // A 503 closure page is uncertain, not a verdict.
    const r = extract({ navigations: 1, landedStatus: 503 });
    check('a landed 503 page with closure text is not made terminal',
      r.error?.code !== 'unavailable' && r.status === 0, r);
  }
  {
    const r = extract({ navigations: 1, landedStatus: 503, raw: dom('Closed', SHORT_CLOSED_BODY) });
    check('a landed 503 page with a short closure statement stays retryable (empty_text)',
      r.status === 1 && r.error?.code === 'empty_text', r);
  }
  {
    const r = extract({ navigations: 1, raw: dom('Closed', SHORT_CLOSED_BODY) });
    check('the same short closure page served as a 200 is unavailable',
      r.status === 1 && r.error?.code === 'unavailable', r);
  }
  {
    const r = extract({ status: 503, raw: dom('Closed', SHORT_CLOSED_BODY) });
    check('a posting page that never navigates is judged as before (503 with a closure statement: unavailable)',
      r.status === 1 && r.error?.code === 'unavailable' && r.evaluates === 1, r);
  }
  {
    // A reload of the same URL is a new document (new time origin).
    const r503 = extract({ reloadStatus: 503, raw: dom('Closed', SHORT_CLOSED_BODY) });
    check('a same-URL reload that returns a 503 short closure page stays retryable (empty_text)',
      r503.status === 1 && r503.error?.code === 'empty_text', r503);
    // Reloaded before the baseline is read: still not goto()'s navigation.
    const early = extract({ reloadBeforeBaseline: 503, raw: dom('Closed', SHORT_CLOSED_BODY) });
    check('a same-URL reload before the baseline is read is still another document (503 short closure: empty_text)',
      early.status === 1 && early.error?.code === 'empty_text', early);
    const r200 = extract({ reloadStatus: 200, raw: dom('Closed', SHORT_CLOSED_BODY) });
    check('a same-URL reload that returns a 200 short closure page is unavailable',
      r200.status === 1 && r200.error?.code === 'unavailable', r200);
  }
  {
    const r = extract({ navigations: 1, landedStatus: 404, raw: dom('Page not found', `We could not find that page.\n\n${'Browse our open roles or search by team, location and level to find your next role. '.repeat(4)}`) });
    check('a landed 404 page the posting left for fails as unavailable',
      r.status === 1 && r.error?.code === 'unavailable' && /HTTP 404/.test(r.error.error), r);
  }
  {
    const r = extract({ navigations: 1, raw: dom('Senior Platform Engineer', JD_BODY) });
    check('a page that left the posting without saying it closed is emitted, not refused',
      r.emitted?.url === CLOSED_URL && r.emitted.text.includes('payments platform'), r);
  }

  {
    // A utm_* digit run reads as the job id, so only the page's words can close it.
    const landed = (text) => extract({
      url: 'https://jobs.example.com/job/12345?utm_campaign=20261128', navigations: 1,
      landedUrl: 'https://jobs.example.com/closed?utm_campaign=20261128', raw: dom('Careers', `${text}\n\n${'Stay connected by joining our talent network to hear about roles that match your interests. '.repeat(4)}`),
    });
    const over = landed('Job expired.');
    check('a page the posting left for that says the job expired is unavailable', over.status === 1 && over.error?.code === 'unavailable', over);
    const list = landed('24 jobs found');
    check('a page the posting left for that only looks like a list of jobs is not made terminal',
      list.emitted?.url === 'https://jobs.example.com/closed?utm_campaign=20261128', list);
  }

  {
    const r = extract({ navigations: 1, landedUrl: LANDED_JD_URL, raw: dom('Senior Platform Engineer', JD_BODY) });
    check('a posting that navigates to its own page mid-read is read again there and emitted under the landed URL',
      r.emitted?.url === LANDED_JD_URL && r.emitted.text.includes('payments platform') && r.evaluates === 2, r);
  }
  {
    const r = extract({ navigations: 1, landedUrl: LANDED_JD_URL, raw: dom('Senior Platform Engineer', QUOTING_BODY) });
    check('a navigation that keeps the job id is not reclassified by a closure phrase in the JD',
      r.emitted?.url === LANDED_JD_URL, r);
  }
  {
    // The dropped utm value is a long digit run that must not count as a lost job id.
    const tracked = 'https://jobs.example.com/job/4821/senior-engineer?utm_campaign=20261128';
    const landed = 'https://jobs.example.com/en/job/4821/senior-engineer';
    const r = extract({ url: tracked, navigations: 1, landedUrl: landed, raw: dom('Senior Platform Engineer', QUOTING_BODY) });
    check('a redirect that drops a utm_* value is not read as losing the job id',
      r.emitted?.url === landed, r);
  }

  {
    // The document was loaded from a URL with the id, whatever it rewrote its address to.
    const slug = 'https://careers.example.com/en_US/careers/senior-platform-engineer';
    const r = extract({ navigations: 1, landedUrl: LANDED_JD_URL, replaceStateTo: slug, raw: dom('Senior Platform Engineer', QUOTING_BODY) });
    check('a landed page that keeps the id and then replaceState()s to an id-free slug stays on the posting',
      r.emitted?.url === slug, r);
  }
  {
    // pushState() to a slug without the id is not leaving the posting.
    const r = extract({ url: 'https://jobs.example.com/jobs/12345', pushStateTo: 'https://jobs.example.com/jobs/senior-platform-engineer', raw: dom('Senior Platform Engineer', QUOTING_BODY) });
    check('a pushState() rewrite to a slug without the id stays on the posting',
      r.emitted?.url === 'https://jobs.example.com/jobs/senior-platform-engineer', r);
  }
  {
    // The tracking value is the longest digit run; the id 12345 survives the redirect.
    const clicked = 'https://jobs.example.com/job/12345?gclid=Cj0KCQ99999999';
    const landed = 'https://jobs.example.com/en/job/12345';
    const r = extract({ url: clicked, navigations: 1, landedUrl: landed, raw: dom('Senior Platform Engineer', QUOTING_BODY) });
    check('a redirect that drops an ad-click id but keeps the posting id stays on the posting',
      r.emitted?.url === landed, r);
  }

  {
    const r = extract({ navigations: 1, landedUrl: LANDED_JD_URL, landedStatus: 403, raw: dom('Humans only', CHALLENGE_BODY, 'Just a moment...') });
    check('a Cloudflare challenge the page navigates to is judged by its own HTTP status, not the first response',
      r.status === 1 && r.stdout === '' && r.error?.code === 'bot_challenge' && r.evaluates === 2, r);
  }
  {
    // The challenge rewrites its own URL: still its status, not goto()'s.
    const r = extract({
      navigations: 1, landedUrl: LANDED_JD_URL, landedStatus: 403, replaceStateTo: `${LANDED_JD_URL}&locale=en`,
      raw: dom('Humans only', CHALLENGE_BODY, 'Just a moment...'),
    });
    check('a challenge page that rewrites its URL with replaceState() keeps its own HTTP status',
      r.status === 1 && r.error?.code === 'bot_challenge', r);
  }
  {
    // A 204 or a download, then a hash change: the document read is still the posting's page.
    const r = extract({ nonCommitting: true, raw: dom('Senior Platform Engineer', JD_BODY, 'Just a moment...') });
    check('a navigation that never replaced the page leaves the posting\'s own document and status',
      r.emitted?.url === `${URL_}#apply`, r);
  }
  {
    // Without a Navigation Timing entry, goto()'s status and the body decide.
    const r = extract({ hydrationNavigation: true, noNavigationTiming: true });
    check('without a Navigation Timing entry, a landed page is judged as before (no landed-page verdict)',
      r.emitted?.url === CLOSED_URL, r);
  }

  {
    const raw = { ...dom('Open roles', 'Open roles'), anchors: [{ label: 'Senior Platform Engineer', href: 'jobs/67890' }] };
    const r = extract({ navigations: 1, landedUrl: 'https://careers.example.com/en_US/search/', raw, args: ['--mode', 'listing'] });
    check('listing mode reads the landed page and resolves its links against the landed URL',
      r.emitted?.url === 'https://careers.example.com/en_US/search/' && r.emitted.jobs[0]?.url === 'https://careers.example.com/en_US/search/jobs/67890', r);
  }

  {
    const r = extract({ navigations: 5 });
    check('a page that is still navigating on the second read fails as navigation_error after one retry',
      r.status === 1 && r.stdout === '' && r.error?.code === 'navigation_error' && r.evaluates === 2, r);
  }
  {
    const r = extract({ navigations: 1, landedUrl: 'chrome-error://chromewebdata/' });
    check('a navigation that lands on Chromium\'s error page is a retryable navigation_error, read no further',
      r.status === 1 && r.stdout === '' && r.error?.code === 'navigation_error' && r.evaluates === 1, r);
  }
  {
    const r = extract({ navigations: 1, landedUrl: 'http://127.0.0.1:8080/admin' });
    check('a landed URL the private-URL guard rejects is refused before it is read',
      r.status === 1 && r.stdout === '' && /^blocked final URL/.test(r.error?.error ?? '') && r.evaluates === 1, r);
  }
  {
    const r = extract({ navigations: 1, error: 'page.evaluate: Target page, context or browser has been closed' });
    check('any other page.evaluate() failure is not retried',
      r.status === 1 && r.stdout === '' && r.error?.code === 'navigation_error' && r.evaluates === 1, r);
  }

  const mod = await import(pathToFileURL(join(ROOT, 'engine/browser-extract.mjs')).href);
  const { leftPosting, sameDocumentUrl } = mod;
  const leftCases = [
    [URL_, CLOSED_URL, true, 'a new path without the id'],
    [URL_, LANDED_JD_URL, false, 'a new path that keeps the id'],
    [URL_, `${URL_}&lang=en`, false, 'the same path'],
    ['https://jobs.example.com/job/4821?utm_source=x&utm_campaign=20261128', 'https://jobs.example.com/closed', false, 'no id once utm_* is set aside'],
    // A digit run in the value reads as the id, so only "same path" keeps this on the posting.
    ['https://jobs.example.com/job/4821?ref=12345678', 'https://jobs.example.com/job/4821', false, 'a reload that strips an unlisted tracking parameter'],
    ['https://jobs.example.com/job/4821?gclid=Cj0KCQ12345678', 'https://jobs.example.com/en/job/4821', false, 'a new path that drops a gclid'],
    ['https://jobs.example.com/job/12345?ref=99999999', 'https://jobs.example.com/en/job/12345', false, 'a new path that keeps one of several id-shaped tokens'],
    ['https://jobs.example.com/job/12345?ref=99999999', 'https://jobs.example.com/closed', true, 'a new path that keeps none of them'],
    ['https://careers.example.com/jobs/senior-engineer', 'https://careers.example.com/closed', false, 'a posting URL with no id'],
    ['http://127.0.0.1:54321/to-closed?jobId=12345', 'http://127.0.0.1:54321/closedjob', true, 'a port that is a 5-digit run'],
    ['https://careers-20261.example.com/job/12345', 'https://careers-20261.example.com/closed', true, 'a hostname with a 5-digit run'],
    ['not a url', CLOSED_URL, false, 'an unparsable URL'],
  ];
  const wrong = leftCases.filter(([a, b, want]) => leftPosting(a, b) !== want);
  wrong.length === 0
    ? pass('leftPosting() needs a new path and the posting\'s id gone from the URL')
    : fail(`leftPosting(): ${wrong.map(([, , , why]) => why).join('; ')}`);
  sameDocumentUrl(`${URL_}#apply`, URL_) && !sameDocumentUrl(URL_, LANDED_JD_URL) && !sameDocumentUrl('nope', URL_)
    ? pass('sameDocumentUrl() ignores only the fragment')
    : fail('sameDocumentUrl() compared wrongly');
} catch (e) {
  fail(`browser-extract navigation test crashed: ${e.message}`);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
