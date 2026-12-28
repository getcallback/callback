import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import { format } from 'node:util';
import { loadYaml } from '../../web/src/lib/core/yaml-document.mjs';
import { askClaude } from '../../agent/claude.mjs';
import { morning } from '../../agent/morning.mjs';
import { readProfile } from '../../agent/person.mjs';
import { run } from '../../agent/run.mjs';
import { setStatus } from '../../agent/status.mjs';
import { addWork, reasonFor, runQueue, sayWhy } from '../../agent/work.mjs';

const THEIRS = ['Nilima', 'Harrow', 'nilima.harrow@example.org', '90000 12345', '4150000', '41.5 lakh', 'Rebuilt the billing service of Fernway'];
const CV = `# Nilima Harrow\n\nnilima.harrow@example.org | +91 90000 12345\n\n- Rebuilt the billing service of Fernway, which now closes a month in two days.\n`;
const PROFILE = `candidate:\n  full_name: Nilima Harrow\n  email: nilima.harrow@example.org\n  phone: "+91 90000 12345"\ncompensation:\n  minimum: 4150000\n`;

/** What Claude Code gives back, one reply for each call. */
const claude = (reply) => () => {
  const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), stdin: new PassThrough(), kill() {} });
  child.stdout.on('end', () => child.emit('close', 0));
  child.stdout.end(typeof reply === 'string' ? reply : JSON.stringify(reply));
  child.stderr.end();
  return child;
};
const ask = (reply, check) => askClaude({ task: 'read_job', system: CV, prompt: CV, schema: {}, log: false, sleep: async () => {}, spawnFn: claude(reply), check });

test('no log holds their name, contact details, pay or a line of their CV, and each still says what failed', async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'callback-'));
  t.after(() => { rmSync(root, { recursive: true, force: true }); process.exitCode = 0; });
  for (const folder of ['config', 'data']) mkdirSync(path.join(root, folder));
  writeFileSync(path.join(root, 'cv.md'), CV);
  const profile = (text) => writeFileSync(path.join(root, 'config', 'profile.yml'), text);
  profile(PROFILE);
  let log = '';
  for (const name of ['log', 'info', 'warn', 'error']) t.mock.method(console, name, (...said) => { log += `${format(...said)}\n`; });

  const fails = {
    'a draft that my checks refused': [() => ask({ is_error: false, structured_output: { cv: CV } }, () => `"Rebuilt the billing service of Fernway" is not in their history.`), /each draft failed one of my own checks/],
    'an answer in words of its own': [() => ask({ is_error: false, result: `I cannot write this for ${CV}` }), /did not answer in the way I asked/],
    'an answer that was cut off': [() => ask(`{"structured_output": {"cv": ${JSON.stringify(CV)}`), /stopped before it finished/],
    'a script that was given their words': [() => setStatus(root, '--report', '7', 'Offer', '--note', 'They pay me 41.5 lakh now'), /set-status\.mjs stopped with/],
    'a script that prints their CV and fails': [() => run(process.execPath, ['-e', `console.log(${JSON.stringify(CV)}); throw new Error(${JSON.stringify(CV)});`]), /stopped with 1/],
    'a program that is not there': [() => run('no-such-program', [CV]), /no-such-program stopped with ENOENT/],
  };
  for (const [what] of Object.entries(fails)) addWork({ kind: 'cv', subject: what, label: what }, root);
  await runQueue(({ subject }) => fails[subject][0](), root, { idleMs: 1 });
  await morning(root, { look: async (_root, part) => { await part('Finding and reading jobs', fails['a draft that my checks refused'][0]); return {}; }, start: () => {}, alert: async () => {}, everyMs: 1 });

  profile(`${PROFILE} bad: [\n`); // a slip in a file they changed by hand
  for (const read of [() => readProfile(root), () => loadYaml(`${PROFILE} bad: [\n`)]) try { read(); assert.fail('it was read'); } catch (err) { sayWhy(err); }

  const full = await run(process.execPath, ['-e', 'throw new Error("ENOSPC: no space left on device, write")']).catch((err) => err);
  assert.match(reasonFor(full), /^There is no room left on this computer/, 'what stopped it is no fault of what it was given');
  assert.equal(full.message, reasonFor(full));
  assert.match(full.stack, /stopped with ENOSPC/);

  for (const [, said] of Object.values(fails)) assert.match(log, said);
  assert.match(log, /YAMLException: .+ \(\d+:\d+\)/);
  assert.deepEqual(THEIRS.filter((words) => log.includes(words)), [], log);
});
