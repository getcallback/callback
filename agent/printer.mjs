/** Prints pages with engine/generate-pdf.mjs, in one program that keeps its browser open between them. Starting both again for each page took four times as long as the page. */
import { fork } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getCallbackRoot } from '../engine/path-resolver.mjs';
import { run, withoutTheirs } from './run.mjs';

const CODE_ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const SCRIPT = path.join(CODE_ROOT, 'engine', 'generate-pdf.mjs');
let printer = null;
let asked = 0;

/** Start it while a page is still being checked, and it is ready when the page is. It ends by itself, soon after the last page and with this program. */
export function openPrinter() {
  const root = getCallbackRoot();
  if (printer?.root === root) return printer;
  // It stays open for a while, and on Windows nobody can move or delete the folder a program stands in. So it does not stand in theirs.
  const child = fork(SCRIPT, ['--many'], { cwd: CODE_ROOT, env: { ...process.env, CALLBACK_ROOT: root }, execArgv: [], stdio: ['ignore', 'ignore', 'ignore', 'ipc'], windowsHide: true });
  const waiting = new Map();
  const answer = (id, said) => { waiting.get(id)?.(said); waiting.delete(id); if (!waiting.size) { child.channel?.unref(); child.unref(); } };
  const mine = { root, child, waiting, answer };
  const gone = () => { if (printer === mine) printer = null; for (const id of [...waiting.keys()]) answer(id, null); };
  child.on('message', ({ id, ...said }) => answer(id, said)).on('error', gone).on('exit', gone);
  child.unref();
  child.channel?.unref(); // it keeps nobody waiting who has nothing to print
  printer = mine;
  return mine;
}

/** What `run` gives for the script with these arguments, or throws. A printer that cannot start or ends in the middle leaves the page to a program of its own, which also says what is wrong. */
export async function printPdf(...args) {
  const said = await new Promise((resolve) => {
    const { child, waiting, answer } = openPrinter();
    const id = asked += 1;
    waiting.set(id, resolve);
    child.channel?.ref();
    child.ref(); // when it dies its channel is gone first, and this program would end before it hears of that
    child.send({ id, args }, (err) => { if (err) answer(id, null); });
  });
  if (!said) return run(process.execPath, [SCRIPT, ...args], { cwd: getCallbackRoot(), maxBuffer: 8e6 });
  if (said.code) throw withoutTheirs(Object.assign(new Error(), said), process.execPath, [SCRIPT, ...args]);
  return said;
}
