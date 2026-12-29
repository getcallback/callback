import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AlertTriangle, Check, FileText, UserRound, type LucideIcon } from "lucide-react";
import { dayName, dayOf, daysDone } from "@/components/activity/run-days.mjs";
import { Done } from "@/components/applications/done";
import { Papers } from "@/components/applications/papers";
import { offersVisa } from "@/components/job-list/job-row";
import { Exercise } from "@/components/today/exercise";
import { Looking } from "@/components/today/looking";
import { Questions } from "@/components/today/questions";
import { Stuck } from "@/components/today/stuck";
import { Fit, Trust } from "@/components/ui/fit";
import { buttonVariants } from "@/components/ui/button";
import { KeepPlace } from "@/components/ui/keep-place";
import { Note } from "@/components/ui/note";
import { Tile } from "@/components/ui/tile";
import { claudeNow } from "@/lib/agent/claude-account";
import { agent, kits, readToday, work } from "@/lib/agent/server";
import { callbackRoot } from "@/lib/callback";
import { cn } from "@/lib/cn";
import { longDay } from "@/lib/interviews/words.mjs";
import { brokeOff, isLook, nameOf, newsIn, stoppedFor } from "@/lib/work-result.mjs";
import { youKnow } from "@/lib/you/known-words.mjs";
import { readUser } from "@/lib/you/server";

export const metadata: Metadata = { title: { absolute: "Today | Callback" } };
export const dynamic = "force-dynamic";

const WAITING_AT_FIRST = 3;
/** More pieces of work that stopped than this are one line, as in the menu. */
const STOPPED_AT_MOST = 2;
/** Further back, what I did last is on Activity only. */
const DONE_WITHIN = 7 * 86_400_000;
const HEADINGS = { new: "New and worth your time", best: "Best jobs you have not started", ready: "Ready for you to send", near: "Close, but under 4.0", rest: "Jobs you have not started" };

/** Steps that are about no company, so no letter stands for one. */
const ABOUT_NO_COMPANY: Record<string, LucideIcon> = { friend: UserRound, "follow-ups": FileText };

/** With no job to show, whoever has met me is never asked to start again. */
const NONE_YET = { title: "I have not found a job for you yet.", why: "Add a place or a kind of work, and I have more jobs to look at.", button: "See what I look for", href: "/you#want" };

const LOOKING = { title: "I am looking for your first jobs.", why: "Each one shows up here when I have read it. You do not have to wait.", button: "See what I am doing", href: "/activity" };

/** What is written for the next application, to lay on the page as paper. */
async function papersFor(href: string) {
  const n = href.match(/^\/applications\/(\d+)(?:$|[/#?])/)?.[1];
  const kit = n ? (await kits()).loadKit(n, callbackRoot()) : null;
  return kit?.cv ? { cv: `/api/applications/${n}/file?picture&at=${encodeURIComponent(kit.at)}`, letter: kit.letter ?? null } : null;
}

/** The last day I finished something for them, in a sentence. */
async function lastDone() {
  const { finishedByDay } = await agent<{ finishedByDay(root: string, only: { since: string }): Parameters<typeof daysDone>[0] }>("finished");
  const [last] = daysDone(finishedByDay(callbackRoot(), { since: dayOf(Date.now() - DONE_WITHIN) }));
  return last ? `${dayName(last.day, Date.now())}: ${last.did}` : null;
}

export default async function TodayPage({ searchParams }: { searchParams: Promise<{ all?: string }> }) {
  // Someone new starts with the first meeting. There is nothing to show them here before it.
  if (readUser() === null) redirect("/start");
  const [{ next: first, waiting: others, list, list_is: kind, ready, open, fresh, closest, sent, questions, away, aside, stuck, unread, signed, pause, permit, exercise, newer, copy, naukri }, { listWork, cannotSave }, { all: everything }, claude, done] = await Promise.all([readToday(), work(), searchParams, claudeNow(), lastDone()]);
  const none = first.href === "/start";
  const works = listWork(callbackRoot());
  // What stopped without them is said whatever else waits. The note on top, or the one thing on top, has said some of it already.
  const failed = brokeOff(works).filter(({ kind }) => !(none && kind === "first") && !(stuck && /^(morning|find|read)$/.test(kind)));
  const top = stoppedFor(first, failed);
  const step = top ? { ...first, title: `I could not get ${first.company} ready.`, why: top.error ?? first.why, button: "See the application" } : first;
  const waiting = others.filter((other) => !stoppedFor(other, failed));
  const broke = failed.filter((item) => item !== top);
  const next = step.kind === "find" && none ? (works.some(isLook) ? LOOKING : NONE_YET) : step;
  const papers = step.kind === "ready" ? await papersFor(next.href) : null;
  // The Jobs page opens on the good ones, or on the closest when there is none.
  const all = kind === "ready" ? { href: "/applications", words: ready > list.length ? `See all ${ready}` : null } : kind === "new" && fresh > list.length && fresh < open ? { href: "/jobs?place=new", words: `See all ${fresh} new jobs` } : kind === "near" ? { href: "/jobs?view=weak", words: "See the rest" } : { href: "/jobs", words: open > list.length ? `See all ${open} ${open === 1 ? "job" : "jobs"}` : !open && closest ? "See the closest" : null };
  // Other people wait for an answer, and what I finished for them does not. It is read here and not in the browser, so nothing moves once the page is there.
  const rows: Waiting[] = [
    ...waiting.map((item) => ({ key: item.kind + item.href, title: item.company, href: item.href, button: item.button, ...(ABOUT_NO_COMPANY[item.kind] ? { icon: ABOUT_NO_COMPANY[item.kind] } : { tile: item.company }), about: item.about, closing: item.closing })),
    ...(signed || pause ? [] : newsIn(works)).map(({ key, say, href, label }) => ({ key, title: say, href, button: label })),
  ];
  const stopped: Waiting[] = broke.length > STOPPED_AT_MOST ? [{ key: "stopped", title: `${broke.length} things stopped`, href: "/activity", button: "See why", stopped: true }]
    : broke.map((item) => ({ key: item.id, title: nameOf(item), about: "This stopped.", href: "/activity", button: "See why", stopped: true }));
  // Two jobs at one company stand together, under its name.
  const companies = [...Map.groupBy(rows, ({ tile, key }) => tile ?? key).values()];
  const shown = [...(everything === undefined ? companies.slice(0, WAITING_AT_FIRST) : companies).flatMap((those) => those.map((row, at) => ({ ...row, again: at > 0 }))), ...stopped];
  return (
    <div className="page-edge page-top pb-24">
      <KeepPlace />
      <div className="max-w-page space-y-10">
        {away && (
          <section aria-label="While you were away" className="max-w-reading">
            <h2 className="text-lg font-semibold">{away.title}</h2>
            {away.lines.map((line) => <p key={line} className="mt-1 text-pretty text-quiet">{line}</p>)}
          </section>
        )}
        <div className="space-y-4">
          <Stuck note={stuck} claude={claude} full={cannotSave(callbackRoot())} />
          <section aria-label="Next" className={cn("panel relative overflow-hidden bg-canvas lg:flex lg:items-center", papers && "lg:min-h-panel")}>
            <div className="relative z-10 min-w-0 max-w-reading flex-1">
              <h1 className="text-balance break-words text-3xl font-semibold max-md:text-2xl">{next.title}</h1>
              <p className="mt-3 max-w-sentence text-pretty text-lg text-quiet">{next.why}</p>
              {next.button && <Link href={next.href} className={buttonVariants({ className: "mt-6" })}>{next.button}</Link>}
            </div>
            {papers && <Papers cv={papers.cv} letter={papers.letter} />}
          </section>
        </div>
        {permit && (
          <section aria-label="Your work permit" className="max-w-reading">
            <h2 className="font-medium">{permit.title}</h2>
            {permit.pace && <p className="mt-1 text-pretty">{permit.pace.aim}</p>}
            <p className="mt-2 text-pretty text-sm text-quiet">{permit.pace?.why} {permit.why} <Link href="/you#visa" className="link whitespace-nowrap">Change the day</Link></p>
          </section>
        )}
        {(shown.length > 0 || sent) && (
          <section aria-label="Waiting for you">
            {shown.length > 0 && <>
              <div className="flex flex-wrap items-baseline justify-between gap-x-6">
                <h2 className="text-lg font-semibold">{kind === "ready" ? "Also waiting for you" : "Waiting for you"}</h2>
                {companies.length > WAITING_AT_FIRST && <Link href={everything === undefined ? "/?all" : "/"} scroll={false} className="link-alone -my-2 shrink-0 text-sm">{everything === undefined ? `See all ${rows.length + stopped.length}` : "See fewer"}</Link>}
              </div>
              <ul className="-mx-3 mt-1">{shown.map((row) => <WaitingRow key={row.key} row={row} />)}</ul>
            </>}
            {sent && <p className={cn("text-sm", shown.length > 0 && "mt-3")}><Link href="/applications?wrote" className="link-alone">Paste what a company wrote</Link></p>}
          </section>
        )}
        {unread.map(({ title, lines, button }) => (
          <Note key={title} title={title} action={button && <Link href="/settings#copy" className={buttonVariants({ size: "sm", variant: "secondary" })}>{button}</Link>}>{lines.map((line, i) => <p key={i} className="mt-1 break-words">{line}</p>)}</Note>
        ))}
        {aside && <Done title={aside.title} path="/api/applications/no-answer" body={{ numbers: aside.numbers }}>{aside.why}</Done>}
        <Questions questions={questions} />
        {exercise && !none && <Exercise exercise={exercise} />}
        {signed ? <Looking {...signed} said={signed.keeps && step.kind === "signed"} /> : pause ? step.kind !== "quiet" && <p className="text-pretty text-sm text-quiet">You are taking a break until {longDay(pause.until)}, so I look for no jobs and ask you nothing. <Link href="/settings#morning" className="link">Change it</Link></p> : !none && kind !== "top" && <section aria-labelledby="best-jobs">
          <div className="flex items-baseline justify-between gap-6">
            <h2 id="best-jobs" className="text-lg font-semibold">{HEADINGS[kind]}</h2>
            {all.words && <Link href={all.href} className="link-alone -my-2 shrink-0 text-sm">{all.words}</Link>}
          </div>
          {kind === "near" && <p className="mt-1 max-w-reading text-pretty text-sm text-quiet">{list.length === 1 ? "This one scores" : "These score"} a little under 4.0, so I would not push you to {list.length === 1 ? "it" : "them"}. If the reason I give is fine for you, have a look.</p>}
          {list.length ? (
            <ul className="-mx-3 mt-1">
              {list.map(({ job, href, todo }) => (
                <li key={href}>
                  <Link href={href} className="row flex items-start gap-3">
                    <Tile name={job.company} />
                    <span className="min-w-0 flex-1">
                      <span className="flex justify-between gap-x-6">
                        <span className="min-w-0 text-sm font-medium">{job.title}</span>
                        <Fit score={job.score} className="shrink-0 text-sm" />
                      </span>
                      <span className="flex justify-between gap-x-6 text-xs text-quiet">
                        <span className="min-w-0 truncate">{job.company}, {job.place}</span>
                        {job.closing ? <span className="shrink-0 font-medium text-careful">{job.closing}</span> : job.trust.verdict === "check" ? <Trust verdict="check" className="shrink-0" /> : <span className="shrink-0">{job.words}</span>}
                      </span>
                      {job.read && kind !== "near" && <Reason name="Why it fits" why={job.read.top_reason} />}
                      {job.read && <Reason name="Why it may not fit" why={job.read.top_worry} />}
                      {offersVisa(job) && <span className="mt-1 block text-sm">{offersVisa(job)}</span>}
                      {job.known.length > 0 && <span className="mt-1 block text-sm">{youKnow(job.known)}</span>}
                      {todo && <span className="mt-1 block text-sm font-medium">{todo}</span>}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : kind === "rest" ? <p className="mt-3 text-quiet">They wait on Jobs until you want one.</p>
            : <p className="mt-3 text-quiet">I have no strong match right now.{closest > 0 && " Some jobs come close, and each one says why it may not fit."}</p>}
        </section>}
        {!none && <p className="text-sm text-quiet">{done} <Link href="/activity" className="link">{done ? "See every day" : "See what I have done"}</Link></p>}
        {copy && <Note title={copy.title} action={<Link href="/settings#copy" className={buttonVariants({ size: "sm", variant: "secondary" })}>Keep a copy</Link>}>{copy.why}</Note>}
        {newer && <p className="text-sm text-quiet">Version {newer} of Callback is out. <Link href="/settings#update" className="link">See how to get it</Link></p>}
        {naukri && <p className="max-w-reading text-pretty text-sm text-quiet">{naukri.says} <a href={naukri.open} target="_blank" rel="noreferrer" className="link">Open my profile</a>, or read <a href={naukri.source} target="_blank" rel="noreferrer" className="link">their page on this</a>.</p>}
      </div>
    </div>
  );
}

const Reason = ({ name, why }: { name: string; why: string }) => why && <span className="mt-1 block max-w-reading text-pretty text-sm text-quiet"><span className="text-ink">{name}:</span> {why}</span>;

type Waiting = { key: string; title: string; href: string; button: string | null; /** The company it is about. Without one, and without an icon of its own, it is something I finished. */ tile?: string; icon?: LucideIcon; about?: string; closing?: string | null; /** The row above it is about the same company. */ again?: boolean; /** I could not finish it. */ stopped?: boolean };

/** What waits, the facts under it in grey, and what to do about it at the right. On a phone that comes under it. */
const WaitingRow = ({ row: { title, href, button, tile, icon: Icon, about, closing, again, stopped } }: { row: Waiting }) => (
  <li>
    <Link href={href} className="row flex flex-wrap items-center gap-x-3 gap-y-1">
      {again ? <span className="w-10" /> : tile ? <Tile name={tile} /> : <span className="grid size-10 shrink-0 place-items-center">{Icon ? <Icon aria-hidden className="size-5 text-quiet" /> : stopped ? <AlertTriangle aria-hidden className="size-5 text-problem" /> : <Check aria-hidden className="size-5 text-good" />}</span>}
      <span className="min-w-0 flex-1 text-xs text-quiet">
        <span className={again ? "sr-only" : cn("block text-sm font-medium text-ink", tile ? "truncate" : "text-pretty")}>{title}{again && ", "}</span>
        {(about || closing) && <span className={cn("block", again ? "text-pretty" : "line-clamp-2")}>{closing && <span className="font-medium text-careful">{closing}. </span>}{about}</span>}
      </span>
      <span className="text-sm font-medium text-ink max-sm:w-full max-sm:pl-[3.25rem]">{button}</span>
    </Link>
  </li>
);
