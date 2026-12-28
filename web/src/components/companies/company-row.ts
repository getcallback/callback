import type { AgentJob, Company, Doubt, Person } from "@/lib/agent/types";
import type { Known, Visa } from "@/lib/you/types";

export type Signal = { signal: string; date: string | null; url: string; why: string; who: string | null; whoUrl: string };
export type Avoided = { company: string; since: string; scope: "company" | "domain"; reason: string };
/** `studied`: when I researched it on the web, and what I found it does. */
export type CompanyRecord = Company & { website: string; client: boolean | "maybe"; hiresHere: boolean; avoid: Avoided | null; studied: { at: string; what: string } | null; signals: Signal[] };

export type Fact = { fact: string; source: string; /** Whose each number in it is, when that is not the company's own. */ figures?: { quote: string; whose: string | null }[] };
export type Research = { at: string } & Partial<Record<"what_they_do" | "stage" | "india" | "ai_work" | "pay" | "interviews" | "good_signs" | "warnings" | "role_seen_elsewhere", Fact[]>>;

/** What I say about warnings when I have none: I found none, I could not look, or I did not look. `failed`: the research stopped. */
export const noWarning = (research: Research | null, failed: boolean) =>
  research?.warnings ? "I looked, and found no warning that I can show you a page for."
    : failed ? "I could not look for warnings, because the research did not finish."
    : "I have not looked for warnings yet.";

/** A job the company has not posted, proposed from what the web shows. */
export type Pitch = { at: string; need: string; evidence: Fact[]; role: string; first_90_days: string[]; proof: string; who: string; risk: string; conviction: number; message: string; doubts?: Doubt[]; /** Something small to try on what they published. Not on one written before I looked for it. */ try_first?: { what: string; where: string } | null };

export type CompanyJob = Pick<AgentJob, "id" | "title" | "place" | "score" | "words" | "view">;
/** `passed`: a job there is on their Not for me list. `known`: who they know there, and `people` the others. `visa`: the country a job there would take them to. */
export type CompanyDetailData = { company: CompanyRecord; jobs: CompanyJob[]; fake: Pick<CompanyJob, "id" | "title">[]; passed: boolean; people: Person[]; known: Known[]; visa: Omit<Visa, "answer"> | null; research: Research | null; pitch: Pitch | null; watched: boolean; application: string | null };

/** What the list needs from a company. The rest is fetched when the company is opened. */
export type CompanyRow = Pick<CompanyRecord, "name" | "what" | "segment" | "stage" | "fit" | "client" | "hiresHere" | "avoid" | "studied"> & {
  id: string; goodJobs: number; bestJob: { title: string; score: number } | null; signal: Pick<Signal, "signal" | "date"> | null;
};

/** Open jobs scoring 3.5 or more. `best` and `stretch` hold no others. */
const isGood = (job: AgentJob) => job.view === "best" || job.view === "stretch";

export function toRow(company: CompanyRecord, jobs: Map<string, AgentJob>): CompanyRow {
  const { key, name, what, segment, stage, fit, client, hiresHere, avoid, studied, signals } = company;
  const good = company.jobs.map((id) => jobs.get(id)).filter((job): job is AgentJob => Boolean(job && isGood(job)));
  const best = good.reduce<AgentJob | null>((a, b) => ((b.score ?? 0) > (a?.score ?? 0) ? b : a), null);
  return {
    id: key, name, what, segment, stage, fit, client, hiresHere, avoid, studied, goodJobs: good.length,
    bestJob: best && { title: best.title, score: best.score ?? 0 }, signal: signals[0] ? { signal: signals[0].signal, date: signals[0].date } : null,
  };
}

/** "13 Dec 2026", or the text itself when it is not a date. */
export function dayWords(date: string | null, year = true): string {
  const at = Date.parse(date ?? "");
  if (Number.isNaN(at)) return date ?? "";
  return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", ...(year ? { year: "numeric" } : {}), ...(date!.length === 10 ? { timeZone: "UTC" } : {}) }).format(at);
}

export const siteName = (url: string) => (URL.canParse(url) ? new URL(url).hostname.replace(/^www\./, "") : url);
