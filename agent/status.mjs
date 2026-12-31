/**
 * The one way the agent changes where an application stands: through the engine, which writes the tracker and its log.
 * What a change leaves to put right in the files is put right here too (`follow`), so it is the same whether the person pressed a button, a company wrote or a form said that it went in. The work it makes due begins in agent/follows.mjs.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { trackerStates } from '../engine/company-history.mjs';
import { readStatus } from '../engine/tracker-utils.mjs';
import { run } from './run.mjs';

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'engine/set-status.mjs');
export async function setStatus(root, ...args) {
  const { stdout } = await run(process.execPath, [SCRIPT, ...args, '--json'], { env: { ...process.env, CALLBACK_ROOT: root }, timeout: 60_000 });
  const { num, oldStatus, newStatus } = JSON.parse(stdout);
  await follow(root, { row: num, from: oldStatus, to: newStatus, undone: args.includes('--undo') });
}

const ENDED = /^(Rejected|Discarded)$/;
/**
 * What a change of status leaves to put right in their files. It is saved by then, so what fails here is written in the log, and stops nothing after it.
 * Each of these reads the files itself, so doing one twice changes nothing.
 * @param {{ row: number | string, from: string, to: string, undone?: boolean }} change `row`: its number in the tracker. `undone`: they took the last change back
 */
export async function follow(root, { row, from, to, undone = false }) {
  const states = trackerStates();
  const [was, now] = [readStatus(from, states), readStatus(to, states)];
  const step = async (failed, act) => { try { await act(); } catch (err) { console.error(`After ${now} for row ${row}: ${failed}`, err); } };
  // These modules change a status themselves, so they are read when they are needed.
  if (!undone && now !== 'Evaluated') await step('its pages are still called new', async () => {
    const [{ loadApplications }, { seePages }] = await Promise.all([import('./applications.mjs'), import('./work.mjs')]);
    const job = loadApplications(root).find((entry) => entry.row === String(row))?.job_id;
    if (job) seePages(job, root);
  });
  // The reason belongs to one ending: it goes when that ending is taken back, and when it was opened again and ends once more.
  if (ENDED.test(was) !== ENDED.test(now) && ENDED.test(now) === !undone) await step('the reason of an earlier ending is still kept', async () => (await import('./outcome.mjs')).forgetWhy(row, root));
  // A no that I read and that still waits for their yes goes with what they say here.
  if (now === 'Rejected' ? !undone : undone && ENDED.test(was)) await step('the message with the no still waits', async () => (await import('./reply.mjs')).settleNo(row, !undone, root));
}

/** The status a job had before they passed on it. A row changed by hand has the last one the log knows, and Evaluated when it knows none. */
export const bringBack = (root, report) => setStatus(root, '--report', report, '--undo').catch((err) => {
  const { code, lastLogged } = JSON.parse(err.stdout || '{}');
  if (!/^(nothing-to-undo|undo-stale|undo-unknown-prior)$/.test(code)) throw err;
  return setStatus(root, '--report', report, code === 'undo-stale' ? lastLogged : 'Evaluated');
});
