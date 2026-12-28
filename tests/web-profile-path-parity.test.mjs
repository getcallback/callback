// The web cannot import getProfilePath() (Turbopack's root is web/), so it mirrors it.
// Two deliberate differences: the web's argument is the data root and CALLBACK_PROFILE
// wins, and a relative override resolves against that root, not the cwd.

import { pass, fail, ROOT } from './helpers.mjs';
import { getProfilePath as coreGetProfilePath } from '../engine/path-resolver.mjs';
import { existsSync } from 'fs';
import { join, resolve } from 'path';
import { pathToFileURL } from 'url';

console.log('\nprofile path — web mirror contract');

const MIRROR = join(ROOT, 'web', 'src', 'lib', 'core', 'profile-path.mjs');

// No web/ at all is skipped. web/ without the mirror means it moved, which must fail.
if (!existsSync(join(ROOT, 'web'))) {
  pass('profile path parity skipped: no web/ in this checkout');
} else if (!existsSync(MIRROR)) {
  fail('web/src/lib/core/profile-path.mjs is missing; the web has no profile.yml path resolver to check');
} else {
  const { getProfilePath } = await import(pathToFileURL(MIRROR).href);
  const root = resolve('/fixture/data-root');
  const def = join(root, 'config', 'profile.yml');
  const override = resolve('/fixture/elsewhere/me.yml');
  const cases = [
    ['no override resolves <root>/config/profile.yml', getProfilePath(root, { env: {} }), def],
    ['override wins over the derived root', getProfilePath(root, { env: { CALLBACK_PROFILE: override } }), override],
    ['override is trimmed', getProfilePath(root, { env: { CALLBACK_PROFILE: `  ${override}\n` } }), override],
    ['blank override counts as unset', getProfilePath(root, { env: { CALLBACK_PROFILE: ' \t ' } }), def],
    ['relative override resolves against the root the web passes', getProfilePath(root, { env: { CALLBACK_PROFILE: 'profiles/me.yml' } }), join(root, 'profiles', 'me.yml')],
    ['absolute override is unchanged', getProfilePath(root, { env: { CALLBACK_PROFILE: override } }), override],
  ];
  for (const [label, got, want] of cases) {
    if (got === want) pass(label);
    else fail(`${label}: got ${got}, want ${want}`);
  }
}

console.log('\nprofile path — web mirror against the core helper');

if (!existsSync(join(ROOT, 'web'))) {
  pass('core comparison skipped: no web/ in this checkout');
} else if (!existsSync(MIRROR)) {
  fail('web profile-path mirror is missing; nothing to compare with the core helper');
} else {
  const { getProfilePath: web } = await import(pathToFileURL(MIRROR).href);
  const { mkdirSync, mkdtempSync, realpathSync, rmSync } = await import('fs');
  const { tmpdir } = await import('os');
  const dataRoot = realpathSync(mkdtempSync(join(tmpdir(), 'web-core-profile-parity-')));
  const elsewhere = join(dataRoot, 'elsewhere', 'me.yml');
  const saved = { root: process.env.CALLBACK_ROOT, dir: process.env.CALLBACK_DATA_DIR, profile: process.env.CALLBACK_PROFILE, cwd: process.cwd() };
  const withCore = (profile, cwd, fn) => {
    process.env.CALLBACK_ROOT = dataRoot;
    process.env.CALLBACK_DATA_DIR = '';
    if (profile === undefined) delete process.env.CALLBACK_PROFILE; else process.env.CALLBACK_PROFILE = profile;
    process.chdir(cwd);
    try { return fn(); } finally {
      process.chdir(saved.cwd);
      for (const [k, v] of [['CALLBACK_ROOT', saved.root], ['CALLBACK_DATA_DIR', saved.dir], ['CALLBACK_PROFILE', saved.profile]]) {
        if (v === undefined) delete process.env[k]; else process.env[k] = v;
      }
    }
  };
  try {
    const agree = [
      ['no override', undefined],
      ['an absolute override', elsewhere],
      ['an absolute override with surrounding whitespace', `  ${elsewhere}\n`],
      ['a blank override', ' \t '],
    ];
    for (const [label, profile] of agree) {
      const fromCore = withCore(profile, dataRoot, () => coreGetProfilePath());
      const fromWeb = web(dataRoot, { env: profile === undefined ? {} : { CALLBACK_PROFILE: profile } });
      if (fromCore === fromWeb) pass(`web mirror equals core getProfilePath() for ${label}`);
      else fail(`web mirror and core getProfilePath() differ for ${label}: web ${fromWeb}, core ${fromCore}`);
    }
    // The web's cwd is web/, so it anchors a relative override to the root.
    const cwd = join(dataRoot, 'elsewhere');
    mkdirSync(cwd, { recursive: true });
    const relCore = withCore('profiles/me.yml', cwd, () => coreGetProfilePath());
    const relWeb = web(dataRoot, { env: { CALLBACK_PROFILE: 'profiles/me.yml' } });
    if (relCore === join(cwd, 'profiles', 'me.yml') && relWeb === join(dataRoot, 'profiles', 'me.yml')) {
      pass('a relative override differs on purpose: core resolves it against the cwd, the web against the root it passes');
    } else {
      fail(`relative override: core ${relCore} (want under cwd ${cwd}), web ${relWeb} (want under ${dataRoot})`);
    }
  } finally {
    rmSync(dataRoot, { recursive: true, force: true });
  }
}

// A lexical guard: no file under web/src builds the profile path by hand. Comment lines
// are skipped.

console.log('\nprofile path — no hand-built path under web/src');

const BY_HAND = [
  /["']config["']\s*,\s*["']profile\.yml["']/,   // path.join(root, "config", "profile.yml")
  /\bloadYaml\(\s*["']config\/profile\.yml["']/, // portals.ts's relative loader
  // The whole literal passed to a read or a path builder; labels and error text do not match.
  /\b(?:exists\w*|has|statSync|accessSync|readFileSync|readFile|join|resolve)\([^)]*["'`]config\/profile\.yml["'`]/,
  // Only the helper may read the variable.
  /\bprocess\.env\.CALLBACK_PROFILE\b/,
  /\benv\.CALLBACK_PROFILE\b/,
];
const isComment = (line) => /^\s*(\/\/|\/\*|\*)/.test(line);
const handBuilt = (line) => !isComment(line) && BY_HAND.some((re) => re.test(line));

// The scan must be able to find something.
const probes = [
  ['path.join(root, "config", "profile.yml")', true],
  ['loadYaml("config/profile.yml")', true],
  ['// path.join(root, "config", "profile.yml")', false],
  [' * path.join(root, "config", "profile.yml")', false],
  ['error: "config/profile.yml exists but is not valid YAML"', false],
  ['return fs.existsSync(path.join(root, "config/profile.yml"));', true],
  ['const ok = has("config/profile.yml");', true],
  ['readFileSync(`config/profile.yml`, "utf8")', true],
  ['  "config/profile.yml": "your profile - target roles, comp, location",', false],
  ['["config/profile.yml", "config/profile.yml"],', false],
  ['// existsSync(join(root, "config/profile.yml"))', false],
  ['const p = process.env.CALLBACK_PROFILE?.trim();', true],
  ['const p = env.CALLBACK_PROFILE;', true],
  ['// reads process.env.CALLBACK_PROFILE', false],
];
for (const [line, want] of probes) {
  if (handBuilt(line) === want) pass(`scan classifies: ${line}`);
  else fail(`scan misclassifies (want ${want}): ${line}`);
}

if (existsSync(join(ROOT, 'web', 'src'))) {
  const { execFileSync } = await import('child_process');
  const { readFileSync } = await import('fs');
  let tracked = [];
  try {
    tracked = execFileSync('git', ['ls-files', '-z', '--', 'web/src'], { cwd: ROOT, encoding: 'utf8' })
      .split('\0')
      .filter((f) => /\.(ts|tsx|mjs|js)$/.test(f));
  } catch (err) {
    fail(`could not list tracked web/src files: ${err.message}`);
  }
  const scanned = tracked.filter((f) => f !== 'web/src/lib/core/profile-path.mjs');
  if (scanned.length > 50) pass(`scanned ${scanned.length} tracked web/src files`);
  else fail(`only ${scanned.length} tracked web/src files scanned; an empty scan cannot pass`);
  const offenders = [];
  for (const f of scanned) {
    readFileSync(join(ROOT, f), 'utf8').split('\n').forEach((line, i) => {
      if (handBuilt(line)) offenders.push(`${f}:${i + 1}`);
    });
  }
  if (offenders.length === 0) pass('no web/src file builds config/profile.yml by hand');
  else fail(`hand-built config/profile.yml path (route through getProfilePath): ${offenders.join(', ')}`);
}
