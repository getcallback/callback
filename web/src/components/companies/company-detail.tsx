"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { askAgent, useWorkItem } from "@/components/job-list/use-work";
import { Button, buttonVariants } from "@/components/ui/button";
import { Facts, Verdict } from "@/components/ui/facts";
import { Fit } from "@/components/ui/fit";
import { Head, Reader } from "@/components/ui/head";
import { ClientNote, Note } from "@/components/ui/note";
import { Skeleton } from "@/components/ui/skeleton";
import { PersonLink } from "@/components/ui/person-link";
import { Press } from "@/components/ui/press";
import { Source } from "@/components/ui/source";
import { PutRight, SomethingWrong, takeBack, tell, type Wrong } from "@/components/corrections/wrong";
import { SwitchAccount } from "@/components/settings/claude";
import { KnownPeople } from "@/components/you/known-people";
import { send } from "@/components/you/post";
import { VisaPart } from "@/components/you/visa";
import { known, read } from "@/lib/ahead";
import type { Correction, Person } from "@/lib/agent/types";
import { midSentence, onDay } from "@/lib/interviews/words.mjs";
import { ended } from "@/lib/typeset.mjs";
import { whenBack } from "@/lib/when-back.mjs";
import { NewThere } from "./new-there";
import { PitchPart } from "./pitch-part";
import { dateWords, keptOut, noWarning, siteName, type Avoided, type CompanyDetailData, type CompanyJob, type CompanyRow, type Fact, type Research, type Signal } from "./company-row";

const JOBS_AT_FIRST = 6;
const ROLES: Record<string, string> = { "hiring-manager": "Hiring manager", recruiter: "Recruiter", peer: "Would be a colleague" };
const FOUND: [Exclude<keyof Research, "at" | "new_there">, string][] = [
  ["what_they_do", "What they do"], ["warnings", "What to be careful about"], ["good_signs", "Good signs"], ["ai_work", "Their AI work"], ["india", "Where you live"],
  ["stage", "Money and size"], ["pay", "Pay"], ["interviews", "How they interview"], ["role_seen_elsewhere", "Their jobs, seen elsewhere"],
];
const BOARD_HOSTS = /(greenhouse\.io|ashbyhq\.com|lever\.co|myworkdayjobs\.com|keka\.com|smartrecruiters\.com|workable\.com|rippling\.com|recruitee\.com|gem\.com|eightfold\.ai|hirist\.tech|ycombinator\.com)$/;

/** A stage that is short enough stands beside the name. A longer one is among the facts. */
const inTheTop = (stage: string) => Boolean(stage) && stage !== "unknown" && stage.length < 40;

/** Where all about one company is. */
export const detailOf = (company: string) => `/api/companies?company=${encodeURIComponent(company)}`;

export function CompanyDetail({ row, country, onAvoid, onStudied }: { row: CompanyRow; country: string; onAvoid: (id: string, avoid: Avoided | null) => void; onStudied: (id: string, now: Pick<CompanyRow, "studied">) => void }) {
  const [detail, setDetail] = useState(() => known<CompanyDetailData>(detailOf(row.name)));
  /** Why the company did not load, and why the last button they pressed did nothing. */
  const [problem, setProblem] = useState<string | null>(null);
  const [refused, setRefused] = useState<string | null>(null);
  const [tries, setTries] = useState(0);
  const [saving, setSaving] = useState(false);
  const research = useWorkItem("research", row.name);
  const pitched = useWorkItem("pitch", row.name)?.status;
  // Its line in the list says what I found.
  const found = detail?.company.studied;
  useEffect(() => { if (found) onStudied(row.id, { studied: found }); }, [found, row.id, onStudied]);

  useEffect(() => {
    let live = true;
    setProblem(null);
    read<CompanyDetailData>(detailOf(row.name)).then((data) => { if (live) setDetail(data); }, (err: Error) => { if (live) setProblem(err.message || "This company did not load."); });
    return () => { live = false; };
  }, [row.name, tries, research?.status, pitched]);

  const lookUp = async () => setRefused(await askAgent("research", row.name, `${row.name}: research the company`));
  const setAvoid = async (avoid: boolean) => {
    setSaving(true);
    setRefused(null);
    const { data, error } = await send<{ avoid: Avoided | null }>("/api/companies/avoid", { company: row.name, avoid });
    if (data) onAvoid(row.id, data.avoid);
    setRefused(error);
    setSaving(false);
  };

  const [right, setRight] = useState<Correction | null>(null);
  const reload = () => setTries((n) => n + 1);
  const say = async (kind: Wrong) => {
    const { data, error } = await tell({ company: row.name }, kind);
    if (!data) return error;
    setRight(data);
    reload();
    return null;
  };
  const unsay = async () => {
    const wrong = await takeBack(right!.id);
    setRefused(wrong);
    if (!wrong) setRight(null);
    reload();
  };

  const studied = detail?.research ?? row.studied;
  const busy = research?.status === "queued" || research?.status === "running";
  const site = detail?.company.website || (detail && !BOARD_HOSTS.test(siteName(detail.company.url)) ? detail.company.url : "");
  const board = detail && detail.company.url !== site ? detail.company.url : "";
  const failed = research?.status === "failed";
  return (
    <Reader
      name={row.name}
      head={
        <Head
          level="h2" tile={row.name} title={row.name} under={row.what || row.studied?.what} {...(row.bestJob ? { score: row.bestJob.score, words: "Best job there" } : {})}
          facts={<>
            {row.segment && <span className="first-letter:uppercase">{row.segment}</span>}
            {inTheTop(row.stage) && <span className="first-letter:uppercase">{row.stage}</span>}
            {row.hiresHere && <span>{country ? `Hires in ${country}` : "Hires where you live"}</span>}
            {row.application && <Link href={`/applications/${row.application}`} className="link -my-1 inline-flex min-h-8 items-center finger:-my-3 finger:min-h-11">Your application there</Link>}
            {!row.segment && !row.hiresHere && <span>{studied ? `Researched ${onDay(studied.at)}` : "Not researched yet"}</span>}
          </>}
        />
      }
      actions={<>
        {busy
          ? <Button aria-disabled className="at-work">{research?.step ?? "Starting"}</Button>
          : !detail && !problem ? <div className="late flex w-full flex-wrap gap-2">{!row.studied && <Skeleton className="h-10 w-40 rounded-xl finger:h-11 @max-reading:w-3/5" />}<Skeleton className="h-10 w-40 rounded-xl finger:h-11 @max-reading:w-2/5" /></div>
          : detail && research?.status !== "waiting" && (!detail.research || failed) && !(failed && research?.final) && <Button variant={detail.research || row.avoid ? "secondary" : "primary"} onClick={lookUp}>{failed ? "Try again" : "Research this company"}</Button>}
        {[[site, "Open their site"], [board, "See their job board"]].filter(([href]) => href).map(([href, label]) => (
          <a key={href} href={href} target="_blank" rel="noreferrer" className={buttonVariants({ variant: "secondary" })}>{label} <ArrowUpRight aria-hidden className="size-4" /></a>
        ))}
      </>}
    >
      {refused && <Note kind="problem" title={refused} />}
      {failed && <Note kind="problem" title="I could not finish the research.">{research.error}</Note>}
      {research?.status === "waiting" && <Note title={research.error!} action={<SwitchAccount />}>This starts by itself {whenBack(research.error)}.</Note>}
      {problem && <Note kind="problem" title={problem} action={<Button size="sm" variant="secondary" onClick={() => setTries((n) => n + 1)}>Try again</Button>} />}
      {row.client && <ClientNote client={row.client} />}
      {row.avoid && <Note title="You asked me to avoid this company." action={<Button size="sm" variant="secondary" disabled={saving} onClick={() => setAvoid(false)}>Stop avoiding it</Button>}>{[row.avoid.reason && ended(row.avoid.reason), row.avoid.since && `On your list since ${midSentence(dateWords(row.avoid.since))}.`, "I skip it when I look for jobs."].filter(Boolean).join(" ")}</Note>}
      {!detail && !problem && <div className="late space-y-4" aria-label="Loading the company"><Skeleton className="h-6 w-4/5" /><Skeleton className="h-6 w-3/5" /><Skeleton className="h-40 w-full" /></div>}
      {detail && !detail.research && !research && <p className="text-sm text-quiet">I look for funding news, reviews, pay and interview reports. It takes about a minute.</p>}
      {detail && <Reading onChange={reload} detail={detail} country={country} avoided={Boolean(row.avoid)} failed={failed} onAgain={busy || failed || research?.status === "waiting" ? undefined : lookUp} />}
      {detail && (right ? <PutRight key={right.id} about={{ company: row.name }} kind={right.kind as Wrong} entry={right} title="Saved." onLine={(entry) => { setRight(entry); reload(); }} onUndo={unsay} /> : (
        <div className="-ml-4 flex flex-wrap gap-x-1">
          {!row.avoid && <Button variant="ghost" disabled={saving} onClick={() => setAvoid(true)}>Avoid this company</Button>}
          <SomethingWrong company onSay={say} />
        </div>
      ))}
    </Reader>
  );
}

function Reading({ detail: { company, jobs, fake, passed, people, known, visa, research, pitch, watched, closed, unchecked, application, invited }, country, avoided, failed, onAgain, onChange }: { detail: CompanyDetailData; country: string; avoided: boolean; failed: boolean; onAgain?: () => void; onChange: () => void }) {
  const why = company.why || company.signals.find((signal) => signal.why)?.why;
  const warning = research?.warnings?.[0];
  const careful = company.watch || (warning && <>{warning.fact} <Source href={warning.source} /></>);
  const facts = ([[country ? `In ${country}` : "Where you live", company.india], ["Stage", inTheTop(company.stage) ? "" : company.stage]] as [string, string][]).filter(([, text]) => text && text !== "unknown");
  return (
    <>
      {fake.length > 0 && (
        <Note kind="problem" title={fake.length === 1 ? "A post from this company looks fake." : `${fake.length} posts from this company look fake.`}>
          {fake.map((job) => <span key={job.id} className="block">{job.title}. <Link href={`/jobs?job=${job.id}`} className="link">See why</Link></span>)}
        </Note>
      )}
      {/* Before the research its button says that I have not looked. */}
      {(why || careful || research || failed) && (
        <div className="space-y-3">
          {(why || careful) && <Verdict good={why ? ["Why it fits", why] : undefined} catch={careful ? ["What to be careful about", careful] : undefined} />}
          {!careful && (research || failed) && <p className="text-sm text-quiet">{noWarning(research, failed)}</p>}
        </div>
      )}
      {company.signals.length > 0 && <Signals signals={company.signals} client={company.client} />}
      {facts.length > 0 && <Facts facts={facts} className="@sentence:grid-cols-2" />}
      <Jobs jobs={jobs} fake={fake.length > 0} passed={passed} company={company.name} watched={watched} closed={closed} unchecked={unchecked} avoided={avoided} />
      <NewThere research={research} write={!company.client && !avoided && !fake.length} hiring={jobs.length > 0} className="text-lg" />
      {!company.client && !avoided && !fake.length && (pitch || !jobs.some((job) => job.view === "best" || job.view === "applied")) && <PitchPart company={company.name} pitch={pitch} onChange={onChange} />}
      {!company.client && !avoided && visa && <VisaPart key={`visa-${company.name}`} company={company.name} need={visa} />}
      {!company.client && !avoided && <KnownPeople key={company.name} company={company.name} n={application} known={known} />}
      {people.length > 0 && <People people={people} company={company.name} application={company.client || invited ? null : application} />}
      {research && <Found research={warning && !company.watch ? { ...research, warnings: research.warnings!.slice(1) } : research} onAgain={onAgain} />}
    </>
  );
}

function Signals({ signals, client }: { signals: Signal[]; client: boolean | "maybe" }) {
  return (
    <section>
      <h3 className="text-lg font-semibold">Why it might be hiring</h3>
      <p className="mt-1 text-sm text-quiet">This is only a sign. Nobody there has confirmed a job.</p>
      <ul role="list" className="rows">
        {signals.map((signal) => (
          <li key={signal.signal}>
            {signal.signal}
            <span className="block text-sm text-quiet">
              {signal.date ? dateWords(signal.date) : "Date not given"}
              {signal.url && <>, from <Source href={signal.url} /></>}
              {signal.who && !client && <>, by {signal.whoUrl ? <a href={signal.whoUrl} target="_blank" rel="noreferrer" className="link">{signal.who}</a> : signal.who}</>}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Jobs({ jobs, fake, passed, company, watched: loaded, closed, unchecked, avoided }: { jobs: CompanyJob[]; fake: boolean; passed: boolean; company: string; watched: boolean; avoided: boolean } & Pick<CompanyDetailData, "closed" | "unchecked">) {
  const [all, setAll] = useState(false);
  return (
    <section>
      <h3 className="text-lg font-semibold">Open jobs there</h3>
      {jobs.length === 0 && <p className="mt-3 text-quiet">{fake ? "None that I trust." : passed ? <>Only what is on your <Link href="/jobs?view=passed" className="link">Not for me</Link> list.</> : "I have not found one."}</p>}
      {jobs.length > 0 && (
        <ul role="list" className="mt-1">
          {(all ? jobs : jobs.slice(0, JOBS_AT_FIRST)).map((job) => (
            <li key={job.id}>
              <Link href={`/jobs?job=${job.id}`} className="row -mx-3 grid grid-cols-ends gap-x-6 text-sm">
                <span className="font-medium">{job.title}</span>
                <Fit score={job.score} className="justify-self-end" />
                <span className="text-xs text-quiet">{job.place}</span>
                <span className="justify-self-end text-xs text-quiet">{job.view === "applied" ? "Applied" : job.words}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-4 flex flex-wrap items-center gap-2">
        {!all && jobs.length > JOBS_AT_FIRST && <Button variant="secondary" onClick={() => setAll(true)}>Show all {jobs.length}</Button>}
        {!avoided && (closed ? <p className="text-sm text-quiet">{keptOut(company, closed)}</p> : <Watch key={`${loaded}`} company={company} watched={loaded} unchecked={unchecked} />)}
      </div>
    </section>
  );
}

/** Adds the company's job board to every scan. A board is found by name, so the user says whether it is theirs first. */
function Watch({ company, watched: loaded, unchecked }: { company: string; watched: boolean } & Pick<CompanyDetailData, "unchecked">) {
  const [watched, setWatched] = useState(loaded);
  const [board, setBoard] = useState<{ url: string; jobs: number } | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // They said yes to it on Today already, so nobody presses the same thing twice.
  const ask = async (write: boolean) => {
    setBusy(true);
    setProblem(null);
    const { data, error } = await send<{ board: { url: string; jobs: number } | null; watched: boolean }>("/api/companies/watch", { company, write });
    if (data) {
      setBoard(data.board);
      setWatched(data.watched);
    }
    setProblem(error);
    setBusy(false);
  };
  // They said yes to it on Today already, so nobody presses the same thing twice. The address follows a moment after a press on another company.
  useEffect(() => { const at = new URLSearchParams(location.search); if (at.has("look") && at.get("company") === company && !loaded && !unchecked?.shut) void ask(false); }, []);
  if (watched) return <p className="text-sm text-quiet">I check their job board every time I look for new jobs.</p>;
  if (problem) return <Note kind="problem" title={problem} className="w-full" action={<Button size="sm" variant="secondary" onClick={() => ask(false)}>Try again</Button>} />;
  const theirs = unchecked && <a href={unchecked.careers} target="_blank" rel="noreferrer" className="link">See their jobs page</a>;
  if (unchecked?.shut) return <p className="text-sm text-quiet">I cannot check their jobs. {unchecked.reason} {theirs}</p>;
  if (board === null) return <p data-said className="text-sm text-quiet">I could not find a job board of theirs that I can read. {theirs || "When a job on their careers page fits you, copy its link and give it to me."}</p>;
  if (board) {
    return (
      <Note title={`I found a job board with ${board.jobs} open ${board.jobs === 1 ? "job" : "jobs"}. Is it theirs?`} className="w-full" action={<Button size="sm" variant="secondary" disabled={busy} onClick={() => ask(true)}>{busy ? "Adding it" : "Yes, watch it"}</Button>}>
        <a href={board.url} target="_blank" rel="noreferrer" className="[overflow-wrap:anywhere] link">{board.url.replace(/^https:\/\//, "")}</a>
      </Note>
    );
  }
  return <Button variant="secondary" disabled={busy} onClick={() => ask(false)}>{busy ? "Looking for their job board" : "Watch this company’s jobs"}</Button>;
}

function People({ people, company, application }: { people: Person[]; company: string; application: string | null }) {
  return (
    <section>
      <h3 className="text-lg font-semibold">People at {company}</h3>
      <ul role="list" className="rows">
        {people.map((person) => (
          <li key={`${person.name} ${person.link}`} className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 text-sm">
            <span>
              <span className="font-medium">{person.name}</span>
              <span className="block">{person.title}</span>
              <span className="block text-xs text-quiet">{[ROLES[person.type], person.notes].filter(Boolean).join(". ")}</span>
            </span>
            <span className="flex max-w-full shrink-0 flex-wrap gap-6">
              {application && <Link href={`/applications/${application}?to=${encodeURIComponent(person.name)}#follow-up`} aria-label={`Write to ${person.name}`} className="link-alone -my-3">Write to them</Link>}
              <PersonLink person={person} />
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Found({ research, onAgain }: { research: Research; onAgain?: () => void }) {
  return (
    <section>
      <h3 className="text-lg font-semibold">What I found on the web</h3>
      <p className="mt-1 text-sm text-quiet">Read {onDay(research.at)}. Each line links to the page it came from.</p>
      {onAgain && <Press type="button" onClick={onAgain} className="link min-h-11 text-sm">Research it again</Press>}
      <div className="mt-3 space-y-6">
        {FOUND.filter(([part]) => research[part]?.length).map(([part, title]) => (
          <div key={part}>
            <h4 className="text-sm font-semibold">{title}</h4>
            <ul role="list" className="rows text-sm">
              {research[part]!.map(({ fact, source, figures }: Fact) => <li key={fact}>{fact}{figures?.some(({ whose }) => whose === "not clear") && " The page does not say whose figure this is."} <Source href={source} /></li>)}
            </ul>
          </div>
        ))}
      </div>
    </section>
  );
}
