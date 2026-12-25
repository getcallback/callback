// tests/profile-path-override-readers.test.mjs — the core .mjs readers of
// config/profile.yml follow CALLBACK_PROFILE, and fall back to the data root, not
// the cwd. The web app has its own helper and test; the mode prompts
// that tell an agent to read config/profile.yml are outside it.
// batch/batch-runner.sh is covered by tests/batch-runner-profile-override.test.mjs.
//
// tests/profile-path-override.test.mjs pins the resolver and the doctor.mjs
// reproduction. This file runs the REAL modules that used to build the data-root
// path themselves, because "the resolver is correct" says nothing about whether
// each module calls it.
//
// How a module is observed: it runs in a child process with a preload that
// records every profile.yml path the child touches (existsSync / statSync /
// readFileSync / fs.promises, which is how every reader here opens the file).
// The data root holds profile A; CALLBACK_PROFILE names profile B; the cwd is
// a third, empty directory. The assertion is on the SET of paths touched:
//   - override set   -> exactly {B}. Any module still on the data-root path adds A.
//   - override unset -> exactly {A}. Any module still on a cwd-relative path
//                       touches the decoy cwd instead of the data root.
// Recording the set, rather than stopping at the first hit, is what catches a
// module that reads the right file at one site and the wrong one at another.
import { pass, fail, rmSync, ROOT, NODE } from './helpers.mjs';
import { spawn, spawnSync } from 'child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, realpathSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { pathToFileURL } from 'url';

console.log('\nCALLBACK_PROFILE — every reader follows the override');

const failOnce = (msg) => { fail(msg); process.exitCode = 1; };

const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'callback-profile-readers-')));
const dataRoot = join(scratch, 'data-root');
const decoyCwd = join(scratch, 'decoy-cwd');
const explicitRoot = join(scratch, 'explicit-root');
const profileA = join(dataRoot, 'config', 'profile.yml');
const profileB = join(scratch, 'named-profile-B.yml');
const profileE = join(explicitRoot, 'config', 'profile.yml');

for (const dir of [join(dataRoot, 'config'), join(dataRoot, 'data'), join(dataRoot, 'output'), join(dataRoot, 'modes'),
  decoyCwd, join(explicitRoot, 'config'), join(explicitRoot, 'output')]) {
  mkdirSync(dir, { recursive: true });
}
const profileBody = (tag) => `candidate:\n  full_name: ${tag}\n  email: ${tag.toLowerCase()}@example.com\n` +
  `page_format: a4\ntarget_roles:\n  primary:\n    - ${tag.toLowerCase()}-role\n` +
  'compensation:\n  target_range: "100000"\n';
writeFileSync(profileA, profileBody('Alpha'), 'utf-8');
writeFileSync(profileB, profileBody('Bravo'), 'utf-8');
writeFileSync(profileE, profileBody('Echo'), 'utf-8');
writeFileSync(join(dataRoot, 'cv.md'), '# Alpha Person\n\n## Skills\nNode.js\n', 'utf-8');
writeFileSync(join(dataRoot, 'data', 'applications.md'),
  '# Applications Tracker\n\n| # | Date | Company | Role | Score | Status | PDF | Report | Notes |\n' +
  '|---|------|---------|------|-------|--------|-----|--------|-------|\n', 'utf-8');
for (const mode of ['_shared.md', '_profile.md']) writeFileSync(join(dataRoot, 'modes', mode), '# mode\n', 'utf-8');
writeFileSync(join(dataRoot, 'input.html'), '<html><body><h1>Alpha Person</h1></body></html>', 'utf-8');
writeFileSync(join(dataRoot, 'output', 'applied.pdf'), 'pdf', 'utf-8');
writeFileSync(join(scratch, 'payload.json'), JSON.stringify({
  lang: 'en',
  candidate: { name: 'Test Candidate', email: 'test@example.com' },
  summary: 's', competencies: ['Testing'],
  experience: [{ company: 'Test Co', role: 'Engineer', dates: '2026', bullets: ['Built.'] }],
  projects: [], education: [{ title: 'BSc', org: 'U', year: '2025' }],
  certifications: [], skills: [{ category: 'Tools', items: ['Node.js'] }],
}), 'utf-8');

// The preload. Appends one line per profile.yml path a child touches; it never
// changes what the child sees.
const tracer = join(scratch, 'trace-profile-reads.mjs');
writeFileSync(tracer, `
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
const log = process.env.TRACE_LOG;
const append = fs.appendFileSync;
const hit = (p) => {
  if (typeof p !== 'string' && !(p instanceof URL) && !Buffer.isBuffer(p)) return;
  const s = String(p);
  if (/(^|[\\\\/])(profile\\.yml|named-profile-B\\.yml)$/.test(s)) append(log, s + '\\n');
};
for (const n of ['readFileSync', 'existsSync', 'statSync', 'openSync', 'accessSync']) {
  const o = fs[n];
  fs[n] = function (p, ...a) { hit(p); return o.call(this, p, ...a); };
}
for (const n of ['readFile', 'access', 'stat']) {
  const o = fs.promises[n];
  fs.promises[n] = function (p, ...a) { hit(p); return o.call(this, p, ...a); };
}
syncBuiltinESMExports();
// Only loopback may be reached, so a reader that gets as far as a request fails
// fast instead of going out.
const realFetch = globalThis.fetch;
globalThis.fetch = function (input, ...a) {
  const url = String(input && input.url ? input.url : input);
  let host = '';
  try { host = new URL(url).hostname; } catch { /* not a URL: blocked below */ }
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(host)) return Promise.reject(new TypeError('offline test: blocked ' + url));
  return realFetch.call(this, input, ...a);
};
`, 'utf-8');

let logCounter = 0;
/**
 * Run a module in a child and return the sorted set of profile paths it touched.
 * @param {string[]} argv node arguments after the preload
 * @param {{override: boolean, cwd?: string, dotEnvDir?: string}} opts dotEnvDir: name the
 *   override only in <dotEnvDir>/.env, with the variable absent from the environment
 */
function touched(argv, { override, cwd = decoyCwd, dotEnvDir }) {
  const log = join(scratch, `trace-${++logCounter}.log`);
  writeFileSync(log, '');
  const env = {
    ...process.env,
    TRACE_LOG: log,
    CALLBACK_ROOT: dataRoot,
    CALLBACK_DATA_DIR: '',
    CALLBACK_TRACKER: '',
    CALLBACK_PROFILE: override ? profileB : '',
  };
  // dotenv never overrides a key that is already set, even to an empty string.
  if (dotEnvDir) delete env.CALLBACK_PROFILE;
  const dotEnvFile = dotEnvDir ? join(dotEnvDir, '.env') : null;
  if (dotEnvFile) writeFileSync(dotEnvFile, `CALLBACK_PROFILE=${profileB}\n`, 'utf-8');
  return new Promise((resolveRun) => {
    const child = spawn(NODE, ['--import', pathToFileURL(tracer).href, ...argv], { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { out += d; });
    const timer = setTimeout(() => child.kill('SIGKILL'), 90_000);
    child.on('close', (code) => {
      clearTimeout(timer);
      if (dotEnvFile) rmSync(dotEnvFile, { force: true });
      const paths = [...new Set(readFileSync(log, 'utf-8').split('\n').filter(Boolean))].sort();
      resolveRun({ paths, code, out });
    });
  });
}

const module = (file) => pathToFileURL(join(ROOT, file)).href;
const inline = (code) => ['--input-type=module', '-e', code];
const cli = (file, ...args) => [join(ROOT, file), ...args];

// [class, label, argv]
const SUBJECTS = [
  // pdf / cv builders
  ['builders', 'generate-pdf.mjs (single document)', cli('engine/generate-pdf.mjs', join(dataRoot, 'input.html'), join(dataRoot, 'output', 'single.pdf'))],
  ['builders', 'generate-pdf.mjs (injectPrintPageCss, no format)', inline(`const m = await import(${JSON.stringify(module('engine/generate-pdf.mjs'))}); m.injectPrintPageCss('<html><head></head><body></body></html>');`)],
  ['builders', 'engine/build-cv-html.mjs', cli('engine/build-cv-html.mjs', join(scratch, 'payload.json'), join(scratch, 'out.html'))],
  ['builders', 'theme-style.mjs (default arguments)', inline(`const m = await import(${JSON.stringify(module('engine/theme-style.mjs'))}); m.readStyleTokens(); m.readCvSectionOrder();`)],
  // analyzers
  ['analyzers', 'engine/salary-gap.mjs', cli('engine/salary-gap.mjs')],
  // the modules that already honored the override, now routed through the resolver
  ['resolver users', 'engine/cv-templates.mjs', inline(`const m = await import(${JSON.stringify(module('engine/cv-templates.mjs'))}); m.loadProfileDefault();`)],
  ['resolver users', 'engine/validate-profile.mjs', cli('engine/validate-profile.mjs')],
  ['resolver users', 'engine/github-evidence.mjs', cli('engine/github-evidence.mjs')],
  ['resolver users', 'scan.mjs (country, re-apply windows)', inline(`const m = await import(${JSON.stringify(module('engine/scan.mjs'))}); m.loadCandidateCountry(); m.loadReApplyWindows();`)],
  ['resolver users', 'engine/followup-cadence.mjs', cli('engine/followup-cadence.mjs')],
  ['resolver users', 'company-history.mjs (resolveRegion)', inline(`const m = await import(${JSON.stringify(module('engine/company-history.mjs'))}); m.resolveRegion();`)],
];

try {
  for (const [group, label, argv] of SUBJECTS) {
    const named = await touched(argv, { override: true });
    named.paths.length === 1 && named.paths[0] === profileB
      ? pass(`${group}: ${label} reads the profile CALLBACK_PROFILE names, and only that one`)
      : failOnce(`${group}: ${label} touched ${JSON.stringify(named.paths.map((p) => p.replace(scratch, '<scratch>')))} with the override set; expected only <scratch>/named-profile-B.yml (exit ${named.code})`);

    const fallback = await touched(argv, { override: false });
    fallback.paths.length === 1 && fallback.paths[0] === profileA
      ? pass(`${group}: ${label} falls back to the data root profile when the override is unset`)
      : failOnce(`${group}: ${label} touched ${JSON.stringify(fallback.paths.map((p) => p.replace(scratch, '<scratch>')))} with the override unset; expected only <scratch>/data-root/config/profile.yml (exit ${fallback.code})`);
  }

  // An override named only in a .env reaches the readers that load one: scan.mjs from
  // the data root, the evaluators and openai-tailor.mjs from the working directory.
  // The cases above export the variable, so they cannot see a regression in that
  // loading order. (openrouter-runner.mjs loads the code root's .env, which a test
  // must not write to, so it is covered by the exported-variable case above.)
  const bySubject = new Map(SUBJECTS.map(([, label, argv]) => [label, argv]));
  for (const [label, dotEnvDir] of [
    ['scan.mjs (country, re-apply windows)', dataRoot],
  ]) {
    const fromEnv = await touched(bySubject.get(label), { override: false, dotEnvDir });
    fromEnv.paths.length === 1 && fromEnv.paths[0] === profileB
      ? pass(`.env: ${label} reads the profile a .env names, with the variable not exported`)
      : failOnce(`.env: ${label} touched ${JSON.stringify(fromEnv.paths.map((p) => p.replace(scratch, '<scratch>')))} when only ${dotEnvDir.replace(scratch, '<scratch>')}/.env names the profile; expected only <scratch>/named-profile-B.yml (exit ${fromEnv.code})`);
  }

  // The preload's fetch guard is what keeps the evaluator children offline.
  const blocked = await touched(inline("try { await fetch('https://example.com/'); console.log('REACHED'); } catch (e) { console.log(String(e.message)); }"), { override: false });
  /offline test: blocked https:\/\/example\.com/.test(blocked.out) && !/REACHED/.test(blocked.out)
    ? pass('the test preload blocks a request to a non-loopback host')
    : failOnce(`the test preload let a non-loopback request through: ${blocked.out.slice(0, 120)}`);

  // generate-pdf's renderHtmlToPdf: a caller that names its own workspace has said
  // which profile it means, so the override does not redirect it; a caller that
  // names none renders in the default workspace, where the override applies.
  // The profile is read before the page opens, so the browser here only has to get
  // that far: it stops at newPage(), which keeps the check independent of whether a
  // Chromium is installed (CI's test job has none).
  const render = (workspaceRootArg) => inline(`
    const { renderHtmlToPdf } = await import(${JSON.stringify(module('engine/generate-pdf.mjs'))});
    const launchBrowser = async () => ({
      newPage: async () => { throw new Error('probe: stopped at newPage()'); },
      close: async () => {},
    });
    await renderHtmlToPdf('<html><body><h1>Probe</h1></body></html>', ${JSON.stringify(join(workspaceRootArg ?? dataRoot, 'output', 'render-probe.pdf'))},
      { launchBrowser${workspaceRootArg ? `, workspaceRoot: ${JSON.stringify(workspaceRootArg)}` : ''} });
  `);
  const explicit = await touched(render(explicitRoot), { override: true });
  explicit.paths.length === 1 && explicit.paths[0] === profileE
    ? pass('builders: renderHtmlToPdf with an explicit workspaceRoot reads that workspace profile, not the override')
    : failOnce(`builders: renderHtmlToPdf({workspaceRoot}) touched ${JSON.stringify(explicit.paths.map((p) => p.replace(scratch, '<scratch>')))}; expected only <scratch>/explicit-root/config/profile.yml (exit ${explicit.code})`);
  const defaulted = await touched(render(null), { override: true });
  defaulted.paths.length === 1 && defaulted.paths[0] === profileB
    ? pass('builders: renderHtmlToPdf with no workspaceRoot reads the profile CALLBACK_PROFILE names')
    : failOnce(`builders: renderHtmlToPdf() touched ${JSON.stringify(defaulted.paths.map((p) => p.replace(scratch, '<scratch>')))}; expected only <scratch>/named-profile-B.yml (exit ${defaulted.code})`);

  // 3b. generate-pdf renders in the tracker workspace, which CALLBACK_TRACKER can
  // move off the data root. With no override it reads that workspace's profile; an
  // override that is set wins even when it names the data-root profile itself, so
  // "is an override set" cannot be inferred by comparing paths.
  const pdfRoot = join(scratch, 'pdf-data-root');
  const pdfWorkspace = join(scratch, 'pdf-workspace');
  for (const dir of [join(pdfRoot, 'config'), join(pdfWorkspace, 'config'), join(pdfWorkspace, 'data')]) mkdirSync(dir, { recursive: true });
  writeFileSync(join(pdfRoot, 'config', 'profile.yml'), 'page_format: a4\n', 'utf-8');
  writeFileSync(join(pdfWorkspace, 'config', 'profile.yml'), 'page_format: letter\n', 'utf-8');
  writeFileSync(join(pdfWorkspace, 'data', 'applications.md'), '# Applications Tracker\n', 'utf-8');
  const sheetFor = (profileEnv) => spawnSync(NODE, ['--input-type=module', '-e',
    `const m = await import(${JSON.stringify(module('engine/generate-pdf.mjs'))}); console.log(m.injectPrintPageCss('<html><head></head><body></body></html>'));`], {
    cwd: decoyCwd, encoding: 'utf-8', timeout: 60_000,
    env: { ...process.env, CALLBACK_ROOT: pdfRoot, CALLBACK_DATA_DIR: '', CALLBACK_TRACKER: join(pdfWorkspace, 'data', 'applications.md'), CALLBACK_PROFILE: profileEnv },
  }).stdout;
  const pageSize = (css) => (css.match(/size:\s*(A4|Letter)/i) || [])[1];
  const unsetSheet = pageSize(sheetFor(''));
  const namingDataRoot = pageSize(sheetFor(join(pdfRoot, 'config', 'profile.yml')));
  unsetSheet === 'Letter'
    ? pass('builders: generate-pdf with no override reads the tracker workspace profile')
    : failOnce(`builders: generate-pdf with no override used sheet ${unsetSheet}, expected Letter from the tracker workspace profile`);
  namingDataRoot === 'A4'
    ? pass('builders: generate-pdf honors an override that names the data-root profile itself')
    : failOnce(`builders: generate-pdf ignored CALLBACK_PROFILE naming the data-root profile: sheet ${namingDataRoot}, expected A4`);
} catch (e) {
  failOnce(`profile-path readers suite crashed: ${e.stack || e.message}`);
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
