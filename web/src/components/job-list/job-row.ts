import type { AgentJob, Application, JobView } from "@/lib/agent/types";
import { moneyAt, readPay } from "../../lib/money.mjs";
import { ended } from "../../lib/typeset.mjs";

/** What the list needs from a job. The rest is fetched when the job is opened. */
export type JobRow = Pick<AgentJob, "id" | "company" | "title" | "place" | "ageDays" | "closing" | "score" | "words" | "view" | "home" | "avoided" | "ruled" | "ids" | "url" | "seats" | "known"> & {
  /** What speaks against it, such as "Services firm". `aside`: enough to keep it off the best matches. */
  note: string | null; aside: boolean;
  /** Null for one I could not read. */
  pay: string | null; trust: ReturnType<typeof trustOf>; application: string | null; remote: boolean; isNew: boolean;
  /** The CV and letter are written. */
  ready: boolean;
  /** Said only to someone who needs a sponsor there. */
  sponsor: string | null;
  /** Its application says something else comes first: the words of that step. `skip`: my study said to leave it. */
  held: string | null; skip: boolean;
  /** They keep it for later and its post is about to close, so it is on the first page again. */
  back: boolean;
};

const NEW_FOR_MS = 24 * 60 * 60 * 1000;
/** New to them: I found it in the last day, as Today counts it. */
export const isNew = ({ foundAt }: Pick<AgentJob, "foundAt">, now = Date.now()) => now - Date.parse(foundAt) < NEW_FOR_MS;

/** Doubts about the age of a post alone. The open job says them, and they stop nobody, so no row warns of them. */
const OLD = /^(?:It gives no date|It is an old post|I have come across it \d+ times)/;
/** What I found when I checked it. Null when the one doubt is how old it is. */
export const trustOf = ({ verdict, reasons }: AgentJob["trust"]) => (verdict === "check" && reasons.every((reason) => OLD.test(reason)) ? null : verdict);

/** @param applications the ones I studied or wrote and that have not gone out, by report number */
export function toRow(job: AgentJob, applications: ReadonlyMap<string, Application>, now = Date.now()): JobRow {
  const { id, ids, company, title, place, ageDays, closing, score, words, avoided, ruled, url, seats, known } = job;
  // A job they keep for later is on a list of its own, whatever it is otherwise, and back there when they take back a no.
  const kept = job.later && job.view !== "applied";
  const [view, home] = kept ? (job.view === "passed" ? ["passed", "later"] as const : ["later", job.view] as const) : [job.view, job.home];
  const mine = applications.get(job.tracked?.report ?? "");
  return {
    id, ids, company, title, place, ageDays, closing: /^(applied|closed|passed)$/.test(job.view) ? null : closing, score, words, view, home, avoided, ruled, url, seats, known: /^(closed|fake|passed)$/.test(job.view) ? [] : known, note: job.quality.note, aside: job.quality.aside, ready: mine?.stage === "ready", sponsor: offersVisa(job), held: mine && (mine.doubt || mine.after) ? mine.next : null, skip: Boolean(mine?.skip), pay: job.read && payWords(job), trust: trustOf(job.trust), application: job.tracked?.report ?? null,
    remote: job.read?.workplace === "remote", isNew: isNew(job, now), back: view === "later" && job.later === "back",
  };
}

/** What the job itself is, also while they keep it for later. */
export const viewIn = ({ view, home }: Pick<JobRow, "view" | "home">) => (view === "later" ? home : view);

/** The lists of the Jobs screen. What they applied to is among the applications. */
export type List = "best" | "later" | "stretch" | "passed" | "rest";
/** What is in the last one, each under its own heading. */
export const REST: [JobView, string][] = [["weak", "Weaker matches"], ["fake", "Likely fake"], ["closed", "Closed"], ["unread", "Could not read"]];
/** All of them, for a search through everything. */
export const EVERY: [JobView, string][] = [["best", "Good matches"], ["later", "Kept for later"], ["stretch", "Harder to get"], ["passed", "Not for me"], ...REST];
/** The list a job is on, or null for one they applied to. */
export const listOf = (view: JobView): List | null => (view === "applied" ? null : /^(best|later|stretch|passed)$/.test(view) ? view as List : "rest");
/** The list an address asks for, by its own name or by the name of a part of the last one. */
export const listIn = (view: string | null): List | null => (/^(rest|best|later|stretch|passed)$/.test(view ?? "") ? view as List : REST.some(([id]) => id === view) ? "rest" : null);

/** With no good job, the screen opens on the closest there is. */
export const openOn = (rows: Pick<JobRow, "view">[]) => (["best", "stretch", "weak"] as const).find((view) => rows.some((row) => row.view === view)) ?? "best";

/** How many jobs they are asked to look at first, and how many more may stand under them before those become a list of their own. */
const FEW = 5;
/** The jobs to look at first: the best one of each company. One that my own study said to leave is not among them. */
export function firstOf<Row extends Pick<JobRow, "company" | "skip">>(rows: Row[]) {
  const companies = new Set<string>();
  const first: Row[] = [];
  for (const row of rows) {
    if (first.length === FEW) break;
    if (row.skip || companies.has(row.company)) continue;
    companies.add(row.company);
    first.push(row);
  }
  return first;
}

/** What the page can show: the few to look at first, and each list behind them. */
export type Show = "first" | "more" | "new" | Exclude<List, "best">;
/** Every job that has not gone out, on its list. The best ones, or the closest there are, (`lead`), are on the first page, and on no other list as well. */
export function arrange(rows: JobRow[], lead = openOn(rows)) {
  const best = rows.filter((row) => row.view === lead);
  const first = firstOf(best);
  const others = best.filter((row) => !first.includes(row));
  const short = others.length <= FEW;
  const on = (list: List) => rows.filter((row) => row.view !== lead && listOf(row.view) === list);
  const [back, aside] = [true, false].map((soon) => rows.filter((row) => row.view === "later" && row.back === soon));
  return { back, few: first, under: short ? others : [], lists: { first: [...back, ...first, ...(short ? others : [])], more: short ? [] : others, later: [...back, ...aside.filter((row) => row.home !== "closed"), ...aside.filter((row) => row.home === "closed")], new: best.filter((row) => row.isNew), stretch: on("stretch"), passed: on("passed"), rest: on("rest") } satisfies Record<Show, JobRow[]> };
}

/** The rows of the last list under their headings. Only the weaker matches show a score, so they stay in its order. The others start with the newest. */
export function restOf<Row extends Pick<JobRow, "view" | "ageDays">>(rows: Row[], names = REST) {
  const newest = (a: Row, b: Row) => (a.ageDays ?? Infinity) - (b.ageDays ?? Infinity) || 0;
  return names.map(([id, name]) => { const here = rows.filter((row) => row.view === id); return { id, name, rows: /^(fake|closed|unread)$/.test(id) ? here.sort(newest) : here }; }).filter((part) => part.rows.length);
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
  const views = [...(["best", "later", "stretch", "passed", "applied"] as const).map((view) => rows.filter((row) => row.view === view)), ...restOf(rows).map((part) => part.rows)];
  const start = views.flatMap((view) => view.filter((row, at) => at < FIRST || row.ids.includes(asked)));
  return { rows: start, counts: countOf(rows), whole: start.length === rows.length };
}

/** For someone who needs a sponsor there: that the post offers one, or null. A post that refuses has its own words on the row. */
export const offersVisa = ({ visa, read }: Pick<AgentJob, "visa" | "read">) => (visa && read?.permit_says === "helps" ? "The post offers help with a visa." : null);
/** The post's own words about a permit. */
export const permitSaid = (permit?: string | null) => (permit ? `The post says: ${ended(`“${permit}”`)}` : "I found nothing in the post about sponsoring a permit.");

/** What a job pays, and never my estimate as if the post had said it. */
export const payWords = ({ read, estimate }: Pick<AgentJob, "read" | "estimate">) => read?.pay ?? (estimate ? `Not stated. My estimate: ${estimate}` : "Not stated");

/** What a row says of the pay: the figure alone, or null when the post states none that I am sure of. The job itself says the rest, and my estimate is no fact to choose by. */
export function figureOf({ pay, view, place }: Pick<JobRow, "pay" | "view" | "place">) {
  const read = !pay || pay.startsWith("Not stated") || /^(fake|closed)$/.test(view) ? null : readPay(pay, { home: moneyAt(place) });
  if (!read?.low) return null;
  const upTo = /\bup to\s{2}/i.test(read.rest); // the figure stood between those two spaces
  return `${upTo ? "up to " : ""}${read.words}${read.open ? " or more" : ""}`;
}

export function postedWords(ageDays: number | null): string {
  if (ageDays === null) return "No date given";
  if (ageDays === 0) return "Posted today";
  if (ageDays === 1) return "Posted yesterday";
  return `Posted ${ageDays} days ago`;
}
