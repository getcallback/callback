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
import { Steps } from "@/components/start/steps";
import { Takes } from "@/components/ui/takes";
import { known, read } from "@/lib/ahead";
import { WORTH_APPLYING } from "@/lib/applications.mjs";
import { cn } from "@/lib/cn";
import type { AgentJob, Missed, Person, Question, Reasons, ScoreParts } from "@/lib/agent/types";
import { dayWords, onDay } from "@/lib/interviews/words.mjs";
import { send } from "@/components/you/post";
import { firstName } from "@/lib/their-language.mjs";
import { prepareSteps } from "@/lib/prepare-steps.mjs";
import { capital, ended } from "@/lib/typeset.mjs";
import { useCommand } from "@/lib/use-command";
import { useOpener } from "@/lib/use-opener";
import { useRouter } from "@/lib/use-router";
import { whenBack } from "@/lib/when-back.mjs";
import { Questions } from "@/components/today/questions";
import { placeName, yearsAsked } from "@/lib/you/start.mjs";
import { Add, isReading } from "@/components/you/add";
import { Change } from "@/components/you/change";
import { KnownPeople } from "@/components/you/known-people";
import { VisaLine } from "@/components/you/visa";
import { workedThere, youKnow } from "@/lib/you/known-words.mjs";
import type { Known } from "@/lib/you/types";
import { isOnlyYears, postedWords, trustOf, type JobRow, viewIn } from "./job-row";
import { MissedLine } from "./missed-line";
import { SomethingWrong, type Wrong } from "@/components/corrections/wrong";
import { BackToClaude } from "@/components/settings/claude";
import { askAgent, useWork } from "./use-work";

/** `people`: the others saved for the company, beside the ones they know (`known`). `ask`: what only they can tell me, and it can change what I think of this job. `how`: where its score comes from. `lifted`: they have told me since that they have the one thing that kept it under the line. */
type Detail = { job: AgentJob; says: Reasons | null; how: ScoreParts | null; lifted: boolean; ask: Question | null; post: string | null; client: boolean | "maybe"; known: Known[]; people: Person[]; /** What they already had with this company, and the application it was. */ before: { n: string; says: string } | null; /** Why they may not want it, as they would say it. */ whyNot: string[]; /** What is missing that names no single skill. */ unnamed: string[]; /** Why no search showed them a job that they brought. */ missed: Missed | null; /** Years it asks for that nobody can have. */ tooMany: string[]; /** How many years they have worked. */ years: number | null };

/** Where all about one job is. */
export const detailOf = (id: string) => `/api/jobs/${id}`;

const LOW_PAY = "Below your lowest pay";
const ELSEWHERE = "Not where you want to work";
/** Why a job that fits well enough is still not among the best matches. */
const ASIDE: Record<string, string> = {
  [LOW_PAY]: "Because of the pay, I do not get it ready by myself.",
  [ELSEWHERE]: "Because of the place, I do not get it ready by myself.",
  "Limits who may work there": "The post will not sponsor a work permit, or takes only some people, such as citizens. Read its words here first.",
  "Collects CVs": "It collects CVs for later. There may be no job today.",
  "Recruiter’s ad": "A recruiter posted this for another company. Ask which one first.",
  "Warning in the post": "Something in this post needs a check first.",
  "Employer not named": "The post does not name the company. Ask first.",
};

const EMPLOYERS: Record<string, string> = {
  ai_lab: "AI lab", startup: "Startup", product_company: "Product company", health_or_biotech: "Health or biotech", services_or_consulting: "Services or consulting", staffing_firm: "Staffing firm",
};

function facts(job: AgentJob, country: string, years: number | null): [string, string][] {
  const { read } = job;
  if (!read) return [];
  return ([
    ["Experience", typeof read.min_years !== "number" ? "Not stated" : read.min_years ? `${yearsAsked({ ...read, min_years: read.min_years })}${years ? `, and you have ${years}` : ""}` : "None asked for"],
    ["Office", read.office_days || read.workplace === "remote" ? "" : "Days not stated"], // the top says the place and the days
    [country ? `Open to people in ${placeName(country)}` : "Open to people where you live", read.open_to_them === "yes" && read.permit_says === "refuses" && job.visa ? "Only some, its words are below" : { yes: "Yes", no: "No", unclear: "Not clear, ask" }[read.open_to_them]],
    ["Closes", read.closes_on && !job.closing ? dayWords(read.closes_on) : ""], // the top says one that is near
    ["Employer", EMPLOYERS[read.employer_type] ?? ""],
  ] as [string, string][]).filter(([, value]) => value);
}

/** They have sent one of them a message already, so I do not say again to talk to them. */
const wroteTo = (known: Known[] = []) => known.some(({ draft }) => draft?.sent);

/** The second click of a double click lands on the next job's button, so the job after one passed on ignores its first moments. */
const SETTLE_MS = 500;

/** `onKeep`: keep it for later, or take that back. `unsaved`: why the last of these did not save. `back`: the list this job was just brought back to. `before`: what became of the job they passed on or put right before this one. `saved`: what they put right about this one, and `said` when. `onNext`: opens the job after this one, when there is one. `onward`: the way on from the end of this one, where the list is not beside it. */
export function JobDetail({ row, country, onPass, onKeep, onApplied, unsaved, onSay, before, saved, said, back, onNext, onward }: { row: JobRow; country: string; onPass: (row: JobRow, done: boolean, why?: string[]) => Promise<void>; onKeep: (row: JobRow, done: boolean) => Promise<void>; onApplied: (row: JobRow, application: string) => void; unsaved: string | null; onSay: (row: JobRow, kind: Wrong) => Promise<string | null>; before: React.ReactNode; saved: React.ReactNode; said?: string; back: string | null; onNext: (() => void) | null; onward: React.ReactNode }) {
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
  const [detail, setDetail] = useState(() => known<Detail>(detailOf(row.id), Boolean(back)));
  /** Why the job did not load, and why the last button they pressed did nothing. */
  const [problem, setProblem] = useState<string | null>(null);
  const [refused, setRefused] = useState<string | null>(null);
  const [tries, setTries] = useState(0);
  const prepare = useWork().find((item) => item.kind === "prepare" && row.ids.includes(item.subject)); // it may have been asked for under the job board's link
  const prepared = prepare?.status === "done" ? String(prepare.result?.report ?? "") : row.application;

  useEffect(() => {
    let live = true;
    setProblem(null);
    read<Detail>(detailOf(row.id)).then((now) => { if (live) setDetail(now); }, (err: Error) => { if (live) setProblem(err.message || "This job did not load."); });
    return () => { live = false; };
  }, [row.id, tries, prepare?.status, said]);

  /** They passed on it themselves, so they can bring it back. */
  const passedOn = row.view === "passed" && !row.avoided && !row.ruled;
  const later = row.view === "later";
  const getReady = async () => {
    if (passedOn) await onPass(row, false);
    if (later) await onKeep(row, false);
    setRefused(await askAgent("prepare", row.id, `${row.company}: application`));
  };
  const pass = (done: boolean) => {
    if (performance.now() - shownAt.current > SETTLE_MS) void onPass(row, done, detail?.whyNot);
  };
  const keep = (done: boolean) => {
    if (performance.now() - shownAt.current > SETTLE_MS) void onKeep(row, done);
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
  const [fake, closed] = [viewIn(row) === "fake", viewIn(row) === "closed"];
  const good = (row.score ?? 0) >= WORTH_APPLYING;
  /** They told me they do not want this, so its score is not what counts. */
  const unwanted = row.note === LOW_PAY || row.note === ELSEWHERE ? row.note : null;
  const worth = !fake && !unwanted && ((!row.held && good) || Boolean(detail?.lifted));
  /** Still theirs to go for or leave. */
  const undecided = !closed && row.view !== "applied";
  /** The CV and the letter are written. A study alone has neither. */
  const ready = undecided && Boolean(prepared) && (row.ready || (prepare?.status === "done" && !prepare.result?.stopped));
  /** Part by part, while I write for it. */
  const making = undecided && !ready && busy && prepareSteps(prepare?.step, row.company);
  const start = undecided && !ready && !busy && !waiting && !(failed && prepare?.final);
  /** I have studied it and have no doubt, so its application only offers the same button again. */
  const studied = start && Boolean(prepared) && !row.held && row.view !== "passed";
  const again = failed ? "Try again" : null;
  /** Somebody they know there can say more than the post, and they have not written to them yet. */
  const asks = start && row.asks && !worth && row.view !== "passed" && !wroteTo(detail?.known);
  /** Why I would leave it, or null. One word from somebody, or one thing I did not find, can still change my mind. */
  const advice = !undecided || passedOn || row.score === null || row.asks || row.lifts ? null : row.aside && good ? ASIDE[row.note ?? ""] ?? null : worth || (ready && !row.held) || (row.held && !row.skip && !fake) ? null : `I would skip this one.${good ? (row.skip ? " Its application says why." : "") : " It is under 4.0."}`;
  /** I advise against it, so the way out has more weight than the way in. */
  const leave = start && !again && advice !== null;
  /** It looks fake and I have not started on it, so the way out is the main button. */
  const fakes = fake && start;
  const leaves = undecided && row.view !== "passed";
  /** Neither yes nor no yet. */
  const keeps = leaves && !fakes && !later;
  const prepares = start && !fake && Boolean(again || !prepared || studied) && { title: again ?? (worth ? "Get my application ready" : asks ? "Get it ready" : "Get it ready anyway"), main: worth };
  const opens = Boolean(prepared) && (ready || !studied) && (ready ? { title: row.held ?? "Check it and apply", main: !row.held } : { title: "Open the application", main: row.view === "applied" });
  const post = /^https?:/.test(row.url) && row.url;
  const applies = undecided && (!prepared || studied) && !busy && !row.avoided && !fake;
  const router = useRouter();
  const application = `/applications/${prepared}`;
  const askThem = asks && row.known.length > 0 && `Ask ${firstName(row.known[0]) ?? row.known[0]} first`;
  const keys = {
    ask: useCommand(askThem && { id: "ask", title: askThem, main: true, run: () => { const people = document.getElementById("known"); people?.scrollIntoView(); people?.querySelector("button")?.focus(); } }),
    prepare: useCommand(prepares && { ...prepares, id: "prepare", run: getReady }),
    open: useCommand(opens && { ...opens, id: "open", run: () => router.push(application) }),
    post: useCommand(post && { id: "post", title: "Open the post", key: "mod+o", run: () => window.open(post, "_blank", "noreferrer") }),
    pass: useCommand(leaves && { id: "pass", title: "Not for me", key: "mod+backspace", main: fakes, run: () => pass(true) }),
  };
  useCommand((passedOn || later) && { id: "back", title: later && closed ? "Let it go" : "Bring it back", run: () => (later ? keep(false) : pass(false)) });
  useCommand(keeps && { id: "later", title: "Keep for later", run: () => keep(true) });
  useCommand(applies && !saving && { id: "applied", title: "I applied", run: applied });
  // In a very wide window what the post says stands beside what I say about it.
  return (
    <div className="@two/page:h-full @three/page:grid @three/page:grid-cols-post">
    <div className="@container min-h-0 min-w-0 @two/page:h-full">
    <Reader
      name={`${row.title}, ${row.company}`}
      head={
        <Head
          level="h2" titleRef={heading} tile={row.company} title={row.title} {...(fake || closed || row.score === null ? {} : { score: row.score, words: (good && unwanted) || row.words })}
          under={<><Link href={`/companies?company=${encodeURIComponent(row.company)}`} className="link">{row.company}</Link>, {row.place}</>}
          facts={<>
            {row.pay && !fake && !closed && <span>{row.pay.replace(/^Not stated/, "Pay not stated")}</span>}
            {!fake && !closed && row.terms.map((words) => <span key={words} className="font-medium text-ink">{words}</span>)}
            {row.seats > 1 && <span>{row.seats} openings</span>}
            <span>{postedWords(row.ageDays)}</span>
            {row.closing && <span className="font-medium text-careful">{row.closing}</span>}
            {row.trust && <Trust verdict={row.trust} className="text-sm" />}
            {post && <a href={post} aria-keyshortcuts={keys.post} target="_blank" rel="noreferrer" className="dims -my-1 inline-flex min-h-8 items-center gap-1 font-medium hover:text-ink finger:-my-3 finger:min-h-11">See the post <ArrowUpRight aria-hidden className="size-4" /></a>}
          </>}
        />
      }
      actions={<>
        {before && <div className="w-full @two/page:hidden max-strip:not-low:absolute max-strip:not-low:inset-x-0 max-strip:not-low:bottom-full max-strip:not-low:bg-page max-strip:not-low:px-5 max-strip:not-low:pt-2">{before}</div>}
        {fakes && <Button aria-keyshortcuts={keys.pass} onClick={() => pass(true)}>Not for me</Button>}
        {askThem && <a href="#known" aria-keyshortcuts={keys.ask} className={buttonVariants()}>{askThem}</a>}
        {/* On a phone one row stays in reach, and a no belongs in it before this. */}
        {prepares && <Button aria-keyshortcuts={keys.prepare} variant={worth ? "primary" : leave || askThem ? "ghost" : "secondary"} className={cn(askThem && "max-strip:order-1")} onClick={getReady}>{prepares.title}</Button>}
        {opens && <Link href={application} aria-keyshortcuts={keys.open} className={buttonVariants({ variant: opens.main ? "primary" : "secondary" })}>{opens.title}</Link>}
        {row.view === "passed"
          ? row.avoided
            ? <Link href={`/companies?company=${encodeURIComponent(row.company)}`} className={buttonVariants({ variant: "ghost" })}>You avoid {row.company}</Link>
            : row.ruled ? <Link href="/you" className={buttonVariants({ variant: "ghost" })}>Your limit: {row.ruled}</Link>
            : <Button variant="secondary" onClick={() => pass(false)}>Bring it back</Button>
          : leaves && !fakes && <Button variant={leave ? "secondary" : "ghost"} className={making ? "@two/page:-ml-4" : undefined} aria-keyshortcuts={keys.pass} onClick={() => pass(true)}>Not for me</Button>}
        {keeps && <Button variant="ghost" onClick={() => keep(true)}>Keep for later</Button>}
        {later && <Button variant={closed ? "secondary" : "ghost"} onClick={() => keep(false)}>{closed ? "Let it go" : "Bring it back"}</Button>}
        {applies && <Button variant="ghost" disabled={saving} onClick={applied}>I applied</Button>}
        {/* On a phone the parts may stand out of sight, above what they read. */}
        {making && <p className="at-work order-first w-full text-sm font-medium @two/page:hidden">{making.find(({ done }) => done === false)!.words}</p>}
      </>}
    >
      {making && (
        <section aria-label="What I am doing for it" className="frame py-5">
          <h3 className="font-semibold">I am getting it ready.</h3>
          <p className="mt-1 text-sm text-quiet"><Takes seconds={240} />{onNext && <> <button type="button" onClick={onNext} className="link -my-3 py-3">See the next job</button></>}</p>
          <Steps steps={making} stopped={false} className="mt-4" />
        </section>
      )}
      {back && <Note kind="good" title={`This job is back in ${back}.`} />}
      {(unsaved ?? refused) && <Note kind="problem" title={(unsaved ?? refused)!} />}
      {failed && <Note kind="problem" title="I could not finish getting this ready.">{prepare!.error}</Note>}
      {waiting && <Note title={prepare!.error!} action={<BackToClaude />}>This starts by itself {whenBack(prepare!.error)}.</Note>}
      {problem && <Note kind="problem" title={problem} action={<Button size="sm" variant="secondary" onClick={() => setTries((n) => n + 1)}>Try again</Button>} />}
      {!detail && !problem && <div className="late space-y-4 @max-two/page:min-h-dvh" aria-label="Loading the job"><Skeleton className="h-6 w-4/5" /><Skeleton className="h-6 w-3/5" /><Skeleton className="h-40 w-full" /></div>}
      {detail?.client && <ClientNote client={detail.client} />}
      {detail && (
        <Reading detail={detail} n={prepared} country={country} undecided={undecided} asks={asks} skip={advice} onAdded={() => setTries((n) => n + 1)}>
          {saved ?? (
            <div className="-ml-4 flex flex-wrap items-start gap-x-1">
              <SomethingWrong view={row.view} onSay={(kind) => onSay(row, kind)} />
              {fakes && <Button variant="ghost" onClick={getReady}>{again ?? "Get it ready anyway"}</Button>}
            </div>
          )}
        </Reading>
      )}
      {/* The note about the job before this one lies over the end of the page, so there is room for it below. */}
      {detail && <div className={cn("@two/page:hidden", before && "max-strip:not-low:pb-40")}>{onward}</div>}
    </Reader>
    </div>
    <aside aria-label="The whole post" tabIndex={0} className="min-h-0 overflow-y-auto border-l border-line px-5 pb-24 pt-10 outline-offset-0 @max-three/page:hidden">
      {detail?.post && <><h3 className="font-semibold">The post</h3><PostText>{detail.post}</PostText></>}
    </aside>
    </div>
  );
}

/** `asks`: somebody they know there comes before anything else. `skip`: my advice against it. `onAdded`: there is something new on their CV. `children`: what they can say about this job once they have read whether it is real. */
function Reading({ detail: { job, says, how, lifted, ask, post, known, people, before, unnamed, missed, tooMany, years }, n, country, undecided, asks, skip, onAdded, children }: { detail: Detail; n: string | null; country: string; undecided: boolean; asks: boolean; skip: string | null; onAdded: () => void; children: React.ReactNode }) {
  const { read, trust, visa } = job;
  const list = (reasons: string[], className?: string) => <ul role="list" className={className}>{reasons.map((reason) => <li key={reason} className="letters">{ended(reason)}</li>)}</ul>;
  const others = people.length > 0 && (
    <section>
      <h3 className="text-lg font-semibold">People at {job.company}</h3>
      <ul role="list" className="rows">
        {people.slice(0, 5).map((person) => (
          <li key={person.name} className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 text-sm">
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
      <p>{/^You told me/.test(trust.reasons[0]) ? ended(trust.reasons[0]) : `This was closed when I last looked${job.opened ? `, ${onDay(job.opened)}` : ""}.`}</p>
      {read && <p>{read.summary}</p>}
    </div>
    <WholePost post={post} />
    {children}
  </>;
  // Why I could not read it is the last of the reasons to doubt it.
  if (!read) return <>
    <Note title={ended(trust.reasons.at(-1) ?? "I could not read this post")}>Open it yourself.</Note>
    {trust.reasons.length > 1 && <section><h3 className="text-lg font-semibold">Check this first</h3>{list(trust.reasons.slice(0, -1), "mt-3 space-y-1 text-sm")}</section>}
    {everyone}
    <WholePost post={post} />
    {children}
  </>;
  const doubted = trustOf(trust) === "check";
  const lift = undecided ? job.would_lift?.what : undefined;
  /** The facts say how many years it asks for and how many they have, and nobody can have done more years than they did. */
  const told = (item: string) => Boolean(years) && isOnlyYears(item, read.min_years);
  const [has, missing] = [read.must_have, read.missing].map((items) => items.filter((item) => item !== lift && !told(item)));
  /** The first sentence says already whom they know there. */
  const named = known.some(({ name }) => says?.why?.includes(name));
  const rescored = job.rescored && <p className="text-pretty text-sm text-quiet">{job.rescored.why && !read.top_worry.includes(job.rescored.why) && `${ended(job.rescored.why)} `}{job.rescored.words}</p>;
  const real = (
    <section>
      <h3 className="text-lg font-semibold">{doubted ? "Check this first" : "Is it real?"}</h3>
      {list([...trust.reasons, ...(job.copies > 1 ? [`I found it listed ${job.copies} times and kept the best one`] : []), ...(doubted && job.opened ? [`I last opened its page ${onDay(job.opened)}`] : [])], "mt-3 space-y-1 text-sm")}
      <div className="mt-3">{children}</div>
    </section>
  );
  return (
    <>
      <div className="space-y-4">
        {visa && undecided && <VisaLine id={job.id} company={job.company} visa={visa} permit={read.permit} />}
        {says?.why && <p className="text-pretty text-lg font-medium">{says.why}</p>}
        {job.worked && job.view !== "passed" && <p>{workedThere(job.worked)}.</p>}
        {known.length > 0 && !asks && job.view !== "passed" && !wroteTo(known) && <p>{!named && `${youKnow(known.map(({ name }) => name))}. `}<a href="#known" className={named ? "link -my-1 inline-flex min-h-8 items-center finger:min-h-11" : "link"}>{undecided ? "Talk to them before you apply" : "Talk to them"}</a></p>}
        <Verdict good={says?.fits ? ["Why it fits", says.fits] : undefined} catch={says?.worry ? ["Why it may not fit", says.worry] : undefined} />
        {read.dealbreakers.length > 0
          ? <Note kind="problem" title="This breaks one of your limits.">{read.dealbreakers.map((d) => d.what).join(" ")}</Note>
          : asks ? !named && <p className="font-medium">It is close. Ask {known[0]?.name ?? "somebody you worked with"} about it before you decide.</p>
          : skip && !ask && <p className="font-medium">{skip}</p>}
        {lift && <Lift key={lift} what={lift} unnamed={unnamed.includes(lift)} has={lifted} onAdded={onAdded} />}
        {before && <p>{before.says} <Link href={`/applications/${before.n}`} className="link">See that application</Link></p>}
        {missed && undecided && <MissedLine key={job.id} id={job.id} missed={missed} />}
        {how ? <details className="text-sm"><summary className="font-medium">Why {job.score!.toFixed(1)}</summary>{rescored}<Why how={how} studied={job.musts !== null} /></details> : rescored}
      </div>

      {asks && everyone}

      {undecided && <Questions questions={ask ? [ask] : []} />}

      {doubted && real}

      <section className="space-y-6">
        <p>{read.summary}{job.called && ` The post itself calls the job “${job.called}”.`}{job.cut && " I read only the first part of this long post. Read the rest yourself."}</p>
        <Facts facts={facts(job, country, years)} />
        {tooMany.map((line) => <p key={line} className="text-pretty text-sm">{line}</p>)}
        {read.permit && !(visa && undecided) && <p className="text-sm">On who may work there, the post says: {ended(`“${read.permit}”`)}</p>}
      </section>

      {(has.length > 0 || missing.length > 0) && (
        <div className={cn("grid gap-10", has.length > 0 && missing.length > 0 && "@sentence:grid-cols-2")}>
          {has.length > 0 && <Points title="What you have" says={job.musts && provenWords(job.musts)} items={has} />}
          {missing.length > 0 && <Points title="What is missing" items={missing} row={undecided ? (item) => <Missing item={item} unnamed={unnamed.includes(item)} /> : undefined} />}
        </div>
      )}

      {undecided && read.ask_first?.length > 0 && <Points title="What to ask them first" items={read.ask_first} />}

      {!doubted && real}

      {!asks && everyone}

      <WholePost post={post} />
    </>
  );
}

/** The parts of the score, each with a word and what I found, and under them what took something off. */
const Why = ({ how: { parts, off }, studied }: { how: ScoreParts; studied: boolean }) => (
  <>
    <dl className="mt-2 space-y-3">
      {parts.map(({ name, word, says }) => <div key={name} className="grid gap-x-6 @sentence:grid-cols-names"><dt className="text-quiet">{name}</dt><dd className="text-pretty"><span className="font-medium">{capital(word)}.</span> {says}</dd></div>)}
    </dl>
    {off.map((line) => <p key={line} className="mt-3 text-pretty">{line}</p>)}
    {!studied && <p className="mt-3 text-pretty text-quiet">This is from the post alone. It can change once I study the company.</p>}
  </>
);

/** How much of what the post demands they can prove, counted in the study. */
const provenWords = ({ proven, of }: { proven: number; of: number }) => (proven < of ? `${proven || "None"} of the ${of} things it demands ${proven === 1 ? "is" : "are"} proven.` : "Everything it demands is proven.");

const WholePost = ({ post }: { post: string | null }) => post && (
  <div className="@three/page:hidden"><Fold title="Read the whole post"><PostText>{post}</PostText></Fold></div>
);
const PostText = ({ children }: { children: string }) => <div className="letters mt-3 whitespace-pre-line break-words text-sm">{children.replace(/\*\*/g, "").replace(/\n{3,}/g, "\n\n")}</div>;

const Points = ({ title, says, items, row }: { title: string; says?: string | null; items: string[]; row?: (item: string) => React.ReactNode }) => (
  <section>
    <h3 className="text-lg font-semibold">{title}</h3>
    {says && <p className="mt-1 text-sm text-quiet">{says}</p>}
    <ul role="list" className="rows text-sm">{items.map((item) => <li key={item} className="group">{row ? row(item) : item}</li>)}</ul>
  </section>
);

/** Something the post asks for and I did not find. When they have done it, they say so right here, and see the words before anything goes on their CV. */
function Missing({ item, unnamed }: { item: string; unnamed: boolean }) {
  const [open, setOpen] = useState(() => isReading(item));
  const opener = useOpener(open);
  return (
    <>
      <div className="flex items-baseline justify-between gap-6"><span className="min-w-0">{item}</span>{!open && <Change ref={opener} aria-label={`I have done this: ${item}`} onClick={() => setOpen(true)}>I have done this</Change>}</div>
      {open && <div className="mt-3"><Add start={{ skill: item, unnamed }} onCancel={() => setOpen(false)} /></div>}
    </>
  );
}

/** The one thing that keeps a job just under the line. When they have done it, they say so right here, and then the job is worth applying to. */
function Lift({ what, unnamed, has, onAdded }: { what: string; unnamed: boolean; has: boolean; onAdded: () => void }) {
  const [open, setOpen] = useState(() => isReading(what));
  const opener = useOpener(open);
  return (
    <div>
      <p>{has ? <><span className="font-medium">You have this now: {what}.</span> So this job is worth applying to.</> : <><span className="font-medium">Have you done this: {what}?</span> With it, this job is worth applying to.</>}</p>
      {open ? <div className="mt-3"><Add start={{ skill: what, unnamed }} onAdded={onAdded} onCancel={() => setOpen(false)} /></div> : !has && <Button ref={opener} className="mt-3" variant="secondary" onClick={() => setOpen(true)}>I have done this</Button>}
    </div>
  );
}
