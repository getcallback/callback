// Every validateFlags() call with `valueFlags` must pass `requireOperand: true`, or be listed in
// OWN_GUARD with its own validator. Else a flag with no value is read as the next flag or a default.
// Where the call sits is not checked: a module that is imported must validate inside its main guard.
//
// The source text is read, not parsed, so changing the signature or the option names of validateFlags
// changes this test too. Not seen: shorthand `{ valueFlags }`, a quoted or computed key, a wrapper
// function, files not yet in git, and a second unguarded call in an OWN_GUARD file.
// If `requireOperand` ever defaults to true, delete or turn this test around.
import { pass, fail, ROOT } from './helpers.mjs';
import { readFileSync } from 'fs';
import { execFileSync } from 'child_process';
import { join, relative, basename } from 'path';

console.log('\nvalidateFlags — every value-taking caller handles a missing operand, somewhere');

// Each entry names the validator it runs instead. An unused entry fails, and MAX_OWN_GUARD makes
// adding one a second, visible edit.
const OWN_GUARD = new Map([
  ['engine/scan.mjs',
    'requireValue(): --company with no name exits before it can scan every company.'],
  ['engine/scan-ats-full.mjs',
    'valueOf() only accepts a next token that is not `--`-prefixed, and parseSinceDays()/the seed-source check reject the malformed rest.'],
]);

// Raise only when the new entry's own validator is better than the shared one.
const MAX_OWN_GUARD = 6;

// The sweep must never pass by finding nothing.
const MIN_CALL_SITES = 12;

/** @returns {string[]} absolute paths of tracked, non-test `.mjs` source. */
function sourceFiles() {
  // -z: a path with a newline or quote cannot split a record.
  const out = execFileSync('git', ['-C', ROOT, 'ls-files', '-z'], {
    encoding: 'utf-8',
    maxBuffer: 64 * 1024 * 1024,
  });
  return out
    .split('\0')
    .filter((p) => p && p.endsWith('.mjs'))
    // cli-flags.mjs defines validateFlags, and the tests call it unguarded on purpose.
    .filter((p) => p !== 'engine/lib/cli-flags.mjs')
    .filter((p) => !p.startsWith('tests/') && !basename(p).endsWith('.test.mjs') && p !== 'tests/test-all.mjs')
    .map((p) => join(ROOT, p));
}

/**
//  * Index of the closing quote of the string that starts at `start`.
//  * A nested backtick inside `${…}` ends it early, which fails loudly.
//  *
//  * @returns {number} closing-quote index, or -1 when unterminated.
//  */
function endOfString(text, start) {
  const quote = text[start];
  for (let i = start + 1; i < text.length; i++) {
    const c = text[i];
    if (c === '\\') { i++; continue; }
    if (c === quote) return i;
    if (quote !== '`' && c === '\n') return -1;
  }
  return -1;
}

/**
//  * Top-level arguments of the call whose opening paren is at `openIdx`.
//  * Strings are skipped and comments dropped, so neither can change the reading.
//  *
//  * @returns {string[]|null} one string per argument, or null when unterminated.
//  */
function callArgs(text, openIdx) {
  const args = [];
  let buf = '';
  let depth = 0;
  for (let i = openIdx; i < text.length; i++) {
    const c = text[i];
    if (c === '/' && text[i + 1] === '/') {
      const nl = text.indexOf('\n', i);
      if (nl === -1) return null;
      i = nl;
      buf += '\n';
      continue;
    }
    if (c === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      if (end === -1) return null;
      i = end + 1;
      buf += ' ';
      continue;
    }
    if (c === '"' || c === "'" || c === '`') {
      const end = endOfString(text, i);
      if (end === -1) return null;
      buf += text.slice(i, end + 1);
      i = end;
      continue;
    }
    if (c === '(' || c === '[' || c === '{') {
      depth++;
      if (depth > 1) buf += c;
      continue;
    }
    if (c === ')' || c === ']' || c === '}') {
      depth--;
      if (depth === 0) { args.push(buf); return args; }
      buf += c;
      continue;
    }
    if (c === ',' && depth === 1) { args.push(buf); buf = ''; continue; }
    buf += c;
  }
  return null;
}

/**
//  * Whether the match at `idx` sits inside a comment.
//  * It reads one line only: tracking the whole file would trip on regex literals and hide real calls.
//  */
function inComment(text, idx) {
  const lineStart = text.lastIndexOf('\n', idx) + 1;
  if (text.slice(lineStart, idx).includes('//')) return true;
  const open = text.lastIndexOf('/*', idx);
  return open !== -1 && open > text.lastIndexOf('*/', idx);
}

/**
//  * Classify every validateFlags() call in a source text.
//  *
//  * @returns {{index:number, kind:'none'|'guarded'|'noSharedGuard'|'opaque'|'unterminated'}[]}
//  *   `noSharedGuard` is not yet a fault: OWN_GUARD may list the file. `opaque`: options in a variable.
//  */
function scanCalls(text) {
  const calls = [];
  const re = /\bvalidateFlags\s*\(/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    const idx = m.index;
    if (inComment(text, idx)) continue;
    // A declaration is not a call.
    if (/\bfunction\s+$/.test(text.slice(Math.max(0, idx - 24), idx))) continue;
    const args = callArgs(text, idx + m[0].length - 1);
    if (args === null) { calls.push({ index: idx, kind: 'unterminated' }); continue; }
    const opts = args[3];
    if (opts === undefined) { calls.push({ index: idx, kind: 'none' }); continue; }
    // Options in a variable cannot be read, which must not count as "no valueFlags".
    if (!/^\s*\{/.test(opts)) { calls.push({ index: idx, kind: 'opaque' }); continue; }
    if (!/\bvalueFlags\s*:/.test(opts)) { calls.push({ index: idx, kind: 'none' }); continue; }
    const guarded = /\brequireOperand\s*:\s*true\b/.test(opts);
    calls.push({ index: idx, kind: guarded ? 'guarded' : 'noSharedGuard' });
  }
  return calls;
}

const lineOf = (text, idx) => text.slice(0, idx).split('\n').length;

const scanned = sourceFiles();
const offenders = [];      // valueFlags, no shared guard, and no OWN_GUARD entry
const broken = [];         // opaque or unterminated — the sweep cannot judge
const unreadable = [];
const exemptSeen = new Set();
let valueFlagCallSites = 0;

for (const file of scanned) {
  const rel = relative(ROOT, file).replace(/\\/g, '/');
  let text;
  try {
    text = readFileSync(file, 'utf-8');
  } catch (err) {
    unreadable.push(`${rel} (${err.code || err.message})`);
    continue;
  }
  if (!text.includes('validateFlags')) continue;
  for (const { index, kind } of scanCalls(text)) {
    const at = `${rel}:${lineOf(text, index)}`;
    if (kind === 'none') continue;
    if (kind === 'opaque') {
      broken.push(`${at} (options passed as a variable — inline the object so valueFlags is visible)`);
      continue;
    }
    if (kind === 'unterminated') {
      broken.push(`${at} (call could not be parsed — the sweep cannot confirm it is guarded)`);
      continue;
    }
    valueFlagCallSites++;
    if (kind === 'guarded') continue;
    if (OWN_GUARD.has(rel)) { exemptSeen.add(rel); continue; }
    offenders.push(at);
  }
}

if (scanned.length < 50) {
  fail(`git ls-files produced ${scanned.length} source files — the validateFlags sweep scanned almost nothing`);
} else if (unreadable.length > 0) {
  fail(`could not read ${unreadable.length} tracked source file(s), so the sweep is incomplete: ${unreadable.join(', ')}`);
} else if (broken.length > 0) {
  fail(`validateFlags call(s) the sweep cannot judge: ${broken.join(', ')}`);
} else if (offenders.length > 0) {
  fail(
    `validateFlags caller(s) declaring valueFlags without requireOperand, and not documented as running their own `
    + `validator: ${offenders.join(', ')} — pass \`requireOperand: true\` (engine/lib/cli-flags.mjs) if nothing else `
    + 'checks the operand there. If something does, add the file to OWN_GUARD in '
    + 'tests/validate-flags-value-operand.test.mjs naming that validator, and raise MAX_OWN_GUARD in the same diff',
  );
} else {
  pass(`every value-taking validateFlags caller in ${scanned.length} tracked source files handles a missing operand — shared guard or documented own validator`);
}

if (valueFlagCallSites >= MIN_CALL_SITES) {
  pass(`the sweep matched ${valueFlagCallSites} valueFlags call sites (floor ${MIN_CALL_SITES})`);
} else {
  fail(`only ${valueFlagCallSites} valueFlags call sites matched, below the floor of ${MIN_CALL_SITES} — the scanner is under-reading the tree, not the tree that shrank`);
}

if (OWN_GUARD.size <= MAX_OWN_GUARD) {
  pass(`the exemption list holds ${OWN_GUARD.size} caller(s), within the ratchet of ${MAX_OWN_GUARD}`);
} else {
  fail(`OWN_GUARD has grown to ${OWN_GUARD.size}, above the ratchet of ${MAX_OWN_GUARD} — an exemption was added without raising MAX_OWN_GUARD. If the new entry genuinely runs a richer validator, raise the cap in the same diff so the exemption is reviewed; otherwise pass requireOperand: true instead`);
}

// An entry that no longer reaches noSharedGuard is stale, or the scanner is broken.
const stale = [...OWN_GUARD.keys()].filter((rel) => !exemptSeen.has(rel));
if (stale.length === 0) {
  pass(`all ${OWN_GUARD.size} documented own-validator callers still declare valueFlags without requireOperand`);
} else {
  fail(`stale OWN_GUARD entr${stale.length === 1 ? 'y' : 'ies'} in tests/validate-flags-value-operand.test.mjs: ${stale.join(', ')} — the file is gone, no longer declares valueFlags, or now passes requireOperand itself; drop the line and lower MAX_OWN_GUARD to match`);
}

// The classifier itself, on shapes that exist or may come.
const FIXTURES = [
  ['validateFlags(args, K, U);', 'none'],
  ['validateFlags(args, K, U, { valueFlags: V });', 'noSharedGuard'],
  ['validateFlags(args, K, U, { valueFlags: V, requireOperand: true });', 'guarded'],
  ['validateFlags(args, K, U, {\n  valueFlags: V,\n  requireOperand: true,\n});', 'guarded'],
  ['validateFlags(args, K, U, { requireOperand: true, valueFlags: V });', 'guarded'],
  ['validateFlags(args, K, U, { requireOperand: true });', 'none'],
  ['validateFlags(args, K, U, { valueFlags: V, requireOperand: false });', 'noSharedGuard'],
  // A comment cannot supply the guard
  ['validateFlags(args, K, U, { valueFlags: V /* requireOperand: true */ });', 'noSharedGuard'],
  ['validateFlags(args, K, U, { valueFlags: V, // requireOperand: true\n});', 'noSharedGuard'],
  // nor hide one.
  ['validateFlags(args, K, U, /* opts */ { valueFlags: V, requireOperand: true });', 'guarded'],
  ["validateFlags(args, ['--a(x', '--b'], U, { valueFlags: ['--a(x'] });", 'noSharedGuard'],
  ['validateFlags(args, K, `Usage: (see --help), or don\'t`, { valueFlags: V });', 'noSharedGuard'],
  ['validateFlags(args, K, U, OPTS);', 'opaque'],
  ['validateFlags(args, K, U, { valueFlags: V }', 'unterminated'],
];
const misread = FIXTURES
  .map(([src, want]) => [src, want, scanCalls(src)[0]?.kind ?? 'nothing-matched'])
  .filter(([, want, got]) => want !== got);
if (misread.length === 0) {
  pass(`the classifier reads all ${FIXTURES.length} call shapes correctly, comments and bracketed literals included`);
} else {
  fail(`classifier broken — it would report a clean tree regardless: ${misread.map(([src, want, got]) => `${JSON.stringify(src)} => ${got}, want ${want}`).join('; ')}`);
}

// Where the call sits must not matter. These use the unguarded shape, which a scanner that reads
// position would silently miss.
const PLACEMENTS = [
  ['top level', 'validateFlags(args, K, U, { valueFlags: V });'],
  ['isMain guard', 'if (isMain) {\n  const args = process.argv.slice(2);\n  validateFlags(args, K, U, { valueFlags: V });\n}'],
  // The older process.argv[1] check is banned by main-guard-convention.test.mjs, even inside a string.
  ['inline main-module guard', 'if (isMainModule(import.meta.url)) {\n  validateFlags(args, K, U, { valueFlags: V });\n}'],
  ['inside a function', 'function parseCliArgs(args) {\n  validateFlags(args, K, U, { valueFlags: V });\n}'],
  ['inside async main', 'async function main() {\n  const args = process.argv.slice(2);\n  validateFlags(args, K, U, { valueFlags: V });\n}'],
];
const misplaced = PLACEMENTS.filter(([, src]) => scanCalls(src)[0]?.kind !== 'noSharedGuard');
if (misplaced.length === 0) {
  pass(`the same call reads the same way in all ${PLACEMENTS.length} placements — the rule is about arguments, not position`);
} else {
  fail(`the sweep became placement-sensitive (${misplaced.map(([name]) => name).join(', ')}) — it would now fail correct code that validates inside an isMain guard`);
}

// A mention in a comment is not a call.
const PROSE = [
  '// Handled via engine/lib/cli-flags.mjs\'s validateFlags(), which also rejects unknown flags.',
  '/*\n * validateFlags(args, K, U, { valueFlags: V }) is the shape to copy.\n */',
  '/**\n * The unrecognized-flag check inside\n * validateFlags(args, KNOWN_FLAGS, USAGE, { valueFlags: VALUE_FLAGS })\n * runs before --help.\n */',
];
if (PROSE.every((src) => scanCalls(src).length === 0)) {
  pass('a validateFlags() mention inside a comment is not treated as a call site');
} else {
  fail('the sweep reads commented-out or quoted validateFlags() text as a real call site — it would fail on prose');
}
