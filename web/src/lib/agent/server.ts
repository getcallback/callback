import "server-only";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { cache as oncePerPage } from "react";
import { callbackRoot, rootScript } from "@/lib/callback";
import { typeset } from "@/lib/typeset.mjs";
import { isNew } from "@/components/job-list/job-row";
import type { AgentJob, Application, JobView, Kit, Looked, Question, Told, Work } from "./types";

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

type LoadedJob = Omit<AgentJob, "view" | "home">;
type JobsModule = { loadJobs(root: string, person: { years: number | null }): LoadedJob[]; viewOf(job: LoadedJob): JobView };
type PersonModule = { yearsOfExperience(root: string): number | null; wherePerson(root: string): { country: string; cities: string[] } };
type WorkModule = {
  KINDS: Record<string, string>;
  listWork(root: string): Work[];
  addWork(item: { kind: string; subject: string; label?: string; input?: unknown }, root: string): Work;
  removeWork(id: string, root: string): boolean;
  seeWork(id: string, root: string): boolean;
  seePages(job: string, root: string): void;
  stopWork(id: string, root: string): Promise<boolean>;
  startWorker(root: string): void;
  resumeWork(root: string): void;
  cannotSave(root: string): string | null;
  reasonFor(err: unknown): string;
  WorkBusyError: new () => Error;
};

// Every screen starts from this list, so it is only rebuilt when one of its files changes.
const SOURCES = ["data/job-reads.jsonl", "data/pipeline.md", "data/applications.md", "data/applications", "data/blacklist.md", "data/corrections.json", "data/companies.json", "data/board-owners.json", "data/Connections.csv", "data/contacts.tsv", "cv.md", "data/cv-approved.json", "portals.yml", "config/profile.yml", "modes/_profile.md"];
let cache: { stamp: string; jobs: AgentJob[] } | null = null;

function stampOf(root: string) {
  return SOURCES.map((file) => {
    const stat = fs.statSync(path.join(/* turbopackIgnore: true */ root, file), { throwIfNoEntry: false });
    return stat ? `${stat.mtimeMs}:${stat.size}` : "none";
  }).join("|") + new Date().toDateString();
}

export async function readJobs(): Promise<AgentJob[]> {
  const root = callbackRoot();
  const stamp = stampOf(root);
  if (cache?.stamp === stamp) return cache.jobs;
  const [{ loadJobs, viewOf }, { yearsOfExperience }] = await Promise.all([agent<JobsModule>("jobs"), agent<PersonModule>("person")]);
  cache = { stamp, jobs: loadJobs(root, { years: yearsOfExperience(root) }).map((job) => ({ ...typeset(job), view: viewOf(job), home: viewOf({ ...job, passed: false }) })) };
  return cache.jobs;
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

type KitsModule = { loadKit(n: string, root: string): Kit | null; holdsUp(kit: Kit): boolean; studyDoubt(kit: Kit): { what: string } | null; saveKit(n: string, changes: Partial<Kit> | ((kit: Partial<Kit>) => Partial<Kit>), root: string): Kit; shareAnswer(n: string, question: string, answer: string, root: string): void };
export const kits = () => agent<KitsModule>("kits");

type NextStep = { kind: string; title: string; why: string; button: string | null; href: string; company: string; about: string; closing: string | null };
type Schedule = { installed: boolean; time: string; last: { at: string; problems: string[] } | null };
type TodayModule = {
  visited(root: string, options: { onToday: boolean }): void;
  newsDue(applications: Application[]): Application[];
  todayNow(input: { applications: Application[]; jobs: AgentJob[]; schedule: Schedule }, root: string, options: { visit: boolean }): {
    next: NextStep; waiting: NextStep[]; list: { job: AgentJob; href: string; todo: string | null }[]; list_is: "new" | "best" | "ready" | "near" | "rest"; ready: number; questions: Question[];
    away: { title: string; lines: string[] } | null; /** What moved to “No answer” by itself since their last visit. */ aside: { numbers: string[]; title: string; why: string } | null; stuck: { title: string; why: string } | null; signed: { n: string; company: string; keeps: boolean } | null; /** The last day of their permit, when they gave me one and it is near. */ permit: { on: string; title: string; why: string; /** How many applications a week leave time before it, and how I count them. */ pace: { aim: string; why: string } | null } | null;
    /** The version of Callback that waits for them. */ newer: string | null; /** Their copy is old, or there is none. */ copy: { title: string; why: string } | null;
  };
};

/** The follow-ups to send, each with its text, and what went out today so a slip can be taken back. */
export async function readMessages() {
  const [applications, { newsDue }, { loadKit }] = await Promise.all([readApplications(), agent<TodayModule>("today"), kits()]);
  const today = new Date().toLocaleDateString("en-CA");
  const due = new Set(newsDue(applications));
  return applications.filter((a) => due.has(a) || (a.stage !== "closed" && a.sent.some(({ date }) => date === today))).map((application) => ({ application, kit: loadKit(application.n, callbackRoot()) })).map(({ application, kit }) => ({ application, kit, message: due.has(application) && application.drafted ? kit?.messages?.find((message) => message.at === application.draft) ?? null : null }));
}

export async function readToday() {
  const [jobs, applications, { todayNow }, { schedule }] = await Promise.all([readJobs(), readApplications(), agent<TodayModule>("today"), agent<{ schedule(root: string): Schedule }>("morning")]);
  const count = (views: JobView[]) => jobs.filter((job) => views.includes(job.view)).length;
  return typeset({
    ...todayNow({ applications, jobs, schedule: schedule(callbackRoot()) }, callbackRoot(), { visit: true }), open: count(["best"]), closest: count(["stretch", "weak"]),
    fresh: jobs.filter((job) => job.view === "best" && isNew(job)).length, sent: applications.some(({ stage }) => /^(applied|interview|offer)$/.test(stage)),
  });
}

export const visited = async (onToday: boolean) => (await agent<TodayModule>("today")).visited(callbackRoot(), { onToday });

type QuestionsModule = {
  answerQuestion(id: string, answer: { value: string; words?: string }, root: string): Promise<Question>;
  takeBack(id: string, root: string): Promise<boolean>;
  studyQuestion(application: Application, root: string): Question | null;
  leaveOut(lines: string[], root: string): Promise<void>;
  toldOnForm(said: { question: string; options?: string[]; company: string; answer: string }, root: string): void;
  tellOnCv(said: { n: string; need: string | null; doubt: string | null; words: string }, root: string): Promise<Question>;
  putRight(line: { start: string; was: string; now: string }, root: string): Promise<unknown>;
  told(root: string): Told;
};
export const questions = () => agent<QuestionsModule>("questions");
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
