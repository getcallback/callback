import "server-only";
import type { First, Look, Meeting, View } from "@/components/start/types";
import { openOn, payWords, permitSaid } from "@/components/job-list/job-row";
import { agent, kits, readJobs, work } from "@/lib/agent/server";
import { callbackRoot } from "@/lib/callback";
import { typeset } from "@/lib/typeset.mjs";
import { waitWords } from "@/lib/when-back.mjs";
import { TOLD } from "@/lib/you/start.mjs";

type Saved = Record<string, unknown> & { answers: Record<string, unknown>; details: Record<string, unknown> & { contact?: Record<string, string> }; fixes: { words: string; asked?: string[]; on?: string }[]; cv: { markdown: string; check: string[] } | null };
type Answer = { id: string; picked: string[]; said: string; skipped: boolean; ends?: string; from?: string | null };
type MeetingModule = {
  doubtsOf(meeting: Saved): string[];
  viewMeeting(root: string): Omit<Meeting, "look" | "first" | "nothing" | "told"> & { first: { id: string | null; ready: boolean; unfinished?: boolean } | null } | Exclude<View, Meeting>;
  loadMeeting(root: string): Saved | null;
  resumeMeeting(root: string): Promise<void>;
  change(edit: (saved: Saved | null) => Partial<Saved> | null, root: string): Promise<Saved>;
  startSteps(names: string[], root: string): Promise<Saved>;
  begin(cv: { text: string; file: string | null }, root: string): Promise<Saved>;
  beginAgain(root: string): Promise<Saved>;
  saveAnswer(answer: Answer, root: string): Promise<string[]>;
  startLooking(saved: Saved | null, root: string): void;
  settle(options: { without: boolean }, root: string): Promise<Saved>;
  stopped(saved: Saved): string[];
  writeCv(markdown: string, root: string): Promise<Saved>;
  sayLine(said: { id: string; value: string | null; words: string }, root: string): Promise<Saved>;
  dateJob(job: { company: string; role: string; was: string }, dates: string, root: string): Promise<void>;
};
export const meeting = () => agent<MeetingModule>("first-meeting");

/** Where the first meeting is, with the search that goes on beside it. What a stop cut off starts again here. */
export async function readMeeting(): Promise<View> {
  const root = callbackRoot();
  const [{ viewMeeting, resumeMeeting }, { viewLook }] = await Promise.all([meeting(), agent<{ viewLook(root: string): Look }>("first-look")]);
  await resumeMeeting(root).catch((err) => console.error("The first meeting did not resume:", err));
  const view = viewMeeting(root);
  if (!("questions" in view)) return view;
  return {
    ...view, told: view.file === TOLD, look: viewLook(root), nothing: view.first?.id === null, first: view.first?.id ? await firstJob(view.first.id, view.first) : null,
    intro: view.intro && { text: typeset(view.intro.text), proof: typeset(view.intro.proof), unsure: typeset(view.intro.unsure), again: view.intro.again },
    // An option's value and what they typed stay as they are: they are sent back and compared.
    questions: view.questions.map((q) => ({ ...q, name: typeset(q.name), ask: typeset(q.ask), why: typeset(q.why), words: typeset(q.words), options: q.options.map((o) => ({ ...o, name: typeset(o.name) })) })),
  };
}

async function firstJob(id: string, { ready: made, unfinished: cutOff = false }: { ready: boolean; unfinished?: boolean }): Promise<First | null> {
  const jobs = await readJobs();
  const job = jobs.find((entry) => entry.ids.includes(id));
  if (!job) return null;
  const others = jobs.filter((entry) => entry !== job);
  const view = openOn(others);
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
  const against = ready || unfinished ? null : job.trust.verdict !== "verified" ? job.trust.reasons[0] ?? null : !study ? null : studyDoubt(kit!)?.what ?? study.verdict;
  const item = (await work()).listWork(callbackRoot()).find((entry) => entry.kind === "prepare" && job.ids.includes(entry.subject));
  const stopped = item?.status === "waiting" ? { limit: true, message: waitWords(item.error) } : item?.status === "failed" ? { limit: false, final: item.final, message: item.error ?? "I had to stop." } : null;
  return {
    weak: kit?.cv?.review?.advance === "no", letter: kit?.letter != null, letter_unasked: kit?.letter === "" && Boolean(kit.letter_unasked), answers: kit?.answers?.length ?? 0, yours: kit?.answers?.filter((a) => a.needs_you && !a.answer).length ?? 0, stopped,
    doing: item?.status === "running" || item?.status === "queued" ? item.step ?? "Starting" : null,
    others: { view, count: others.filter((entry) => entry.view === view).length },
    id: job.id, ready, unfinished: unfinished && !ready, n, url: job.url, study: study ? { checked: study.checked, legitimacy: study.legitimacy } : null, company: job.company, title: job.title, place: job.place, pay: payWords(job), permit: job.visa && permitSaid(job.read?.permit), why: job.read?.top_reason ?? null, worry: against ?? job.read?.top_worry ?? null,
    cv: kit?.cv ? `/api/applications/${n}/file?picture&at=${encodeURIComponent(kit.at)}` : null,
  };
}
