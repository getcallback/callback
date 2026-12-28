// tests/browser-extract-flags.test.mjs: the command line of browser-extract.mjs, run for real.
// Error paths must exit before Playwright starts, so no case needs a browser.
import { pass, fail, ROOT } from './helpers.mjs';
import { execFileSync } from 'child_process';
import { join } from 'path';
import { pathToFileURL } from 'url';
import { tmpdir } from 'os';

console.log('\nbrowser-extract.mjs — flag validation and value forms');

const NODE = process.execPath;
const SCRIPT = join(ROOT, 'engine/browser-extract.mjs');

// Not the project root, so a path read from the cwd would show.
function run(args) {
  try {
    const out = execFileSync(NODE, [SCRIPT, ...args], { cwd: tmpdir(), encoding: 'utf-8', timeout: 30000 });
    return { code: 0, out };
  } catch (e) {
    return { code: e.status ?? 1, out: `${e.stdout || ''}${e.stderr || ''}` };
  }
}

const { parseArgs } = await import(pathToFileURL(SCRIPT).href);

// 1. A mistyped flag is refused by name, and its value is not read as the URL.
{
  const r = run(['--max-char', '5000', 'https://example.com/job']);
  if (r.code !== 0 && /--max-char\b/.test(r.out) && !/invalid URL/.test(r.out)) {
    pass('--max-char is refused by name, not misreported as an invalid URL');
  } else {
    fail(`typo not named: code=${r.code} out=${r.out.trim().slice(0, 160)}`);
  }
}

{
  const r = run(['https://example.com/job', '--bogus']);
  if (r.code !== 0 && /--bogus/.test(r.out)) {
    pass('an unrecognized flag after the URL is refused instead of ignored');
  } else {
    fail(`--bogus silently accepted: code=${r.code} out=${r.out.trim().slice(0, 160)}`);
  }
}

// 2. --help and -h
for (const flag of ['--help', '-h']) {
  const r = run([flag]);
  if (r.code === 0 && /--max-chars/.test(r.out) && !/error|invalid URL/i.test(r.out)) {
    pass(`${flag} prints the usage block and exits 0`);
  } else {
    fail(`${flag}: code=${r.code} out=${r.out.trim().slice(0, 160)}`);
  }
}

// The unknown flag check must run before --help.
{
  const r = run(['--help', '--bogus']);
  if (r.code !== 0 && /--bogus/.test(r.out)) {
    pass('--help --bogus still reports the unrecognized flag');
  } else {
    fail(`ordering regression: code=${r.code} out=${r.out.trim().slice(0, 160)}`);
  }
}

{
  const r = run(['--max-chars', '--help']);
  if (r.code !== 0 && /--max-chars requires a value/.test(r.out)) {
    pass('--max-chars --help reports the missing operand instead of showing help');
  } else {
    fail(`missing operand: code=${r.code} out=${r.out.trim().slice(0, 160)}`);
  }
}

// 3. Both value forms must reach the extractor, not only pass the flag check.
{
  const eq = parseArgs(['--max-chars=50000', 'https://example.com/job']);
  const sp = parseArgs(['--max-chars', '50000', 'https://example.com/job']);
  if (eq.maxChars === 50000 && sp.maxChars === 50000) {
    pass('--max-chars reaches the extractor in both the equals and space forms');
  } else {
    fail(`--max-chars dropped: equals=${eq.maxChars} space=${sp.maxChars}`);
  }
}

{
  const r = parseArgs(['--mode=listing', '--max=7', '--timeout=999', 'https://example.com/careers']);
  if (r.mode === 'listing' && r.max === 7 && r.timeout === 999 && r.url === 'https://example.com/careers') {
    pass('--mode, --max and --timeout all honour the equals form');
  } else {
    fail(`equals form dropped: ${JSON.stringify(r)}`);
  }
}

// 4. The URL is found on either side of the flags, and a flag's value is not the URL.
{
  const before = parseArgs(['--mode', 'listing', 'https://example.com/careers']);
  const after = parseArgs(['https://example.com/careers', '--mode', 'listing']);
  if (before.url === 'https://example.com/careers' && after.url === 'https://example.com/careers') {
    pass('the URL is still found on either side of the flags');
  } else {
    fail(`url positioning: before=${before.url} after=${after.url}`);
  }
}

// `--max 0` is kept; an invalid value falls back to the default.
{
  const zero = parseArgs(['--max', '0', 'https://example.com/careers']);
  const neg = parseArgs(['--max-chars', '-5', 'https://example.com/job']);
  const junk = parseArgs(['--timeout', 'soon', 'https://example.com/job']);
  if (zero.max === 0 && neg.maxChars === 12000 && junk.timeout === 15000) {
    pass('--max 0 is honoured, and out-of-range or non-numeric values fall back');
  } else {
    fail(`range rules: max=${zero.max} maxChars=${neg.maxChars} timeout=${junk.timeout}`);
  }
}

// validateFlags knows only flag names, so a bad --mode value reaches the bad_mode check.
{
  const r = run(['--mode', 'nonsense', 'https://example.com/job']);
  if (r.code !== 0 && /bad_mode/.test(r.out)) {
    pass('an unknown --mode value still reaches the extractor\'s own bad_mode error');
  } else {
    fail(`bad_mode bypassed: code=${r.code} out=${r.out.trim().slice(0, 160)}`);
  }
}
