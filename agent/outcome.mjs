/** How an application ended: kept with it, filed with the engine, and used in the next practice. */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getCallbackRoot } from '../engine/path-resolver.mjs';
import { beforeTalk, isBooked, loadApplications } from './applications.mjs';
import { whoHires } from './companies.mjs';
import { run } from './evaluate.mjs';
import { allKits, loadKit, NO_ANSWER } from './kits.mjs';

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'engine/outcome.mjs');
export const STAGES = ['No call yet', 'The first call', 'Their test', 'The later rounds', 'The last round'];
/** Why it ended, by the status it ended in, and the engine's own name for it. Without a name it is only kept with the application. */
const REASONS = {
  Rejected: { "They did not say": 'rejected', 'More experience': 'rejected', 'A skill I lack': 'rejected', 'How a round went': 'rejected', 'Pay': 'rejected', 'Notice period': 'rejected', 'Someone else fitted better': 'rejected' },
  Discarded: { [NO_ANSWER]: 'no_response', 'I turned the offer down': 'offer_declined', 'I took another job': null, 'I stayed in my job': null, "It was not for me": null },
};
export const reasonsFor = (status) => Object.keys(REASONS[status] ?? {});
/** Why it ended, as they said it. Once they told this company that they took another job, or stay in theirs, I know it, and nobody asks them. */
export function whyEnded(kit, status) {
  const [last] = kit?.messages ?? [];
  const at = kit?.out_since ?? (last?.purpose === 'withdraw' ? last.at : null);
  return kit?.outcome ?? (at && status === 'Discarded' ? { stage: null, reason: kit.messages?.some(({ stays }) => stays) ? 'I stayed in my job' : 'I took another job', said: null, at } : undefined);
}

/** How far it got, as far as I can tell. A call counts once it has been: not while it is ahead, and not when their no came before it. */
export function stageReached(kit, sessions = []) {
  const last = (is) => kit?.replies?.find((reply) => reply.kept && is(reply));
  const [no, task] = [last(({ kind }) => kind === 'rejection'), last(({ test }) => test)];
  const real = sessions.filter((session) => session.kind === 'real' && Number(session.job?.n) === Number(kit?.n));
  const held = Boolean(kit?.interview_on) && !isBooked(kit) && !(no && beforeTalk(kit, no.at));
  const calls = Math.max(real.length, Number(held) + Number(Boolean(kit?.met)));
  if (calls > 1) return STAGES[3];
  if (!calls) return kit?.test ? STAGES[2] : STAGES[0];
  return task && !beforeTalk(held ? kit : { interview_on: kit.met?.on ?? real[0].date }, task.at) ? STAGES[2] : STAGES[1];
}

const and = new Intl.ListFormat('en', { type: 'conjunction' });
/** After a no: what it does and does not say about them, and the best of what is still going, so it never reads as the only one. */
export function afterNo(stage, applications) {
  const at = (...stages) => [...new Set(applications.filter((a) => stages.includes(a.stage) && !/^hired$/i.test(a.status) && !a.doubt && !a.after).map((a) => a.company))];
  const say = (names, one, many) => names.length && `${names.length > 3 ? `${names.length} companies` : and.format(names)} ${names.length === 1 ? one : many}`;
  const still = say(at('offer', 'interview'), 'is still talking to you', 'are still talking to you') || say(at('applied'), 'has your application', 'have your application') || say(at('ready'), 'is ready for you to send', 'are ready for you to send');
  return `${stage === STAGES[0] ? 'They never spoke to you, so it says little about how you would do the job.' : 'They liked what you sent, so your CV did its work.'}${still ? ` ${still}.` : ''}`;
}

/** File it the way the engine does: the outcome journal, with the CV, the letter and the post as they were sent. */
export async function fileOutcome(n, { row, status }, root = getCallbackRoot()) {
  const kit = loadKit(n, root);
  const { stage, reason, said } = kit?.outcome ?? {};
  const type = /hired/i.test(status) ? 'hired' : REASONS[status]?.[reason];
  if (!type) return false;
  const plain = (text) => text.replace(/\s+/g, ' ').replace(/^-+/, '').trim();
  const file = run(process.execPath, [SCRIPT, String(row), type, '--json', '--expect-status', status, ...(stage ? ['--stage', stage] : []), ...(reason ? ['--note', `${reason}${stage ? `, after: ${stage}` : ''}`] : []), ...(said ? ['--feedback', plain(said)] : []), ...(kit?.cv ? ['--cv', path.join(root, kit.cv.pdf)] : [])], { cwd: root, env: { ...process.env, CALLBACK_ROOT: root }, timeout: 120_000, maxBuffer: 8e6 });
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

/** Why the last few ended, for practice to push on and a study to weigh. `named`: false for a text whose reader writes to employers. "They did not say" teaches nothing. */
export const lessons = (root = getCallbackRoot(), named = true) => allKits(root).filter((kit) => kit.outcome?.reason in REASONS.Rejected && (kit.outcome.said || kit.outcome.reason !== "They did not say"))
  .sort((a, b) => b.outcome.at.localeCompare(a.outcome.at)).slice(0, 5).map(({ company, title, outcome }) => `${title}${named ? ` at ${whoHires(company)}` : ''}, at "${outcome.stage}": ${outcome.reason}.${outcome.said ? ` They wrote: "${outcome.said}"` : ''}`);
