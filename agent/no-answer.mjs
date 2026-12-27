/** An application that nobody answered for a month moves to "No answer" by itself, and comes back when they write. */
import { localToday } from '../engine/lib/local-today.mjs';
import { getCallbackRoot } from '../engine/path-resolver.mjs';
import { FIRST, loadApplications } from './applications.mjs';
import { inParallel } from './claude.mjs';
import { loadKit, NO_ANSWER, saveKit } from './kits.mjs';
import { STAGES } from './outcome.mjs';
import { setStatus } from './status.mjs';
import { QUIET_DAYS } from './stuck.mjs';
import { daysFrom } from './timeline.mjs';

/** A note that went out gets this many days for an answer, however long ago they applied. */
const FOR_A_NOTE = 7;
const newest = (days) => days.filter(Boolean).sort().at(-1);

/** Has it heard nothing for a month, with nothing left to send? One that they opened again by hand keeps its reason, and stays where they put it. */
function isSilent(a, root, today) {
  if (!/^applied$/i.test(a.status) || a.wrote || a.owes || a.scam || a.signed_with || FIRST.test(a.message?.purpose)) return false;
  const kit = loadKit(a.n, root);
  const heard = newest([a.applied, kit?.hear_by, kit?.waits_from, ...(kit?.replies ?? []).map(({ at }) => localToday(new Date(at)))]);
  const wrote = newest([...a.sent.map(({ date }) => date), ...(kit?.people?.found ?? []).map(({ message }) => message?.sent)]);
  return !kit?.outcome && daysFrom(heard, today) > QUIET_DAYS && !(wrote && daysFrom(wrote, today) <= FOR_A_NOTE);
}

/** One that would not move is tried again the next day, so that no page waits for it each time. */
const tried = new Set();
async function move(applications, root, today) {
  const moved = [];
  // The first time there can be dozens, and a page waits for them.
  await inParallel(applications.filter((a) => !tried.has(`${root} ${a.n} ${today}`) && isSilent(a, root, today)), 8, async ({ n, status, company, title }) => {
    try {
      await setStatus(root, '--report', n, 'Discarded', '--expect-status', status);
      try {
        saveKit(n, { company, title, outcome: { reason: NO_ANSWER, stage: STAGES[0], said: null, at: new Date().toISOString(), by_itself: true } }, root);
      } catch (err) {
        await setStatus(root, '--report', n, '--undo'); // without its reason it would read as closed by them
        throw err;
      }
      moved.push(n);
    } catch (err) {
      tried.add(`${root} ${n} ${today}`);
      console.error('No answer', n, err);
    }
  });
  return moved;
}

let moving = Promise.resolve();
/** Move each one whose month is over. Gives their numbers. One at a time: two pages can ask at once. */
export const putAside = (applications, root = getCallbackRoot(), today = localToday()) => (moving = moving.catch(() => {}).then(() => move(applications, root, today)));

/** They wrote, or the person would rather wait: it stands where it stood, and its month starts again. */
export async function comeBack(n, root = getCallbackRoot()) {
  // Without a line in the log there is nothing to undo, and it did go out.
  await setStatus(root, '--report', n, '--undo').catch(() => setStatus(root, '--report', n, 'Applied'));
  saveKit(n, { outcome: undefined, waits_from: localToday() }, root);
}

/** "Undo", for the ones I moved together. */
export async function waitOn(numbers, root = getCallbackRoot()) {
  await inParallel(loadApplications(root).filter((a) => a.no_answer && numbers.includes(a.n)), 8, ({ n }) => comeBack(n, root));
}
