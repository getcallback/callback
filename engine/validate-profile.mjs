#!/usr/bin/env node
/**
 * validate-profile.mjs — structural check for config/profile.yml.
 *
 * profile.yml steers scoring targets, output language, spend tier, CV format
 * and location policy, and nothing checked its shape. `doctor.mjs` checks that
 * the file EXISTS; every reader then does `profile?.language?.output` and takes
 * the fallback when the key is missing — which is indistinguishable from the
 * key being misspelled. A profile reading
 *
 *     langauge:
 *       output: ja
 *     spend_teir: premium
 *
 * parses cleanly, validates nowhere, and silently produces English output at
 * the default tier. The user's only signal is noticing the wrong language in
 * finished work.
 *
 * Unknown keys WARN, never FAIL. Callback is meant to work out of the box
 * and an unknown key is not a broken install. It is almost always a typo,
 * and the right response is to name it, not to refuse to run. A known key
 * set to a value its reader ignores is an error: spend_tier and
 * language.output otherwise fall back with no signal.
 * `portals.yml` gets validate-portals.mjs; this is the same for the profile.
 *
 * The known-key set is DERIVED from config/profile.example.yml rather than
 * hardcoded, so a key added to the example is understood here on the same
 * commit. Keys the code reads but the example does not document are listed
 * explicitly below, each naming its reader — a hardcoded list can only ever
 * chase reality, and that list is short and auditable.
 *
 * Usage:
 *   node engine/validate-profile.mjs [--profile <path>] [--json]
 *
 * Exit codes:
 *   0  clean, or warnings only (unknown keys)
 *   1  usage error
 *   2  the profile does not parse, or a known key is set to a value readers ignore
 */

import {
  closeSync,
  constants as fsConstants,
  fstatSync,
  lstatSync,
  openSync,
  readSync,
  statSync,
} from 'fs';
import { join, dirname, relative, sep } from 'path';
import { fileURLToPath } from 'url';
import { hasYamlContent, loadYaml } from './lib/yaml-document.mjs';
import { getCallbackRoot, getProfilePath } from './path-resolver.mjs';
import { isMainModule } from './lib/is-main-module.mjs';
import { flagValue, validateFlags } from './lib/cli-flags.mjs';

const CODE_ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const MAX_YAML_BYTES = 16 * 1024 * 1024;

function lstatOrNull(filePath) {
  try {
    return lstatSync(filePath);
  } catch (err) {
    if (err?.code === 'ENOENT') return null;
    throw err;
  }
}

function statOrNull(filePath) {
  try {
    return statSync(filePath);
  } catch (err) {
    if (err?.code === 'ENOENT' || err?.code === 'ENOTDIR') return null;
    throw err;
  }
}

// `followLink` is for the profile: `main` keeps the user layer linkable to a
// private repo, and doctor.mjs accepts the same linked config/profile.yml, so
// this CLI must read it too. The example profile keeps the no-follow guard.
function readRegularFileUtf8Bounded(filePath, maxBytes, label = 'file', { followLink = false } = {}) {
  const lst = followLink ? statOrNull(filePath) : lstatOrNull(filePath);
  if (!lst) {
    throw new Error(`${label} not found: ${filePath}`);
  }
  if (!followLink && lst.isSymbolicLink()) {
    throw new Error(`Refusing symlink for ${label}: ${filePath}`);
  }
  if (!lst.isFile()) {
    throw new Error(`Refusing non-regular ${label}: ${filePath}`);
  }
  const flags = followLink ? fsConstants.O_RDONLY : fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0);
  let fd;
  try {
    fd = openSync(filePath, flags);
  } catch (err) {
    if (err?.code === 'ELOOP') {
      throw new Error(`Refusing symlink for ${label}: ${filePath}`);
    }
    throw err;
  }
  try {
    const st = fstatSync(fd);
    if (!st.isFile()) {
      throw new Error(`Refusing non-regular ${label}: ${filePath}`);
    }
    if (st.size > maxBytes) {
      throw new Error(`${label} exceeds maximum size of ${maxBytes} bytes: ${filePath}`);
    }
    const chunks = [];
    let total = 0;
    const buf = Buffer.allocUnsafe(64 * 1024);
    while (true) {
      const bytesRead = readSync(fd, buf, 0, buf.length, null);
      if (bytesRead === 0) break;
      total += bytesRead;
      if (total > maxBytes) {
        throw new Error(`${label} exceeds maximum size of ${maxBytes} bytes: ${filePath}`);
      }
      chunks.push(Buffer.from(buf.subarray(0, bytesRead)));
    }
    return Buffer.concat(chunks, total).toString('utf-8');
  } finally {
    closeSync(fd);
  }
}

export const EXAMPLE_PATH = join(CODE_ROOT, 'config', 'profile.example.yml');
export const DEFAULT_PROFILE_PATH = getProfilePath();

/**
 * Top-level keys from the shipped example — the documented schema.
 *
 * Optional sections ship commented out (`# style:`, `# page_format: letter`),
 * so parsing alone misses them, and a profile that set one was told the setting
 * had no effect while theme-style.mjs / engine/lib/page-format.mjs were reading it.
 * Each one is written `# key:` at column 0 with a single space. A key nested in
 * such a block is indented past the `#`, and no prose line in the example opens
 * with a bare lowercase word and a colon, so neither is taken for a top-level
 * key: that would accept `margin:` at the top level, where nothing reads it.
 */
export function knownKeysFromExample(exampleText) {
  const text = String(exampleText ?? '');
  const doc = loadYaml(text) || {};
  if (typeof doc !== 'object' || Array.isArray(doc)) return [];
  const commented = [...text.matchAll(/^# ([a-z][a-z0-9_]*):(?=\s|$)/gm)].map((m) => m[1]);
  return [...new Set([...Object.keys(doc), ...commented])];
}

/**
 * Edit distance, capped — only used to turn "unknown key" into "did you mean".
 * A typo is the case this check exists for, so naming the intended key is most
 * of its value; without it the user is told `langauge` is unknown and still has
 * to spot the transposition themselves.
 */
export function nearestKey(key, candidates, maxDistance = 3) {
  let best = null;
  let bestD = Infinity;
  for (const c of candidates) {
    const d = editDistance(key.toLowerCase(), c.toLowerCase());
    if (d < bestD) { bestD = d; best = c; }
  }
  return bestD <= maxDistance ? best : null;
}

function editDistance(a, b) {
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = tmp;
    }
  }
  return prev[b.length];
}

/**
 * @param {string} profileText - Raw profile.yml.
 * @param {string} exampleText - Raw config/profile.example.yml.
 * @returns {{findings: object[], parsed: object|null}}
 */
const SPEND_TIERS = new Set(['economy', 'standard', 'premium']);

function shownValue(value) {
  return typeof value === 'string' ? JSON.stringify(value) : typeof value;
}

/**
 * Known keys whose readers silently substitute a default. Missing keys stay
 * valid. A present value that those readers will not use is an error.
 *
 * @param {object} parsed
 * @param {object[]} findings
 * @param {string} file
 */
function checkKnownValues(parsed, findings, file) {
  if ('spend_tier' in parsed) {
    const raw = parsed.spend_tier;
    const ok = typeof raw === 'string' && SPEND_TIERS.has(raw.trim().toLowerCase());
    if (!ok) {
      findings.push({
        level: 'error',
        code: 'bad-value',
        key: 'spend_tier',
        message: `${file}: spend_tier is ${shownValue(raw)}. Use economy, standard, or premium. Example: spend_tier: standard`,
      });
    }
  }

  if ('language' in parsed) {
    const language = parsed.language;
    const mapping = language != null && typeof language === 'object' && !Array.isArray(language);
    if (!mapping) {
      findings.push({
        level: 'error',
        code: 'bad-value',
        key: 'language',
        message: `${file}: language must be a mapping. Example: output: en`,
      });
    } else if ('output' in language) {
      const output = language.output;
      const ok = typeof output === 'string'
        && output.trim().length > 0
        && output.trim().length <= 64
        && !/[\r\n\0]/.test(output);
      if (!ok) {
        findings.push({
          level: 'error',
          code: 'bad-value',
          key: 'language.output',
          message: `${file}: language.output must be one line of at most 64 characters. Example: output: en`,
        });
      }
    }
  }

  // `cv:` with nothing under it but comments, as the example ships it, sets nothing.
  if (parsed.cv != null && (typeof parsed.cv !== 'object' || Array.isArray(parsed.cv))) {
    findings.push({
      level: 'error',
      code: 'bad-value',
      key: 'cv',
      message: `${file}: cv must be a mapping. Example: max_pages: 1`,
    });
  }
}

// The CLI passes the real path. Library callers (doctor) get the resolved
// profile relative to the data root, so an overridden profile path is named
// as it is, not as the default. Forward slashes on every platform.
const DEFAULT_PROFILE_LABEL = relative(getCallbackRoot(), DEFAULT_PROFILE_PATH).split(sep).join('/') || DEFAULT_PROFILE_PATH;

export function validateProfile(profileText, exampleText, profileLabel = DEFAULT_PROFILE_LABEL) {
  const findings = [];
  if (!hasYamlContent(profileText)) return { parsed: null, findings };

  let parsed;
  try {
    parsed = loadYaml(String(profileText ?? ''));
  } catch (err) {
    return {
      parsed: null,
      findings: [{
        level: 'error',
        code: 'unparseable',
        message: `config/profile.yml is not valid YAML: ${String(err.message).split('\n')[0]}`,
      }],
    };
  }
  // An empty or comment-only profile is a legitimate starting state, not an
  // error — doctor's existence check is what covers "you have not set this up".
  if (parsed == null) return { parsed: null, findings };
  if (typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {
      parsed: null,
      findings: [{ level: 'error', code: 'not-a-mapping', message: 'config/profile.yml does not contain a YAML mapping.' }],
    };
  }

  const known = new Set(knownKeysFromExample(exampleText));

  for (const key of Object.keys(parsed)) {
    if (known.has(key)) continue;
    const suggestion = nearestKey(key, [...known]);
    findings.push({
      level: 'warn',
      code: 'unknown-key',
      key,
      suggestion,
      message: suggestion
        ? `Unknown top-level key "${key}" — did you mean "${suggestion}"? It is being ignored, so whatever you set under it has no effect.`
        : `Unknown top-level key "${key}". It is being ignored, so whatever you set under it has no effect.`,
    });
  }

  checkKnownValues(parsed, findings, profileLabel);

  return { parsed, findings };
}

if (isMainModule(import.meta.url)) {
  const args = process.argv.slice(2);
  // requireOperand refuses `--profile=` and a swallowed flag, but not an empty
  // string after the flag (a shell variable that expanded to nothing). Read as
  // absent, `--profile ""` validated the default profile instead of the one
  // asked for. Checked before validateFlags, which exits 0 on --help, so
  // `--profile "" --help` fails as `--profile= --help` does.
  if (flagValue(args, '--profile')?.trim() === '') {
    console.error('Error: --profile requires a value');
    process.exit(1);
  }
  const KNOWN_FLAGS = ['--profile', '--json', '--help', '-h'];
  const USAGE = 'Usage: node engine/validate-profile.mjs [--profile <path>] [--json]';
  const isFlagToken = (a) => a.startsWith('--') || KNOWN_FLAGS.includes(a.split('=')[0]);
  const unexpectedPositionals = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--profile') {
      if (args[i + 1] !== undefined && !isFlagToken(args[i + 1])) i += 1;
      continue;
    }
    if (!args[i].startsWith('-')) unexpectedPositionals.push(args[i]);
  }
  if (unexpectedPositionals.length > 0) {
    console.error(`Error: unexpected argument(s): ${unexpectedPositionals.join(', ')}. ${USAGE}`);
    process.exit(1);
  }
  // Before anything else: an unknown flag (`--jsno`) used
  // to be ignored, and `--profile=path` fell through to the default profile
  // because indexOf() cannot see the `=` spelling. requireOperand: `--profile`
  // with nothing after it is a usage error, not a quiet fallback.
  validateFlags(
    args,
    KNOWN_FLAGS,
    USAGE,
    { valueFlags: ['--profile'], requireOperand: true },
  );
  if (args.includes('--help') || args.includes('-h')) {
    console.log(`Usage: node engine/validate-profile.mjs [--profile <path>] [--json]

Unknown keys are warnings and the command exits 0.
A known key set to a value readers ignore exits 2.

Examples:
  node engine/validate-profile.mjs --json
  node engine/validate-profile.mjs --profile config/profile.yml`);
    process.exit(0);
  }
  const explicitProfile = flagValue(args, '--profile');
  if (explicitProfile?.includes('\0')) {
    console.error('Error: --profile path contains a NUL byte.');
    process.exit(1);
  }
  const profilePath = explicitProfile || DEFAULT_PROFILE_PATH;
  const profileStat = statOrNull(profilePath);
  if (!profileStat) {
    // A path the user typed that is not there is a usage error (exit 1, as the
    // header says); "nothing to validate" at exit 0 would read as a clean bill
    // of health for a typo. Only the default path may be absent: that is a
    // fresh install.
    if (explicitProfile) {
      console.error(`validate-profile: no profile at ${profilePath}`);
      process.exit(1);
    }
    console.log(`No profile at ${profilePath} — nothing to validate.`);
    process.exit(0);
  }
  if (!profileStat.isFile()) {
    console.error(`validate-profile: refusing unsafe profile target (non-regular file): ${profilePath}`);
    process.exit(1);
  }
  let example = '';
  let profileText;
  try {
    example = lstatOrNull(EXAMPLE_PATH)
      ? readRegularFileUtf8Bounded(EXAMPLE_PATH, MAX_YAML_BYTES, 'example profile file')
      : '';
    profileText = readRegularFileUtf8Bounded(profilePath, MAX_YAML_BYTES, 'profile file', { followLink: true });
  } catch (err) {
    console.error(`validate-profile: ${err.message}`);
    process.exit(1);
  }
  const { findings } = validateProfile(profileText, example, profilePath);
  if (args.includes('--json')) {
    console.log(JSON.stringify({ profile: profilePath, findings }, null, 2));
  } else if (findings.length === 0) {
    console.log(`✓ ${profilePath}: no structural problems.`);
  } else {
    for (const f of findings) console.log(`  ${f.level === 'error' ? '✗' : '⚠'} ${f.message}`);
  }
  process.exit(findings.some((f) => f.level === 'error') ? 2 : 0);
}
