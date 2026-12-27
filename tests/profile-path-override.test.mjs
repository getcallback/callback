// tests/profile-path-override.test.mjs — CALLBACK_PROFILE is honored by every
// reader of config/profile.yml, through one resolver.
//
// cv-templates.mjs documented the precedence: the override wins over the data
// root. The expression that implements it was then copied by hand into eight more
// core modules (two of them with a working-directory fallback), and most other readers built the data-root path on their own and
// never looked at the variable. `scan.mjs` followed the named profile while
// the evaluators that ran next read a different one.
//
// Scope: the .mjs modules at the repo root and under engine/lib/, engine/providers/ and scripts/.
// The web app has its own helper and test, and batch/batch-runner.sh and the mode
// prompts that tell an agent to read config/profile.yml are not covered here.
//
// Two layers, because each catches a different way to get this wrong:
//   1. getProfilePath() itself: the precedence, in one place.
//   2. A scan of the tracked sources: a hand-built profile path is the defect
//      class, so a new one fails here instead of surviving until someone notices
//      two files disagree.
import { pass, fail, rmSync, ROOT } from './helpers.mjs';
import { trackedFiles } from '../engine/lib/mjs-files.mjs';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'fs';
import { join, relative, sep } from 'path';
import { tmpdir } from 'os';
import { pathToFileURL } from 'url';

console.log('\nCALLBACK_PROFILE — one resolver for every profile.yml reader');

const scratch = mkdtempSync(join(tmpdir(), 'callback-profile-override-'));
const dataRoot = join(scratch, 'data-root');
const namedProfile = join(scratch, 'named-profile.yml');
mkdirSync(dataRoot, { recursive: true });
writeFileSync(namedProfile, 'page_format: a4\n', 'utf-8');

const SAVED = {
  CALLBACK_ROOT: process.env.CALLBACK_ROOT,
  CALLBACK_DATA_DIR: process.env.CALLBACK_DATA_DIR,
  CALLBACK_PROFILE: process.env.CALLBACK_PROFILE,
};
function restoreEnv() {
  for (const [k, v] of Object.entries(SAVED)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
}

try {
  // ── 1. getProfilePath() ────────────────────────────────────────────────────
  const resolverUrl = pathToFileURL(join(ROOT, 'engine/path-resolver.mjs')).href;
  const { getProfilePath, hasProfileOverride, getCallbackRoot } = await import(resolverUrl);

  if (typeof getProfilePath !== 'function') {
    fail('path-resolver.mjs exports no getProfilePath(): there is no single place the override is resolved');
  } else {
    process.env.CALLBACK_ROOT = dataRoot;
    process.env.CALLBACK_DATA_DIR = '';
    const dataRootProfile = join(getCallbackRoot(), 'config', 'profile.yml');

    delete process.env.CALLBACK_PROFILE;
    getProfilePath() === dataRootProfile
      ? pass('getProfilePath() is the data root profile when the override is unset')
      : fail(`getProfilePath() with no override gave ${getProfilePath()}, expected ${dataRootProfile}`);

    process.env.CALLBACK_PROFILE = namedProfile;
    getProfilePath() === namedProfile
      ? pass('getProfilePath() returns the file CALLBACK_PROFILE names')
      : fail(`getProfilePath() ignored the override: got ${getProfilePath()}, expected ${namedProfile}`);

    process.env.CALLBACK_PROFILE = `  ${namedProfile}  `;
    getProfilePath() === namedProfile
      ? pass('getProfilePath() trims the override')
      : fail(`getProfilePath() did not trim the override: got ${JSON.stringify(getProfilePath())}`);

    // A relative override resolves against the working directory, as the sibling
    // lane variables (CALLBACK_PORTALS, CALLBACK_PIPELINE, CALLBACK_SCAN_HISTORY)
    // do. docs/SCRIPTS.md sets them together as relative paths.
    const cwdBefore = process.cwd();
    try {
      process.env.CALLBACK_PROFILE = 'config/profile.example.yml';
      process.chdir(ROOT);
      const fromRepoRoot = getProfilePath();
      const wantFromRoot = join(process.cwd(), 'config', 'profile.example.yml');
      fromRepoRoot === wantFromRoot
        ? pass('a relative CALLBACK_PROFILE resolves against the cwd (repo root)')
        : fail(`relative override from the repo root gave ${fromRepoRoot}, expected ${wantFromRoot}`);
      process.chdir(scratch);
      const fromElsewhere = getProfilePath();
      const wantFromScratch = join(process.cwd(), 'config', 'profile.example.yml');
      fromElsewhere === wantFromScratch
        ? pass('a relative CALLBACK_PROFILE follows the cwd when the command runs elsewhere')
        : fail(`relative override from another cwd gave ${fromElsewhere}, expected ${wantFromScratch}`);
    } finally {
      process.chdir(cwdBefore);
    }

    // generate-pdf has to tell "an override is set" from "no override" without
    // comparing paths, since an override may name the data-root profile itself.
    delete process.env.CALLBACK_PROFILE;
    const flags = [];
    for (const v of [undefined, '', '   ', dataRootProfile, namedProfile]) {
      if (v === undefined) delete process.env.CALLBACK_PROFILE;
      else process.env.CALLBACK_PROFILE = v;
      flags.push(hasProfileOverride?.());
    }
    JSON.stringify(flags) === JSON.stringify([false, false, false, true, true])
      ? pass('hasProfileOverride() is true for any non-blank override, including one naming the data-root profile')
      : fail(`hasProfileOverride() gave ${JSON.stringify(flags)}, expected [false,false,false,true,true]`);

    for (const blank of ['', '   ']) {
      process.env.CALLBACK_PROFILE = blank;
      getProfilePath() === dataRootProfile
        ? pass(`getProfilePath() treats an override of ${JSON.stringify(blank)} as unset`)
        : fail(`getProfilePath() read an override of ${JSON.stringify(blank)} as a path: got ${getProfilePath()}`);
    }

    // A caller that names its own root has said which workspace it means; the
    // environment must not redirect it (generate-pdf's outputRoot).
    process.env.CALLBACK_PROFILE = namedProfile;
    const explicitRoot = join(scratch, 'explicit-root');
    getProfilePath(explicitRoot) === join(explicitRoot, 'config', 'profile.yml')
      ? pass('getProfilePath(root) uses the root the caller named, not the override')
      : fail(`getProfilePath(root) let the override win over an explicit root: got ${getProfilePath(explicitRoot)}`);
  }
  restoreEnv();

  // ── 2. no hand-built profile path outside the resolver ─────────────────────
  // web/ resolves its own root and carries its own helper; this scan is the
  // core's. career-profile.mjs reads data/career-profile.yml, a different file.
  const EXEMPT = new Set(['engine/path-resolver.mjs']);
  const HAND_BUILT = [
    /(?<!delete\s)process\.env\.CALLBACK_PROFILE(?!\s*=[^=])/,   // a read; deleting it is not a path
    /\b(?:join|resolve)\([^\n]*['"](?:config\/)?profile\.yml['"]/,
    /(?<![=!])=\s*['"]config\/profile\.yml['"]/,
    /readFile\(['"]config\/profile\.yml/,
  ];
  const isComment = (line) => /^\s*(\/\/|\*|\/\*)/.test(line);

  const sources = trackedFiles(ROOT, (f) => f.endsWith('.mjs'))
    .map((abs) => relative(ROOT, abs).split(sep).join('/'))
    .filter((rel) => !/^(tests|templates|web)\//.test(rel) && !/\.test\.mjs$/.test(rel));

  const flagged = new Map();
  for (const rel of sources) {
    const hits = readFileSync(join(ROOT, rel), 'utf-8')
      .split('\n')
      .map((text, i) => ({ n: i + 1, text }))
      .filter(({ text }) => !isComment(text) && HAND_BUILT.some((re) => re.test(text)));
    if (hits.length) flagged.set(rel, hits);
  }

  // Counted so a scan that read nothing cannot pass as a scan that found nothing.
  sources.length > 100
    ? pass(`scanned ${sources.length} tracked core sources for a hand-built profile path`)
    : fail(`profile-path scan read only ${sources.length} sources; the file listing is broken, not the code`);

  const unexpected = [...flagged].filter(([rel]) => !EXEMPT.has(rel));
  unexpected.length === 0
    ? pass('no module outside the resolver builds its own profile.yml path')
    : fail(`profile.yml path built by hand instead of getProfilePath(): ${unexpected
        .map(([rel, hits]) => `${rel}:${hits.map((h) => h.n).join(',')}`).join('; ')}`);
} finally {
  restoreEnv();
  rmSync(scratch, { recursive: true, force: true });
}
