/** How an application ended: kept with it, filed with the engine, and used in the next practice. */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseStatusLogStages } from '../engine/funnel-stages.mjs';
import { getCallbackRoot } from '../engine/path-resolver.mjs';
import { theirNo } from '../web/src/lib/applications.mjs';
import { beforeTalk, isBooked, loadApplications } from './applications.mjs';
import { whoHires } from './companies.mjs';
import { run } from './evaluate.mjs';
import { allKits, loadKit, NO_ANSWER, readText, saveKit } from './kits.mjs';
import { setStatus } from './status.mjs';

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'engine/outcome.mjs');
export const STAGES = ['No call yet', 'The first call', 'Their test', 'The later rounds', 'The last round'];
/** Why it ended, by the status it ended in, and the engine's own name for it. Without a name it is only kept with the application. */
const REASONS = {
  Rejected: { "They did not say": 'rejected', 'More experience': 'rejected', 'A skill I lack': 'rejected', 'How a round went': 'rejected', 'Pay': 'rejected', 'Notice period': 'rejected', 'Someone else fitted better': 'rejected' },
  Discarded: { [NO_ANSWER]: 'no_response', 'I turned the offer down': 'offer_declined', 'I took another job': null, 'I stayed in my job': null, "It was not for me": null },
};
/** `offered`: they made an offer, so nobody can say that they never answered. */
export const reasonsFor = (status, offered = false) => Object.keys(REASONS[status] ?? {}).filter((reason) => !(offered && reason === NO_ANSWER));
/** Why it ended, as they said it, for as long as it has ended. Once they told this company that they took another job, or stay in theirs, I know it, and nobody asks them. */
export function whyEnded(kit, status) {
  if (!(status in REASONS)) return undefined;
  const [last] = kit?.messages ?? [];
  const at = kit?.out_since ?? (last?.purpose === 'withdraw' ? last.at : null);
  return kit?.outcome ?? (at && status === 'Discarded' ? { stage: null, reason: kit.messages?.some(({ stays }) => stays) ? 'I stayed in my job' : 'I took another job', said: null, at } : undefined);
}
/** What the tracker says of it, next to the status. */
const noteOf = ({ reason, stage }) => `${reason}${stage ? `, after: ${stage}` : ''}`;
/** The reason belongs to one ending. After that one was taken back, or before another one, it is the reason for nothing. `row`: its number in the tracker. */
export async function forgetWhy(row, root = getCallbackRoot()) {
  const { n, status } = loadApplications(root).find((entry) => entry.row === String(row)) ?? {};
  const outcome = n && loadKit(n, root)?.outcome;
  if (!outcome) return;
  saveKit(n, { outcome: undefined }, root);
  if (outcome.reason && !outcome.by_itself) await setStatus(root, '--row', String(row), status, '--drop-note', noteOf(outcome)); // what I put aside myself has no note
}

/** What the status of a row in the tracker was before now. */
export const statusesBefore = (row, root = getCallbackRoot()) => parseStatusLogStages(readText(path.join(root, 'data', 'status-log.tsv'))).filter(({ num }) => num === Number(row)).flatMap(({ from, to }) => [from, to]);

/** How far it got, as far as I can tell. A call counts once it has been: not while it is ahead, and not when their no came before it. `before`: what its status was, which they may have set without telling me a day. */
export function stageReached(kit, sessions = [], before = []) {
  if (kit?.offer || before.some((status) => /^offer$/i.test(status))) return STAGES[4]; // whoever makes an offer has no round left
  const [no, task] = [theirNo(kit), kit?.replies?.find((reply) => reply.kept && reply.test)];
  const real = sessions.filter((session) => session.kind === 'real' && Number(session.job?.n) === Number(kit?.n));
  const held = Boolean(kit?.interview_on) && !isBooked(kit) && !(no && beforeTalk(kit, no.at));
  const rang = kit?.replies?.findLast(({ call, kept, scam, elsewhere }) => call && kept && !scam && !elsewhere); // the first call whose notes they saved
  const talked = Boolean(no?.ended?.talked || rang) || (!kit?.interview_on && !kit?.no_show && before.some((status) => /^(interview|offer)$/i.test(status)));
  const calls = Math.max(real.length, Number(held) + Number(Boolean(kit?.met)), Number(talked));
  if (calls > 1) return STAGES[3];
  if (!calls) return kit?.test ? STAGES[2] : STAGES[0];
  const day = kit?.met?.on ?? real[0]?.date;
  const afterCall = (at) => (held || day || !rang ? !beforeTalk(held ? kit : { interview_on: day }, at) : at > rang.at);
  return task && afterCall(task.at) ? STAGES[2] : STAGES[1];
}

const and = new Intl.ListFormat('en', { type: 'conjunction' });
/** After a no: what it does and does not say about them, and the best of what is still going, so it never reads as the only one. */
export function afterNo(stage, applications) {
  // One who called them has a page here, and no application of theirs. One that wrote back talks to them too.
  const at = (...stages) => [...new Set(applications.filter((a) => ((stages.includes(a.stage) && !(a.stage === 'applied' && a.called)) || (stages.includes('interview') && /^responded$/i.test(a.status))) && !/^hired$/i.test(a.status) && !a.doubt && !a.after && !a.scam).map((a) => a.company))];
  const say = (names, one, many) => names.length && `${names.length > 3 ? `${names.length} companies` : and.format(names)} ${names.length === 1 ? one : many}`;
  const still = say(at('offer', 'interview'), 'is still talking to you', 'are still talking to you') || say(at('applied'), 'has your application', 'have your application') || say(at('ready'), 'is ready for you to send', 'are ready for you to send');
  return `${stage === STAGES[0] ? 'They never spoke to you, so it says little about how you would do the job.' : 'They liked what you sent, so your CV did its work.'}${still ? ` ${still}.` : ''}`;
}

/** What is left for them after a no. A job that both had signed may still bind the company. `before`: the statuses it had, the newest last. */
export const leftToDo = (before) => (/^hired$/i.test(before.at(-2) ?? '') ? 'You had both signed, so this may not be over. Ask an employment lawyer before you answer them.' : 'You have nothing to do here.');

/** What the engine calls this ending. Nothing while they have not said why it ended, and for one that I put aside myself. */
export const filedAs = (outcome, status) => (/hired/i.test(status) ? 'hired' : outcome?.by_itself ? undefined : REASONS[status]?.[outcome?.reason]);
/** File it the way the engine does: the outcome journal, with the CV, the letter and the post as they were sent. */
export async function fileOutcome(n, { row, status }, root = getCallbackRoot()) {
  const kit = loadKit(n, root);
  const { stage, reason, said } = kit?.outcome ?? {};
  const type = filedAs(kit?.outcome, status);
  if (!type) return false;
  const plain = (text) => text.replace(/\s+/g, ' ').replace(/^-+/, '').trim();
  const file = run(process.execPath, [SCRIPT, String(row), type, '--json', '--expect-status', status, ...(stage ? ['--stage', stage] : []), ...(reason ? ['--note', noteOf({ reason, stage })] : []), ...(said ? ['--feedback', plain(said)] : []), ...(kit?.cv ? ['--cv', path.join(root, kit.cv.pdf)] : [])], { cwd: root, env: { ...process.env, CALLBACK_ROOT: root }, timeout: 120_000, maxBuffer: 8e6 });
  try {
    await file;
  } catch (err) {
    // Saving the post can take most of a minute. When they changed their mind in it, what the row says now is filed instead.
    const now = loadApplications(root).find((entry) => entry.n === String(Number(n)));
    if (!now || now.status === status) throw err;
    return fileOutcome(n, now, root);
  }
  return true;
}

/** Why a company said no, in its own message, until they say what it was themselves. */
export function theirReason(kit) {
  const [no] = kit?.replies ?? [];
  return !kit?.outcome && no?.kind === 'rejection' && no.kept && no.ended?.reason ? { stage: stageReached(kit), reason: no.ended.reason, said: no.ended.quote, at: no.at } : null;
}

/** Why the last few ended, for practice to push on and a study to weigh. `named`: false for a text whose reader writes to employers. "They did not say" teaches nothing. */
export const lessons = (root = getCallbackRoot(), named = true) => allKits(root).map((kit) => ({ ...kit, outcome: kit.outcome ?? theirReason(kit) })).filter((kit) => kit.outcome?.reason in REASONS.Rejected && (kit.outcome.said || kit.outcome.reason !== "They did not say"))
  .sort((a, b) => b.outcome.at.localeCompare(a.outcome.at)).slice(0, 5).map(({ company, title, outcome }) => `${title}${named ? ` at ${whoHires(company)}` : ''}, at "${outcome.stage}": ${outcome.reason}.${outcome.said ? ` They wrote: "${outcome.said}"` : ''}`);
