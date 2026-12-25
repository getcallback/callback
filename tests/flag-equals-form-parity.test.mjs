// tests/flag-equals-form-parity.test.mjs — `--flag=value` must mean the same
// thing as `--flag value` in doctor.mjs.
//
// engine/lib/cli-flags.mjs's validateFlags() accepts `--target=<path>` whenever
// `--target` is a declared value flag, but the script then read the value with
// `argv.indexOf('--flag')`, which cannot see the `=` form. The value was
// dropped and the default ran, at exit 0: `doctor.mjs --target=<dir>` diagnosed
// the current checkout, not <dir>.
//
// Every case runs both spellings and asserts they agree, so a fix to one form
// that breaks the other fails here too. Synthetic data only, in a tmpdir.
//
// Auto-discovered by test-all.mjs (tests/**/*.test.mjs) and imported
// in-process, so it must never exit the process itself — only pass()/fail().
import { pass, fail, NODE, ROOT } from './helpers.mjs';
import { join } from 'path';
import { spawnSync } from 'child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'fs';
import { tmpdir } from 'os';

console.log('\n🧪 Testing --flag=value parity (doctor)...');

const sandbox = mkdtempSync(join(tmpdir(), 'co-flag-equals-'));

/** Spawn a script with a sandboxed data root. */
function run(script, args, dataRoot) {
  const res = spawnSync(NODE, [join(ROOT, script), ...args], {
    cwd: ROOT, encoding: 'utf-8', timeout: 60000, stdio: ['pipe', 'pipe', 'pipe'],
    env: { ...process.env, CALLBACK_ROOT: dataRoot, CALLBACK_DATA_DIR: '', CALLBACK_TRACKER: '' },
  });
  return { code: res.status, stdout: res.stdout || '', stderr: res.stderr || '' };
}

const parseJson = (text) => { try { return JSON.parse(text); } catch { return null; } };

try {
  // ── doctor.mjs --target ──────────────────────────────────────────────
  // The doctor starts with its data root on an EMPTY directory; the target
  // has cv.md. Only a target that is actually read drops cv.md from missing.
  {
    const startRoot = join(sandbox, 'doctor-start');
    const target = join(sandbox, 'doctor-target');
    mkdirSync(startRoot);
    mkdirSync(target);
    writeFileSync(join(target, 'cv.md'), '# Synthetic CV\n');

    const spaced = parseJson(run('engine/doctor.mjs', ['--json', '--target', target], startRoot).stdout);
    const equals = parseJson(run('engine/doctor.mjs', ['--json', `--target=${target}`], startRoot).stdout);
    if (spaced && !spaced.missing.includes('cv.md')) pass('doctor --target <dir> diagnoses <dir>');
    else fail(`doctor --target <dir> output: ${JSON.stringify(spaced)}`);
    if (equals && !equals.missing.includes('cv.md')) pass('doctor --target=<dir> diagnoses <dir>, not the starting root');
    else fail(`doctor --target=<dir> reported cv.md missing (read the wrong root): ${JSON.stringify(equals?.missing)}`);
  }
} finally {
  rmSync(sandbox, { recursive: true, force: true, maxRetries: 10 });
}
