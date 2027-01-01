import "server-only";
import type { First, Look, Meeting, View } from "@/components/start/types";
import { comesClose, payWords, permitSaid } from "@/components/job-list/job-row";
import { agent, kits, questions, readApplications, readJobs, work } from "@/lib/agent/server";
import type { AgentJob } from "@/lib/agent/types";
import { COMES_CLOSE, WORTH_APPLYING } from "@/lib/applications.mjs";
import { callbackRoot } from "@/lib/callback";
import { typeset } from "@/lib/typeset.mjs";
import { waitWords } from "@/lib/when-back.mjs";
import { TOLD } from "@/lib/you/start.mjs";

type Saved = Record<string, unknown> & { answers: Record<string, unknown>; details: Record<string, unknown> & { contact?: Record<string, string> }; fixes: { words: string; asked?: string[]; on?: string }[]; cv: { markdown: string; check: string[] } | null };
type Answer = { id: string; picked: string[]; said: string; skipped: boolean; asked?: string; ends?: string; from?: string | null };
type MeetingModule = {
  doubtsOf(meeting: Saved): string[];
  setDoor(door: Record<string, unknown>, root: string): Promise<void>;
  setMore(given: { profile?: { file: string; text: string } | null; github?: string; ai?: string }, root: string): Promise<void>;
  putRight(answers: { words: string; asked: string }[], root: string): Promise<string[]>;
  viewMeeting(root: string): Omit<Meeting, "look" | "first" | "nothing" | "wider" | "told" | "left"> & { first: { id: string | null; ready: boolean; unfinished?: boolean } | null } | Exclude<View, Meeting>;
  loadMeeting(root: string): Saved | null;
  resumeMeeting(root: string): Promise<void>;
  change(edit: (saved: Saved | null) => Partial<Saved> | null, root: string): Promise<Saved>;
  startSteps(names: string[], root: string): Promise<Saved>;
  begin(cv: { text: string; file: string | null }, root: string): Promise<Saved>;
  beginAgain(root: string): Promise<Saved>;
  saveAnswer(answer: (Answer & { lowest?: Answer }) | { rows: Answer[] }, root: string): Promise<string[]>;
  startLooking(saved: Saved | null, root: string): void;
  settle(options: { without: boolean }, root: string): Promise<Saved>;
  stopped(saved: Saved): string[];
  writeCv(markdown: string, root: string): Promise<Saved>;
  sayLine(said: { id: string; value: string | null; words: string }, root: string): Promise<Saved>;
  dateJob(job: { company: string; role: string; was: string }, dates: string, root: string): Promise<void>;
};
export const meeting = () => agent<MeetingModule>("first-meeting");
export const firstLook = () => agent<{ viewLook(root: string): Look; widerPlaces(root: string): Meeting["wider"]; sayPost(said: { id: string; want: boolean | null; why: string }, root: string): Promise<void> }>("first-look");

/** Where the first meeting is, with the search that goes on beside it. What a stop cut off starts again here. */
export async function readMeeting(): Promise<View> {
  const root = callbackRoot();
  const [{ viewMeeting, resumeMeeting }, { viewLook, widerPlaces }] = await Promise.all([meeting(), firstLook()]);
  await resumeMeeting(root).catch((err) => console.error("The first meeting did not resume:", err));
  const view = viewMeeting(root);
  if (!("questions" in view)) return view;
  const first = view.first?.id ? await firstJob(view.first.id, view.first) : null;
  const none = Boolean(view.first) && !first?.ready && !first?.unfinished;
  return {
    ...view, told: view.file === TOLD, look: viewLook(root), nothing: Boolean(view.first) && !first, first, wider: none ? widerPlaces(root) : null,
    left: view.moment === "job" ? typeset((await questions()).leftQuestion(root)) : null,
    intro: view.intro && { text: typeset(view.intro.text), proof: typeset(view.intro.proof), unsure: typeset(view.intro.unsure), again: view.intro.again },
    // An option's value and what they typed stay as they are: they are sent back and compared.
    questions: view.questions.map((q) => ({ ...q, name: typeset(q.name), ask: typeset(q.ask), why: typeset(q.why), words: typeset(q.words), options: q.options.map((o) => ({ ...o, name: typeset(o.name) })) })),
  };
}

/** They want an application for this job, so it waits on no list for later. After a no to the very first job, this one takes its place on the page that shows it. */
export async function goFor(id: string) {
  const [root, jobs, { loadMeeting, change }] = [callbackRoot(), await readJobs(), await meeting()];
  const by = (one: string) => jobs.find((entry) => entry.ids.includes(one));
  const job = by(id);
  if (job?.later) (await agent<{ keepForLater(ids: string[], on: boolean, root: string): void }>("later")).keepForLater(job.ids, false, root);
  const first = (loadMeeting(root)?.first as { id?: string | null } | null | undefined)?.id;
  if (job && job.view !== "passed" && first && by(first)?.view === "passed") await change(() => ({ first: { id: job.id, ready: false, unfinished: true } }), root);
}

async function firstJob(id: string, saved: { ready: boolean; unfinished?: boolean }): Promise<First | null> {
  const jobs = await readJobs();
  const chosen = jobs.find((entry) => entry.ids.includes(id));
  // They said no to it, so the best of the others stands here, and it comes back when they take that back. Nothing is written for the next one until they ask.
  const next = chosen?.view === "passed";
  const good = (entry: AgentJob) => entry.view === "best" && entry.trust.verdict === "verified" && !entry.later;
  const isBest = ({ view }: AgentJob) => view === "best";
  const isClose = ({ view, quality: { aside } }: AgentJob) => comesClose({ view, aside });
  const job = next ? jobs.find(good) ?? jobs.find(isBest) ?? jobs.find(isClose) : chosen;
  if (!job) return null;
  const { ready: made, unfinished: cutOff = false } = next ? { ready: false, unfinished: good(job) } : saved;
  const others = jobs.filter((entry) => entry !== job);
  const [best, near] = [others.filter(isBest), others.filter((entry) => isClose(entry) && (entry.score ?? 0) >= COMES_CLOSE)];
  const n = job.tracked?.report ?? null;
  const { loadKit, holdsUp, studyDoubt } = await kits();
  const kit = n ? loadKit(n, callbackRoot()) : null;
  // An answer of theirs can turn a job I passed over into a good one. What the post made me doubt came before that answer.
  const turned = !made && !cutOff && Boolean(kit?.evaluation) && job.trust.verdict === "verified" && holdsUp(kit!);
  const unfinished = cutOff || turned;
  // One I could not finish at first is ready as soon as its CV is there.
  const ready = made || (unfinished && Boolean(kit?.cv));
  // A study that said no knows more about what is wrong than the first read did.
  const study = kit?.evaluation;
  /** Nothing I studied was a clear yes, and this is the one that comes closest. */
  const wanted = !next && Object.values(((await meeting()).loadMeeting(callbackRoot())?.posts ?? {}) as Record<string, { want?: boolean; ids?: string[] } | null>).some((post) => post?.want && post.ids?.some((one) => job.ids.includes(one)));
  const close = ready && Boolean(study) && study!.score < WORTH_APPLYING;
  const against = close ? study!.verdict : ready || unfinished ? null : job.trust.verdict !== "verified" ? job.trust.reasons[0] ?? null : !study ? null : studyDoubt(kit!)?.what ?? study.verdict;
  // Nothing stands between them and the form, by the same rule as on every other page.
  const form = ready && (await readApplications()).find((entry) => entry.n === n)?.next === "Check it and apply";
  const item = (await work()).listWork(callbackRoot()).find((entry) => entry.kind === "prepare" && job.ids.includes(entry.subject));
  const stopped = item?.status === "waiting" ? { limit: true, message: waitWords(item.error) } : item?.status === "failed" ? { limit: false, final: item.final, message: item.error ?? "I had to stop." } : null;
  return {
    weak: kit?.cv?.review?.advance === "no", letter: kit?.letter != null, letter_unasked: kit?.letter_unasked ? (kit.letter ? "kept" : "none") : null, answers: kit?.answers?.length ?? 0, yours: kit?.answers?.filter((a) => a.needs_you && !a.answer).length ?? 0, stopped,
    doing: item?.status === "running" || item?.status === "queued" ? item.step ?? "Starting" : null,
    others: best.length ? { view: "best", count: best.length } : { view: "close", count: near.length },
    id: job.id, sent: job.view === "applied", next, wanted, whyNot: (await agent<{ likelyReasons(job: AgentJob): string[] }>("habits")).likelyReasons(job), ready, close, form, unfinished: unfinished && !ready, n, url: job.url, study: study ? { checked: study.checked, legitimacy: study.legitimacy } : null, company: job.company, title: job.title, place: job.place, pay: payWords(job), permit: job.visa && permitSaid(job.read?.permit), why: job.read?.top_reason ?? null, worry: against ?? job.read?.top_worry ?? null,
    cv: kit?.cv ? `/api/applications/${n}/file?picture&at=${encodeURIComponent(kit.at)}` : null,
  };
}
