// Providers pace with sleep(ms, ctx) from _http.mjs, which a test clock can replace: no own `sleep` and no
// direct setTimeout, except to arm an abort timer.
import { pass, fail, ROOT } from '../helpers.mjs';
import { join } from 'path';
import { readdirSync, readFileSync } from 'fs';

console.log('\nProviders — inter-page sleep routes through _http.mjs');

const LOCAL_SLEEP_DECL = /(?:function\s*\*?\s+sleep\s*\(|(?:const|let|var)\s+sleep\s*=)/;
const SHARED_SLEEP_IMPORT = /\bimport\s*\{[^}]*\bsleep\b[^}]*\}\s*from\s*['"]\.\/_http\.mjs['"]/;
const SET_TIMEOUT_CALL = /setTimeout\s*\(/;
const ABORT_TIMER_LINE = /\.abort\s*\(/;

/** @returns {string|null} offender line, or null when the file is clean. */
const classify = (file, src) => {
  if (LOCAL_SLEEP_DECL.test(src)) {
    return SHARED_SLEEP_IMPORT.test(src)
      ? `${file} (declares its own sleep alongside the shared import)`
      : `${file} (declares its own sleep and does not import it from ./_http.mjs)`;
  }
  const rawTimeoutLine = src
    .split('\n')
    .find((line) => SET_TIMEOUT_CALL.test(line) && !ABORT_TIMER_LINE.test(line));
  if (rawTimeoutLine) {
    return `${file} (calls setTimeout directly instead of routing pacing through the shared sleep from ./_http.mjs)`;
  }
  return null;
};

{
  const IMPORT_LINE = "import { fetchJsonWithRetry, sleep } from './_http.mjs';\n";
  const FALLBACK_OFFENCE = 'x.mjs (calls setTimeout directly instead of routing pacing through the shared sleep from ./_http.mjs)';
  const planted = [
    ['function sleep(ms, ctx) { return ctx?.sleep?.(ms); }',
      'x.mjs (declares its own sleep and does not import it from ./_http.mjs)'],
    ['function sleep(ctx, ms) { return ctx?.sleep?.(ms); }',
      'x.mjs (declares its own sleep and does not import it from ./_http.mjs)'],
    ['const sleep = (ms) => new Promise((r) => setTimeout(r, ms));',
      'x.mjs (declares its own sleep and does not import it from ./_http.mjs)'],
    [IMPORT_LINE + 'function sleep(ms, ctx) { return ctx?.sleep?.(ms); }',
      'x.mjs (declares its own sleep alongside the shared import)'],
    ['const wait = (ms) => (ctx.sleep ? ctx.sleep(ms) : new Promise((r) => setTimeout(r, ms)));', FALLBACK_OFFENCE],
    ['await (ctx.sleep ? ctx.sleep(PAGE_DELAY_MS) : new Promise(r => setTimeout(r, PAGE_DELAY_MS)));', FALLBACK_OFFENCE],
    ["const wait = (ms) => (typeof ctx?.sleep === 'function' ? ctx.sleep(ms) : new Promise((r) => setTimeout(r, ms)));", FALLBACK_OFFENCE],
    ["function wait(ms, ctx) { if (typeof ctx?.sleep === 'function') return ctx.sleep(ms); return new Promise((r) => setTimeout(r, ms)); }", FALLBACK_OFFENCE],
    ['const wait = (ms) => (ctx?.sleep ? ctx.sleep(ms) : new Promise((r) => setTimeout(r, ms)));', FALLBACK_OFFENCE],
    ['await new Promise(resolve => setTimeout(resolve, 200));', FALLBACK_OFFENCE],
  ];
  const missed = planted.filter(([src, want]) => classify('x.mjs', src) !== want);
  if (missed.length === 0) {
    pass('positive control: every known local-sleep / raw-setTimeout shape is still detected');
  } else {
    fail(`guard no longer fires on: ${JSON.stringify(missed.map(([src]) => src.slice(0, 60)))}`);
  }

  const legitimate = IMPORT_LINE + 'if (page > 0) await sleep(INTER_PAGE_DELAY_MS, ctx);\n';
  if (classify('x.mjs', legitimate) === null) {
    pass('negative control: importing and calling the shared sleep is not an offence');
  } else {
    fail(`guard flags legitimate usage: ${classify('x.mjs', legitimate)}`);
  }

  const abortTimer = 'const timer = setTimeout(() => controller.abort(), HANDSHAKE_TIMEOUT_MS);\n';
  if (classify('x.mjs', abortTimer) === null) {
    pass('negative control: an abort timer is not flagged as a sleep fallback');
  } else {
    fail(`guard flags a legitimate abort timer: ${classify('x.mjs', abortTimer)}`);
  }
}

let files;
try {
  files = readdirSync(join(ROOT, 'engine', 'providers'));
} catch (e) {
  files = null;
  fail(`cannot read engine/providers/: ${e.message}`);
}

if (files) {
  const offenders = [];
  for (const file of files) {
    if (!file.endsWith('.mjs') || file.startsWith('_')) continue;
    let src;
    try {
      src = readFileSync(join(ROOT, 'engine', 'providers', file), 'utf-8');
    } catch (e) {
      offenders.push(`${file} (unreadable: ${e.message})`);
      continue;
    }
    const verdict = classify(file, src);
    if (verdict) offenders.push(verdict);
  }

  if (offenders.length === 0) {
    pass('no provider hand-rolls its own sleep instead of importing it from _http.mjs');
  } else {
    fail(`local sleep helper re-introduced in: ${offenders.join(', ')}`);
  }
}
