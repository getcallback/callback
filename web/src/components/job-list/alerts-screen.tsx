"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { SwitchAccount } from "@/components/settings/claude";
import { Button, buttonVariants } from "@/components/ui/button";
import { Fit } from "@/components/ui/fit";
import { Fold } from "@/components/ui/fold";
import { Empty, Note } from "@/components/ui/note";
import { send } from "@/components/you/post";
import type { AlertJob, JobAlert } from "@/lib/agent/types";
import { dayWords, midSentence } from "@/lib/interviews/words.mjs";
import { capital, ended } from "@/lib/typeset.mjs";
import { draftKey } from "@/lib/use-draft";
import { useRouter } from "@/lib/use-router";
import { whenBack } from "@/lib/when-back.mjs";
import { askAgent, useNewer, useWorkItem } from "./use-work";

const and = new Intl.ListFormat("en", { type: "conjunction" });
const count = (n: number) => (n === 1 ? "1 job" : `${n} jobs`);
const nameOf = ({ title, company }: AlertJob) => (company ? `${title} at ${company}` : title);
/** What a job on their list is now, when that is not its score. */
const VIEWS: Partial<Record<string, string>> = { applied: "Among your applications", passed: "In Not for me", closed: "Closed", fake: "Likely fake", unread: "I could not read it" };
/** The work that reads an alert, as Activity names it. */
export const alertWork = (id: string, from: string[] = []) => ["alert", id, from.length ? `Reading your job alert from ${and.format(from)}` : "Reading your job alert"] as const;

/** The words they pasted for each alert, for as long as this window is open: when it was a message to them, they need not paste it twice. */
export const pastedFor = new Map<string, string>();
/** The link of the job whose post they want to paste. It is not in the address, because anybody can write an address and send it to them. */
export const toPaste = { link: "" };
const keepWords = (id: string) => { const words = pastedFor.get(id); if (words) localStorage.setItem(draftKey("wrote-any"), words); };

/** The alerts they gave me: what came of each job, the newest first and the earlier ones closed. */
export function AlertsScreen({ at, alerts }: { at: string; alerts: JobAlert[] }) {
  if (!alerts.length) return <Empty title="You gave me no job alert yet.">LinkedIn, Naukri and others email you jobs, and I may not open their sites. Give me such an email, and I look for its jobs at the companies. What I find stays here for 30 days.</Empty>;
  const [newest, ...earlier] = alerts;
  const name = ({ from, at: given }: JobAlert) => [and.format(from) || "An email", midSentence(dayWords(given))].join(", ");
  return (
    <div className="max-w-reading">
      <section aria-label={name(newest)}>
        <h2 className="mb-4 text-lg font-semibold" suppressHydrationWarning>{name(newest)}</h2>
        <Alert key={newest.id} at={at} alert={newest} />
      </section>
      {earlier.length > 0 && <div className="mt-10">{earlier.map((alert) => <Fold key={alert.id} id={alert.id} title={<h2 suppressHydrationWarning>{name(alert)}</h2>} side={alert.jobs.length ? count(alert.jobs.length) : "No jobs"}><Alert at={at} alert={alert} /></Fold>)}</div>}
    </div>
  );
}

function Alert({ at, alert: { id, from, unread, jobs, work: first } }: { at: string; alert: JobAlert }) {
  const router = useRouter();
  const work = useWorkItem("alert", id) ?? first;
  const [problem, setProblem] = useState<string | null>(null);
  const live = work?.status === "queued" || work?.status === "running";
  useNewer(at, work);
  const step = live ? work!.step : null;
  useEffect(() => { if (step) router.refresh(); }, [step, router]); // each step can have settled another job
  const read = async () => setProblem(await askAgent(...alertWork(id, from)));
  const of = (state: AlertJob["state"]) => jobs.filter((job) => job.state === state);
  const behind = work?.status === "done" && (work.endedAt ?? "") > at; // the page is being read again, and what is on it is a moment old
  const [open, waiting] = [!behind && (unread > 0 || of(null).length > 0), work?.status === "waiting"];
  const failed = problem ?? (work?.status === "failed" ? work.error : null);
  return (
    <div className="space-y-10">
      <div className="space-y-4 empty:hidden">
        {live && <div data-said data-wait><p className="at-work font-medium">{step ?? "I start with it as soon as I finish what I am doing"}.</p><p className="text-sm text-quiet">You can leave this page.</p></div>}
        {waiting && <Note title={work!.error!} action={<SwitchAccount />}>I continue with this alert {whenBack(work!.error)}.</Note>}
        {!live && !waiting && (failed ? <Note kind="problem" title="I did not get to the end of this alert." action={<Button size="sm" variant="secondary" onClick={read}>Try again</Button>}>{failed}</Note>
          : open && <Note title="I am not done with this alert." action={<Button size="sm" variant="secondary" onClick={read}>Continue with this alert</Button>}>What I found so far is saved.</Note>)}
        {!open && !jobs.length && <Note title="I found no jobs in this email." action={<Link href="/applications?wrote" onClick={() => keepWords(id)} className={buttonVariants({ size: "sm", variant: "secondary" })}>Paste what a company wrote</Link>}>If a company wrote it to you, paste it there, and I say what it means.</Note>}
      </div>
      <Group title="New on your list" jobs={of("added")} />
      <Group title="For you to open" intro="I could not find these at the company itself. Open the post yourself, copy all of it, and paste it here. Then I read it like any other job." jobs={of("missing")} row={(job) => <ToOpen key={job.key} job={job} />} />
      <Group title="You had these already" jobs={of("known")} />
      <Group title="No longer open" jobs={of("closed")} />
      <Group title={live ? "Still to look for" : "Not looked for yet"} jobs={of(null)} />
      {of("left").length > 0 && <Fold title="Left out by their title" side={count(of("left").length)}><p className="text-sm text-quiet">I did not look for these.</p><ul role="list" className="rows">{of("left").map((job) => <Left key={job.key} id={id} from={from} job={job} />)}</ul></Fold>}
    </div>
  );
}

function Group({ title, intro, jobs, row = (job) => <Row key={job.key} job={job} /> }: { title: string; intro?: string; jobs: AlertJob[]; row?: (job: AlertJob) => React.ReactNode }) {
  if (!jobs.length) return null;
  return (
    <section>
      <h3 className="font-semibold">{title} <span className="font-normal text-quiet">{jobs.length}</span></h3>
      {intro && <p className="mt-1 text-sm text-quiet">{intro}</p>}
      <ul role="list" className="rows mt-1">{jobs.map(row)}</ul>
    </section>
  );
}

const About = ({ job: { company, place, pay } }: { job: AlertJob }) => <p className="text-xs text-quiet">{[company ?? "Employer not named", place, pay].filter(Boolean).join(", ")}</p>;

function Row({ job }: { job: AlertJob }) {
  const { title, now, state } = job;
  const says = now ? VIEWS[now.view] : state === "added" || state === "known" ? "No longer on your list" : null;
  return (
    <li className="flex items-baseline justify-between gap-x-6 text-sm wrap-anywhere">
      <div className="min-w-0 flex-1">
        {now ? <Link href={now.view === "applied" && now.application ? `/applications/${now.application}` : `/jobs?job=${now.id}`} className="link-alone -my-1 font-medium finger:-my-3">{title}</Link> : <p className="font-medium">{title}</p>}
        <About job={job} />
      </div>
      {says ? <span className="text-quiet">{says}</span> : now && <Fit score={now.score} words={now.words} />}
    </li>
  );
}

/** One they have to open themselves, with the link of their email and the way to paste its post. */
function ToOpen({ job }: { job: AlertJob }) {
  const { title, why, link, site, careers } = job;
  return (
    <li className="text-sm wrap-anywhere">
      <p className="font-medium">{title}</p>
      <About job={job} />
      {why && <p className="mt-1">{why}</p>}
      <div className="mt-1 flex flex-wrap items-center gap-x-6 max-strip:gap-x-3 max-strip:text-xs">
        {link && <a href={link} target="_blank" rel="noreferrer" aria-label={`${site ? `Open on ${site}` : "Open its link"}: ${nameOf(job)}`} className="link-alone gap-1">{site ? `Open on ${site}` : "Open its link"} <ArrowUpRight aria-hidden className="size-4 max-strip:hidden" /></a>}
        {careers && <a href={careers} target="_blank" rel="noreferrer" aria-label={`Their careers page: ${job.company}`} className="link-alone gap-1">Their careers page <ArrowUpRight aria-hidden className="size-4 max-strip:hidden" /></a>}
        <a href={link ? "#add-job=post" : "#add-job"} onClick={() => { toPaste.link = link ?? ""; }} aria-label={`Paste the post: ${nameOf(job)}`} className="link-alone">Paste the post</a>
      </div>
    </li>
  );
}

function Left({ id, from, job }: { id: string; from: string[]; job: AlertJob }) {
  const router = useRouter();
  const [problem, setProblem] = useState<string | null>(null);
  const look = async () => {
    const { error } = await send("/api/jobs/alerts", { alert: id, key: job.key }, "PATCH");
    setProblem(error ?? await askAgent(...alertWork(id, from)));
    if (!error) router.refresh();
  };
  return (
    <li className="text-sm wrap-anywhere">
      <p className="font-medium">{job.title}</p>
      <About job={job} />
      {job.why && <p className="mt-1">{ended(capital(job.why))}</p>}
      {problem && <p role="alert" className="mt-1 font-medium text-problem">{problem}</p>}
      <Button size="sm" variant="secondary" className="mt-2" aria-label={`Look for it: ${nameOf(job)}`} onClick={look}>Look for it</Button>
    </li>
  );
}
