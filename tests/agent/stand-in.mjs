/** A program called `claude` that stands in for the real one. It keeps what each call was told, and does what the test says. */
import { ChildProcess } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const PROGRAM = `#!${process.execPath}
const { linkSync, readFileSync, writeFileSync, readdirSync } = require('node:fs');
const path = require('node:path');
const say = (it) => process.stdout.write(typeof it === 'string' ? it : JSON.stringify(it));
const args = process.argv.slice(2);
const { does: plan, answers, auth } = JSON.parse(readFileSync(path.join(__dirname, 'does.json'), 'utf8'));
if (args[0] === 'auth') { say({ loggedIn: plan.at(-1) !== 'signed out', ...auth }); process.exit(0); }
const input = readFileSync(0, 'utf8');
const after = (name) => args[args.indexOf(name) + 1];
let nth = readdirSync(path.join(__dirname, 'calls')).length;
const whole = path.join(__dirname, process.pid + '.call'); // written first and put in place after, so nobody reads half of it
const keep = (call) => { writeFileSync(whole, call); for (;; nth += 1) try { return linkSync(whole, path.join(__dirname, 'calls', String(nth).padStart(3, '0') + '.json')); } catch (err) { if (err.code !== 'EEXIST') throw err; } }; // two can ask at once
keep(JSON.stringify({ model: after('--model'), system: readFileSync(after('--system-prompt-file'), 'utf8'), prompt: input, web: after('--tools') !== '', schema: after('--json-schema') }));
const does = plan[Math.min(nth, plan.length - 1)];
/** The right shape, and nothing in it is true. */
const made = (s) => s.anyOf ? made(s.anyOf.at(0)) : s.enum ? s.enum[0] : ({ object: () => Object.fromEntries(Object.entries(s.properties ?? {}).map(([key, one]) => [key, made(one)])), array: () => Array.from({ length: s.minItems || 1 }, () => made(s.items ?? {})), number: () => s.minimum ?? 1, integer: () => s.minimum ?? 1, boolean: () => true })[[s.type].flat()[0]]?.() ?? 'Raised 987654 things by 4321%';
const { properties } = JSON.parse(after('--json-schema'));
/** Of the answers of the test, the one to this very question. Two can ask at once, so their order says nothing. */
const fitting = answers.find((one) => one && Object.keys(one).every((key) => key in properties));
const REFUSES = 'This request appears to violate our Usage Policy.';
const FAILS = {
  refuses: REFUSES,
  fits: REFUSES,
  limit: "You've hit your session limit · resets 3:30am (Asia/Kolkata)",
  'no fable left': "You've reached your Fable limit for this week. Switch models?",
  'costs extra': 'Fable 5.2 requires usage credits · /model to pick another model',
  'signed out': 'Not logged in · Please run /login',
  busy: 'API Error: 529 overloaded_error',
  offline: 'API Error: Connection error. ENOTFOUND',
};
/** With the web on, the real one also gives its steps. Here one search found all that the answer says. */
const found = (it) => [{ type: 'user', message: { content: [{ type: 'tool_result', content: JSON.stringify(it) }] } }, { type: 'result', structured_output: it, usage: {} }];
if (does === 'answers') { const it = answers[Math.min(nth, answers.length - 1)]; say(after('--tools') ? found(it) : { structured_output: it, usage: {} }); }
else if (does === 'fits' && fitting) say({ structured_output: fitting, usage: {} });
else if (does === 'made up') say({ structured_output: made(JSON.parse(after('--json-schema'))), usage: {} });
else if (does === 'broken') say('{"structured_output": {"half');
else if (does === 'nothing') process.exit(1);
else if (does === 'too slow') setTimeout(() => {}, 60_000);
else { say({ is_error: true, result: FAILS[does] }); process.exit(1); }
`;

/** `does`: what each call does, or a list of it, call by call, and then the last of it again and again.
 * `auth`: what else it says of the sign-in, such as the plan.
 * @returns {{ now: (does: string | string[], answers?: object[], auth?: object) => void, told: () => { model: string, system: string, prompt: string, web: boolean, schema: string }[] }} */
export function standIn(t, does = 'refuses') {
  const dir = mkdtempSync(path.join(tmpdir(), 'stand-in-'));
  const before = { PATH: process.env.PATH, ANTHROPIC_BASE_URL: process.env.ANTHROPIC_BASE_URL };
  const now = (what, answers = [], auth = {}) => { rmSync(path.join(dir, 'calls'), { recursive: true, force: true }); mkdirSync(path.join(dir, 'calls')); writeFileSync(path.join(dir, 'does.json'), JSON.stringify({ does: [what].flat(), answers, auth })); };
  writeFileSync(path.join(dir, 'claude'), PROGRAM);
  chmodSync(path.join(dir, 'claude'), 0o755);
  writeFileSync(path.join(dir, 'package.json'), '{"type":"commonjs"}');
  now(does);
  // With an address of its own nobody looks whether Anthropic can be reached, so no test needs the internet.
  Object.assign(process.env, { PATH: [dir, process.env.PATH].join(path.delimiter), ANTHROPIC_BASE_URL: 'http://127.0.0.1:9' });
  if (process.platform === 'win32') { // which starts no program from a script like this one
    const start = ChildProcess.prototype.spawn;
    t.mock.method(ChildProcess.prototype, 'spawn', function spawn(options) {
      return start.call(this, options.file === 'claude' ? { ...options, file: process.execPath, args: [process.execPath, path.join(dir, 'claude'), ...options.args.slice(1)] } : options);
    });
  }
  t.after(() => {
    for (const [name, value] of Object.entries(before)) if (value === undefined) delete process.env[name]; else process.env[name] = value;
    rmSync(dir, { recursive: true, force: true });
  });
  return { now, told: () => readdirSync(path.join(dir, 'calls')).sort().map((name) => JSON.parse(readFileSync(path.join(dir, 'calls', name), 'utf8'))) };
}
