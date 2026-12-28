import type { AgentJob, Application, JobView } from "@/lib/agent/types";
import { ended } from "../../lib/typeset.mjs";

/** What the list needs from a job. The rest is fetched when the job is opened. */
export type JobRow = Pick<AgentJob, "id" | "company" | "title" | "place" | "ageDays" | "closing" | "score" | "words" | "view" | "home" | "avoided" | "ruled" | "ids" | "url" | "seats" | "known"> & {
  /** What speaks against it, such as "Services firm". `aside`: enough to keep it off the best matches. */
  note: string | null; aside: boolean;
  /** Null for one I could not read. */
  pay: string | null; trust: AgentJob["trust"]["verdict"]; application: string | null; remote: boolean; isNew: boolean;
  /** The CV and letter are written. */
  ready: boolean;
  /** Said only to someone who needs a sponsor there. */
  sponsor: string | null;
  /** Its application says something else comes first: the words of that step. `skip`: my study said to leave it. */
  held: string | null; skip: boolean;
};

const NEW_FOR_MS = 24 * 60 * 60 * 1000;
/** New to them: I found it in the last day, as Today counts it. */
export const isNew = ({ foundAt }: Pick<AgentJob, "foundAt">, now = Date.now()) => now - Date.parse(foundAt) < NEW_FOR_MS;

/** @param applications the ones I studied or wrote and that have not gone out, by report number */
export function toRow(job: AgentJob, applications: ReadonlyMap<string, Application>, now = Date.now()): JobRow {
  const { id, ids, company, title, place, ageDays, closing, score, words, view, home, avoided, ruled, url, seats, known } = job;
  const mine = applications.get(job.tracked?.report ?? "");
  return {
    id, ids, company, title, place, ageDays, closing: view === "applied" || view === "closed" || view === "passed" ? null : closing, score, words, view, home, avoided, ruled, url, seats, known: /^(closed|fake|passed)$/.test(view) ? [] : known, note: job.quality.note, aside: job.quality.aside, ready: mine?.stage === "ready", sponsor: offersVisa(job), held: mine && (mine.doubt || mine.after) ? mine.next : null, skip: Boolean(mine?.skip), pay: job.read && payWords(job), trust: job.trust.verdict, application: job.tracked?.report ?? null,
    remote: job.read?.workplace === "remote", isNew: isNew(job, now),
  };
}

/** The four lists of the Jobs screen. What they applied to is among the applications. */
export type List = "best" | "stretch" | "passed" | "rest";
/** What is in the last one, each under its own heading. */
export const REST: [JobView, string][] = [["weak", "Weaker matches"], ["fake", "Likely fake"], ["closed", "Closed"], ["unread", "Could not read"]];
/** The list a job is on, or null for one they applied to. */
export const listOf = (view: JobView): List | null => (view === "applied" ? null : view === "best" || view === "stretch" || view === "passed" ? view : "rest");
/** The list an address asks for, by its own name or by the name of a part of the last one. */
export const listIn = (view: string | null): List | null => (view === "rest" || view === "best" || view === "stretch" || view === "passed" ? view : REST.some(([id]) => id === view) ? "rest" : null);

/** With no good job, the screen opens on the closest there is. */
export const openOn = (rows: Pick<JobRow, "view">[]) => (["best", "stretch", "weak"] as const).find((view) => rows.some((row) => row.view === view)) ?? "best";

/** The rows of the last list under their headings. Only the weaker matches show a score, so they stay in its order. The others start with the newest. */
export function restOf<Row extends Pick<JobRow, "view" | "ageDays">>(rows: Row[]) {
  const newest = (a: Row, b: Row) => (a.ageDays ?? Infinity) - (b.ageDays ?? Infinity) || 0;
  return REST.map(([id, name]) => { const here = rows.filter((row) => row.view === id); return { id, name, rows: id === "weak" ? here : here.sort(newest) }; }).filter((part) => part.rows.length);
}

/** How many of each view the first page brings. */
const FIRST = 40;
/** `whole`: false while only the start of each view is here. `counts` is always of all of them. */
export type Jobs = { rows: JobRow[]; counts: Partial<Record<JobView, number>>; whole: boolean };

export function countOf(rows: Pick<JobRow, "view">[]): Jobs["counts"] {
  const counts: Jobs["counts"] = {};
  for (const { view } of rows) counts[view] = (counts[view] ?? 0) + 1;
  return counts;
}

/** What the first page of thousands of jobs has to bring: the start of every view, in its own order, and the job the address asks for. */
export function startOf(rows: JobRow[], asked = ""): Jobs {
  const views = [...(["best", "stretch", "passed", "applied"] as const).map((view) => rows.filter((row) => row.view === view)), ...restOf(rows).map((part) => part.rows)];
  const start = views.flatMap((view) => view.filter((row, at) => at < FIRST || row.ids.includes(asked)));
  return { rows: start, counts: countOf(rows), whole: start.length === rows.length };
}

/** For someone who needs a sponsor there: that the post offers one, or null. A post that refuses has its own words on the row. */
export const offersVisa = ({ visa, read }: Pick<AgentJob, "visa" | "read">) => (visa && read?.permit_says === "helps" ? "The post offers help with a visa." : null);
/** The post's own words about a permit. */
export const permitSaid = (permit?: string | null) => (permit ? `The post says: ${ended(`“${permit}”`)}` : "I found nothing in the post about sponsoring a permit.");

/** What a job pays, and never my estimate as if the post had said it. */
export const payWords = ({ read, estimate }: Pick<AgentJob, "read" | "estimate">) => read?.pay ?? (estimate ? `Not stated. My estimate: ${estimate}` : "Not stated");

export function postedWords(ageDays: number | null): string {
  if (ageDays === null) return "No date given";
  if (ageDays === 0) return "Posted today";
  if (ageDays === 1) return "Posted yesterday";
  return `Posted ${ageDays} days ago`;
}
