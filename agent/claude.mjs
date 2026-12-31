/**
 * Ask Claude for one checked answer, on the user's own Claude subscription. The model gets no project settings and no memory: it sees the text it is given and must answer in the JSON shape
 * the caller asks for. So a job post can never make it do anything, and text such as "@/some/file" or "/command" in one stays text.
 * Only a task marked `web` in models.mjs may search the internet, and such a task must never be given the user's CV or notes.
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { clockAt } from '../web/src/lib/applications.mjs';
import { dayWords } from '../web/src/lib/interviews/words.mjs';
import { claudeEnv, fableNow, notRefused, setFableAway, setOld, setRefused } from './account.mjs';
import { noteCall } from './claude-calls.mjs';
import { emptied, inFull, problems } from './grounding.mjs';
import { canBeFable, modelFor } from './models.mjs';
import { NO_BOARDS, NO_LINE, OFFLINE, whileOnline } from './online.mjs';

// Claude Code tells every call the account's email. A search goes to the search engine only; opening a
// page would let a hostile one ask for an address with that email in it, so no task may open pages.
const WEB_TOOLS = 'WebSearch';
const LIMIT_RE = /(?:hit|reached) your .{0,40}limit|(?:usage|hour|weekly|session) limit reached/i;
const REFUSED_RE = /usage policy|safeguards flagged|can't help with this|content filtering|unable to respond to this request/i;
const OLD_RE = /Claude Code [\d.]+ (?:does not support this model|or later is required)|older than the minimum version|claude_code_version_too_old/i; // code.claude.com/docs/en/errors
const BEHIND_RE = /issue with the selected model|\bmodel '[^']*' not found|is not available with the .{0,30}plan|requires usage credits|unknown option '--/i; // the same page, and what the program says of an option it no longer has
/** What Claude Code says when the plan they signed in with has no Claude Code in it: the free one, and one that has ended. */
const NO_PLAN_RE = /Claude Code isn['’]t included in your plan|can['’]t use your Claude subscription/i;
const MODEL_RE = /\b(Opus|Sonnet)(?: weekly)? limit/; // a limit for one model names it, and the other models go on
const RESET_RE = /(?:resets?|until)\s+(?:at\s+)?([^·\n.(]+)/i; // without the "(Europe/Paris)" after it: it is this computer's own time

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const [MONTH, DAY] = [`(${MONTHS.join('|')})[a-z]*`, '(\\d{1,2})'];
const TIME_RE = new RegExp(`(?:\\b(?:${MONTH} ${DAY}|${DAY} ${MONTH})(?:,? (\\d{4}))?,? (?:at )?)?\\b(\\d{1,2})(?::(\\d\\d))?\\s*([ap])m\\b`, 'i');
const HOUR_MS = 60 * 60_000;
/** When a used-up account is back, and whether its day was said, from Claude Code's words or from mine: "5:36pm", "Jan 4, 2027 at 3:30am", "Mon 4 Jan at 3:30 am". Null when they hold no time. @param {string | null} resets */
export function backAt(resets, now = new Date()) {
  const [, month, day, dayFirst, monthLast, year, hour, minute = 0, half] = resets?.match(TIME_RE) ?? [];
  if (!hour) return null;
  const [named, at] = [month ?? monthLast, new Date(now)];
  if (named) at.setFullYear(year ?? now.getFullYear(), MONTHS.indexOf(named.toLowerCase()), Number(day ?? dayFirst));
  at.setHours((hour % 12) + (half.toLowerCase() === 'p' ? 12 : 0), minute, 5, 0);
  // It names the year only when that is another one, and no day when it is soon. A time long past is therefore tomorrow's, or next year's.
  if (!year && now - at > HOUR_MS) named ? at.setFullYear(at.getFullYear() + 1) : at.setDate(at.getDate() + 1);
  return { at, dated: Boolean(named) };
}
/** That time as the app says one: "5:36 pm", "Mon 4 Jan at 3:30 am". Work keeps these words, so they never say "tomorrow". @param {string} resets */
export function backWords(resets, now = new Date()) {
  const back = backAt(resets, now);
  if (!back) return resets;
  const { at, dated } = back;
  const before = new Date(at.getFullYear(), at.getMonth(), at.getDate() - 7); // seen from a week before, a day has its own name
  return `${dated && at.toDateString() !== now.toDateString() ? `${dayWords(at.toLocaleDateString('en-CA'), before)} at ` : ''}${clockAt(at)}`;
}

/** The account's allowance is used up, or only what it has for one `model`. Retrying before `resets` cannot work. */
export class ClaudeLimitError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ClaudeLimitError';
    this.model = message.match(MODEL_RE)?.[1] ?? null;
    this.resets = message.match(RESET_RE)?.[1]?.trim() ?? null;
  }
}

export const OUT = 'Claude is signed out.';
export const SIGNED_OUT = `${OUT} Sign in, then try again.`; // on the screen, "Sign in" is the link (`Said`)
export const BUSY = 'Claude is busy right now.';
export const MISSING = 'Claude Code is not on this computer.';
export const OLD = 'Claude Code has to be updated.';
/** A model that is retired, or an option that is gone. Only a newer Callback asks for others. */
export const BEHIND = 'Callback has to be updated.';
/** Claude could be asked, and I leave the rest of the plan to them (plan-left.mjs). Only work that I began waits for it. What follows it says when it goes on. */
export const PAUSED = 'I paused my own work, because less than 30% of your Claude plan is left.';
/** Why Claude cannot be asked anything for now, besides a used-up account: what the error is called, what is said while work waits, and what is said when nothing waits. Nobody but them can update Callback, so that one says where at once. */
const AWAY = [['signedOut', OUT, SIGNED_OUT], ['offline', NO_LINE, OFFLINE, NO_BOARDS], ['busy', BUSY, `${BUSY} Try again in a few minutes.`], ['missing', MISSING, `${MISSING} The Settings page says how to add it.`],
  ['old', OLD, `${OLD} The Settings page says how.`], ['behind', `${BEHIND} The Settings page says how.`, `${BEHIND} The Settings page says how. If you have the newest version already, your Claude plan does not include the model I need for this.`, BEHIND]]; // the last is how work from before an update says it
const away = (name, cause) => Object.assign(new Error(AWAY.find(([known]) => known === name)[2], { cause }), { [name]: true });
/** The same reason again from words that hold it: what a script said last, or what a piece of work waits for. Null when it is another one. */
export function awayIn(text, cause) {
  const paused = text.match(new RegExp(`${PAUSED}[^\\n]*`))?.[0];
  if (paused) return Object.assign(new Error(paused, { cause }), { paused: true });
  const [used, model = '', until] = text.match(/Claude (?:account|plan) is used up(?: for (Opus|Sonnet))?(?: until (.+?))?\.\s*$/m) ?? [];
  if (used) return new ClaudeLimitError(`${model} limit${until ? ` · resets ${until}` : ''}`);
  const [name] = AWAY.find(([, ...words]) => words.some((said) => text.includes(said))) ?? [];
  return name ? away(name, cause) : null;
}
/** This passes, or they can put it right in one place, whatever I was doing. So work waits for it and goes on by itself. */
export const claudeIsAway = (err) => err instanceof ClaudeLimitError || err.paused === true || AWAY.some(([name]) => err[name]);
/** How a call that gave no answer ended, in one word for the list of calls. */
const endOf = (err) => (err instanceof ClaudeLimitError ? 'limit' : [...AWAY.map(([name]) => name), 'slow', 'refused'].find((name) => err[name]) ?? 'failed');
export const whyAway = (err) => (err.paused && err.message) || (AWAY.find(([name]) => err[name])?.[1] ?? `Your Claude plan is used up${err.model ? ` for ${err.model}` : ''}${err.resets ? ` until ${backWords(err.resets)}` : ''}.`);

function isLimitMessage(text) {
  return LIMIT_RE.test(String(text ?? ''));
}

function runCli(args, input, { env, timeoutMs, signal, spawnFn = spawn }) {
  return new Promise((resolve, reject) => {
    const child = spawnFn('claude', args, { env, cwd: tmpdir(), stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true }); // the folder's path is in the prompt, so not theirs
    let out = '';
    let err = '';
    const timer = setTimeout(() => {
      child.kill('SIGTERM');
      reject(Object.assign(new Error('Claude took too long to answer. Try again.'), { slow: true }));
    }, timeoutMs);
    signal?.addEventListener('abort', () => { clearTimeout(timer); child.kill('SIGTERM'); reject(signal.reason); }, { once: true });
    child.stdout.setEncoding('utf8').on('data', (text) => { out += text; }); // a letter such as ₹ can arrive in two pieces
    child.stderr.setEncoding('utf8').on('data', (text) => { err += text; });
    child.on('error', (e) => { clearTimeout(timer); reject(e.code === 'ENOENT' ? away('missing', e) : e); });
    child.on('close', (code) => { clearTimeout(timer); resolve({ code, out, err }); });
    child.stdin.on('error', () => {}); // a child that exits early closes stdin; `close` reports why
    child.stdin.end(input);
  });
}

const running = (pid) => { try { process.kill(pid, 0); return true; } catch (err) { return err.code === 'EPERM'; } };
function clearFolders(of) {
  for (const name of readdirSync(tmpdir())) {
    const pid = Number(name.match(/^callback-(\d+)-/)?.[1]);
    try { if (pid && of(pid)) rmSync(path.join(tmpdir(), name), { recursive: true, force: true }); } catch { /* another account's */ }
  }
}
let tidies = false;

/** The system prompt holds their CV and what pay they would take, and every account on a computer can read a command line. So it goes in a file only they can open. A stop clears it, and the next call clears what a killed process left. */
function privateFile(text) {
  if (!tidies) {
    tidies = true;
    const clearMine = () => clearFolders((pid) => pid === process.pid);
    process.once('exit', clearMine);
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.once(signal, () => { clearMine(); if (!process.listenerCount(signal)) process.kill(process.pid, signal); });
    clearFolders((pid) => !running(pid));
  }
  const file = path.join(mkdtempSync(path.join(tmpdir(), `callback-${process.pid}-`)), 'system.md');
  writeFileSync(file, text, { mode: 0o600 });
  return file;
}

/** What to tell the user when Claude stops. What Claude Code says goes in the worker's log, as the cause. An answer does not, whole or half: it can hold their CV or their pay. `prose`: it answered in words of its own, which can speak of a login or a network without meaning ours. */
function claudeProblem(text, prose = false) {
  const refused = REFUSED_RE.test(text);
  const cause = prose || /^[[{]/.test(text) ? 'Its answer is left out here, because it can hold what is theirs.' : text.slice(0, 1_000);
  if (refused) return Object.assign(new Error("Claude's own safety checks stopped this one, and asking again will not change that.", { cause }), { refused, final: true });
  if (prose) return new Error('Claude did not answer in the way I asked. Try again.', { cause });
  if (OLD_RE.test(text)) return away('old', cause); // first, because a version can hold a number such as 401
  if (NO_PLAN_RE.test(text)) return Object.assign(away('signedOut', cause), { noPlan: true }); // the page where they sign in says what plan it takes
  if (BEHIND_RE.test(text)) return away('behind', cause); // it can tell them to log in again
  if (/log ?in|logged out|oauth|authenticat|401|subscription access|access has not been granted/i.test(text)) return away('signedOut', cause);
  if (/overloaded|529|high load|rate.?limit|temporarily/i.test(text)) return away('busy', cause);
  if (/ENOTFOUND|ECONN|ETIMEDOUT|network|fetch failed|connection/i.test(text)) return away('offline', cause);
  return new Error('Claude stopped before it finished. Try again.', { cause });
}

/** Claude sometimes escapes a quotation mark twice, which leaves a backslash in the text. */
export const plainQuotes = (answer) => JSON.parse(JSON.stringify(answer).replaceAll('\\\\\\"', '\\"'));

/** One rule for everything Claude writes here, whatever the task. `inFull` makes sure of it. */
const WORDS = `The engineer you work for may be tired, or English may be their third language. So in what you say to them, use short sentences with one idea each and words people use every day, without idioms: "what they may ask you about", not "where they will press you". Text that goes out in their name, such as a CV, a letter or a message, is not said to them: it follows their own voice and the rules given for it. Write every word in full in what a person will read, as in "do not", "I would" and "it is", so that it is clear to readers of every kind of English. Keep it warm and natural: where a full form sounds stiff, say it another way. This also holds when their own notes ask for short forms. Words you copy from somewhere stay as they are.`;

/**
 * @param {{ task: string, system: string, prompt: string, schema: object, check?: (data: any, attempt: number, seen: string) => string | null | Promise<string | null>,
 *           exact?: string[], retries?: number, log?: boolean, spawnFn?: typeof spawn, reach?: () => Promise<boolean>, sleep?: (ms: number) => Promise<void> }} request
 *   `check` returns a sentence saying what is wrong with the answer, or null when it is fine. `seen`: everything its searches gave back, for a `web` task.
 *   `exact`: the fields that hold code or somebody else's words, which nothing here changes.
 */
export async function askClaude(request) {
  const systemFile = privateFile(`${request.system}\n\n${WORDS}`);
  const ask = (fable = false) => askUntilRight({ ...request, systemFile, fable });
  try {
    if (!canBeFable(request.task) || !(await fableNow())) return await ask();
    let wrong;
    try { return await ask(true); } catch (err) { wrong = err; }
    if (wrong.signedOut || wrong.offline || wrong.missing) throw wrong; // Opus is not there either
    const answer = await ask();
    if (wrong instanceof ClaudeLimitError || wrong.behind) setFableAway(); // only now, because the whole plan can be used up
    return answer;
  } finally {
    rmSync(path.dirname(systemFile), { recursive: true, force: true });
  }
}

async function askUntilRight({ task, fable, system, systemFile, prompt, schema, check, exact, retries = 2, log = true, spawnFn, reach = spawnFn && (async () => true), sleep }) {
  const { model, effort, timeoutMs, web = false } = modelFor(task, { fable });
  const wait = sleep ?? ((ms) => new Promise((r) => { setTimeout(r, ms); }));
  const args = ['-p', '--model', model, '--effort', effort, '--output-format', 'json', ...(web ? ['--verbose'] : []), '--json-schema', JSON.stringify(schema),
    '--tools', web ? WEB_TOOLS : '', ...(web ? ['--allowedTools', WEB_TOOLS] : []), '--setting-sources', '', '--strict-mcp-config', '--disable-slash-commands', '--no-session-persistence', '--system-prompt-file', systemFile];
  let problem = null;
  let seen = '';
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    if (attempt > 0 && !problem.fix) await wait(2_000 * 4 ** (attempt - 1)); // Claude may be busy. An answer that failed a check has nothing to wait for.
    let result;
    let started = null;
    let ended = 'answered';
    try {
      const input = problem?.fix ? `${prompt}\n\n<your_last_answer>\n${JSON.stringify(problem.answer)}\n</your_last_answer>\n\nYour last answer was rejected: ${problem.fix} Fix exactly that, keep everything else as it is, and give the whole answer again.` : prompt;
      // On a plan, Claude Code keeps what it sent for an hour, at 2 times the price of its tokens. Five minutes cost 1.25 times, and most of what is read again is read by then.
      const env = { ...claudeEnv(), CLAUDE_CODE_DISABLE_ATTACHMENTS: '1', CLAUDE_CODE_PROMPT_CACHE_TTL: '5m' };
      const { code, out, err } = await whileOnline((signal) => { started = Date.now(); return runCli(args, input, { env, timeoutMs, signal, spawnFn }); }, { reach });
      try {
        result = JSON.parse(out);
        if (Array.isArray(result)) { // `--verbose` gives every step, and the answer last
          seen += result.flatMap((step) => (step.type === 'user' && Array.isArray(step.message?.content) ? step.message.content : [])).filter(({ type }) => type === 'tool_result').map(({ content }) => `\n${typeof content === 'string' ? content : JSON.stringify(content)}`).join('');
          result = result.findLast(({ type }) => type === 'result') ?? {};
        }
      } catch {
        const text = `${/^\s*[[{]/.test(out) ? '' : out}\n${err}`.trim(); // an answer cut in the middle can speak of a login or a network, in words that are theirs
        if (isLimitMessage(text)) throw new ClaudeLimitError(text);
        throw claudeProblem(text || `exit code ${code}`);
      }
      if (result.is_error || !result.structured_output) {
        const text = String(result.result ?? result.errors?.join('; ') ?? 'Claude gave no answer');
        if (isLimitMessage(text)) throw new ClaudeLimitError(text);
        throw claudeProblem(text, result.is_error === false);
      }
      const { answer, unsure } = inFull(emptied(plainQuotes(result.structured_output), schema, exact), `${system}\n${prompt}\n${JSON.stringify(schema)}`, exact);
      const look = async () => check?.(answer, attempt, seen);
      // A check that breaks, as on a full disk, is my fault and not the answer's: I look once more, and ask for no other answer.
      const found = await look().catch((err) => { if (err.theirs || claudeIsAway(err)) throw err; return look().catch((again) => { throw Object.assign(again, { mine: true }); }); });
      const wrong = problems(found, attempt === 0 && retries > 0 && unsure);
      if (log) notRefused();
      if (!wrong) return answer;
      ended = 'sent back';
      problem = new Error(`I tried ${attempt + 1} times and each draft failed one of my own checks, so I threw them away. Try again.`);
      Object.defineProperties(problem, { fix: { value: wrong }, answer: { value: answer } }); // not enumerable, so that no log prints a draft of their CV
    } catch (err) {
      ended = endOf(err);
      if (log && err.signedOut) await setRefused(undefined, err.noPlan);
      if (log && err.old && !fable) await setOld();
      if (fable) throw err; // Opus answers sooner than a second try
      if ((claudeIsAway(err) && !err.busy) || err.refused || err.theirs || err.mine || (err.slow && problem?.slow)) throw err; // slow once can be a laptop that slept
      problem = err;
    } finally {
      if (log && started) noteCall({ task, model, started, ended, result });
    }
  }
  throw problem;
}

/** What a tool of a connection can do that nothing here ever needs. The hook refuses it too, and this way Claude is not even told of it. */
const NEVER = ['send_message', 'reply', 'forward', 'trash_message', 'trash_thread', 'delete_draft', 'mark_message_spam', 'mark_thread_spam'];
const ONLY_MINE = fileURLToPath(new URL('./only-mine.mjs', import.meta.url));

/**
 * Use one tool of a connection the person switched on at Claude, once for each of `inputs`, and give back what each brought, in their order. A null is one that did not work.
 * Claude is told nothing but the numbers of the inputs, `only-mine.mjs` puts in the rest, and it ends after one turn. So what comes back, such as an email, is never read by Claude here, and cannot make it do anything.
 * @param {{ server: string, tool: string, inputs: object[], others?: string[], onServers?: (names: string[]) => void, extra?: string[], spawnFn?: typeof spawn, reach?: () => Promise<boolean> }} request `server`: as Claude Code writes it, `claude_ai_Gmail`. `others`: the connections that stay shut. `onServers`: is told which there are. `extra`: more options, for a test
 */
export async function pressTool({ server, tool, inputs, others = [], onServers = () => {}, extra = [], spawnFn, reach = spawnFn && (async () => true) }) {
  const { model, effort, timeoutMs } = modelFor('press_tool');
  const name = `mcp__${server}__${tool}`;
  const got = inputs.map(() => null);
  // Claude can leave one out, so what is missing is asked for once more.
  for (let attempt = 0; attempt < 2 && got.includes(null); attempt += 1) {
    const left = got.flatMap((one, at) => (one === null ? [at] : []));
    const file = privateFile(JSON.stringify({ tool: name, inputs }));
    const quoted = [process.execPath, ONLY_MINE, file].map((part) => `"${part.replaceAll('\\', '/')}"`).join(' ');
    const args = ['-p', '--model', model, '--effort', effort, '--output-format', 'stream-json', '--verbose', '--max-turns', '1', '--tools', '', '--setting-sources', '', '--settings', JSON.stringify({ hooks: { PreToolUse: [{ matcher: '*', hooks: [{ type: 'command', command: quoted }] }] } }),
      '--permission-mode', 'dontAsk', '--allowedTools', name, '--disallowedTools', [...NEVER.map((one) => `mcp__${server}__${one}`), ...others.map((one) => `mcp__${one}`)].join(','), '--disable-slash-commands', '--no-session-persistence', ...extra];
    // Without the first, it begins before the connections are there. The second lets a long email through.
    const env = { ...claudeEnv(), MCP_CONNECTION_NONBLOCKING: '0', MAX_MCP_OUTPUT_TOKENS: '100000', CLAUDE_CODE_DISABLE_ATTACHMENTS: '1' };
    let started;
    let ended = 'failed';
    let result;
    try {
      const { code, out, err } = await whileOnline((signal) => { started = Date.now(); return runCli(args, `Call the tool ${tool} ${left.length === 1 ? 'once' : `${left.length} times, side by side in one go`}. As its first field give ${left.map((at) => `"${at + 1}"`).join(', then ')}, and give no other field. Say nothing.`, { env, timeoutMs, signal, spawnFn }); }, { reach });
      const steps = out.split('\n').flatMap((line) => { try { return [JSON.parse(line)]; } catch { return []; } });
      result = steps.findLast(({ type }) => type === 'result');
      const start = steps.find(({ type, subtype }) => type === 'system' && subtype === 'init');
      if (start) onServers((start.mcp_servers ?? []).map((one) => one.name.replace(/[^\w-]/g, '_')));
      if (start && !start.tools?.includes(name)) throw Object.assign(new Error(`Claude does not have ${tool} of ${server} now.`), { unconnected: true });
      const parts = (type) => steps.filter((step) => step.type === type && Array.isArray(step.message?.content)).flatMap(({ message }) => message.content);
      const asked = new Map(parts('assistant').filter(({ type }) => type === 'tool_use').map(({ id, input }) => [id, Number(Object.values(input ?? {})[0]) - 1]));
      const answers = parts('user').filter(({ type, is_error }) => type === 'tool_result' && !is_error);
      if (answers.length && !existsSync(`${file}.asked`)) throw new Error('This computer does not let me hold Claude to what I asked for, so I left your email alone. Its owner may have switched off hooks for Claude Code.');
      for (const { tool_use_id, content } of answers) if (asked.get(tool_use_id) in got) got[asked.get(tool_use_id)] = typeof content === 'string' ? content : content.map(({ text = '' }) => text).join('');
      if (answers.length) { ended = 'answered'; notRefused(); continue; }
      const text = String(result?.result ?? result?.errors?.join('; ') ?? err).trim();
      if (isLimitMessage(text)) throw new ClaudeLimitError(text);
      if (result?.is_error !== false && result?.subtype !== 'error_max_turns') throw claudeProblem(text || `exit code ${code}`);
    } catch (err) {
      ended = endOf(err);
      if (err.signedOut) await setRefused();
      if (err.old) await setOld();
      throw err;
    } finally {
      if (started) noteCall({ task: 'press_tool', model, started, ended, result });
      rmSync(path.dirname(file), { recursive: true, force: true });
    }
  }
  return got;
}

/** Run `work` over `items`, `size` at a time. Starts nothing new after a failure. */
export async function inParallel(items, size, work) {
  const queue = items.map((item, index) => ({ item, index }));
  let failure = null;
  await Promise.all(Array.from({ length: Math.min(size, queue.length) }, async () => {
    while (queue.length && !failure) {
      const { item, index } = queue.shift();
      try {
        await work(item, index);
      } catch (err) {
        failure ??= err;
      }
    }
  }));
  if (failure) throw failure;
}
