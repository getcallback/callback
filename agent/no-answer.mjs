/** An application that nobody answered for a month moves to "No answer" by itself, and comes back when they write. */
import { localToday } from '../engine/lib/local-today.mjs';
import { getCallbackRoot } from '../engine/path-resolver.mjs';
import { applicationsNow, FIRST, loadApplications, QUIET_DAYS } from './applications.mjs';
import { inParallel } from './claude.mjs';
import { loadNameBook } from './companies.mjs';
import { NO_ANSWER, saveKit, seeKit } from './kits.mjs';
import { wroteThere } from './network.mjs';
import { STAGES } from './outcome.mjs';
import { setStatus } from './status.mjs';
import { daysFrom } from './timeline.mjs';

/** A note that went out gets this many days for an answer, however long ago they applied. */
const FOR_A_NOTE = 7;
const newest = (days) => days.filter(Boolean).sort().at(-1);

/** Has it heard nothing for a month, with nothing left to send? One that they opened again by hand keeps its reason, and stays where they put it. `asked`: from `wroteThere`. */
function isSilent(a, root, today, asked) {
  // Without its dates I do not know when it went out, or what went out since.
  if (!a.dated || !/^applied$/i.test(a.status) || a.wrote || a.owes || a.scam || a.signed_with || FIRST.test(a.message?.purpose)) return false;
  const kit = seeKit(a.n, root);
  const heard = newest([a.applied, kit?.hear_by, kit?.waits_from, ...(kit?.replies ?? []).map(({ at }) => localToday(new Date(at)))]);
  const wrote = newest([...a.sent.map(({ date }) => date), ...(kit?.people?.found ?? []).map(({ message }) => message?.sent), asked(a.company)]);
  return !kit?.outcome && daysFrom(heard, today) > QUIET_DAYS && !(wrote && daysFrom(wrote, today) <= FOR_A_NOTE);
}

/** Its reason, once it has moved. */
const keepReason = ({ n, company, title }, root) => saveKit(n, { company, title, moving: undefined, outcome: { reason: NO_ANSWER, stage: STAGES[0], said: null, at: new Date().toISOString(), by_itself: true } }, root);

/** One that would not move is tried again the next day, and not by every page. */
const tried = new Set();
async function move(applications, root, today) {
  const moved = [];
  const [keyOf, dates] = [loadNameBook(root), wroteThere(root)];
  // One after the other, so that what they save meanwhile does not wait. Each is looked at when its turn comes: they may have written since.
  for (const a of applications) {
    const { n, status } = a;
    // The last move stopped halfway. Without its reason, one that did move would read as closed by them, and stay closed when the company writes.
    const kit = n && seeKit(n, root);
    if (kit?.moving) /^discarded$/i.test(status) && !kit.outcome ? keepReason(a, root) : saveKit(n, { moving: undefined }, root);
    if (tried.has(`${root} ${n} ${today}`) || !isSilent(a, root, today, (name) => dates.get(keyOf(name)))) continue;
    try {
      saveKit(n, { moving: true }, root);
      await setStatus(root, '--report', n, 'Discarded', '--expect-status', status);
      try {
        keepReason(a, root);
      } catch (err) {
        await setStatus(root, '--report', n, '--undo'); // without its reason it would read as closed by them
        throw err;
      }
      moved.push(n);
    } catch (err) {
      tried.add(`${root} ${n} ${today}`);
      console.error('No answer', n, err);
    }
  }
  return moved;
}

let moving = Promise.resolve();
/** Move each one whose month is over. Gives their numbers. One at a time: two pages can ask at once. */
export const putAside = (applications, root = getCallbackRoot(), today = localToday()) => (moving = moving.catch(() => {}).then(() => move(applications, root, today)));

/** The list for a page, as it stands. The ones whose month is over move behind it, because the first time there can be dozens. The morning run does this too, and not every computer has one. */
export async function listAndPutAside(root, jobs) {
  const applications = await applicationsNow(root, jobs);
  putAside(applications, root).catch((err) => console.error('No answer', err));
  return applications;
}

/** They wrote, or the person would rather wait: it stands where it stood, and its month starts again. */
export async function comeBack(n, root = getCallbackRoot()) {
  // Two windows can ask at once, and a second undo would take back that it was ever sent.
  const still = ['--expect-status', 'Discarded'];
  // Without a line in the log there is nothing to undo, and it did go out.
  await setStatus(root, '--report', n, '--undo', ...still).catch(() => setStatus(root, '--report', n, 'Applied', ...still));
  saveKit(n, { outcome: undefined, waits_from: localToday() }, root);
}

/** "Undo", for the ones I moved together. */
export async function waitOn(numbers, root = getCallbackRoot()) {
  await inParallel(loadApplications(root).filter((a) => a.no_answer && numbers.includes(a.n)), 8, ({ n }) => comeBack(n, root));
}
