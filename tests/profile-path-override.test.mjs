// tests/profile-path-override.test.mjs — CALLBACK_PROFILE is honored by every
// reader of config/profile.yml, through one resolver.
//
// cv-templates.mjs documented the precedence: the override wins over the data
// root. The expression that implements it was then copied by hand into eight more
// core modules (two of them with a working-directory fallback), and most other readers built the data-root path on their own and
// never looked at the variable. One command could report the same profile as both
// missing and fine (doctor.mjs), and `scan.mjs` followed the named profile while
// the evaluators that ran next read a different one.
//
// Scope: the .mjs modules at the repo root and under engine/lib/, engine/providers/ and scripts/.
// The web app has its own helper and test, and batch/batch-runner.sh and the mode
// prompts that tell an agent to read config/profile.yml are not covered here.
//
// Three layers, because each catches a different way to get this wrong:
//   1. getProfilePath() itself: the precedence, in one place.
//   2. doctor.mjs end to end: the reproduction from the issue, run for real.
//   3. A scan of the tracked sources: a hand-built profile path is the defect
//      class, so a new one fails here instead of surviving until someone notices
//      two files disagree.
import { pass, fail, rmSync, ROOT, NODE } from './helpers.mjs';
import { trackedFiles } from '../engine/lib/mjs-files.mjs';
import { spawnSync } from 'child_process';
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
    // environment must not redirect it (generate-pdf's outputRoot, doctor --target).
    process.env.CALLBACK_PROFILE = namedProfile;
    const explicitRoot = join(scratch, 'explicit-root');
    getProfilePath(explicitRoot) === join(explicitRoot, 'config', 'profile.yml')
      ? pass('getProfilePath(root) uses the root the caller named, not the override')
      : fail(`getProfilePath(root) let the override win over an explicit root: got ${getProfilePath(explicitRoot)}`);
  }
  restoreEnv();

  // ── 2. doctor.mjs, the reproduction from the issue ─────────────────────────
  function runDoctor(args, profileEnv) {
    const env = { ...process.env, CALLBACK_ROOT: dataRoot, CALLBACK_DATA_DIR: '' };
    if (profileEnv === undefined) delete env.CALLBACK_PROFILE;
    else env.CALLBACK_PROFILE = profileEnv;
    const r = spawnSync(NODE, [join(ROOT, 'engine/doctor.mjs'), ...args], { cwd: scratch, encoding: 'utf-8', timeout: 60000, env });
    if (r.error) throw r.error;
    return args.includes('--json') ? r.stdout : `${r.stdout}${r.stderr}`;
  }

  const named = runDoctor([], namedProfile);
  !/config\/profile\.yml not found/.test(named)
    ? pass('doctor does not call the profile missing when CALLBACK_PROFILE names one that exists')
    : fail('doctor reports config/profile.yml missing although CALLBACK_PROFILE names an existing file');
  const jsonNamed = JSON.parse(runDoctor(['--json'], namedProfile));
  !jsonNamed.missing.includes('config/profile.yml')
    ? pass('doctor --json does not list the named profile as missing')
    : fail('doctor --json lists config/profile.yml missing although CALLBACK_PROFILE names an existing file');

  const absent = join(scratch, 'does-not-exist.yml');
  const absentOut = runDoctor([], absent);
  /config\/profile\.yml not found/.test(absentOut)
    ? pass('doctor still reports the profile missing when the override names a file that is not there')
    : fail('doctor passed the prerequisite although CALLBACK_PROFILE names a file that does not exist');
  /CALLBACK_PROFILE/.test(absentOut) && absentOut.includes(absent) && !/cp config\/profile\.example\.yml/.test(absentOut)
    ? pass('doctor names CALLBACK_PROFILE and the file it points at, instead of advising a copy that would change nothing')
    : fail('doctor advice for a missing override target does not name the variable and path, or still says to copy the example');

  // Only scan.mjs (data root), the evaluators (cwd), openai-tailor.mjs (cwd) and
  // openrouter-runner (code root) load a .env; generate-pdf, cv-sync-check, upskill, salary-gap and the
  // rest read the process environment alone. Doctor reports what those readers
  // see, so an override set only in .env is NOT a found profile, and the advice
  // says why instead of leaving the user with a green doctor and a failing tool.
  const envRoot = join(scratch, 'env-root');
  mkdirSync(envRoot, { recursive: true });
  writeFileSync(join(envRoot, '.env'), `CALLBACK_PROFILE=${namedProfile}\n`, 'utf-8');
  const runDoctorEnvFile = (args) => {
    const env = { ...process.env, CALLBACK_ROOT: envRoot, CALLBACK_DATA_DIR: '' };
    delete env.CALLBACK_PROFILE;
    const r = spawnSync(NODE, [join(ROOT, 'engine/doctor.mjs'), ...args], { cwd: scratch, encoding: 'utf-8', timeout: 60000, env });
    if (r.error) throw r.error;
    return args.includes('--json') ? r.stdout : `${r.stdout}${r.stderr}`;
  };
  {
    const human = runDoctorEnvFile([]);
    const json = JSON.parse(runDoctorEnvFile(['--json']));
    /config\/profile\.yml not found/.test(human) && json.missing.includes('config/profile.yml')
      ? pass(`doctor does not count a CALLBACK_PROFILE set only in .env as a found profile, human and --json alike`)
      : fail(`doctor counted a .env-only CALLBACK_PROFILE: human not-found=${/config\/profile\.yml not found/.test(human)}, --json missing=${json.missing.includes('config/profile.yml')}`);
    /\.env/.test(human) && /shell/.test(human) && human.includes(namedProfile)
      ? pass(`doctor says the .env sets CALLBACK_PROFILE but most commands never load it, and names the file`)
      : fail(`doctor advice for a .env-only CALLBACK_PROFILE does not name the .env, the shell, and the file`);
  }

  // The agent onboarding flow reads `doctor --json`, where a .env-only override used
  // to show up as nothing but `missing: ["config/profile.yml"]`, so an agent would
  // copy a template profile into the data root. The warning has to travel in the JSON.
  {
    const warnings = JSON.parse(runDoctorEnvFile(['--json'])).warnings.join('\n');
    /\.env/.test(warnings) && warnings.includes(namedProfile) && /shell/.test(warnings)
      ? pass(`doctor --json warns that the .env sets CALLBACK_PROFILE and names the file`)
      : fail(`doctor --json carries no warning for a .env-only CALLBACK_PROFILE: ${JSON.stringify(warnings.slice(0, 200))}`);
  }

  // A data-root profile that exists does not make the .env override harmless:
  // scan.mjs, the evaluators, openai-tailor.mjs and openrouter-runner.mjs read the file the .env names, the other readers read this one.
  const bothRoot = join(scratch, 'both-root');
  mkdirSync(join(bothRoot, 'config'), { recursive: true });
  writeFileSync(join(bothRoot, 'config', 'profile.yml'), 'candidate:\n  full_name: Root\n', 'utf-8');
  writeFileSync(join(bothRoot, '.env'), `CALLBACK_PROFILE=${namedProfile}\n`, 'utf-8');
  const runDoctorBoth = (args) => {
    const env = { ...process.env, CALLBACK_ROOT: bothRoot, CALLBACK_DATA_DIR: '' };
    delete env.CALLBACK_PROFILE;
    const r = spawnSync(NODE, [join(ROOT, 'engine/doctor.mjs'), ...args], { cwd: scratch, encoding: 'utf-8', timeout: 60000, env });
    if (r.error) throw r.error;
    return args.includes('--json') ? r.stdout : `${r.stdout}${r.stderr}`;
  };
  const bothHuman = runDoctorBoth([]);
  const bothJson = JSON.parse(runDoctorBoth(['--json']));
  /⚠[^\n]*\.env[^\n]*CALLBACK_PROFILE/.test(bothHuman) && bothJson.warnings.join('\n').includes(namedProfile) && !bothJson.missing.includes('config/profile.yml')
    ? pass('doctor warns, human and --json, that a .env override disagrees with the data-root profile it calls found')
    : fail(`doctor stayed silent about a .env override beside an existing data-root profile: human warning=${/⚠[^\n]*\.env/.test(bothHuman)}, json=${JSON.stringify(bothJson.warnings)}`);

  // A CALLBACK_ROOT in the root's own .env must not move the profile check to
  // another root.
  const cloneRoot = join(scratch, 'clone-root');
  const otherRoot = join(scratch, 'other-root');
  mkdirSync(cloneRoot, { recursive: true });
  mkdirSync(join(otherRoot, 'config'), { recursive: true });
  writeFileSync(join(otherRoot, 'config', 'profile.yml'), 'candidate:\n  full_name: Other\n', 'utf-8');
  writeFileSync(join(cloneRoot, '.env'), `CALLBACK_ROOT=${otherRoot}\n`, 'utf-8');
  const runDoctorClone = (args) => {
    // The root comes from CALLBACK_DATA_DIR alone, so the .env's CALLBACK_ROOT
    // is not shadowed by the environment.
    const env = { ...process.env, CALLBACK_DATA_DIR: cloneRoot };
    delete env.CALLBACK_ROOT;
    delete env.CALLBACK_PROFILE;
    const r = spawnSync(NODE, [join(ROOT, 'engine/doctor.mjs'), ...args], { cwd: scratch, encoding: 'utf-8', timeout: 60000, env });
    if (r.error) throw r.error;
    return args.includes('--json') ? r.stdout : `${r.stdout}${r.stderr}`;
  };
  const cloneHuman = /config\/profile\.yml not found/.test(runDoctorClone([]));
  const cloneJson = JSON.parse(runDoctorClone(['--json'])).missing.includes('config/profile.yml');
  // Agreeing is not enough: both must report from the root doctor started at (the
  // clone, which has no profile), not from the root the .env names (which has one).
  cloneHuman && cloneJson
    ? pass('doctor human output and --json both report the profile missing from the root doctor started at, not the one the .env names')
    : fail(`doctor human says profile missing=${cloneHuman} but --json says missing=${cloneJson} when the .env sets CALLBACK_ROOT`);

  // scan.mjs fixes DATA_ROOT, loads that root's .env, then reads the profile. A
  // CALLBACK_ROOT in the .env must not send the profile read to another root
  // than the one the rest of the scan (portals, history, the .env itself) uses.
  const scanRoot = join(scratch, 'scan-root');
  const scanOther = join(scratch, 'scan-other');
  for (const [dir, country] of [[scanRoot, 'Rootland'], [scanOther, 'Otherland']]) {
    mkdirSync(join(dir, 'config'), { recursive: true });
    writeFileSync(join(dir, 'config', 'profile.yml'), `location:\n  country: ${country}\n`, 'utf-8');
  }
  writeFileSync(join(scanRoot, '.env'), `CALLBACK_ROOT=${scanOther}\n`, 'utf-8');
  const scanEnv = { ...process.env, CALLBACK_DATA_DIR: scanRoot };
  delete scanEnv.CALLBACK_ROOT;
  delete scanEnv.CALLBACK_PROFILE;
  const scanRun = spawnSync(NODE, ['--input-type=module', '-e',
    `const m = await import(${JSON.stringify(pathToFileURL(join(ROOT, 'engine/scan.mjs')).href)}); console.log(m.loadCandidateCountry());`],
  { cwd: scratch, encoding: 'utf-8', timeout: 60000, env: scanEnv });
  scanRun.stdout.trim() === 'Rootland'
    ? pass('scan.mjs reads the profile from the root it fixed at startup, not the one a CALLBACK_ROOT in that root\'s .env names')
    : fail(`scan.mjs read the profile from the wrong root: country=${JSON.stringify(scanRun.stdout.trim())} (expected Rootland); stderr: ${scanRun.stderr.slice(0, 160)}`);

  // checkEnvFileProfile has two guards, and each needs a case that only it catches.
  // A value exported in the shell shadows the .env, so the .env is no split: no
  // warning in either output even with a data-root profile beside it.
  const shadowOut = (args) => {
    const env = { ...process.env, CALLBACK_ROOT: bothRoot, CALLBACK_DATA_DIR: '', CALLBACK_PROFILE: namedProfile };
    const r = spawnSync(NODE, [join(ROOT, 'engine/doctor.mjs'), ...args], { cwd: scratch, encoding: 'utf-8', timeout: 60000, env });
    if (r.error) throw r.error;
    return args.includes('--json') ? r.stdout : `${r.stdout}${r.stderr}`;
  };
  const shadowHuman = shadowOut([]);
  const shadowJson = JSON.parse(shadowOut(['--json']));
  !/\.env sets CALLBACK_PROFILE/.test(shadowHuman) && !shadowJson.warnings.some((w) => /\.env sets CALLBACK_PROFILE/.test(w))
    ? pass('doctor does not warn about a .env override that an exported CALLBACK_PROFILE shadows')
    : fail('doctor warned about a .env override although the shell exports CALLBACK_PROFILE');
  // --target diagnoses another checkout: its .env is not the user's and the
  // variable does not apply to it, so neither output warns about it.
  const targetEnvDir = join(scratch, 'target-env-checkout');
  mkdirSync(join(targetEnvDir, 'config'), { recursive: true });
  writeFileSync(join(targetEnvDir, 'config', 'profile.yml'), 'candidate:\n  full_name: T\n', 'utf-8');
  writeFileSync(join(targetEnvDir, '.env'), `CALLBACK_PROFILE=${namedProfile}\n`, 'utf-8');
  const targetEnvHuman = runDoctor(['--target', targetEnvDir], undefined);
  const targetEnvJson = JSON.parse(runDoctor(['--target', targetEnvDir, '--json'], undefined));
  !/\.env sets CALLBACK_PROFILE/.test(targetEnvHuman) && !targetEnvJson.warnings.some((w) => /\.env sets CALLBACK_PROFILE/.test(w))
    ? pass('doctor --target does not warn about the target checkout\'s .env override')
    : fail('doctor --target warned about a .env override in the target checkout');

  // --target diagnoses another checkout, so CALLBACK_PROFILE does not apply to
  // it: the missing-profile advice is the plain copy, not the variable's, and
  // neither the target's .env nor the shell's override leaks into the verdict.
  const targetDir = join(scratch, 'target-checkout');
  mkdirSync(targetDir, { recursive: true });
  writeFileSync(join(targetDir, '.env'), `CALLBACK_PROFILE=${namedProfile}\n`, 'utf-8');
  const targetOut = runDoctor(['--target', targetDir], namedProfile);
  /config\/profile\.yml not found/.test(targetOut) && !/CALLBACK_PROFILE/.test(targetOut) && /cp config\/profile\.example\.yml/.test(targetOut)
    ? pass('doctor --target does not blame or advise CALLBACK_PROFILE for the target checkout')
    : fail(`doctor --target mentioned CALLBACK_PROFILE for a checkout the variable does not apply to: ${targetOut.split('\n').filter((l) => /profile\.yml|CALLBACK_PROFILE/.test(l)).join(' | ')}`);

  /config\/profile\.yml not found/.test(runDoctor([], undefined))
    ? pass('doctor reports the profile missing when neither the override nor the data root has one')
    : fail('doctor did not report a missing profile with the override unset');

  // ── 3. no hand-built profile path outside the resolver ─────────────────────
  // web/ resolves its own root and carries its own helper; this scan is the
  // core's. career-profile.mjs reads data/career-profile.yml, a different file.
  const EXEMPT = new Set(['engine/path-resolver.mjs']);
  const HAND_BUILT = [
    /(?<!delete\s)process\.env\.CALLBACK_PROFILE(?!\s*=[^=])/,   // a read; deleting it (doctor.mjs, undoing a .env load) is not a path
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
