"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Facts, Verdict } from "@/components/ui/facts";
import { Trust } from "@/components/ui/fit";
import { Fold } from "@/components/ui/fold";
import { Head, Reader } from "@/components/ui/head";
import { ClientNote, Note } from "@/components/ui/note";
import { Skeleton } from "@/components/ui/skeleton";
import { PersonLink } from "@/components/ui/person-link";
import { WORTH_APPLYING } from "@/lib/applications.mjs";
import type { AgentJob, Person, Question } from "@/lib/agent/types";
import { dayWords, midSentence } from "@/lib/interviews/words.mjs";
import { STOPPED } from "@/lib/stopped";
import { send } from "@/components/you/post";
import { ended } from "@/lib/typeset.mjs";
import { Questions } from "@/components/today/questions";
import { placeName } from "@/lib/you/start.mjs";
import { KnownPeople } from "@/components/you/known-people";
import { VisaLine } from "@/components/you/visa";
import { youKnow } from "@/lib/you/known-words.mjs";
import type { Known } from "@/lib/you/types";
import { postedWords, type JobRow } from "./job-row";
import { SomethingWrong, type Wrong } from "@/components/corrections/wrong";
import { SwitchAccount } from "@/components/settings/claude";
import { askAgent, useWork } from "./use-work";

/** `people`: the others saved for the company, beside the ones they know (`known`). `ask`: what only they can tell me, and it can change what I think of this job. `how`: where its score comes from. */
type Detail = { job: AgentJob; how: string | null; ask: Question | null; post: string | null; client: boolean | "maybe"; known: Known[]; people: Person[]; /** What they already had with this company, and the application it was. */ before: { n: string; says: string } | null };

const LOW_PAY = "Below your lowest pay";
const ELSEWHERE = "Not where you want to work";
/** Why a job that fits well enough is still not among the best matches. */
const ASIDE: Record<string, string> = {
  [LOW_PAY]: "Because of the pay, it is not among your best matches and I do not get it ready by myself. You can still choose it.",
  [ELSEWHERE]: "Because of the place, it is not among your best matches and I do not get it ready by myself. You can still choose it.",
  "Limits who may work there": "The post will not sponsor a work permit, or takes only some people, such as citizens. Read its words here before you spend time on it.",
  "Collects CVs": "This ad collects CVs for later. There may be no job behind it today, so it is not among your best matches.",
  "Recruiter’s ad": "A recruiter posted this for someone else. Ask who the employer is before you spend time on it.",
  "Warning in the post": "Something in this post needs a check first, so it is not among your best matches.",
  "Employer not named": "The post does not say who the employer is. Ask before you spend time on it.",
};

const EMPLOYERS: Record<string, string> = {
  ai_lab: "AI lab", startup: "Startup", product_company: "Product company", health_or_biotech: "Health or biotech", services_or_consulting: "Services or consulting", staffing_firm: "Staffing firm",
};

function facts(job: AgentJob, country: string): [string, string][] {
  const { read } = job;
  if (!read) return [];
  return ([
    ["Experience", read.min_years ? `${read.min_years}+ years` : "Not stated"],
    ["Office", read.office_days || read.workplace === "remote" ? "" : "Days not stated"], // the top says the place and the days
    [country ? `Open to people in ${placeName(country)}` : "Open to people where you live", read.open_to_them === "yes" && read.permit_says === "refuses" && job.visa ? "Only some, its words are below" : { yes: "Yes", no: "No", unclear: "Not clear, ask" }[read.open_to_them]],
    ["Closes", read.closes_on && !job.closing ? dayWords(read.closes_on) : ""], // the top says one that is near
    ["Employer", EMPLOYERS[read.employer_type] ?? ""],
  ] as [string, string][]).filter(([, value]) => value);
}

/** The second click of a double click lands on the next job's button, so the job after one passed on ignores its first moments. */
const SETTLE_MS = 500;

/** On the day it was, in a sentence: "yesterday", "on Fri, 12 Dec". */
const onThe = (at: string) => midSentence(dayWords(new Date(at).toLocaleDateString("en-CA"))).replace(/^(?!to|yes)/, "on ");

/** `unsaved`: why passing on it, or bringing it back, did not save. `back`: the list this job was just brought back to. `before`: what became of the job they passed on or put right before this one. `saved`: what they put right about this one, and `said` when. `onNext`: opens the job after this one, when there is one. */
export function JobDetail({ row, country, onPass, onApplied, unsaved, onSay, before, saved, said, back, onNext }: { row: JobRow; country: string; onPass: (row: JobRow, done: boolean) => Promise<void>; onApplied: (row: JobRow, application: string) => void; unsaved: string | null; onSay: (row: JobRow, kind: Wrong) => Promise<string | null>; before: React.ReactNode; saved: React.ReactNode; said?: string; back: string | null; onNext: (() => void) | null }) {
  const shownAt = useRef(-Infinity);
  const heading = useRef<HTMLHeadingElement>(null);
  // The button that was pressed is gone, so the keyboard carries on from this job.
  const moved = Boolean(back || before);
  useEffect(() => {
    if (!moved) return;
    shownAt.current = performance.now();
    if (document.activeElement === document.body) heading.current?.focus({ preventScroll: true });
  }, [moved]);
  const [saving, setSaving] = useState(false);
  const [detail, setDetail] = useState<Detail | null>(null);
  /** Why the job did not load, and why the last button they pressed did nothing. */
  const [problem, setProblem] = useState<string | null>(null);
  const [refused, setRefused] = useState<string | null>(null);
  const [tries, setTries] = useState(0);
  const prepare = useWork().find((item) => item.kind === "prepare" && row.ids.includes(item.subject)); // it may have been asked for under the job board's link
  const prepared = prepare?.status === "done" ? String(prepare.result?.report ?? "") : row.application;

  useEffect(() => {
    let live = true;
    setProblem(null);
    fetch(`/api/jobs/${row.id}`, { cache: "no-store" })
      .catch(() => { throw new Error(STOPPED); })
      .then(async (res) => {
        const body = await res.json().catch(() => null);
        if (!res.ok || !body) throw new Error(body?.error);
        if (live) setDetail(body as Detail);
      })
      .catch((err: Error) => { if (live) setProblem(err.message || "This job did not load."); });
    return () => { live = false; };
  }, [row.id, tries, prepare?.status, said]);

  /** They passed on it themselves, so they can bring it back. */
  const passedOn = row.view === "passed" && !row.avoided && !row.ruled;
  const getReady = async () => {
    if (passedOn) await onPass(row, false);
    setRefused(await askAgent("prepare", row.id, `${row.company}: application`));
  };
  const pass = (done: boolean) => {
    if (performance.now() - shownAt.current > SETTLE_MS) void onPass(row, done);
  };

  const applied = async () => {
    setSaving(true);
    setRefused(null);
    const { data: made, error } = await send<{ n: string; row: string; status: string; report_link: string }>(`/api/jobs/${row.id}`, {});
    const wrong = made ? (await send("/api/status", { n: made.row, status: "Applied", expectStatus: made.status, expectReport: made.report_link })).error : error;
    if (made && !wrong) return onApplied(row, made.n);
    setRefused(wrong);
    setSaving(false);
  };

  const [busy, failed, waiting] = [/^(queued|running)$/.test(prepare?.status ?? ""), prepare?.status === "failed", prepare?.status === "waiting"];
  const [fake, closed] = [row.view === "fake", row.view === "closed"];
  const good = (row.score ?? 0) >= WORTH_APPLYING;
  /** They told me they do not want this, so its score is not what counts. */
  const unwanted = row.note === LOW_PAY || row.note === ELSEWHERE ? row.note : null;
  const worth = !fake && !unwanted && !row.held && good;
  /** Still theirs to go for or leave. */
  const undecided = !closed && row.view !== "applied";
  /** The CV and the letter are written. A study alone has neither. */
  const ready = undecided && Boolean(prepared) && (row.ready || (prepare?.status === "done" && !prepare.result?.stopped));
  const start = undecided && !ready && !busy && !waiting && !(failed && prepare?.final);
  /** I have studied it and have no doubt, so its application only offers the same button again. */
  const studied = start && Boolean(prepared) && !row.held && row.view !== "passed";
  const again = failed ? "Try again" : null;
  /** Why I would leave it, or null. */
  const advice = !undecided || passedOn || row.score === null ? null : row.aside && good ? ASIDE[row.note ?? ""] ?? null : worth || (ready && !row.held) || (row.held && !row.skip && !fake) ? null : `I would skip this one.${good ? (row.skip ? " Its application says why." : "") : " A job under 4.0 usually takes more time than it is worth."}`;
  /** I advise against it, so the way out has more weight than the way in. */
  const leave = start && !again && advice !== null;
  return (
    <Reader
      head={
        <Head
          level="h2" titleRef={heading} tile={row.company} title={row.title} {...(fake || closed || row.score === null ? {} : { score: row.score, words: (good && unwanted) || row.words })}
          facts={<>
            <Link href={`/companies?company=${encodeURIComponent(row.company)}`} className="link max-md:link-alone">{row.company}</Link>
            <span>{row.place}</span>
            {row.pay && !fake && !closed && <span>{row.pay.replace(/^Not stated/, "Pay not stated")}</span>}
            {row.seats > 1 && <span>{row.seats} openings</span>}
            <span>{postedWords(row.ageDays)}</span>
            {row.closing && <span className="font-medium text-careful">{row.closing}</span>}
            <Trust verdict={row.trust} className="text-sm" />
          </>}
        />
      }
      actions={<>
        {ready ? <Link href={`/applications/${prepared}`} className={buttonVariants({ variant: row.held ? "secondary" : "primary" })}>{row.held ?? "Check it and apply"}</Link>
          : undecided && busy ? <Button aria-disabled>{prepare?.step ?? "Starting"}</Button>
          : start && (fake
            ? <Button onClick={() => pass(true)}>Not for me</Button>
            : (again || !prepared || studied) && <Button variant={worth ? "primary" : leave ? "ghost" : "secondary"} onClick={getReady}>{again ?? (worth ? "Get ready to apply" : "Get ready anyway")}</Button>)}
        {prepared && !ready && !studied && <Link href={`/applications/${prepared}`} className={buttonVariants({ variant: row.view === "applied" ? "primary" : "secondary" })}>Open the application</Link>}
        {/^https?:/.test(row.url) && <a href={row.url} target="_blank" rel="noreferrer" className={buttonVariants({ variant: "secondary" })}>See the post <ArrowUpRight aria-hidden className="size-4" /></a>}
        {row.view === "passed"
          ? row.avoided
            ? <Link href={`/companies?company=${encodeURIComponent(row.company)}`} className={buttonVariants({ variant: "ghost" })}>You avoid {row.company}</Link>
            : row.ruled ? <Link href="/you" className={buttonVariants({ variant: "ghost" })}>Your limit: {row.ruled}</Link>
            : <Button variant="secondary" onClick={() => pass(false)}>Bring it back</Button>
          : undecided && !(fake && start) && <Button variant={leave ? "secondary" : "ghost"} onClick={() => pass(true)}>Not for me</Button>}
        {undecided && (!prepared || studied) && !busy && !row.avoided && !fake && <Button variant="ghost" disabled={saving} onClick={applied}>I applied</Button>}
        {undecided && !ready && busy && <p className="w-full text-sm text-quiet">This takes about four minutes, and I go on by myself.{onNext && <> <button type="button" onClick={onNext} className="link -my-3 py-3">See the next job</button></>}</p>}
      </>}
    >
      {before && <div className="mb-6">{before}</div>}
      {back && <Note kind="good" title={`This job is back in ${back}.`} />}
      {(unsaved ?? refused) && <Note kind="problem" title={(unsaved ?? refused)!} />}
      {failed && <Note kind="problem" title="I could not finish getting this ready.">{prepare!.error}</Note>}
      {waiting && <Note title={prepare!.error!} action={<SwitchAccount />}>This starts by itself when it is back.</Note>}
      {problem && <Note kind="problem" title={problem} action={<Button size="sm" variant="secondary" onClick={() => setTries((n) => n + 1)}>Try again</Button>} />}
      {!detail && !problem && <div className="space-y-4" aria-label="Loading the job"><Skeleton className="h-6 w-4/5" /><Skeleton className="h-6 w-3/5" /><Skeleton className="h-40 w-full" /></div>}
      {detail?.client && <ClientNote client={detail.client} />}
      {detail && (
        <Reading detail={detail} n={prepared} country={country} undecided={undecided} skip={advice}>
          {saved ?? (
            <div className="-ml-4 flex flex-wrap items-start gap-x-1">
              <SomethingWrong view={row.view} onSay={(kind) => onSay(row, kind)} />
              {fake && start && <Button variant="ghost" onClick={getReady}>{again ?? "Get ready anyway"}</Button>}
            </div>
          )}
        </Reading>
      )}
    </Reader>
  );
}

/** `skip`: my advice against it. `children`: what they can say about this job once they have read whether it is real. */
function Reading({ detail: { job, how, ask, post, known, people, before }, n, country, undecided, skip, children }: { detail: Detail; n: string | null; country: string; undecided: boolean; skip: string | null; children: React.ReactNode }) {
  const { read, trust, visa } = job;
  const list = (reasons: string[], className?: string) => <ul className={className}>{reasons.map((reason) => <li key={reason}>{ended(reason)}</li>)}</ul>;
  const others = people.length > 0 && (
    <section>
      <h3 className="text-lg font-semibold">People at {job.company}</h3>
      <ul className="rows">
        {people.slice(0, 5).map((person) => (
          <li key={person.name} className="flex items-baseline justify-between gap-6 text-sm">
            <span><span className="font-medium">{person.name}</span><span className="block text-quiet">{person.title}</span></span>
            <PersonLink person={person} />
          </li>
        ))}
      </ul>
    </section>
  );
  const everyone = known.length > 0 ? <div id="known"><KnownPeople company={job.company} n={n} known={known}>{others}</KnownPeople></div> : others;
  // For one that looks fake, only that matters. How well it fits would say the opposite.
  if (job.view === "fake") return <>
    <Note kind="problem" title="Skip this one. The post looks fake.">{list(trust.reasons, "mt-1 list-disc space-y-1 pl-4")}</Note>
    <WholePost post={post} />
    {children}
  </>;
  // Nobody can have this one any more.
  if (job.view === "closed") return <>
    <div className="space-y-4">
      <p>{/^You told me/.test(trust.reasons[0]) ? ended(trust.reasons[0]) : `This was closed when I last looked${job.opened ? `, ${onThe(job.opened)}` : ""}.`}</p>
      {read && <p>{read.summary}</p>}
    </div>
    <WholePost post={post} />
    {children}
  </>;
  // Why I could not read it is the last of the reasons to doubt it.
  if (!read) return <>
    <Note title={ended(trust.reasons.at(-1) ?? "I could not read this post")}>Open it yourself, then decide.</Note>
    {trust.reasons.length > 1 && <section><h3 className="text-lg font-semibold">Check this first</h3>{list(trust.reasons.slice(0, -1), "mt-3 space-y-1 text-sm")}</section>}
    {everyone}
    <WholePost post={post} />
    {children}
  </>;
  const doubted = trust.verdict === "check";
  const real = (
    <section>
      <h3 className="text-lg font-semibold">{doubted ? "Check this first" : "Is it real?"}</h3>
      {list([...trust.reasons, ...(job.copies > 1 ? [`I found it listed ${job.copies} times and kept the best one`] : []), ...(doubted && job.opened ? [`I last opened its page ${onThe(job.opened)}`] : [])], "mt-3 space-y-1 text-sm")}
      <div className="mt-3">{children}</div>
    </section>
  );
  return (
    <>
      <div className="space-y-4">
        {visa && undecided && <VisaLine id={job.id} company={job.company} visa={visa} permit={read.permit} />}
        <Verdict good={["Why it fits", read.top_reason]} catch={["Why it may not fit", read.top_worry]} />
        {read.dealbreakers.length > 0
          ? <Note kind="problem" title="This breaks one of your rules.">{read.dealbreakers.map((d) => d.what).join(" ")}</Note>
          : skip && !ask && <p className="font-medium">{skip}</p>}
        {job.rescored && <p className="text-pretty text-sm text-quiet">{job.rescored.why && !read.top_worry.includes(job.rescored.why) && `${ended(job.rescored.why)} `}{job.rescored.words}</p>}
        {before && <p>{before.says} <Link href={`/applications/${before.n}`} className="link">See that application</Link></p>}
        {known.length > 0 && job.view !== "passed" && <p>{youKnow(known.map(({ name }) => name))}. <a href="#known" className="link">{undecided ? "Talk to them before you apply" : "Talk to them"}</a></p>}
      </div>

      {undecided && <Questions questions={ask ? [ask] : []} />}

      {doubted && real}

      <section className="space-y-6">
        <p>{read.summary}{job.called && ` The post itself calls the job “${job.called}”.`}{job.cut && " The post is very long, so I read only its first part. Look through the rest yourself."}</p>
        <Facts facts={facts(job, country)} />
        {read.permit && !(visa && undecided) && <p className="text-sm">On who may work there, the post says: {ended(`“${read.permit}”`)}</p>}
      </section>

      {(read.must_have.length > 0 || read.missing.length > 0) && (
        <div className="grid gap-10 sm:grid-cols-2">
          {read.must_have.length > 0 && <Points title="What you have" items={read.must_have} />}
          {read.missing.length > 0 && <Points title="What is missing" items={read.missing}>
            {undecided && <p className="mt-3 text-sm text-quiet">Have you done any of this, and your CV does not say so? <Link href="/you/work#add" className="link">Tell me about it</Link></p>}
          </Points>}
        </div>
      )}

      {how && <details className="text-sm"><summary className="font-medium">How I came to {job.score!.toFixed(1)}</summary><p className="max-w-sentence text-pretty">{how}</p></details>}

      {undecided && read.ask_first?.length > 0 && <Points title="What to ask them first" items={read.ask_first} />}

      {!doubted && real}

      {everyone}

      <WholePost post={post} />
    </>
  );
}

const WholePost = ({ post }: { post: string | null }) => post && (
  <Fold title="Read the whole post"><div className="whitespace-pre-line break-words text-sm">{post.replace(/\*\*/g, "").replace(/\n{3,}/g, "\n\n")}</div></Fold>
);

const Points = ({ title, items, children }: { title: string; items: string[]; children?: React.ReactNode }) => (
  <section>
    <h3 className="text-lg font-semibold">{title}</h3>
    <ul className="rows text-sm">{items.map((item) => <li key={item}>{item}</li>)}</ul>
    {children}
  </section>
);
