import type { AgentJob, Application, JobView } from "@/lib/agent/types";
import { dayWords } from "../../lib/interviews/words.mjs";
import { moneyAt, readPay, sayPay } from "../../lib/money.mjs";
import { whenWords, worksOn } from "../../lib/new-there.mjs";
import { ended } from "../../lib/typeset.mjs";
import { yearsAsked } from "../../lib/you/start.mjs";

/** What the list needs from a job. The rest is fetched when the job is opened. */
export type JobRow = Pick<AgentJob, "id" | "company" | "title" | "place" | "ageDays" | "closing" | "score" | "words" | "view" | "home" | "avoided" | "ruled" | "ids" | "url" | "seats" | "known" | "worked"> & {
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
  /** Why it stands where it does among the best ones, once I have compared them. */
  why: string | null;
  /** What the post says of how long the work lasts and when it is done, only where that is out of the ordinary. */
  terms: string[];
  /** A little under the line, and somebody there can say more than the post does. */
  asks: boolean;
  /** One thing that I did not find in their history would make it worth applying to. */
  lifts: boolean;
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
  const { id, ids, company, title, place, ageDays, closing, score, words, avoided, ruled, url, seats, known, worked } = job;
  // A job they keep for later is on a list of its own, whatever it is otherwise, and back there when they take back a no.
  const kept = job.later && job.view !== "applied";
  const [view, home] = kept ? (job.view === "passed" ? ["passed", "later"] as const : ["later", job.view] as const) : [job.view, job.home];
  const mine = applications.get(job.tracked?.report ?? "");
  return {
    id, ids, company, title, place, ageDays, closing: /^(applied|closed|passed)$/.test(job.view) ? null : closing, score, words, view, home, avoided, ruled, url, seats, ...(/^(closed|fake|passed)$/.test(job.view) ? { known: [], worked: null } : { known, worked }), note: job.quality.note, aside: job.quality.aside, ready: mine?.stage === "ready", sponsor: offersVisa(job), held: mine && (mine.doubt || mine.after) ? mine.next : null, skip: Boolean(mine?.skip), pay: job.read && payWords(job), trust: trustOf(job.trust), application: job.tracked?.report ?? null,
    why: job.why_here, terms: [job.read?.contract?.kind === "permanent" ? null : contractWords(job.read), hoursWords(job.read)].filter((words) => words !== null), asks: job.ask_first_person && view !== "later", lifts: Boolean(job.would_lift),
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

/** What can stand first while there is no good job, the best score before the others: one that asks for more years is no closer than one with a higher score. Nothing else may speak against it, such as pay under their lowest. */
export const comesClose = ({ view, aside }: Pick<JobRow, "view" | "aside">) => /^(stretch|weak)$/.test(view) && !aside;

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

/** More than these would be a list of its own, and not a word to a friend. */
const ASK_AT_MOST = 3;
/** What the page can show: the few to look at first, and each list behind them. */
export type Show = "first" | "more" | "new" | Exclude<List, "best">;
/** Every job that has not gone out, on its list. The good ones are on the first page. Without one (`good`) the few that come closest are. What stands there is on no other list as well: `apart` has those that would be on one. */
export function arrange(rows: JobRow[], good = rows.some((row) => row.view === "best")) {
  const best = rows.filter((row) => row.view === "best");
  const first = firstOf(good ? best : rows.filter(comesClose).sort((a, b) => (b.score ?? 0) - (a.score ?? 0)));
  const others = best.filter((row) => !first.includes(row));
  const short = others.length <= FEW;
  const ask = firstOf(rows.filter((row) => row.asks && !/^(best|later)$/.test(row.view) && !first.includes(row))).slice(0, ASK_AT_MOST);
  const apart = [...first, ...ask].filter((row) => row.view !== "best");
  const on = (list: List) => rows.filter((row) => listOf(row.view) === list && !apart.includes(row));
  const [back, aside] = [true, false].map((soon) => rows.filter((row) => row.view === "later" && row.back === soon));
  return { back, few: first, ask, apart, under: short ? others : [], lists: { first: [...back, ...first, ...ask, ...(short ? others : [])], more: short ? [] : others, later: [...back, ...aside.filter((row) => row.home !== "closed"), ...aside.filter((row) => row.home === "closed")], new: best.filter((row) => row.isNew), stretch: on("stretch"), passed: on("passed"), rest: on("rest") } satisfies Record<Show, JobRow[]> };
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

/** Does a job with a higher score stand under one with a lower? They would wonder, so the list says why. */
export const byMoreThanScore = (rows: Pick<JobRow, "score">[]) => rows.some(({ score }, i) => i > 0 && (score ?? 0) > (rows[i - 1].score ?? 0));

/** How many of one view stand on its own list, also while only the start of it is here. Those on the first page (`apart`) do not. */
export const lengthIn = (counts: Jobs["counts"], view: JobView, apart: Pick<JobRow, "view">[]) => (counts[view] ?? 0) - apart.filter((row) => row.view === view).length;

/** What the first page of thousands of jobs has to bring: the start of every view, in its own order, and the job the address asks for. */
export function startOf(rows: JobRow[], asked = ""): Jobs {
  const views = [...(["best", "later", "stretch", "passed", "applied"] as const).map((view) => rows.filter((row) => row.view === view)), ...restOf(rows).map((part) => part.rows)];
  const start = views.flatMap((view) => view.filter((row, at) => at < FIRST || row.asks || row.ids.includes(asked)));
  return { rows: start, counts: countOf(rows), whole: start.length === rows.length };
}

/** For someone who needs a sponsor there: that the post offers one, or null. A post that refuses has its own words on the row. */
export const offersVisa = ({ visa, read }: Pick<AgentJob, "visa" | "read">) => (visa && read?.permit_says === "helps" ? "The post offers help with a visa." : null);
/** The post's own words about a permit. */
export const permitSaid = (permit?: string | null) => (permit ? `The post says: ${ended(`“${permit}”`)}` : "I found nothing in the post about sponsoring a permit.");

/** What a job pays, and never my estimate as if the post had said it. */
export const payWords = ({ read, estimate }: Pick<AgentJob, "read" | "estimate">) => read?.pay ?? (estimate ? `Not stated. My estimate: ${estimate}` : "Not stated");

const CONTRACTS = { permanent: "Permanent", fixed_term: "For a fixed time", contract: "Contract", internship: "Internship", part_time: "Part time" };
const HOURS = { shifts: "Shifts", on_call: "On call", weekends: "Weekends", other_time_zone: "Hours of another time zone" };
/** How long the work lasts, as the post says it, or null when it says nothing. */
export const contractWords = (read: AgentJob["read"]) => (read?.ends ? `Ends ${read.ends}` : read?.contract ? `${CONTRACTS[read.contract.kind]}${read.contract.months ? `, ${read.contract.months} months` : ""}` : null);
const hoursWords = (read: AgentJob["read"]) => (read?.hours ? HOURS[read.hours.kind] : null);

/** What became of a job counts for more than how well it fits. One that is over or looks fake has no score anywhere. */
const OVER: Partial<Record<JobView, string>> = { closed: "Closed", fake: "Likely fake" };
const DECIDED: Partial<Record<JobView, string>> = { passed: "You said no to it", applied: "You applied to it" };
/** What I do not know about a job is no difference to another one, so what I know of only one of them is left out. */
const [UNKNOWN, NO_NEWS] = ["I do not know it", "Nothing that I know of"];
/** Jobs beside each other, in the rows a person decides on. A row where no post says anything is left out. */
export function compareRows(jobs: Pick<AgentJob, "read" | "estimate" | "place" | "score" | "words" | "view" | "new_there" | "size">[]) {
  const row = (name: string, says: (job: (typeof jobs)[number]) => string | null | undefined, notes: (job: (typeof jobs)[number]) => (string | null)[] = () => [], none = "Not stated") => ({ name, none, said: jobs.map(says), notes: jobs.map((job) => notes(job).filter((note) => note !== null)) });
  // One is enough beside another job, and somebody who took over a team says most about it.
  const news = ({ new_there: all = [] }: (typeof jobs)[number]) => all.find(({ kind }) => kind === "leader") ?? all[0];
  return [
    row("Score", ({ view, score }) => OVER[view] ?? score?.toFixed(1) ?? "Not read yet", ({ view, words, score }) => [OVER[view] || score === null ? null : DECIDED[view] ?? words]),
    row("Pay", ({ read }) => read?.pay, ({ read, estimate }) => [!read?.pay && estimate ? `My estimate: ${estimate}` : null]),
    row("Place", ({ place }) => place),
    row("Experience", ({ read }) => (typeof read?.min_years === "number" ? (read.min_years ? yearsAsked({ ...read, min_years: read.min_years }) : "None asked for") : null)),
    row("Why it fits", ({ read }) => read?.top_reason),
    row("Why it may not fit", ({ read }) => read?.top_worry),
    row("You would work on", ({ read }) => read?.close_to && worksOn(read.close_to).replace(/^./, (first) => first.toUpperCase()), undefined, UNKNOWN), // the post does not say, or I have not studied it yet
    row("New there", (job) => news(job)?.fact, (job) => { const one = news(job); return [one ? whenWords(one.when) : null]; }, NO_NEWS),
    row("Size", ({ size }) => size, undefined, UNKNOWN),
    row("Contract", ({ read }) => contractWords(read)),
    row("Hours", ({ read }) => hoursWords(read)),
    row("Last day to apply", ({ read }) => read?.closes_on && dayWords(read.closes_on)),
  ].filter(({ none, said, notes }) => (none === UNKNOWN || none === NO_NEWS ? said.filter(Boolean).length > 1 : said.some(Boolean) || notes.flat().length)).map(({ name, none, said, notes }) => ({ name, cells: said.map((main, i) => ({ main: main || none, notes: notes[i] })) }));
}

/** That the work is over within a year, as its row says it. */
export const endOf = ({ terms }: Pick<JobRow, "terms">) => terms.find((words) => words.startsWith("Ends "));
/** What a row says of the pay: the figure alone, or null when the post states none that I am sure of. The job itself says the rest, and my estimate is no fact to choose by. */
export function figureOf({ pay, view, place, terms }: Pick<JobRow, "pay" | "view" | "place" | "terms">) {
  const read = !pay || pay.startsWith("Not stated") || /^(fake|closed)$/.test(view) ? null : readPay(pay, { home: moneyAt(place) });
  if (!read?.low) return null;
  const upTo = /\bup to\s{2}/i.test(read.rest); // the figure stood between those two spaces
  const words = endOf({ terms }) && read.per !== "year" ? sayPay(read.said, read.currency, read.per) : read.words; // nobody is paid for a year of work that ends before
  return `${upTo ? "up to " : ""}${words}${read.open ? " or more" : ""}`;
}

/** What stands around a number of years and names nothing that they are in. */
const AROUND_YEARS = /^(?:years?|yrs?|of|experience|professional|relevant|total|overall|industry|work|working|hands|on|at|least|over|more|than|minimum|min|or|plus|to|and|but|only|about|the|a|in|for|they|it|ask|asks|asked|want|wants|wanted|need|needs|needed|required|you|your|cv|history|have|has|had|show|shows|say|says|is|are|not|enough|against|vs)$/i;
/** "8+ years of experience", where the job asks for 8 (`asks`): its facts say that beside their own years. "5 years of Kafka" is about Kafka, and stays. */
export const isOnlyYears = (line: string, asks: number | null) => /\b(?:years?|yrs?)\b/i.test(line) && (line.match(/\d+(?:\.\d+)?/g) ?? []).some((figure) => Number(figure) === asks) && (line.match(/\p{L}+/gu) ?? []).every((word) => AROUND_YEARS.test(word));

export function postedWords(ageDays: number | null): string {
  if (ageDays === null) return "No date given";
  if (ageDays === 0) return "Posted today";
  if (ageDays === 1) return "Posted yesterday";
  return `Posted ${ageDays} days ago`;
}
