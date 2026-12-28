#!/usr/bin/env node
/**
 * Reads a job description from the public API of the job board, then from the JSON-LD in the page. Many job pages are
 * empty without JavaScript, so their HTML alone gives nothing.
 *
 * Usage: node engine/fetch-jd.mjs <url> [--page-only] [--visible]
 *
 * Exit codes, with the word that stdout holds:
 *   0  the text
 *   1  nothing found, no output: the caller tries a browser
 *   3  CLOSED_POSTING <evidence>: the board or the page itself says that the job is closed
 *   4  AMBIGUOUS_POSTING: the page lists several jobs (only with --visible)
 *   5  REFUSED: HTTP 401, 403 or 429. The site does not let software read it, so a browser must not open it either.
 */

import { fetchJdViaKnownApi } from './browser-extract.mjs';
import { isMainModule } from './lib/is-main-module.mjs';
import { fetchJdFromPage, markCappedAtsText } from './lib/jd-page-fetch.mjs';

const TEXT_CAP = 20_000; // a batch report reads the whole JD; no token-budget reason to cap tighter
const TIMEOUT_MS = 15_000;

async function main() {
  const args = process.argv.slice(2);
  if (args.includes('--help') || args.includes('-h')) {
    console.log(`Usage:
  node engine/fetch-jd.mjs <url> [--page-only] [--visible]
  node engine/fetch-jd.mjs --help

Options:
  --page-only  Skip the ATS API after a caller already tried it
  --visible    After the API and JSON-LD tiers miss, accept the page's visible text
               when it is posting-sized (for callers whose own WebFetch is blocked)
  --help, -h   Print this usage block and exit`);
    process.exit(0);
  }

  // A mistyped flag would look like "the posting is not there".
  const unknown = args.filter((arg) => arg.startsWith('-') && arg !== '--page-only' && arg !== '--visible');
  if (unknown.length) {
    console.error(`fetch-jd: unknown option(s): ${unknown.join(', ')}`);
    console.error('usage: node engine/fetch-jd.mjs <url> [--page-only] [--visible]');
    process.exit(1);
  }
  const positional = args.filter((arg) => !arg.startsWith('-'));
  if (positional.length > 1) {
    console.error(`fetch-jd: expected exactly one URL, got ${positional.length} arguments`);
    console.error('usage: node engine/fetch-jd.mjs <url> [--page-only] [--visible]');
    process.exit(1);
  }
  const url = positional[0];
  const visible = args.includes('--visible');

  if (!url) {
    console.error('usage: node engine/fetch-jd.mjs <url> [--page-only] [--visible]');
    process.exit(1);
  }

  const result = (args.includes('--page-only') ? null : await fetchJdViaKnownApi(url, TEXT_CAP, TIMEOUT_MS))
    ?? (await fetchJdFromPage(url, TEXT_CAP, TIMEOUT_MS, { visibleFallback: visible }));
  // No message: the caller goes on with a browser. exitCode and not process.exit(1), because Node 24 on Windows crashes
  // when it exits right after a request (nodejs/node#56645).
  if (!result) {
    process.exitCode = 1;
    return;
  }

  if (result.refused) {
    process.stdout.write('REFUSED');
    process.exitCode = 5;
    return;
  }

  // Its own exit code, so the caller does not read the visible page and score a closed job.
  if (result.closed) {
    process.stdout.write(`CLOSED_POSTING ${result.evidence}`);
    process.exitCode = 3;
    return;
  }

  // A browser would see the same list, so this is not a miss.
  if (result.ambiguous) {
    process.stdout.write('AMBIGUOUS_POSTING');
    process.exitCode = 4;
    return;
  }

  // The text from the page already starts with the title.
  const header = result.title && result.method !== 'ld+json' ? `${result.title}\n\n` : '';
  process.stdout.write(header + markCappedAtsText(result.text, TEXT_CAP));
}

if (isMainModule(import.meta.url)) {
  main().catch((err) => {
    console.error(`fetch-jd: unexpected error — ${err?.message || err}`);
    process.exitCode = 1; // not process.exit(1), for the reason given at the miss
  });
}
