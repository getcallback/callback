/** What they already had with a company: an application there before, and how it ended. And whether writing to somebody there first has helped them. Counting and looking up only: no model is asked. */
import { loadTrackerRows } from '../engine/company-history.mjs';
import { extractCellUrl } from '../engine/tracker-parse.mjs';
import { loadNameBook } from './companies.mjs';
import { listSessions } from './interview.mjs';
import { jobId } from './job-reads.mjs';
import { plainName } from './jobs.mjs';
import { loadKit } from './kits.mjs';
import { firstWroteThere } from './network.mjs';
import { STAGES, stageReached, statusesBefore, whyEnded } from './outcome.mjs';
import { daysSent, howFar } from './stuck.mjs';

/** Every application that went out, with how far it got and the day, or null when I only know the day I studied it. */
function sentOnes(root) {
  const [far, days] = [new Map(howFar(root).map((entry) => [entry.n, entry])), daysSent(root)];
  return loadTrackerRows(root).rows.flatMap((row) => {
    const n = String(Number(row.report?.match(/\[(\d+)\]/)?.[1]));
    if (!far.has(n)) return [];
    const kit = loadKit(n, root);
    const url = extractCellUrl(row.url) || kit?.url;
    return [{ ...far.get(n), row: String(row.num), job: url ? jobId(url) : null, company: plainName(row.company), title: row.role, status: row.status, studied: row.date, on: days.get(String(row.num)) ?? null, kit }];
  });
}

const month = (day) => new Date(`${day}T12:00`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
const AFTER = ['', ' after the first call', ' after their test', ' after the later rounds', ' after the last round'];
/** How it ended when the person ended it. */
const THEY = { 'I turned the offer down': 'turned their offer down', 'I took another job': 'took another job', 'I stayed in my job': 'stayed where you were', 'It was not for me': 'decided that it was not for you' };

/** What came of one of them, in a sentence that says no more than I know. */
function cameOf({ row, status, over, reached, kit }, root) {
  const stage = STAGES.indexOf(kit?.outcome?.stage ?? stageReached(kit, listSessions(root), statusesBefore(row, root)));
  const own = THEY[whyEnded(kit, status)?.reason];
  if (/^rejected$/i.test(status)) return `They said no${AFTER[stage] || (reached ? '' : ' before any call')}.`;
  if (own) return `You ${own}.`;
  if (/^hired$/i.test(status)) return 'You took the job.';
  if (/^offer$/i.test(status)) return 'They made you an offer.';
  if (/^(responded|assessment|interview)$/i.test(status)) return 'It is still open, and they have answered you.';
  if (over) return AFTER[stage] ? `You heard nothing more${AFTER[stage]}.` : 'They never answered.';
  return /^applied$/i.test(status) ? 'They have not answered yet.' : 'It is over.';
}

/**
 * Their other applications to a company, the newest first in words: "You applied there in March 2026 for AI Engineer. They said no after the first call." Null when there are none.
 * `n` and `ids`: the application and the job this is about, which is not one of them. `talked`: somebody there has talked to them.
 */
export function beforeThere(company, root, { n = null, ids = [] } = {}) {
  const keyOf = loadNameBook(root);
  const key = keyOf(company);
  if (!key) return null; // the post does not name its employer
  const there = sentOnes(root).filter((a) => keyOf(a.company) === key && a.n !== n && !(a.job && ids.includes(a.job))).sort((a, b) => (b.on ?? b.studied).localeCompare(a.on ?? a.studied));
  const [last] = there;
  if (!last) return null;
  const when = last.on ? ` in ${month(last.on)}` : '';
  return { n: last.n, talked: there.some(({ reached }) => reached > 0), says: `${there.length > 1 ? `You applied there ${there.length} times before. The last time was${when}, for ${last.title}.` : `You applied there${when || ' before'}, for ${last.title}.`} ${cameOf(last, root)}` };
}

/** The same for whoever writes to that company, or '' when it is new to them. */
export function toWriters(company, root, not) {
  const before = beforeThere(company, root, not);
  return before ? `\n\n<with_this_company_before>\n${before.says}\n</with_this_company_before>\nIn there "you" is the engineer. The company is not new to the engineer, so nothing you write sounds as if it were. ${before.talked ? 'Half a sentence can say that they talked before.' : 'Whether it says that they applied before is up to you.'} How that ended stays out.` : '';
}

/** As many as the engine wants in each range of scores before it compares two, and the gap it takes for a difference. */
const ENOUGH = 5;
const GAP = 0.1;
/**
 * Of the applications that ended or got somewhere: those where they had written to somebody there before they applied, against those where they wrote to nobody.
 * A note on the day itself or later counts for neither, and neither does one I have no day for. Null with fewer than five of each.
 */
export function wroteFirst(root) {
  const [keyOf, wrote] = [loadNameBook(root), firstWroteThere(root)];
  const [first, only] = [[], []];
  for (const { company, on, reached, kit } of sentOnes(root).filter((a) => a.over || a.reached)) {
    const day = [wrote.get(keyOf(company)), ...(kit?.people?.found ?? []).map(({ message }) => message?.sent)].filter(Boolean).sort()[0];
    if (!day) only.push(reached);
    else if (day < on) first.push(reached);
  }
  if (Math.min(first.length, only.length) < ENOUGH) return null;
  const tally = (those) => ({ sent: those.length, interviews: those.filter(Boolean).length });
  const [a, b] = [tally(first), tally(only)];
  const gap = a.interviews / a.sent - b.interviews / b.sent;
  return { first: a, only: b, better: Math.abs(gap) < GAP ? null : gap > 0 ? 'first' : 'only' };
}
