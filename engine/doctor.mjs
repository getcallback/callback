#!/usr/bin/env node

/**
 * doctor.mjs — Setup validation for Callback
 * Checks all prerequisites and prints a pass/fail checklist.
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'fs';
import { execFileSync } from 'child_process';
import { join, dirname, isAbsolute, relative, resolve, sep } from 'path';
import { fileURLToPath } from 'url';
import { findTitleFilterConflicts } from './lib/title-filter-conflicts.mjs';
import { sectionState, scanHeadings, SECTIONS } from './lib/personalization.mjs';
import { canonicalizeTrackerPath, getCallbackRoot, getProfilePath, hasProfileOverride, resolvePipelinePath, resolveTrackerPath } from './path-resolver.mjs';
import { validateFlags, flagValue } from './lib/cli-flags.mjs';
import { nodeFloor } from './lib/node-floor.mjs';
import { classifyChromiumLaunchError } from './lib/chromium-launch-error.mjs';
import { isNixOS, playwrightInstallFix } from './lib/playwright-install-hint.mjs';
import { findExperienceSections, parseCompanyHeading, EXPERIENCE_HEADING_NAMES } from './lib/cv-markdown.mjs';
import { LINKEDIN_DOCTOR_LABEL } from './lib/linkedin-import.mjs';

const CODE_ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const argv = process.argv.slice(2);
const explicitTarget = flagValue(argv, '--target') || null;
const codeRoot = explicitTarget ? resolve(explicitTarget) : CODE_ROOT;

// Modules that import an npm package (directly or through their own imports)
// load here, after the fact, instead of as static imports. A static import of
// a missing package fails while Node links the module graph, before a single
// line of this file runs, so a copy with no node_modules (a ZIP download, a
// copy made without `npm install`) died with a raw ERR_MODULE_NOT_FOUND stack
// from the very check that exists to report missing dependencies. Loading them
// dynamically lets that failure be caught and reported with the fix.
let loadYaml, dotenv, validateProfile, EXAMPLE_PATH;
let auditUserTemplates, browserLaunchOptions, resolveBrowserExecutable, snapshotBrowserProcessEnv, checkRemotePageBrowser;
try {
  [
    { loadYaml },
    { default: dotenv },
    { validateProfile, EXAMPLE_PATH },
    { auditUserTemplates },
    { browserLaunchOptions, resolveBrowserExecutable, snapshotBrowserProcessEnv },
    { checkRemotePageBrowser },
  ] = await Promise.all([
    import('./lib/yaml-document.mjs'),
    import('dotenv'),
    import('./validate-profile.mjs'),
    import('./cv-templates.mjs'),
    import('./lib/browser-launch.mjs'),
    import('./lib/remote-page-browser-check.mjs'),
  ]);
} catch (err) {
  let missing = [];
  try { missing = findMissingDependencies(CODE_ROOT); } catch { /* no readable package.json: the error still names the package */ }
  const name = /Cannot find package '((?:@[^/'\\:]+\/)?[^/'\\:]+)'/.exec(err?.message)?.[1];
  if (name && !missing.includes(name)) missing.unshift(name);
  if (err?.code !== 'ERR_MODULE_NOT_FOUND' || missing.length === 0) throw err;
  console.error(`Callback dependencies are not installed in ${CODE_ROOT} (missing: ${missing.join(', ')}), so doctor cannot run its checks.\nFix: run \`npm install\` in ${CODE_ROOT}, then run doctor again.`);
  process.exit(1);
}

// --help ran the full diagnostic and printed the report at exit 0, so
// a mistyped flag was indistinguishable from a clean run — and --targe
// silently diagnosed THIS checkout instead of the one asked for. Handled via
// engine/lib/cli-flags.mjs's validateFlags(), which rejects unrecognized
// flags before --help so `--help --bogus` still errors.
const KNOWN_FLAGS = ['--target', '--json', '--strict', '--check-data', '--help', '-h'];

// It takes a value, as the next argv token or as `--flag=value`. validateFlags
// accepts either form, so it is read with flagValue(): an indexOf() lookup
// cannot see `--target=<path>` and would diagnose this checkout instead.
const VALUE_FLAGS = ['--target'];

const USAGE = `Usage:
  node engine/doctor.mjs                    # run the setup diagnostic
  node engine/doctor.mjs --json             # what setup still needs, machine-readable, read-only
  node engine/doctor.mjs --strict           # also probe portals.yml entries (network)
  node engine/doctor.mjs --target <path>    # diagnose another Callback checkout
  node engine/doctor.mjs --check-data       # read-only integrity check of tracker, report links and JD captures
  node engine/doctor.mjs --check-data --json # same, machine-readable
  node engine/doctor.mjs --help             # show this message`;

// requireOperand: without it, `--target --json` reads --json as the target
// path (flagValue() below takes the next token as-is), and the
// doctor silently diagnoses a directory literally named "--json" at exit 0 — this is the onboarding entrypoint, so that is a user told to
// create files that already exist. Nothing more specific to say than the
// shared message.
validateFlags(argv, KNOWN_FLAGS, USAGE, { valueFlags: VALUE_FLAGS, requireOperand: true });

const projectRoot = explicitTarget ? resolve(explicitTarget) : getCallbackRoot();
// --target diagnoses a whole other checkout, so that checkout's profile is the
// one that counts; otherwise CALLBACK_PROFILE applies as it does everywhere.
// With no override the path is the root the doctor started from: the human run
// loads the root's whole .env later, and a CALLBACK_ROOT in it must not move
// this one check to another root.
const profilePathFor = (root) => (explicitTarget || !hasProfileOverride() ? getProfilePath(root) : getProfilePath());
// Only scan.mjs loads a .env; the other readers of the profile see the process
// environment alone. Doctor reports what they see,
// so an override set only in the root's .env is looked up for the advice below
// but never counted as a found profile.
const profileFromEnvFile = (root) => {
  try {
    const value = dotenv.parse(readFileSync(join(root, '.env'))).CALLBACK_PROFILE;
    return value?.trim() ? value.trim() : null;
  } catch {
    return null; // no .env, or unreadable
  }
};
// node_modules and .git belong to the CODE checkout, not the resolved data
// root — under a split checkout (CALLBACK_ROOT/CALLBACK_DATA_DIR or the
// .callback-data marker) those are two different directories, and neither
// ever holds the other's artifacts. --target is
// the one case that means "diagnose this whole other checkout" — code layer
// included — so it keeps pointing both roots at the same place, matching how
// tests/doctor-tracked-bak-files.test.mjs already exercises it.
const JSON_OUT = argv.includes('--json');
// --strict adds a live reachability probe of every portals.yml entry (network).
// Opt-in so the default `npm run doctor` stays fast and fully offline.
const STRICT = argv.includes('--strict');
// --check-data is the read-only integrity pass over the resolved data root: the
// tracker parses, every Report link resolves, and every report carries (or has
// a jds/ capture for) its archived JD. fix-report-links.mjs --dry-run and
// check-jd-archive.mjs answer parts of it; this composes them, writes
// nothing, and exits non-zero on a hard problem.
const CHECK_DATA = argv.includes('--check-data');

// ANSI colors (only on TTY)
const isTTY = process.stdout.isTTY;
const green = (s) => isTTY ? `\x1b[32m${s}\x1b[0m` : s;
const red = (s) => isTTY ? `\x1b[31m${s}\x1b[0m` : s;
const yellow = (s) => isTTY ? `\x1b[33m${s}\x1b[0m` : s;
const dim = (s) => isTTY ? `\x1b[2m${s}\x1b[0m` : s;

function checkNodeVersion() {
  return nodeFloor(process.versions.node);
}

// A warning, never a failure: paying with a key is a fair choice, but nobody
// should use one without knowing it while they already pay for a plan.
function checkBillingSource() {
  const key = process.env.ANTHROPIC_API_KEY;
  const authToken = process.env.ANTHROPIC_AUTH_TOKEN;
  // Enabled means SET TO A TRUTHY VALUE, not merely present. These switches are
  // documented as `=1`, so `CLAUDE_CODE_USE_BEDROCK=0` is how someone turns one
  // off — and mere presence would then report "requests bill to your cloud
  // account" at exactly the user who just said they do not. A billing check that
  // misreads an explicit opt-out causes the confusion it exists to remove.
  // Matches the repo's own env-flag convention (=== '1' in merge-tracker.mjs),
  // while also accepting `true` since these are
  // third-party switches users copy from assorted docs.
  const cloud = ['CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_VERTEX', 'CLAUDE_CODE_USE_FOUNDRY']
    .filter((v) => /^(1|true|yes|on)$/i.test(String(process.env[v] ?? '').trim()));

  if (cloud.length) {
    return {
      warn: true,
      label: `${cloud[0]} is set, so requests bill to your cloud account, not to a Claude subscription.`,
      fix: [
        'Intentional? Nothing to do.',
        `Not intentional: unset ${cloud[0]} and restart your terminal.`,
      ],
    };
  }

  const which = key ? 'ANTHROPIC_API_KEY' : (authToken ? 'ANTHROPIC_AUTH_TOKEN' : null);
  if (!which) {
    return { pass: true, label: 'Billing source: no API key in the environment (a Claude subscription will be used if you are logged in)' };
  }

  return {
    warn: true,
    label: `${which} is set, so it takes precedence over any Claude subscription: this session bills per token even if you pay for Pro or Max.`,
    fix: [
      'Intentional (you meant to use API credits)? Nothing to do.',
      `Not intentional: remove the export of ${which} from ~/.zshrc, ~/.bashrc, ~/.profile or a project .env, restart your terminal, and run /login.`,
    ],
  };
}

// Whether each package.json dependency resolves from the code checkout the way
// Node will at run time — not whether a node_modules directory exists. That
// was wrong both ways: a git worktree with no node_modules of its own resolves
// through the main checkout's (Node walks up parent directories), and a
// node_modules installed before a dependency was added (undici) still
// exists while the import fails. Every script loads its dependencies with ESM
// `import`, whose bare-specifier lookup is node_modules in the code root and
// each ancestor directory — and nothing else: unlike require(), it ignores
// NODE_PATH and the global folders, so a package found only there would pass
// here and still fail to import. A package counts as installed when one of
// those node_modules holds it. Checking for its package.json, rather than
// resolving the package, never consults an `exports` map that refuses the
// lookup and never loads the package — doctor runs on every session's first
// message.
function findMissingDependencies(root) {
  const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf-8'));
  const lookupDirs = [];
  for (let dir = resolve(root); ; dir = dirname(dir)) {
    lookupDirs.push(join(dir, 'node_modules'));
    if (dirname(dir) === dir) break;
  }
  return Object.keys(manifest.dependencies || {}).filter((name) =>
    !lookupDirs.some((dir) => existsSync(join(dir, name, 'package.json'))));
}

function checkDependencies() {
  let missing;
  try {
    missing = findMissingDependencies(codeRoot);
  } catch (err) {
    return {
      pass: false,
      label: `Dependencies could not be checked: package.json unreadable (${err.message})`,
      fix: 'Run doctor from a Callback checkout, or pass --target <checkout>',
    };
  }
  if (missing.length === 0) {
    return { pass: true, label: 'Dependencies installed' };
  }
  return {
    pass: false,
    label: `Dependencies missing: ${missing.join(', ')}`,
    fix: 'Run: npm install',
  };
}

// Missing web/ dependencies are a warning: the app needs them, the scripts do not.
function checkWebDependencies() {
  const webDir = join(codeRoot, 'web');
  if (!existsSync(join(webDir, 'package.json'))) return null;
  let missing;
  try {
    missing = findMissingDependencies(webDir);
  } catch (err) {
    return { warn: true, label: `Web UI dependencies could not be checked: web/package.json unreadable (${err.message})` };
  }
  if (missing.length === 0) return { pass: true, label: 'Web UI dependencies installed' };
  return {
    warn: true,
    label: `Web UI dependencies are not installed (${missing.length} missing, including ${missing[0]}), so the app cannot start`,
    fix: 'Run: npm --prefix web ci',
  };
}

// A .bak file is a copy of one of the user's own files, so a tracked one is
// personal data in git. A single `git ls-files` call, so it costs nothing on
// the common case of zero matches.
function checkTrackedBakFiles(root) {
  let raw;
  try {
    raw = execFileSync('git', ['ls-files', '-z', '--', '*.bak*'], {
      cwd: root,
      encoding: 'utf-8',
      timeout: 5000,
      // The non-checkout classification below reads Git's diagnostic. Keep
      // this subprocess deterministic without changing the user's locale.
      env: { ...process.env, LC_ALL: 'C', LANGUAGE: 'C' },
      // stderr PIPED, not inherited. execFileSync's default hands the child our
      // own stderr, so outside a checkout git printed
      //   fatal: not a git repository (or any of the parent directories): .git
      // before this catch ever ran — ahead of the JSON on `doctor --json`. The
      // catch below already handles that case; git's own message added nothing
      // but the appearance of something being broken.
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (err) {
    // Piping means the reason is ours to read rather than the terminal's. Not
    // being a checkout is the expected case and stays a clean skip; anything
    // else — git missing, a permissions problem, a timeout — is reported, since
    // silently skipping those would claim a check ran that did not.
    const stderr = String(err?.stderr ?? '');
    if (/not a git repository/i.test(stderr) || err?.code === 'ENOENT') {
      return { pass: true, label: 'Tracked .bak files: skipped (not a git checkout)' };
    }
    const detail = stderr.trim().split('\n')[0] || err?.message || 'unknown error';
    return { warn: true, label: `Tracked .bak files: check could not run (${detail})` };
  }
  const paths = raw.split('\0').filter(Boolean);
  if (paths.length === 0) {
    return { pass: true, label: 'No tracked .bak backup files' };
  }
  const preview = paths.slice(0, 8);
  const rest = paths.length - preview.length;
  return {
    warn: true,
    label: `${paths.length} tracked .bak backup file${paths.length === 1 ? '' : 's'} found — they are copies of your own files and do not belong in git`,
    fix: [
      ...preview,
      ...(rest > 0 ? [`...and ${rest} more`] : []),
      "git ls-files '*.bak*'            # find them",
      'git rm --cached <each path>      # untrack, leaving the file on disk',
      'git commit -m "chore: untrack .bak backups"',
    ],
  };
}

// --target accepts any path, so what is printed has to be literal when pasted:
// single quotes are, and a quote is closed, escaped and reopened.
const quoteSh = (v) => `'${v.replace(/'/g, `'\\''`)}'`;

// Missing shared libraries are a host problem, not a download problem: the
// browser is there and `npx playwright install` skips it. Playwright's own
// remedy is install-deps, which installs system packages and so needs root.
// It only knows apt, so on any other Linux it would fail with
// "apt-get: command not found"; there the distro's own package manager is the
// fix.
function isDebianLike() {
  try {
    const osRelease = readFileSync('/etc/os-release', 'utf-8');
    return /^(?:ID|ID_LIKE)=.*\b(?:debian|ubuntu)\b/m.test(osRelease);
  } catch {
    return false;
  }
}

function playwrightDepsFix() {
  if (isNixOS()) return playwrightInstallFix();
  if (process.platform === 'linux' && !isDebianLike()) {
    return 'Install the packages that provide these libraries with your distribution\'s package manager. `npx playwright install-deps` uses apt-get, so it only works on Debian and Ubuntu.';
  }
  const sudo = process.getuid?.() ? 'sudo ' : '';
  return `Run: ${sudo}npx playwright install-deps chromium`;
}

// Set by the suites that spawn doctor many times to test other checks: each
// browser launch costs seconds, and two per run add up to timeouts under load.
const SKIP_BROWSER_ENV = 'CALLBACK_DOCTOR_SKIP_BROWSER';
const skipBrowserLaunch = () => Boolean(process.env[SKIP_BROWSER_ENV]);

async function checkPlaywright(browserProcessEnv) {
  if (skipBrowserLaunch()) return { pass: true, label: `Playwright chromium: skipped (${SKIP_BROWSER_ENV} is set)` };
  let chromium;
  try {
    ({ chromium } = await import('playwright'));
  } catch (err) {
    // The package itself is missing or broken, so there is no browser to
    // install yet: `npx playwright install` would fetch a CLI whose version
    // need not match the one package.json pins.
    const notFound = err?.code === 'ERR_MODULE_NOT_FOUND';
    return {
      pass: false,
      label: notFound
        ? 'Playwright chromium could not be checked: the playwright package is not installed'
        : `Playwright chromium could not be checked: the playwright package failed to load (${String(err?.message ?? err).split('\n')[0]})`,
      fix: 'Run: npm install',
    };
  }
  // Validate by launching — chromium.executablePath() points at Chrome for Testing
  // (full binary) but chromium.launch() may use the headless-shell binary, which
  // lives at a different path and requires a separate install. Launching directly
  // tests the exact binary the runtime uses and catches stub-installs (directory
  // present but no binary — just ABOUT + LICENSE files).
  let browser;
  // The browser PDF rendering launches: the configured one or the bundled
  // Chromium. checkRemotePageBrowser covers the launch third-party pages get,
  // which can succeed on the system Chrome with this one missing.
  const override = resolveBrowserExecutable({ projectRoot, processEnv: browserProcessEnv });
  try {
    browser = await chromium.launch(browserLaunchOptions(
      { headless: true },
      { projectRoot, processEnv: browserProcessEnv, localContentOnly: true },
    ));
    return {
      pass: true,
      label: override
        ? `Playwright chromium installed (using the ${override.source === 'env' ? 'configured' : 'auto-detected'} browser at ${override.path})`
        : 'Playwright chromium installed',
    };
  } catch (err) {
    // Only a missing binary is fixed by installing it. Everything else means
    // the binary is present and failed to start, so the advice follows the
    // error Playwright reported instead of repeating a no-op install.
    const cause = classifyChromiumLaunchError(err);
    // Either cause can be sidestepped by pointing Callback at a
    // Chromium-family browser the machine already has.
    const overrideHint = override
      ? ` The browser it tried is the one configured for Callback (${override.path}); clear that setting to fall back to the bundled Chromium.`
      : ' Or, to use a browser this machine already has instead of the bundled'
        + ' Chromium (e.g. on an OS too old for it), set'
        + ' PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/path/to/browser, or'
        + ' CALLBACK_BROWSER_AUTODETECT=true to detect an installed'
        + ' Brave/Chrome/Edge, in your shell or the data-root .env.';
    if (cause.kind === 'missing-executable') {
      return {
        pass: false,
        label: 'Playwright chromium not installed',
        fix: playwrightInstallFix() + overrideHint,
      };
    }
    if (cause.kind === 'missing-libraries') {
      const which = cause.libraries.length ? ` (${cause.libraries.join(', ')})` : '';
      return {
        pass: false,
        label: `Playwright chromium is installed but cannot start: the system libraries it needs are missing${which}`,
        fix: playwrightDepsFix(),
      };
    }
    return {
      pass: false,
      label: `Playwright chromium is installed but failed to launch: ${cause.detail}`,
      fix: 'Reinstalling will not fix this, because the browser is already installed. If doctor runs inside a sandbox or container, check that it allows a browser process to start.' + overrideHint,
    };
  } finally {
    try { await browser?.close(); } catch { /* ignore */ }
  }
}

// Single source of truth for the four user-layer prerequisites (the list
// AGENTS.md "First Run" documents). BOTH the human checklist (`checkPrereq`)
// and the machine-readable cold-start state (`onboardingState`) derive from
// THIS array, so they cannot drift. Paths use "/" and are split for join().
const USER_LAYER_PREREQS = [
  {
    path: 'cv.md',
    blocksExit: true,
    fix: [
      'Create cv.md in the project root with your CV in markdown',
      'See templates/cv-example.md for the format',
    ],
  },
  {
    path: 'config/profile.yml',
    blocksExit: true,
    emptyImpact: 'evaluations and scans have none of your targeting',
    fix: [
      'Run: node engine/onboard-write.mjs --answers <answers.json> [--target <data-root>]',
      'Run: cp config/profile.example.yml config/profile.yml',
      'Then edit it with your details',
    ],
  },
  {
    path: 'modes/_profile.md',
    fix: [
      'Run: cp modes/_profile.template.md modes/_profile.md',
      'Then customize your archetypes / targeting narrative',
    ],
  },
  {
    path: 'portals.yml',
    env: 'CALLBACK_PORTALS',
    emptyImpact: 'scans have no companies or filters',
    fix: [
      'Run: cp templates/portals.example.yml portals.yml',
      'Then customize with your target companies',
    ],
  },
];


// The lane variables (CALLBACK_PORTALS, CALLBACK_PIPELINE) move one file
// out of the data root, and the scanner reads them (path-resolver.mjs), so
// doctor has to look where a scan would.
const PORTALS_PREREQ = USER_LAYER_PREREQS.find(({ path }) => path === 'portals.yml');

function prereqFile(root, { path, env }) {
  if (path === 'config/profile.yml') return profilePathFor(root);
  return (env && process.env[env]) || join(root, ...path.split('/'));
}

function prereqPresent(root, prereq) {
  return existsSync(prereqFile(root, prereq));
}

const EMPTY_YAML_REASON = 'has no settings (empty or only comments)';

function emptyYamlPrereqs(root) {
  return USER_LAYER_PREREQS.filter((prereq) => {
    if (!prereq.emptyImpact || !prereqPresent(root, prereq)) return false;
    try {
      const value = loadYaml(readFileSync(prereqFile(root, prereq), 'utf-8'));
      return value == null || (Object.prototype.toString.call(value) === '[object Object]' && Object.keys(value).length === 0);
    } catch {
      return false;
    }
  });
}

const SAMPLE_IDENTITY_REASON = 'still carries the example\'s sample email (copied from config/profile.example.yml)';
const SAMPLE_IDENTITY_IMPACT = 'CVs, cover letters and form answers would carry the example\'s name and email, not yours';

// A config/profile.yml copied from the example and never edited has settings,
// so the empty-file check passes it, but it is not this user's profile. The
// example's own email decides it, read from the example rather than hardcoded:
// it sits on a reserved domain, so no real user has it. The name alone decides
// nothing: a real person can share the sample name, and a profile with a name
// and no email yet is still the user's own.
function sampleIdentityProfile(root) {
  const prereq = USER_LAYER_PREREQS.find(({ path }) => path === 'config/profile.yml');
  if (!prereqPresent(root, prereq) || !EXAMPLE_PATH || !existsSync(EXAMPLE_PATH)) return false;
  try {
    const sample = loadYaml(readFileSync(EXAMPLE_PATH, 'utf-8'))?.candidate || {};
    const candidate = loadYaml(readFileSync(prereqFile(root, prereq), 'utf-8'))?.candidate;
    if (!candidate || typeof candidate !== 'object') return false;
    const text = (v) => (typeof v === 'string' ? v.trim().toLowerCase() : '');
    return Boolean(text(sample.email)) && text(candidate.email) === text(sample.email);
  } catch {
    return false; // unreadable or invalid YAML is the other checks' job
  }
}

// The root's .env names a profile. scan.mjs loads that .env and follows
// CALLBACK_PROFILE once it is loaded. The other readers load none. That is a split whether or not a data-root profile exists, so it is
// reported either way. A shell value shadows the .env, so it is not a split then.
function checkEnvFileProfile(root) {
  const fromEnvFile = explicitTarget || hasProfileOverride() ? null : profileFromEnvFile(root);
  if (!fromEnvFile) return null;
  return {
    warn: true,
    label: `.env sets CALLBACK_PROFILE=${fromEnvFile}, but of the profile readers only scan.mjs loads .env; generate-pdf, upskill and the other readers use ${profilePathFor(root)}`,
    fix: [`Export CALLBACK_PROFILE=${fromEnvFile} in your shell so every command reads the same file, or remove it from .env`],
  };
}

// A setup YAML that is present but that the runtime loader cannot parse, as a
// failing check, or null. Every reader goes through loadYaml, so this rejects
// exactly what a scan or an evaluation would: malformed syntax and a stream of
// several documents. An empty or comment-only file parses (to null) and is
// left to the empty-file warning. Parser messages, reasons and snippets can
// quote file content (even an unknown alias or tag name), so only fixed text
// and the numeric line and column are reported.
function invalidYamlPrereq(root, prereq) {
  const { path } = prereq;
  if (!path.endsWith('.yml') || !prereqPresent(root, prereq)) return null;
  let source;
  try {
    source = readFileSync(prereqFile(root, prereq), 'utf-8');
  } catch {
    return { pass: false, label: `${path}: YAML file could not be read`, fix: [`Check that ${path} is a readable file`] };
  }
  try {
    loadYaml(source);
    return null;
  } catch (err) {
    // js-yaml's fixed reason for a `---` stream; it carries no position.
    if (err?.reason === 'expected a single document in the stream, but found more') {
      return { pass: false, label: `${path}: invalid YAML (expected a single document)`, fix: [`Keep ${path} to one YAML document (no second \`---\`)`] };
    }
    const { line, column } = err?.mark || {};
    const position = Number.isInteger(line) && line >= 0 && Number.isInteger(column) && column >= 0
      ? ` (line ${line + 1}, column ${column + 1})` : '';
    return { pass: false, label: `${path}: invalid YAML${position}`, fix: [`Fix the YAML syntax in ${path}${position ? ' at that position' : ''}`] };
  }
}

function checkPrereq(prereq) {
  const { path, fix } = prereq;
  const invalid = invalidYamlPrereq(projectRoot, prereq);
  if (invalid) return invalid;
  if (emptyYamlPrereqs(projectRoot).includes(prereq)) {
    return { warn: true, label: `${path} ${EMPTY_YAML_REASON}; ${prereq.emptyImpact}`, fix };
  }
  if (path === 'config/profile.yml' && sampleIdentityProfile(projectRoot)) {
    return {
      warn: true,
      label: `${path} ${SAMPLE_IDENTITY_REASON}; ${SAMPLE_IDENTITY_IMPACT}`,
      fix: ['Put your own name and email under candidate:'],
    };
  }
  if (prereqPresent(projectRoot, prereq)) {
    return { pass: true, label: `${path} found` };
  }
  if (path === 'config/profile.yml' && !explicitTarget && hasProfileOverride()) {
    const named = profilePathFor(projectRoot);
    return {
      pass: false,
      label: `${path} not found (CALLBACK_PROFILE names ${named})`,
      fix: [`Create ${named}, or unset CALLBACK_PROFILE to use the profile in the data root`],
    };
  }
  const fromEnvFile = path === 'config/profile.yml' && !explicitTarget ? profileFromEnvFile(projectRoot) : null;
  if (fromEnvFile) {
    return {
      pass: false,
      label: `${path} not found (.env sets CALLBACK_PROFILE=${fromEnvFile}, but most commands never load .env)`,
      fix: [`Export CALLBACK_PROFILE=${fromEnvFile} in your shell so every command sees it, or remove it from .env and put the profile at ${profilePathFor(projectRoot)}`],
    };
  }
  // cv.md and config/profile.yml are the files a run cannot score without.
  // The other two stay warnings: a checkout can be healthy and still unfinished.
  if (prereq.blocksExit) {
    return { pass: false, label: `${path} not found (user setup required)`, fix };
  }
  return { warn: true, label: `${path} not found (user setup required)`, fix };
}

function checkFonts() {
  const fontsDir = join(CODE_ROOT, 'templates', 'fonts');
  if (!existsSync(fontsDir)) {
    return {
      pass: false,
      label: 'templates/fonts/ directory not found',
      fix: 'The templates/fonts/ directory is required for PDF generation',
    };
  }
  try {
    const files = readdirSync(fontsDir);
    if (files.length === 0) {
      return {
        pass: false,
        label: 'templates/fonts/ directory is empty',
        fix: 'The templates/fonts/ directory must contain font files for PDF generation',
      };
    }
  } catch {
    return {
      pass: false,
      label: 'templates/fonts/ directory not readable',
      fix: 'Check permissions on the templates/fonts/ directory',
    };
  }
  return { pass: true, label: 'Fonts directory ready' };
}

function checkAutoDir(name) {
  const dirPath = join(projectRoot, name);
  if (existsSync(dirPath)) {
    return { pass: true, label: `${name}/ directory ready` };
  }
  try {
    mkdirSync(dirPath, { recursive: true });
    return { pass: true, label: `${name}/ directory ready (auto-created)` };
  } catch {
    return {
      pass: false,
      label: `${name}/ directory could not be created`,
      fix: `Run: mkdir ${name}`,
    };
  }
}

// --strict only: probe every portals.yml entry (tracked_companies and job_boards)
// so a mistyped slug or a dead board — either of which 404s silently on scans —
// surfaces here. Skipped gracefully when portals.yml is absent. Delegates to
// verify-portals.mjs so there is one probing implementation. Network-bound,
// hence opt-in.
async function checkPortalSlugs(root) {
  const portalsPath = prereqFile(root, PORTALS_PREREQ);
  if (!existsSync(portalsPath)) {
    return { pass: true, label: 'Portal entries: no portals.yml yet (skipped)' };
  }
  try {
    const { verifyPortalsFile } = await import('./verify-portals.mjs');
    const { loadProviders } = await import('./providers/_registry.mjs');
    const { makeHttpCtx } = await import('./providers/_http.mjs');
    // Load the same providers the scanner uses so tier 2 runs: without
    // them every non-ATS entry (all job_boards, plus any Workday/Avature/…
    // tracked_companies) resolves to an un-actionable "skipped" and a broken
    // one would never reach "missing" — a false pass.
    const providers = await loadProviders(join(CODE_ROOT, 'engine', 'providers'));
    const { results } = await verifyPortalsFile(portalsPath, {
      providers,
      httpCtx: makeHttpCtx(),
    });
    // Only 'missing' is a failure — a live probe that 404'd. 'skipped' (no
    // provider claimed the entry) is left informational here, matching
    // `verify-portals --strict`, which also fails only on 'missing'; an entry
    // that resolves solely through a local parser is skipped by this path by
    // design and must not fail the check.
    const unresolved = results.filter((r) => r.status === 'missing');
    if (unresolved.length === 0) {
      return { pass: true, label: 'All portals.yml entries resolve' };
    }
    return {
      pass: false,
      label: `${unresolved.length} portals.yml entr${unresolved.length === 1 ? 'y' : 'ies'} do not resolve`,
      fix: [
        ...unresolved.map((r) => {
          const src = r.ats ? `${r.ats}/${r.slug}` : (r.provider || '?');
          let line = `${r.name}: ${src} — ${r.reason || 'unresolved'}`;
          if (r.suggested) line += ` → try ${r.suggested.ats}/${r.suggested.slug}`;
          return line;
        }),
        'Probe variants with: node engine/verify-portals.mjs --add "<company>"',
      ],
    };
  } catch (err) {
    return { warn: true, label: `Portal entry check skipped: ${err.message}` };
  }
}

const PIPELINE_SKELETON = `# Pipeline — Pending URLs

Paste job URLs below as \`- [ ] {url}\`.

## Pending

## Processed
`;

function checkPipelineFile() {
  const filePath = resolvePipelinePath(projectRoot);
  const shown = process.env.CALLBACK_PIPELINE ? filePath : 'data/pipeline.md';
  if (existsSync(filePath)) {
    return { pass: true, label: `${shown} ready` };
  }
  try {
    mkdirSync(dirname(filePath), { recursive: true });
    writeFileSync(filePath, PIPELINE_SKELETON, 'utf-8');
    return { pass: true, label: `${shown} ready (auto-created)` };
  } catch {
    return {
      pass: false,
      label: `${shown} could not be created`,
      fix: process.env.CALLBACK_PIPELINE
        ? `Run: mkdir -p "$(dirname "$CALLBACK_PIPELINE")" && touch "$CALLBACK_PIPELINE"`
        : 'Run: mkdir -p data && touch data/pipeline.md',
    };
  }
}

// profile.yml steers scoring targets, output language, spend tier, CV format and
// location policy — and the existence check above is all that ever looked at it.
// Every reader does `profile?.language?.output` and takes the fallback when the
// key is missing, which is indistinguishable from the key being MISSPELLED. So
// `langauge: {output: ja}` produces English output and no signal anywhere.
//
// WARN, never FAIL: an unknown key is a typo,
// not a broken install, and refusing to run would be a worse answer than naming
// it.
// cv.md exists but in a shape the CV checks cannot read. The prereq
// check only proves the file is there; cv-title-check.mjs and
// verify-cv-structure.mjs locate jobs through engine/lib/cv-markdown.mjs, and a cv.md
// whose Experience section they cannot find makes both run against nothing.
// They do say so per run, but only once a tailored CV is already being built;
// this says it at setup time. A warning, never a failure: cv.md is the user's
// file and Callback still works with it.
function checkCvShape(root) {
  const cvPath = join(root, 'cv.md');
  if (!existsSync(cvPath)) return null;   // the prereq check owns "absent"
  let text;
  try {
    text = readFileSync(cvPath, 'utf-8');
  } catch (err) {
    return { warn: true, label: `cv.md could not be read (${err.message})` };
  }
  const sections = findExperienceSections(text);
  // Same entry rule verify-cv-structure.mjs parses with, so a stray
  // "### Notes" under Experience is not counted as a job.
  const entries = sections.flat().filter((line) => parseCompanyHeading(line) !== null).length;
  if (entries > 0) {
    return { pass: true, label: `cv.md: Experience section recognized (${entries} entr${entries === 1 ? 'y' : 'ies'})` };
  }
  return {
    warn: true,
    label: sections.length === 0
      ? 'cv.md: no Experience section the CV checks recognize — title and structure checks will not run'
      : 'cv.md: Experience section has no "### Company — Location" entries — title and structure checks will not run',
    fix: [
      ...(sections.length === 0 ? [`Name the section ${EXPERIENCE_HEADING_NAMES.map((n) => `"## ${n}"`).join(', ')}`] : []),
      'Start each job with "### Company — Location", then a bold **Title** line, then a dates line (see templates/cv-example.md)',
    ],
  };
}

// The user's own templates under data/templates/. Advisory: a template
// that stopped resolving, or lost a slot every shipped variant keeps, is named
// here instead of surfacing at render time.
function checkUserTemplates(root) {
  let findings;
  try {
    // The shipped baseline is the checkout being diagnosed, when it has one. A
    // --target that holds only user data has no templates/, so the executing
    // checkout's own default stays the baseline there.
    const shipped = join(codeRoot, 'templates');
    findings = auditUserTemplates({
      userDir: join(root, 'data', 'templates'),
      ...(existsSync(join(shipped, 'cv-template.html')) ? { dir: shipped } : {}),
    });
  } catch (err) {
    return { warn: true, label: `data/templates: could not be audited (${err.message})` };
  }
  if (findings.length === 0) return null;
  return {
    warn: true,
    label: `data/templates: ${findings.length} template${findings.length === 1 ? '' : 's'} need${findings.length === 1 ? 's' : ''} attention`,
    fix: findings.flatMap((f) => f.problems.map((p) => {
      const file = f.path.split(/[\\/]/).pop();
      return p.type === 'invalid' || p.type === 'name'
        ? `${file}: ${p.detail}`
        : `${file}: lacks ${p.missing.map((m) => `{{${m}}}`).join(', ')}, which every shipped CV variant keeps`;
    })),
  };
}

function checkProfileShape(root) {
  const profilePath = profilePathFor(root);
  if (!existsSync(profilePath)) return null;   // the prereq check owns "absent"
  // Name the file actually read. With --target that is the target's
  // profile, not the CALLBACK_PROFILE path the default label comes from.
  // A CALLBACK_PROFILE outside the root keeps its absolute path, since a
  // ../../ path says less than the one the user exported.
  const rel = relative(root, profilePath);
  const label = rel && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel) ? rel.split(sep).join('/') : profilePath;
  let findings;
  try {
    const example = existsSync(EXAMPLE_PATH) ? readFileSync(EXAMPLE_PATH, 'utf-8') : '';
    findings = validateProfile(readFileSync(profilePath, 'utf-8'), example, label).findings;
  } catch (err) {
    return { warn: true, label: `${label} could not be read (${err.message})` };
  }
  if (findings.length === 0) return { pass: true, label: `${label}: shape OK` };
  // A bad value sits under a key the readers know. Calling it an unrecognized
  // key would send the user to delete a setting they only need to correct.
  const badValues = findings.some((f) => f.code === 'bad-value');
  const otherIssues = findings.some((f) => f.code !== 'bad-value');
  const why = badValues && otherIssues
    ? 'unrecognized keys and invalid values have no effect'
    : badValues
      ? 'known settings hold values the readers ignore'
      : 'settings under an unrecognized key have no effect';
  return {
    warn: true,
    label: `${label}: ${findings.length} issue${findings.length === 1 ? '' : 's'} — ${why}`,
    fix: findings.map((f) => f.message),
  };
}

async function main() {
  console.log('\ncallback doctor');
  console.log('================\n');

  const browserProcessEnv = snapshotBrowserProcessEnv();
  const playwrightCheck = await checkPlaywright(browserProcessEnv);
  const prereqChecks = new Map(USER_LAYER_PREREQS.map((prereq) => [prereq.path, checkPrereq(prereq)]));
  const profileParses = prereqChecks.get('config/profile.yml').pass !== false;

  const checks = [
    checkNodeVersion(),
    checkBillingSource(),
    checkDependencies(),
    checkWebDependencies(),
    checkTrackedBakFiles(codeRoot),
    playwrightCheck,
    ...(skipBrowserLaunch()
      ? []
      : await checkRemotePageBrowser({ probe: { projectRoot, processEnv: browserProcessEnv }, bundledCheckPassed: playwrightCheck.pass === true })),
    ...prereqChecks.values(),
    checkFonts(),
    checkPersonalization(projectRoot),
    // The shape check quotes the parser's message for a profile that does not
    // parse, and that message can carry file content (an alias or tag name).
    // The prereq line above already reports the broken file, by position only.
    profileParses && checkProfileShape(projectRoot),
    checkTitleFilterConflicts(projectRoot),
    checkCvShape(projectRoot),
    checkUserTemplates(projectRoot),
    checkAutoDir('data'), checkPipelineFile(), checkAutoDir('output'), checkAutoDir('reports'),
    { pass: true, label: LINKEDIN_DOCTOR_LABEL },
    // checkPrereq already explains the .env case when the profile is missing.
    prereqPresent(projectRoot, { path: 'config/profile.yml' }) ? checkEnvFileProfile(projectRoot) : null,
  ].filter(Boolean);

  // Network-bound portals.yml reachability probe — only under --strict.
  if (STRICT && prereqChecks.get('portals.yml').pass !== false) {
    checks.push(await checkPortalSlugs(projectRoot));
  }

  let failures = 0;
  let warnings = 0;

  for (const result of checks) {
    const fixes = Array.isArray(result.fix) ? result.fix : result.fix ? [result.fix] : [];
    if (result.warn) {
      warnings++;
      console.log(`${yellow('⚠')} ${result.label}`);
      for (const hint of fixes) {
        console.log(`  ${dim('→ ' + hint)}`);
      }
    } else if (result.pass) {
      console.log(`${green('✓')} ${result.label}`);
    } else {
      failures++;
      console.log(`${red('✗')} ${result.label}`);
      for (const hint of fixes) {
        console.log(`  ${dim('→ ' + hint)}`);
      }
    }
  }

  console.log('');
  const setupMissing = USER_LAYER_PREREQS.filter((prereq) => !prereqPresent(projectRoot, prereq));
  const setupNote = setupMissing.length > 0
    ? `Setup is not finished (${setupMissing.length} file${setupMissing.length === 1 ? '' : 's'} missing: ${setupMissing.map(({ path }) => path).join(', ')})`
    : null;
  // --target forces codeRoot and projectRoot to the same path, so equality
  // alone would drop --target and let onboard-write follow getCallbackRoot().
  const onboardCmd = !explicitTarget && projectRoot === codeRoot
    ? 'node engine/onboard-write.mjs --answers <answers.json>'
    : `node ${quoteSh(join(codeRoot, 'engine/onboard-write.mjs'))} --answers <answers.json> --target ${quoteSh(projectRoot)}`;
  // onboard-write only writes config/profile.yml and portals.yml, so cv.md
  // gets its own step instead of a command that would not create it.
  const setupSteps = [];
  if (setupMissing.some(({ path }) => path === 'config/profile.yml' || path === 'portals.yml')) {
    setupSteps.push(`Run \`${onboardCmd}\` from the Callback checkout.`);
  }
  if (setupMissing.some(({ path }) => path === 'cv.md')) {
    setupSteps.push(`Add your CV as cv.md in ${projectRoot} (templates/cv-example.md shows the format).`);
  }
  setupSteps.push('Open Callback in your browser and it asks you for the rest.');
  const setupHint = setupSteps.join(' ');
  if (failures > 0) {
    console.log(`Result: ${failures} issue${failures === 1 ? '' : 's'} found. Fix them and run \`npm run doctor\` again.`);
    if (setupNote) {
      console.log(`${setupNote}.`);
      console.log(setupHint);
    }
    process.exit(1);
  } else {
    const warnNote = warnings > 0 ? ` (${warnings} warning${warnings === 1 ? '' : 's'} — see above)` : '';
    if (setupNote) {
      console.log(`Result: ${setupNote}${warnNote}.`);
      console.log(setupHint);
    } else {
      console.log(`Result: All checks passed${warnNote}. You are ready to go! Open Callback in your browser.`);
    }
    process.exit(0);
  }
}

// Personalization files that silently degrade output while still passing the
// existence check. `modes/_custom.md` is deliberately absent: it holds optional
// procedural house rules, so shipping it unedited is a valid end state. These
// two are not —
//   _profile.md unedited feeds the TEMPLATE AUTHOR's archetypes and North Star
//     into every A-F evaluation, so offers are scored against a stranger.
//   _brief.md unedited hands the triage first pass literal `{placeholders}`
//     instead of the candidate's archetypes, comp floor and hard DQ criteria.
// Explicit onboarding copies both from their templates, so existence alone
// tells us nothing about personalization — only the CONTENT does.
const PERSONALIZATION_FILES = [
  {
    path: 'modes/_profile.md',
    template: 'modes/_profile.template.md',
    impact: 'evaluations score against the template author\'s targeting, not yours',
    emptyImpact: 'evaluations have no archetypes or targeting from your modes/_profile.md',
  },
  {
    path: 'modes/_brief.md',
    template: 'modes/_brief.template.md',
    impact: 'triage reads literal {placeholders} instead of your archetypes',
    emptyImpact: 'triage has none of your archetypes',
  },
];

// Placeholder tokens the template itself ships, e.g. `{Your Name}`. Comparing
// against the template's own set (rather than any `{...}` run) keeps braces the
// user legitimately wrote — a code snippet, a JSON example — from false-firing.
function templatePlaceholders(text) {
  return new Set(text.match(/\{[^{}\n]{2,60}\}/g) || []);
}

// Returns [{ path, reason }] for personalization files still carrying template
// content. Missing files are NOT reported here — that is `missing`'s job.
function unpersonalizedFiles(root) {
  const out = [];
  for (const { path, template, impact, emptyImpact } of PERSONALIZATION_FILES) {
    const targetPath = join(root, ...path.split('/'));
    // The checkout's template first, as the web reads it, so doctor and the web
    // agree on which sections are still template text even when a separate data
    // root holds an older copy. The data root's copy only covers a checkout
    // that ships none.
    const checkoutTemplatePath = join(CODE_ROOT, ...template.split('/'));
    const templatePath = existsSync(checkoutTemplatePath) ? checkoutTemplatePath : join(root, ...template.split('/'));
    if (!existsSync(targetPath) || !existsSync(templatePath)) continue;
    let target, tpl;
    try {
      target = readFileSync(targetPath, 'utf-8');
      tpl = readFileSync(templatePath, 'utf-8');
    } catch {
      continue; // unreadable → let the existence checks speak
    }
    // An empty file is neither identical to the template nor carries a
    // placeholder, so it would pass as personalized while the web asks for
    // every section.
    if (!target.trim()) {
      out.push({ path, reason: 'is empty', impact: emptyImpact });
      continue;
    }
    if (path === 'modes/_profile.md') {
      // A _profile.md written in the user's own structure, without any of the
      // nine ## Your … headings, is quiet here rather than reported as missing
      // every section. Missing prerequisites speak for absent files.
      const userHeadings = new Set(scanHeadings(target).heads.filter((h) => h.level === 2).map((h) => h.heading));
      const hasAnyTemplateHeading = SECTIONS.some((s) => userHeadings.has(s.heading));
      if (!hasAnyTemplateHeading) {
        const left = [...templatePlaceholders(tpl)].filter((p) => target.includes(p));
        if (left.length > 0) {
          out.push({
            path,
            reason: `still has ${left.length} unfilled placeholder${left.length === 1 ? '' : 's'} (e.g. ${left[0]})`,
            impact,
          });
        }
        continue;
      }
      const states = sectionState(target, tpl);
      // An optional section counts as unfilled only once its heading is in the file.
      const optional = new Set(SECTIONS.filter((s) => s.optional).map((s) => s.heading));
      const unfilled = states.filter((s) => s.state !== 'filled' && !(optional.has(s.heading) && !userHeadings.has(s.heading)));
      if (unfilled.length > 0) {
        const n = unfilled.length;
        const templateCount = unfilled.filter((s) => s.state === 'template').length;
        const missingCount = unfilled.filter((s) => s.state === 'missing').length;
        const ids = unfilled.map((s) => s.id).join(', ');
        out.push({
          path,
          reason: `still has ${n} unfilled section${n === 1 ? '' : 's'}: ${templateCount} on template, ${missingCount} missing (${ids})`,
          impact,
        });
      }
      continue;
    }
    if (target === tpl) {
      out.push({ path, reason: 'still identical to the shipped template', impact });
      continue;
    }
    const left = [...templatePlaceholders(tpl)].filter((p) => target.includes(p));
    if (left.length > 0) {
      out.push({
        path,
        reason: `still has ${left.length} unfilled placeholder${left.length === 1 ? '' : 's'} (e.g. ${left[0]})`,
        impact,
      });
    }
  }
  return out;
}

function checkPersonalization(root) {
  const absent = PERSONALIZATION_FILES.filter(({ path }) => !existsSync(join(root, ...path.split('/'))));
  if (absent.length === PERSONALIZATION_FILES.length) return null;
  const stale = unpersonalizedFiles(root);
  if (stale.length === 0) {
    return { label: 'Personalization files customized', pass: true };
  }
  return {
    label: `Personalization incomplete: ${stale.map((s) => s.path).join(', ')}`,
    warn: true,
    fix: stale.map((s) => `${s.path} — ${s.reason}; ${s.impact}`),
  };
}

// Single source of truth for the cold-start state: the same four user-layer
// prerequisites that AGENTS.md "First Run" lists. `--json` turns the trigger into
// a deterministic mechanism the agent runs (instead of re-deriving it from prose),
// and `--target <dir>` lets the test suite point it at a simulated virgin env.
function titleFilterConflicts(root) {
  // Same override the scanner honours (scan.mjs PORTALS_PATH), so a diagnosis
  // describes the file a scan would actually read, not the default one.
  const portalsPath = prereqFile(root, PORTALS_PREREQ);
  if (!existsSync(portalsPath)) return null;
  let config;
  try {
    config = loadYaml(readFileSync(portalsPath, 'utf-8'));
  } catch {
    // A portals.yml that does not parse is a different check's problem; this
    // one only has something to say about a file it could actually read.
    return null;
  }
  const { conflicts } = findTitleFilterConflicts(config?.title_filter);
  return conflicts.length > 0 ? conflicts : null;
}

// `main()` feeds the ordinary human-readable run; onboardingState() feeds
// `--json`. Both need this check, and it is non-blocking in both: a positive
// its own negatives veto is a configuration smell to fix, not a reason to
// refuse to start, so it reports as a warning rather than a failure.
function checkTitleFilterConflicts(root) {
  const conflicts = titleFilterConflicts(root);
  if (!conflicts) return { label: 'title_filter positives all reachable', pass: true };
  const n = conflicts.length;
  return {
    label: `title_filter: ${n} positive${n === 1 ? '' : 's'} never keeps a title`,
    warn: true,
    fix: conflicts.flatMap((c) => [
      `"${c.positive}" stands for "${c.title}", which negative "${c.negative}" vetoes`,
      '  take one of the two out of title_filter in portals.yml',
    ]),
  };
}

async function onboardingState(root) {
  const missing = USER_LAYER_PREREQS
    .filter((prereq) => !prereqPresent(root, prereq))
    .map(({ path }) => path);

  const emptyPrereqs = emptyYamlPrereqs(root);
  const sampleProfile = sampleIdentityProfile(root);
  const unpersonalized = [
    ...unpersonalizedFiles(root),
    ...emptyPrereqs.map(({ path, emptyImpact }) => ({ path, reason: EMPTY_YAML_REASON, impact: emptyImpact })),
    ...(sampleProfile ? [{ path: 'config/profile.yml', reason: SAMPLE_IDENTITY_REASON, impact: SAMPLE_IDENTITY_IMPACT }] : []),
  ];
  const titleFilterIssues = titleFilterConflicts(root);
  // Every other check in this function is data-layer and correctly uses this
  // function's own `root` parameter. The tracked-.bak check is the one
  // code-layer exception — it must read the module-level
  // codeRoot (the code checkout), which only differs from `root` when a real
  // split-checkout data root is in play and no --target was given.
  const bakCheck = checkTrackedBakFiles(codeRoot);
  const cvShape = checkCvShape(root);
  const userTemplates = checkUserTemplates(root);
  const envFileProfile = checkEnvFileProfile(root);
  const invalidYaml = USER_LAYER_PREREQS.map((prereq) => invalidYamlPrereq(root, prereq)).filter(Boolean);
  const warnings = [
    ...(bakCheck.warn ? [`${bakCheck.label}\n→ ${[].concat(bakCheck.fix || []).join('\n  ')}`] : []),
    ...(cvShape?.warn ? [`${cvShape.label}\n→ ${[].concat(cvShape.fix || []).join('\n  ')}`] : []),
    ...(userTemplates?.warn ? [`${userTemplates.label}\n→ ${[].concat(userTemplates.fix || []).join('\n  ')}`] : []),
    ...(envFileProfile ? [`${envFileProfile.label}\n→ ${envFileProfile.fix.join('\n  ')}`] : []),
    ...invalidYaml.map((check) => check.label),
    ...unpersonalized.map((u) => `${u.path} ${u.reason} — ${u.impact}\n→ Personalize it from cv.md before running evaluations.`),
  ];

  return {
    onboardingNeeded: missing.length > 0 || emptyPrereqs.length > 0 || sampleProfile,
    data_root: root,
    project_root: codeRoot,
    missing,
    // Template-derived Markdown warnings stay non-blocking. The empty YAML
    // entries also tell onboarding which existing prerequisites need input.
    unpersonalized,
    // Present only when it fired: a coherent title_filter adds no key.
    ...(titleFilterIssues ? { titleFilterConflicts: titleFilterIssues } : {}),
    warnings,
  };
}

/**
 * The tracker a data root carries when no environment override applies: the
 * documented `data/applications.md`, or the legacy root copy.
 */
function defaultTrackerPath(rootDir) {
  const preferred = join(rootDir, 'data', 'applications.md');
  return existsSync(preferred) ? preferred : join(rootDir, 'applications.md');
}

/**
 * Read-only integrity pass over the data root (--check-data).
 *
 * Three questions, each answered by the module that already owns it:
 *   - does the tracker exist and parse, and does every Report link resolve?
 *     (fixReportLinks in inspection mode — it returns the dead links without
 *     writing, so this never mutates the tracker)
 *   - does every report carry an archived JD or a matching jds/ capture?
 *     (checkJdArchive; a live tracker row is a soft review-due warning)
 *
 * @param {string} root resolved data root
 */
export async function checkDataRoot(root, { ignoreTrackerOverride = false } = {}) {
  // Loaded here, not at module scope: a plain `node engine/doctor.mjs` must keep
  // running in a checkout whose dependencies are not installed yet (that is
  // exactly what its own dependency check reports), and these pull in
  // js-yaml. Only --check-data needs them.
  const [
    { resolveColumns, parseTrackerRow, isHeaderRow, isSeparatorRow, parseMarkdownLinks },
    { fixReportLinks },
    { checkJdArchive, findUnarchivedApplications },
    { trackerLinkDirsFor, findDeadReportLink },
  ] = await Promise.all([
    import('./tracker-parse.mjs'),
    import('./fix-report-links.mjs'),
    import('./check-jd-archive.mjs'),
    import('./tracker-utils.mjs'),
  ]);
  // The root the caller named (--target included), never the environment's:
  // `CALLBACK_ROOT=/data/a` with `--target /data/b` has to check /data/b, or
  // the command reports the wrong tree's health.
  const dataRoot = root || getCallbackRoot();
  // `--target` names a whole other checkout, so `CALLBACK_TRACKER` (which
  // points at the checkout this process runs from) must not redirect the check
  // outside it. Without --target the override keeps its normal meaning: it is
  // how a user names a tracker that does not live under the data root.
  const rawTracker = ignoreTrackerOverride ? defaultTrackerPath(dataRoot) : null;
  const trackerPath = ignoreTrackerOverride ? canonicalizeTrackerPath(rawTracker) : resolveTrackerPath(dataRoot);
  const reportsDir = join(dataRoot, 'reports');
  const jdsDir = join(dataRoot, 'jds');
  const result = {
    ok: true,
    dataRoot,
    tracker: { path: trackerPath, exists: existsSync(trackerPath), readable: true, rows: 0, hasHeader: false, hasReportColumn: false, malformedRows: [] },
    reportLinks: { dead: [], ambiguous: [], inspectionErrors: [] },
    jdArchive: { reportsScanned: 0, missing: [], reviewDue: [], unarchivedApplications: [], warnings: [], error: null },
  };
  if (!result.tracker.exists) {
    result.ok = false;
    return result;
  }

  let lines;
  try {
    lines = readFileSync(trackerPath, 'utf-8').split(/\r?\n/);
  } catch (err) {
    // A moved tracker can exist and still be unreadable (permissions, or a
    // directory where the file should be). Report it in the same shape as any
    // other failure instead of throwing past both renderers, which would leave
    // `--check-data --json` with no JSON at all.
    result.tracker.readable = false;
    result.tracker.readError = err?.code || err?.message || String(err);
    result.ok = false;
    return result;
  }

  // A file that parses as nothing is not a healthy tracker. Without this, an
  // empty or unrelated file yields zero rows and zero findings, and the command
  // reports success for a root that holds no tracker at all. A header with no
  // rows stays acceptable: that is a fresh tracker, not a missing one.
  result.tracker.hasHeader = lines.some((line) => isHeaderRow(line));
  if (!result.tracker.hasHeader) {
    result.tracker.schemaError = 'no recognisable tracker table header';
    result.ok = false;
    return result;
  }

  const cols = resolveColumns(lines);
  result.tracker.hasReportColumn = cols.report != null;
  // All three checks this command composes need somewhere to put a report link.
  // A tracker header with no Report column cannot express one, so every row
  // would pass as "no link to check" and the data would read as fine. Keep a
  // complete header-only tracker valid: the column exists, there is just nothing
  // in it yet.
  if (!result.tracker.hasReportColumn) {
    result.tracker.schemaError = 'tracker has no Report column';
    result.ok = false;
    return result;
  }

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (isHeaderRow(line) || isSeparatorRow(line)) continue;
    if (parseTrackerRow(line, cols)) {
      result.tracker.rows += 1;
      continue;
    }
    // A numbered row the shared parser rejects (cut off before its Notes cell,
    // say) is invisible to both the row count and the link inspection, so the
    // command would report success while a real application went unchecked.
    if (/^\|\s*\d+\s*\|/.test(line)) {
      result.tracker.malformedRows.push({ line: i + 1, text: line.trim().slice(0, 160) });
    }
  }
  if (result.tracker.malformedRows.length > 0) result.ok = false;

  const linkDirs = ignoreTrackerOverride
    ? [...new Set([dirname(trackerPath), dirname(rawTracker)])]
    : trackerLinkDirsFor(dataRoot);
  const inspected = fixReportLinks(lines, linkDirs, dataRoot);
  result.reportLinks.dead = inspected.changed.map(({ num, company, role, link, line }) => ({ num, company, role, link, line }));
  // fixReportLinks reports an inspection failure as `{ link, errors: [{ path, error }] }`.
  // Serialize the nested causes; reading a flat `error` yields "undefined". This
  // runs before the skipped-cell loop below, which appends to the same array.
  result.reportLinks.inspectionErrors = inspected.inspectionErrors.map(({ num, company, role, cell, line, link, errors }) => ({
    num,
    company,
    role,
    cell,
    line,
    link,
    errors: (errors || []).map(({ path: failedPath, error }) => ({
      path: failedPath,
      error: error?.code || error?.message || String(error),
    })),
  }));
  // `skipped` is a cell that holds a link but is not one bare link: text around
  // it, or several links. Leaving those out of the rewrite is right, but it must
  // not also skip checking the target — a dead link hidden behind a stray word
  // is still a dead link. Only a cell with two or more links stays a manual
  // review item, because the command cannot tell which one the row means.
  for (const entry of inspected.skipped) {
    if (parseMarkdownLinks(entry.cell || '').length > 1) {
      result.reportLinks.ambiguous.push({ num: entry.num, company: entry.company, role: entry.role, link: entry.link, line: entry.line });
      continue;
    }
    let failure = null;
    const deadLink = findDeadReportLink(entry.cell, linkDirs, dataRoot, {
      onInspectionError: (found) => { failure = found; },
    });
    if (failure) {
      result.reportLinks.inspectionErrors.push({
        num: entry.num,
        company: entry.company,
        role: entry.role,
        cell: entry.cell,
        line: entry.line,
        link: failure.link,
        errors: (failure.errors || []).map(({ path: failedPath, error }) => ({
          path: failedPath,
          error: error?.code || error?.message || String(error),
        })),
      });
    } else if (deadLink !== null) {
      result.reportLinks.dead.push({ num: entry.num, company: entry.company, role: entry.role, link: deadLink, line: entry.line });
    }
  }

  let archive;
  try {
    archive = checkJdArchive(reportsDir, jdsDir, { trackerPath });
  } catch (err) {
    // A regular file named `reports` reaches an unguarded readdirSync inside the
    // archive check. Report it in the same structured shape as every other
    // failure, so `--check-data --json` still emits JSON.
    result.jdArchive.error = { path: reportsDir, error: err?.code || err?.message || String(err) };
    result.ok = false;
    return result;
  }
  result.jdArchive.reportsScanned = archive.reportsScanned;
  for (const finding of archive.findings) {
    const item = { file: finding.file, report: finding.report, detail: finding.detail };
    if (finding.type === 'missing-jd-archive') result.jdArchive.missing.push(item);
    else if (finding.type === 'jd-archive-review-due') result.jdArchive.reviewDue.push(item);
  }
  result.jdArchive.warnings = archive.warnings;
  // A sent application with no report file is invisible to checkJdArchive,
  // which walks reports/. check-jd-archive.mjs lists those rows separately;
  // they are the records a moved root is most likely to have lost (a capture
  // linked from the tracker that did not come along). Soft, as there: listed,
  // never a non-zero exit.
  result.jdArchive.unarchivedApplications = findUnarchivedApplications(trackerPath, reportsDir, jdsDir)
    .map(({ row, company, role, status }) => ({ row, company, role, status }));

  result.ok = result.reportLinks.dead.length === 0
    && result.reportLinks.inspectionErrors.length === 0
    && result.jdArchive.missing.length === 0
    && result.tracker.malformedRows.length === 0;
  return result;
}

function printDataCheck(result) {
  console.log(`\nData root: ${result.dataRoot}`);
  if (!result.tracker.exists) {
    console.log(red(`✗ tracker: ${result.tracker.path} does not exist`));
    return;
  }
  if (!result.tracker.readable) {
    console.log(red(`✗ tracker: ${result.tracker.path} could not be read (${result.tracker.readError})`));
    return;
  }
  if (result.tracker.schemaError) {
    console.log(red(`✗ tracker: ${result.tracker.path} — ${result.tracker.schemaError}`));
    return;
  }
  console.log(`${green('✓')} tracker: ${result.tracker.rows} row(s) in ${result.tracker.path}`);
  for (const row of result.tracker.malformedRows) {
    console.log(red(`✗ tracker row at line ${row.line} is not a complete row: ${row.text}`));
  }
  const { dead, ambiguous, inspectionErrors } = result.reportLinks;
  if (dead.length === 0 && inspectionErrors.length === 0) {
    console.log(`${green('✓')} report links: all resolve`);
  }
  for (const row of dead) {
    console.log(red(`✗ report link #${row.num} ${row.company} — ${row.role}: ${row.link} does not resolve (line ${row.line})`));
  }
  for (const row of inspectionErrors) {
    const causes = (row.errors || []).map(({ path: failedPath, error }) => `${failedPath}: ${error}`).join('; ');
    console.log(red(`✗ report link #${row.num} ${row.company} — ${row.role}: could not inspect ${row.link} (${causes})`));
  }
  for (const row of ambiguous) {
    console.log(yellow(`⚠ report cell #${row.num} ${row.company} — ${row.role} holds more than one link; review by hand`));
  }
  const archive = result.jdArchive;
  if (archive.error) {
    console.log(red(`✗ JD archive: could not inspect ${archive.error.path} (${archive.error.error})`));
  } else if (archive.missing.length === 0) {
    console.log(`${green('✓')} JD archive: ${archive.reportsScanned} report(s) checked, none missing`);
  }
  for (const item of archive.missing) {
    console.log(red(`✗ JD archive: ${item.file} has no archived JD and no jds/ capture`));
  }
  for (const item of archive.reviewDue) {
    console.log(yellow(`⚠ JD archive: ${item.file} is missing its JD but the tracker row is still live`));
  }
  for (const item of archive.unarchivedApplications || []) {
    console.log(yellow(`⚠ JD archive: #${item.row} ${item.company} — ${item.role} (${item.status}) was sent, but no report or jds/ capture records the posting`));
  }
  for (const warning of archive.warnings) {
    console.log(yellow(`⚠ ${warning.file}: ${warning.detail}`));
  }
  console.log(result.ok ? green('\nData check passed.') : red('\nData check found problems.'));
}

if (CHECK_DATA) {
  const result = await checkDataRoot(projectRoot, { ignoreTrackerOverride: Boolean(explicitTarget) });
  if (JSON_OUT) console.log(JSON.stringify(result, null, 2));
  else printDataCheck(result);
  // Not process.exit(): on POSIX, stdout writes to a pipe are asynchronous, and
  // an exit here can truncate a large --json report mid-write. Setting the code
  // lets the process end after stdout drains.
  process.exitCode = result.ok ? 0 : 1;
} else if (JSON_OUT) {
  console.log(JSON.stringify(await onboardingState(projectRoot)));
  process.exit(0);
} else {
  main().catch((err) => {
    console.error('doctor.mjs failed:', err.message);
    process.exit(1);
  });
}
