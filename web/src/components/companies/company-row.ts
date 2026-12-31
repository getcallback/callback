import type { AgentJob, Company, DidFirst, Doubt, Person } from "@/lib/agent/types";
import { dayWords } from "../../lib/interviews/words.mjs";
import type { News } from "../../lib/new-there.mjs";
import type { Known, Visa } from "@/lib/you/types";

export type Signal = { signal: string; date: string | null; url: string; why: string; who: string | null; whoUrl: string };
export type Avoided = { company: string; since: string; scope: "company" | "domain"; reason: string };
/** `studied`: when I researched it on the web, and what I found it does. */
export type CompanyRecord = Company & { website: string; client: boolean | "maybe"; hiresHere: boolean; avoid: Avoided | null; studied: { at: string; what: string } | null; signals: Signal[] };

export type Fact = { fact: string; source: string; /** Whose each number in it is, when that is not the company's own. */ figures?: { quote: string; whose: string | null }[] };
export type Research = { at: string; /** What changed there in the half year before. Not on one from before I looked for it. */ new_there?: News[] } & Partial<Record<"what_they_do" | "stage" | "india" | "ai_work" | "pay" | "interviews" | "good_signs" | "warnings" | "role_seen_elsewhere", Fact[]>>;

/** What I say about warnings when I have none: I found none, I could not look, or I did not look. `failed`: the research stopped. */
export const noWarning = (research: Research | null, failed: boolean) =>
  research?.warnings ? "I looked, and found no warning that I can show you a page for."
    : failed ? "I could not look for warnings, because the research did not finish."
    : "I have not looked for warnings yet.";

/** A job the company has not posted, proposed from what the web shows. */
export type Pitch = { at: string; need: string; evidence: Fact[]; role: string; first_90_days: string[]; proof: string; who: string; risk: string; conviction: number; message: string; doubts?: Doubt[]; /** Something small to try on what they published. Not on one written before I looked for it. */ try_first?: { what: string; where: string } | null; /** What they did of it. */ did_first?: DidFirst | null };

export type CompanyJob = Pick<AgentJob, "id" | "title" | "place" | "score" | "words" | "view">;
/** `passed`: a job there is on their Not for me list. `known`: who they know there, and `people` the others. `visa`: the country a job there would take them to. */
export type CompanyDetailData = { company: CompanyRecord; jobs: CompanyJob[]; fake: Pick<CompanyJob, "id" | "title">[]; passed: boolean; people: Person[]; known: Known[]; visa: Omit<Visa, "answer"> | null; research: Research | null; pitch: Pitch | null; watched: boolean; /** The site that keeps me from their job board, when it is on their list. */ closed: string | null; /** Its own jobs page, when I know the company and do not check it. */ unchecked: { reason: string; careers: string; shut: boolean } | null; application: string | null; /** It asked them to meet, so a first note to somebody else there would only cross their own. */ invited: boolean };

/** Why I do not check the jobs of this company. */
export const keptOut = (company: string, site: string) => `${company.startsWith(site) ? `${company} does not let software read its jobs, so I cannot check them` : `${company} posts its jobs on ${site}, which does not let software in, so I cannot check them`}. Look there yourself.`;

/** What the list needs from a company. The rest is fetched when the company is opened. */
export type CompanyRow = Pick<CompanyRecord, "name" | "what" | "segment" | "stage" | "fit" | "client" | "hiresHere" | "avoid" | "studied"> & {
  id: string; /** The application they have there. */ application: string | null; goodJobs: number; bestJob: { title: string; score: number } | null; signal: Pick<Signal, "signal" | "date"> | null;
};

/** The application they have among these jobs of one company. */
export const applicationIn = (jobs: AgentJob[]) => jobs.find((job) => job.tracked?.report)?.tracked?.report ?? null;

/** Open jobs scoring 3.5 or more. `best` and `stretch` hold no others. */
const isGood = (job: AgentJob) => job.view === "best" || job.view === "stretch";

export function toRow(company: CompanyRecord, jobs: Map<string, AgentJob>): CompanyRow {
  const { key, name, what, segment, stage, fit, client, hiresHere, avoid, studied, signals } = company;
  const here = company.jobs.map((id) => jobs.get(id)).filter((job) => job !== undefined);
  const good = here.filter(isGood);
  const best = good.reduce<AgentJob | null>((a, b) => ((b.score ?? 0) > (a?.score ?? 0) ? b : a), null);
  return {
    id: key, name, what, segment, stage, fit, client, hiresHere, avoid, studied, application: applicationIn(here), goodJobs: good.length,
    bestJob: best && { title: best.title, score: best.score ?? 0 }, signal: signals[0] ? { signal: signals[0].signal, date: signals[0].date } : null,
  };
}

const GOOD_FIT = 3.5;
/** As many as on Jobs: a page they see whole. */
const FEW = 5;
const byBest = (a: CompanyRow, b: CompanyRow) => (b.bestJob?.score ?? 0) - (a.bestJob?.score ?? 0) || (b.fit ?? 0) - (a.fit ?? 0);
const byName = (a: CompanyRow, b: CompanyRow) => a.name.localeCompare(b.name);

/** The lists behind the first page, in the order their lines stand there. */
export const LISTS = [
  { id: "look", label: "May suit you", about: "Companies that suit you, the ones with the best open job first.", has: (c: CompanyRow) => !c.avoid && ((c.fit ?? 0) >= GOOD_FIT || (c.bestJob?.score ?? 0) >= GOOD_FIT), order: byBest },
  { id: "hiring", label: "Might be hiring", about: "New funding, or a post from someone there. None of these is a confirmed job.", has: (c: CompanyRow) => !c.avoid && Boolean(c.signal), order: (a: CompanyRow, b: CompanyRow) => (b.signal?.date ?? "").localeCompare(a.signal?.date ?? "") },
  { id: "avoid", label: "Avoid", about: "I skip these when I look for jobs. You can take any of them off.", has: (c: CompanyRow) => Boolean(c.avoid), order: byName },
  { id: "all", label: "All companies", about: "Every company I know of, A to Z.", has: () => true, order: byName },
] as const;
export type ListId = (typeof LISTS)[number]["id"];

/** What stands on each list, and on the first page (`on` is none of them): those that suit the person, or the ones closest to it. `stays` is on the list on show whatever changed about it. */
export function arrange(rows: CompanyRow[], stays: string | null, on: ListId | undefined) {
  const lists = Object.fromEntries(LISTS.map(({ id, has, order }) => [id, rows.filter((row) => has(row) || (row.id === stays && id === (on ?? "look"))).sort(order)])) as Record<ListId, CompanyRow[]>;
  const best = rows.toSorted(byBest);
  const suits = lists.look.length > 0;
  const lead = suits ? lists.look : best.filter((row) => !row.avoid);
  return { suits, best, lists, first: lead.length > 2 * FEW ? lead.slice(0, FEW) : lead };
}

/** "Sun 13 Dec", or the text itself when it is not a day. */
export const dateWords = (date: string | null) => (/^\d{4}-\d\d-\d\d/.test(date ?? "") ? dayWords(date!) : date ?? "");

export const siteName = (url: string) => (URL.canParse(url) ? new URL(url).hostname.replace(/^www\./, "") : url);
