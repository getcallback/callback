/** Is there a way to Claude? Claude Code itself keeps trying for minutes before it says there is none, so I look first, and keep looking while it works. Nothing is sent: it only opens a connection to Claude's own address. */
import { connect } from 'node:net';

const HOST = 'api.anthropic.com';
export const NO_LINE = 'I cannot reach Claude. Check your internet connection.';
export const OFFLINE = NO_LINE.replace(/\.$/, ', then try again.');
/** How a search ends that reached nothing, as behind the page where a hotel asks for a login. It waits for the line like the rest, or the morning would be without a search. */
export const NO_BOARDS = 'job board could be read. Check the internet connection.';

/** Fifteen seconds is long for one connection, so a slow line that works still counts. */
const reachable = () => new Promise((resolve) => {
  const socket = connect({ host: HOST, port: 443, timeout: 15_000 });
  const end = (answer) => { socket.destroy(); resolve(answer); };
  socket.once('connect', () => end(true)).once('error', () => end(false)).once('timeout', () => end(false));
});

/** Behind a proxy, or with Claude at another address, only Claude Code knows the way. */
const cannotTell = (env) => ['HTTPS_PROXY', 'https_proxy', 'ALL_PROXY', 'all_proxy', 'ANTHROPIC_BASE_URL', 'CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_VERTEX'].some((name) => env[name]);

/** Is there a way to Claude now, as far as I can tell? */
export const isOnline = () => cannotTell(process.env) || reachable();

const later = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

/**
 * Do some work that needs Claude, and stop it when the connection is gone. One miss is not enough, before or during: a computer that just woke up needs a moment.
 * @template T @param {(signal: AbortSignal) => Promise<T>} work it ends when `signal` says so
 */
export async function whileOnline(work, { reach = isOnline, everyMs = 10_000, againMs = 3_000 } = {}) {
  const offline = () => Object.assign(new Error(OFFLINE), { offline: true });
  if (!(await reach()) && (await later(againMs), !(await reach()))) throw offline();
  const gone = new AbortController();
  let timer;
  let missed = 0;
  let over = false;
  const look = async () => {
    missed = (await reach()) ? 0 : missed + 1;
    if (missed === 3) gone.abort();
    else if (!over) timer = setTimeout(look, everyMs);
  };
  timer = setTimeout(look, everyMs);
  try {
    return await work(gone.signal);
  } catch (err) {
    throw gone.signal.aborted ? offline() : err;
  } finally {
    over = true;
    clearTimeout(timer);
  }
}
