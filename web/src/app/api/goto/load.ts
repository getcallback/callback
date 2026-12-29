import "server-only";
import type { Item } from "@/components/goto/find.mjs";
import { agent, readApplications, readJobs } from "@/lib/agent/server";
import type { AgentJob } from "@/lib/agent/types";
import { callWords, unnamed } from "@/lib/applications.mjs";
import { callbackRoot } from "@/lib/callback";
import { readInterviews } from "@/lib/interviews/server";
import { dayWords } from "@/lib/interviews/words.mjs";
import { statusName } from "@/lib/statuses.mjs";
import { typeset } from "@/lib/typeset.mjs";
import { yearsWords } from "@/lib/you/start.mjs";
import { readUser } from "@/lib/you/server";

/** What they told me about themselves, and other words for it. Pay that no employer sees has no value here either: somebody may look over their shoulder. */
const FACTS = [
  ["goal", "Pay to ask for", "want", "salary ctc expected compensation money"], ["floor", "Lowest you would take", "want", "minimum salary ctc least"], ["notice", "When you can start", "want", "notice period joining date"],
  ["roles", "Job titles", "want", "roles wanted"], ["places", "Where you will work", "want", "location remote city office"], ["rules", "Your limits", "want", "rules dealbreakers"], ["years", "Your experience", "want", "years"], ["strengths", "What you do best", "want", "strengths"],
  ["name", "Name", "details", ""], ["email", "Email", "details", "address mail"], ["phone", "Phone", "details", "number mobile"], ["location", "You live in", "details", "home city address"], ["linkedin", "LinkedIn", "details", "profile"], ["github", "GitHub", "details", "profile"], ["portfolio", "Website", "details", "portfolio site"],
] as const;
const PRIVATE = ["floor"];

type CompaniesModule = { loadCompanies(jobs: AgentJob[], root: string): { key: string; name: string; also: string[]; jobs: string[] }[]; /** The two names of a large employer. */ KNOWN_AS: string[][] };

const many = (n: number) => `${n} ${n === 1 ? "job" : "jobs"}`;

export async function readItems(): Promise<Item[]> {
  const [jobs, applications, { loadCompanies, KNOWN_AS }] = await Promise.all([readJobs(), readApplications(), agent<CompaniesModule>("companies")]);
  const { past, rounds } = await readInterviews();
  const open = new Set(jobs.filter(({ state }) => state !== "closed").map(({ id }) => id));
  const mine = new Set(applications.map(({ job_id: job }) => job));
  const notes = readUser();
  const today = new Date().toLocaleDateString("en-CA");
  /** What is over comes last, so two that fit equally well stand in that order. */
  const nowFirst = <T,>(all: T[], over: (one: T) => boolean) => [...all.filter((one) => !over(one)), ...all.filter(over)];
  return typeset([
    ...nowFirst(applications, ({ stage }) => stage === "closed").map(({ n, company, title, status, keeps, job_id: job }): Item => ({ kind: "application", id: `/applications/${n}`, name: unnamed(company), more: `${title}, ${statusName(status, keeps).toLowerCase()}`, tile: company, ...(job && { same: `/jobs?job=${job}` }) })),
    ...loadCompanies(jobs, callbackRoot()).filter(({ name }) => name !== "?").map(({ key, name, also, jobs: theirs }): Item => {
      const now = theirs.filter((id) => open.has(id)).length;
      return { kind: "company", id: `/companies?${new URLSearchParams({ company: name })}`, name, tile: name, also: [...also, ...(KNOWN_AS.find((names) => names.includes(key)) ?? [])], ...(now && { more: many(now) }) };
    }),
    // A job they have an application for is that application.
    ...nowFirst(jobs.filter(({ id }) => !mine.has(id)), ({ state }) => state === "closed").map(({ id, title, company, place, state }): Item => ({ kind: "job", id: `/jobs?job=${id}`, name: title, more: [unnamed(company), state === "closed" ? "closed" : place].filter(Boolean).join(", "), tile: company })),
    ...applications.filter(({ ahead, interview_on: on }) => ahead && on && on >= today).map(({ n, company, interview_on: on, interview_at: at, interview_there: there }): Item => ({ kind: "round", id: `/interviews?application=${n}`, name: `Interview with ${unnamed(company)}`, more: callWords(on!, at, there), tile: company })),
    ...past.map(({ id, kind, title, company, at }): Item => ({ kind: "round", id: `/interviews?past=${id}`, name: title, more: [company && unnamed(company), kind === "practice" ? "practice" : "the real one", dayWords(at)].filter(Boolean).join(", ") })),
    ...[...rounds.likely, ...rounds.others].map(({ id, name }): Item => ({ kind: "round", id: `/interviews?round=${id}`, name, more: "To practise" })),
    ...(notes ? FACTS.flatMap(([key, name, part, also]): Item[] => {
      const value = key === "years" ? (notes.years === null ? "" : yearsWords({ years: notes.years }).replace(" of experience", "")) : [notes[key]].flat().join(", ");
      return value ? [{ kind: "fact", id: `/you#${part}`, name, more: PRIVATE.includes(key) ? "No employer sees this" : value.replace(/\s+/g, " ").slice(0, 120), ...(also && { also: also.split(" ") }) }] : [];
    }) : []),
  ]);
}
