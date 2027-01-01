import "server-only";
import { pathToFileURL } from "node:url";
import { cache as oncePerPage } from "react";
import { callbackRoot, rootScript } from "@/lib/callback";
import { typeset } from "@/lib/typeset.mjs";
import { waitsIn } from "@/lib/waits.mjs";
import { isNew } from "@/components/job-list/job-row";
import type { Exercise } from "@/lib/interviews/types";
import type { FormChanged } from "@/lib/you/types";
import type { AgentJob, Application, DidFirst, JobView, Kit, Looked, Question, Reasons, Told, Work } from "./types";

// The agent and the engine live beside the app, and are loaded at run time.
// One at a time: two first loads that overlap and share a module with a top-level await can get it before it has run, and the page fails.
// The screens and the API each get their own copy of this file, so the line they wait in belongs to the process.
const line = globalThis as { callbackLoading?: Promise<unknown> };
function load<T>(name: string): Promise<T> {
  const open = () => import(/* webpackIgnore: true */ /* turbopackIgnore: true */ pathToFileURL(rootScript(name)).href) as Promise<T>;
  const loaded = (line.callbackLoading ?? Promise.resolve()).then(open, open);
  line.callbackLoading = loaded;
  return loaded;
}
export const engine = <T>(name: string): Promise<T> => load<T>(`engine/${name}`);
export const agent = <T>(name: string): Promise<T> => load<T>(`agent/${name}`);

type LoadedJob = Omit<AgentJob, "view" | "home" | "later">;
type JobsModule = { loadJobs(root: string, person: { years: number | null }): LoadedJob[]; viewOf(job: LoadedJob): JobView };
type PersonModule = { yearsOfExperience(root: string): number | null; wherePerson(root: string): { country: string; cities: string[] } };
type WorkModule = {
  KINDS: Record<string, string>;
  listWork(root: string): Work[];
  cannotSave(root: string): string | null;
  /** What was finished, and then asked for again. */
  pastWork(root: string): Work[];
  addWork(item: { kind: string; subject: string; label?: string; input?: unknown }, root: string): Work;
  removeWork(id: string, root: string): boolean;
  seeWork(id: string, root: string): boolean;
  stopWork(id: string, root: string): Promise<boolean>;
  startWorker(root: string): void;
  resumeWork(root: string): void;
  cannotSave(root: string): string | null;
  reasonFor(err: unknown): string;
  WorkBusyError: new () => Error;
};

// Every screen starts from this list. The agent gives the same one back until something in it can be different, and then every job in it that is as before.
let cache: { from: LoadedJob[]; jobs: AgentJob[] } | null = null;
const seen = new WeakMap<LoadedJob, AgentJob>();
const asShown = (job: LoadedJob, viewOf: JobsModule["viewOf"]) => {
  if (!seen.has(job)) seen.set(job, { ...typeset(job), view: viewOf(job), home: viewOf({ ...job, passed: false }), later: null });
  return seen.get(job)!;
};

export async function readJobs(): Promise<AgentJob[]> {
  const root = callbackRoot();
  const [{ loadJobs, viewOf }, { yearsOfExperience }, { laterOn }] = await Promise.all([agent<JobsModule>("jobs"), agent<PersonModule>("person"), agent<{ laterOn(root: string): (job: AgentJob) => AgentJob["later"] }>("later")]);
  const from = loadJobs(root, { years: yearsOfExperience(root) });
  if (cache?.from !== from) cache = { from, jobs: from.map((job) => asShown(job, viewOf)) };
  const laterFor = laterOn(root);
  return cache.jobs.map((job) => { const later = laterFor(job); return later ? { ...job, later } : job; });
}

/** The country and cities they told me, which every place filter is built from. */
export async function wherePerson() {
  return (await agent<PersonModule>("person")).wherePerson(callbackRoot());
}

export async function placeFilters() {
  return (await agent<{ placeFilters(root: string): { name: string; words: string[] }[] }>("jobs")).placeFilters(callbackRoot());
}

export async function readPost(id: string): Promise<string | null> {
  return (await agent<{ loadPost(id: string, root: string): string | null }>("job-reads")).loadPost(id, callbackRoot());
}

export const work = () => agent<WorkModule>("work");

export async function lastLook(): Promise<Looked | null> {
  return (await agent<{ lastLook(root: string): Looked | null }>("morning")).lastLook(callbackRoot());
}

// A page and its title both ask for it.
export const readApplications = oncePerPage(async (): Promise<Application[]> => {
  return (await agent<{ listAndPutAside(root: string, jobs: AgentJob[]): Promise<Application[]> }>("no-answer")).listAndPutAside(callbackRoot(), await readJobs());
});

/** The company they signed with, or stay at, for as long as the search rests because of it. */
export async function readSigned(): Promise<{ n: string; company: string; keeps: boolean } | null> {
  const [applications, { signedFor }] = await Promise.all([readApplications(), agent<{ signedFor(applications: Application[], root: string): Application | null }>("settle")]);
  const signed = signedFor(applications, callbackRoot());
  return signed && { n: signed.n, company: signed.company, keeps: signed.keeps };
}

type KitsModule = { loadKit(n: string, root: string): Kit | null; holdsUp(kit: Kit): boolean; studyDoubt(kit: Kit): { what: string } | null; saveKit(n: string, changes: Partial<Kit> | ((kit: Partial<Kit>) => Partial<Kit>), root: string, how?: { quiet?: boolean }): Kit; shareAnswer(n: string, question: string, answer: string, root: string): void };
export const kits = () => agent<KitsModule>("kits");

export type ReasonsModule = { reasonsOf(job: AgentJob, options?: { short: boolean }): Reasons };

type NextStep = { kind: string; title: string; why: string; button: string | null; href: string; company: string; about: string; closing: string | null; /** The day it is for, "now" when somebody waits for it, or null when it can wait. */ day: string | null };
type Schedule = { installed: boolean; time: string; last: { at: string; problems: string[] } | null; /** When it was switched on. */ on: string | null };
type TodayModule = {
  notToday(root: string): void;
  visited(root: string, options: { onToday: boolean }): void;
  newsDue(applications: Application[]): Application[];
  screenNow(input: { applications: Application[]; jobs: AgentJob[] }, root: string): { next: NextStep; waiting: NextStep[] };
  todayNow(input: { applications: Application[]; jobs: AgentJob[]; schedule: Schedule }, root: string, options: { visit: boolean }): {
    next: NextStep; waiting: NextStep[]; list: { job: AgentJob; href: string; todo: string | null }[]; /** `top`: the only good job is the one step on top. */ list_is: "new" | "best" | "ready" | "near" | "rest" | "top"; ready: number; questions: Question[]; /** The break they planned, while it lasts. */ pause: { until: string } | null;
    away: { title: string; lines: string[] } | null; /** What moved to “No answer” by itself since their last visit. */ aside: { numbers: string[]; title: string; why: string } | null; stuck: { title: string; why: string } | null; /** There is something of mine to read or send. */ written: boolean; /** What I could not read of theirs, and what to do about it. */ unread: { title: string; lines: string[]; button?: string }[]; signed: { n: string; company: string; keeps: boolean } | null; /** The last day of their permit, when they gave me one and it is near. */ permit: { on: string; title: string; why: string; /** How many applications a week leave time before it, and how I count them. */ pace: { aim: string; why: string; behind: boolean } | null } | null;
    exercise: Exercise | null; /** The version of Callback that waits for them. */ newer: string | null; /** Their copy is old, or there is none. */ copy: { title: string; why: string } | null; /** Once a month on a quiet day, for somebody with a profile there. */ naukri: { says: string; source: string; open: string } | null; /** One company talks to them, good jobs wait, and nothing went out for a week. */ pace: string | null;
  };
};

/** The follow-ups to send, each with its text, and what went out today so a slip can be taken back. */
export async function readMessages() {
  const [applications, { newsDue }, { loadKit }, { withDrafts }] = await Promise.all([readApplications(), agent<TodayModule>("today"), kits(), agent<{ withDrafts(kit: Kit | null, root: string): Kit | null }>("gmail")]);
  const today = new Date().toLocaleDateString("en-CA");
  const due = new Set(newsDue(applications));
  return applications.filter((a) => due.has(a) || (a.stage !== "closed" && a.sent.some(({ date }) => date === today))).map((application) => ({ application, kit: withDrafts(loadKit(application.n, callbackRoot()), callbackRoot()) })).map(({ application, kit }) => ({ application, kit, message: due.has(application) && application.drafted ? kit?.messages?.find((message) => message.at === application.draft) ?? null : null }));
}

/** What they keep for later waits on Jobs, so Today is silent about it until its post is about to close. With no other good job left, it is still better than nothing to do. */
async function readForToday() {
  const [jobs, applications] = await Promise.all([readJobs(), readApplications()]);
  if (!jobs.some((job) => job.view === "best" && job.later !== "aside")) return { jobs, applications };
  const aside = new Set(jobs.flatMap((job) => (job.later === "aside" ? job.ids : [])));
  return {
    jobs: jobs.map((job) => (job.later === "aside" && job.view !== "applied" ? { ...job, view: "later" as const } : job)),
    applications: applications.filter(({ stage, job_id }) => !(/^(ready|looked)$/.test(stage) && aside.has(job_id ?? ""))),
  };
}

const freshIn = (jobs: AgentJob[]) => jobs.filter((job) => job.view === "best" && job.later !== "aside" && isNew(job)).length;

export async function readToday() {
  const [{ jobs, applications }, { todayNow }, { schedule }] = await Promise.all([readForToday(), agent<TodayModule>("today"), agent<{ schedule(root: string): Schedule }>("morning")]);
  const count = (views: JobView[]) => jobs.filter((job) => views.includes(job.view)).length;
  return typeset({
    ...todayNow({ applications, jobs, schedule: schedule(callbackRoot()) }, callbackRoot(), { visit: true }), open: count(["best"]), closest: count(["stretch", "weak"]),
    fresh: freshIn(jobs), sent: applications.some(({ stage }) => /^(applied|interview|offer)$/.test(stage)),
  });
}

/** What waits in each place, for the window on a Mac, and whether I look every morning: alerts need their yes from then on. */
export async function readWaits() {
  const [{ jobs, applications }, { screenNow }, { schedule }] = await Promise.all([readForToday(), agent<TodayModule>("today"), agent<{ schedule(root: string): Schedule }>("morning")]);
  const { next, waiting } = screenNow({ applications, jobs }, callbackRoot());
  return { waits: waitsIn([next, ...waiting], freshIn(jobs)), mornings: schedule(callbackRoot()).installed };
}

/** They would rather not practise today. */
export const notToday = async () => (await agent<TodayModule>("today")).notToday(callbackRoot());

/** Something was saved, so what follows it begins now and not at the next look. It is saved by then, so a failure here is only told. */
export const lookNow = async () => {
  try {
    await (await agent<{ look(root: string, how: { app: true }): Promise<unknown> }>("follows")).look(callbackRoot(), { app: true });
  } catch (error) {
    console.error("What follows this change was not begun:", error);
  }
};

export const visited = async (onToday: boolean) => (await agent<TodayModule>("today")).visited(callbackRoot(), { onToday });

type QuestionsModule = {
  answerQuestion(id: string, answer: { value: string; words?: string }, root: string): Promise<Question>;
  takeBack(id: string, root: string): Promise<boolean>;
  studyQuestion(application: Application, root: string): Question | null;
  applicationQuestion(application: Application, root: string): Question | null;
  leftQuestion(root: string): Question | null;
  leaveOut(lines: string[], root: string): Promise<void>;
  toldOnForm(said: { question: string; options?: string[]; company: string; answer: string }, root: string): void;
  tellOnCv(said: { n: string; need: string | null; doubt: string | null; words: string }, root: string): Promise<Question>;
  tellOfLine(said: { line: string; of: string; words: string }, root: string): Promise<Question>;
  linesToAsk(application: Application, root: string): { line: string; id: string }[];
  putRight(line: { start: string; was: string; now: string }, root: string): Promise<unknown>;
  told(root: string): Told;
};
export const questions = () => agent<QuestionsModule>("questions");
/** What is written into their own files, and the forms that go by it. */
export const theirFiles = () => agent<{ formsFollow(before: string, root: string): FormChanged[]; followByHand(root: string): void }>("their-files");
/** What to say beside an answer they typed that gives away pay they keep to themselves. Their words are saved also when this check fails. */
export async function givesAway(question: string, answer: string): Promise<string | undefined> {
  try {
    return (await agent<{ givesAway(question: string, answer: string, root: string): string | null }>("letter")).givesAway(question, answer, callbackRoot()) ?? undefined;
  } catch (err) {
    console.error("The check of the pay they typed failed:", (err as Error).name);
  }
}
export const habits = () => agent<{ keepEdit(edit: { key: string; what: string; company: string; before: string; after: string }, root: string): void }>("habits");

/** The logo saved for each company, by its key. */
export async function readLogos(): Promise<Record<string, string>> {
  return (await agent<{ loadLogos(root: string): Record<string, string> }>("logos")).loadLogos(callbackRoot());
}

/** What came of the small thing they did first, as it is kept: null takes it back. `what`: the thing I had proposed. */
export const didOf = async (typed: unknown, what?: string): Promise<{ did?: DidFirst | null; error?: string }> => (typed === null ? { did: null } : (await agent<{ readDid(typed: unknown, what?: string): { did?: DidFirst; error?: string } }>("told")).readDid(typed, what));
