import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { pass, fail, ROOT } from './helpers.mjs';

// A WAF challenge page says nothing useful; the raw body stays on err.body (jobicy.mjs reads it).

console.log('_http.mjs — error message is status + reason phrase only');

try {
  const { fetchJson } = await import(pathToFileURL(join(ROOT, 'engine/providers/_http.mjs')).href);
  const originalFetch = globalThis.fetch;

  const mockFetch = (status, statusText, body, headers = {}) => async () => ({
    ok: false,
    status,
    statusText,
    text: async () => body,
    headers: { get: (name) => headers[name.toLowerCase()] ?? null },
  });

  try {
    globalThis.fetch = mockFetch(429, 'Too Many Requests', '<!DOCTYPE html><html><body><style>body{color:red}</style>Security Check Enable JavaScript and cookies to continue Support ID: 0000000000000000 – Client IP: 203.0.113.42</body></html>', { 'content-type': 'text/html; charset=utf-8' });
    let err;
    try { await fetchJson('https://example.com/api'); } catch (e2) { err = e2; }
    if (err?.message === 'HTTP 429 Too Many Requests') {
      pass('_http.mjs builds the error message from status + reason phrase only');
    } else {
      fail(`error message = ${JSON.stringify(err?.message)}, expected "HTTP 429 Too Many Requests"`);
    }
    if (err && !/Security Check|Support ID|Client IP|<style>|<html/i.test(err.message)) {
      pass('_http.mjs excludes the response body from the error message entirely (HTML or plain text)');
    } else {
      fail(`error message should not contain any body text: ${JSON.stringify(err?.message)}`);
    }
    if (err?.status === 429) pass('_http.mjs sets err.status from the response');
    else fail(`err.status = ${JSON.stringify(err?.status)}, expected 429`);
    if (err?.body?.includes('Support ID')) {
      pass('_http.mjs still attaches the raw body as err.body for callers that need it (e.g. engine/providers/jobicy.mjs)');
    } else {
      fail(`err.body missing or altered: ${JSON.stringify(err?.body)}`);
    }

    globalThis.fetch = mockFetch(503, '', 'irrelevant body');
    let noReasonErr;
    try { await fetchJson('https://example.com/api'); } catch (e2) { noReasonErr = e2; }
    if (noReasonErr?.message === 'HTTP 503') {
      pass('_http.mjs falls back to just the status code when statusText is empty');
    } else {
      fail(`error message = ${JSON.stringify(noReasonErr?.message)}, expected "HTTP 503"`);
    }

    globalThis.fetch = mockFetch(429, 'Too Many Requests', '', { 'retry-after': '7' });
    let retryAfterErr;
    try { await fetchJson('https://example.com/api'); } catch (e2) { retryAfterErr = e2; }
    if (retryAfterErr?.retryAfter === '7') pass('_http.mjs captures the Retry-After header onto the error');
    else fail(`err.retryAfter = ${JSON.stringify(retryAfterErr?.retryAfter)}, expected "7"`);
  } finally {
    globalThis.fetch = originalFetch;
  }
} catch (e) {
  fail(`_http.mjs error message tests crashed: ${e.message}`);
}
