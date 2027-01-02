import type { Metadata } from "next";
import Link from "next/link";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { dayName, dayOf, daysDone } from "@/components/activity/run-days.mjs";
import { Done } from "@/components/applications/done";
import { Papers } from "@/components/applications/papers";
import { offersVisa } from "@/components/job-list/job-row";
import { type Came, UpdateButton } from "@/components/settings/update";
import { byDay, waitsWords } from "@/components/today/by-day.mjs";
import { Exercise } from "@/components/today/exercise";
import { Looking } from "@/components/today/looking";
import { Part } from "@/components/today/part";
import { Questions } from "@/components/today/questions";
import { MainLink, type Row, Rows } from "@/components/today/rows";
import { Stuck } from "@/components/today/stuck";
import { Fit, Trust } from "@/components/ui/fit";
import { buttonVariants } from "@/components/ui/button";
import { KeepPlace } from "@/components/ui/keep-place";
import { Note } from "@/components/ui/note";
import { Tile } from "@/components/ui/tile";
import { claudeNow } from "@/lib/agent/claude-account";
import { agent, kits, readToday, type ReasonsModule, work } from "@/lib/agent/server";
import { callbackRoot } from "@/lib/callback";
import { cn } from "@/lib/cn";
import { longDay } from "@/lib/interviews/words.mjs";
import { brokeOff, isLook, isMaking, nameOf, newsIn, stoppedFor } from "@/lib/work-result.mjs";
import { workedThere, youKnow } from "@/lib/you/known-words.mjs";
import { readUser } from "@/lib/you/server";

export const metadata: Metadata = { title: { absolute: "Today | Callback" } };
export const dynamic = "force-dynamic";

/** More pieces of work that stopped than this are one line, as in the menu. */
const STOPPED_AT_MOST = 2;
/** Of what can wait, this many rows. The rest is on Applications. */
const LATER_AT_MOST = 6;
/** Further back, what I did last is on Activity only. */
const DONE_WITHIN = 7 * 86_400_000;
const HEADINGS = { new: "New and worth your time", best: "Best jobs you have not started", ready: "Ready for you to send", near: "Close, but under 4.0" };

/** Steps that are about no company, so no letter stands for one. */
const ABOUT_NO_COMPANY: Record<string, Row["sign"]> = { friend: "person", "follow-ups": "messages" };

/** With no job to show, whoever has met me is never asked to start again. */
const NONE_YET = { title: "I have not found a job for you yet.", why: "Add a place or a kind of work.", button: "Change what I look for", href: "/you#want" };

const LOOKING = { title: "I am looking for your first jobs.", why: "They show up here as I read them.", button: "See how far I am", href: "/activity" };

/** On these days there is nothing to come to the end of. */
const NOTHING_TO_DO = /^(quiet|first|find)$/;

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

export default async function TodayPage() {
  // Someone new starts with the first meeting. There is nothing to show them here before it.
  if (readUser() === null) redirect("/start");
  const [{ reasonsOf }, { next: first, waiting: others, list, list_is: kind, ready, open, fresh, closest, sent, questions, away, aside, stuck, written, unread, signed, pause, permit, exercise, newer, copy, naukri, pace }, { listWork, cannotSave }, claude, done, [came, button]] = await Promise.all([agent<ReasonsModule>("why-here"), readToday(), work(), claudeNow(), lastDone(), agent<{ whatCame(): Came | null; canUpdate(host: string | null): boolean }>("update").then(async ({ whatCame, canUpdate }) => [whatCame(), canUpdate((await headers()).get("host"))] as const)]);
  const now = new Date();
  const today = dayOf(now);
  const none = first.href === "/start";
  const works = listWork(callbackRoot());
  // What stopped without them is said whatever else waits. The note on top, or the one thing on top, has said some of it already.
  const failed = brokeOff(works).filter(({ kind }) => !(none && /^(first|look)$/.test(kind)) && !(stuck && /^(morning|find|read)$/.test(kind)));
  const top = stoppedFor(first, failed);
  const step = top ? { ...first, title: `I could not get ${first.company} ready.`, why: top.error ?? first.why, button: "See the application" } : first;
  const waiting = others.filter((other) => !stoppedFor(other, failed));
  const broke = failed.filter((item) => item !== top);
  const next = step.kind === "find" && none ? (works.some(isLook) ? LOOKING : NONE_YET) : step;
  /** The note above says already that Claude is away, and when I go on. */
  const said = Boolean(stuck && /used up|paused my own/.test(stuck.title) && next.why.startsWith(stuck.title));
  const papers = step.kind === "ready" ? await papersFor(next.href) : null;
  /** The company it is about, whose logo stands beside the words when there is no paper to show. */
  const about = next === step && !ABOUT_NO_COMPANY[step.kind] && step.company !== "?" && step.company;
  // Other people wait for an answer, and what I finished for them does not. It is read here and not in the browser, so nothing moves once the page is there.
  const { days, later } = byDay<Row & { kind: string }>([
    ...waiting.map((item) => ({ key: item.kind + item.href, kind: item.kind, title: item.company, href: item.href, button: item.button, ...(ABOUT_NO_COMPANY[item.kind] ? { sign: ABOUT_NO_COMPANY[item.kind] } : { tile: item.company }), about: item.about, day: item.day,
      closing: item.closing && item.day ? "Last day to apply" : item.closing })),
    ...(signed || pause ? [] : newsIn(works)).map(({ key, say, why, href, label }) => ({ key, kind: "news", title: say, about: why, href, button: label, sign: "done" as const, day: "now" })),
    ...(broke.length > STOPPED_AT_MOST ? [{ key: "stopped", kind: "stopped", title: `${broke.length} things stopped`, href: "/activity", button: "See why", sign: "stopped" as const, day: "now" }]
      : broke.map((item) => ({ key: item.id, kind: "stopped", title: nameOf(item), about: "This stopped", href: "/activity", button: "See why", sign: "stopped" as const, day: "now" }))),
  ], today, step.day === today || step.day === "now");
  const jobs = signed || pause || none || kind === "top" || kind === "rest" ? [] : list;
  const isReady = ({ kind }: { kind: string }) => kind === "ready";
  const isMessage = ({ kind }: { kind: string }) => /^(follow-up|chase|person)$/.test(kind);
  const send = ready - [step, ...days.flatMap(({ rows, more }) => [...rows, ...more])].filter(isReady).length;
  const can = waitsWords({ send, read: kind === "ready" ? 0 : jobs.length, write: later.filter(isMessage).length, others: later.filter((row) => !isReady(row)).map(({ title }) => title) });
  // The Jobs page opens on the good ones, or on the closest when there is none.
  const all = kind === "ready" ? { href: "/applications", words: ready > list.length ? `See all ${ready}` : null } : kind === "new" && fresh > list.length && fresh < open ? { href: "/jobs?place=new", words: `See all ${fresh} new jobs` } : kind === "near" ? { href: "/jobs", words: "See the rest" } : { href: "/jobs", words: open > list.length ? `See all ${open} ${open === 1 ? "job" : "jobs"}` : null };
  return (
    <div className="page-edge page-top pb-24">
      <KeepPlace />
      <div className="mx-auto max-w-page">
        <div className="mb-3 flex min-h-8 flex-wrap items-center justify-between gap-x-6 gap-y-2">
          <p className="text-sm text-quiet">{now.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" })}</p>
          {sent && <Link href="/applications?wrote" className={buttonVariants({ size: "sm", variant: "secondary" })}>Paste what a company wrote</Link>}
        </div>
        {away && (
          <section aria-label="While you were away" className="mb-10 max-w-reading">
            <h2 className="text-lg font-semibold">{away.title}</h2>
            {away.lines.map((line) => <p key={line} className="mt-1 text-pretty text-quiet">{line}</p>)}
          </section>
        )}
        <div className="space-y-4">
          <Stuck note={stuck} written={written} claude={claude} full={cannotSave(callbackRoot())} said={Boolean(stuck && step.why.startsWith(stuck.title))} />
          <section aria-label="Next" className={cn("panel relative overflow-hidden @two/page:flex @two/page:items-center", papers && "@two/page:min-h-panel")}>
            <div className="relative z-10 min-w-0 max-w-reading flex-1">
              <h1 className="text-balance break-words text-3xl font-semibold @max-reading:text-2xl">{next.title.replace(/(\d) ([ap]m)\b/g, "$1\u00a0$2")}</h1>
              {!said && next.why && <p className="mt-3 text-pretty text-lg text-quiet">{next.why}</p>}
              {next.button && <MainLink href={next.href}>{next.button}</MainLink>}
            </div>
            {papers ? <Papers cv={papers.cv} letter={papers.letter} /> : about && <Tile name={about} className="ml-auto hidden size-24 rounded-3xl text-3xl @two/page:grid" />}
          </section>
        </div>
        <div className="mt-4 space-y-4">
          {days.length > 0 && (
            <div className="lines">
              {days.map(({ day, name, date, rows, more }) => (
                <Part key={day} name={name} date={date}>
                  <Rows rows={rows} />
                  {more.length > 0 && <details suppressHydrationWarning><summary className="text-sm">{more.length} more</summary><Rows rows={more} /></details>}
                </Part>
              ))}
            </div>
          )}
          {(unread.length > 0 || aside) && (
            <div className="space-y-4">
              {unread.map(({ title, lines, button }) => (
                <Note key={title} title={title} action={button && <Link href="/settings#copy" className={buttonVariants({ size: "sm", variant: "secondary" })}>{button}</Link>}>{lines.map((line, i) => <p key={i} className="mt-1 break-words">{line}</p>)}</Note>
              ))}
              {aside && <Done title={aside.title} path="/api/applications/no-answer" body={{ numbers: aside.numbers }}>{aside.why}</Done>}
            </div>
          )}
          {permit && (
            <Part name="Your work permit" words alone>
              <p className="pt-1 font-medium">{permit.title}</p>
              {permit.pace && <p className="mt-1 text-pretty">{permit.pace.aim}</p>}
              <p className="mt-2 text-pretty text-sm text-quiet">{permit.pace?.why} {permit.why} <Link href="/you#visa" className="link whitespace-nowrap">Change the day</Link></p>
            </Part>
          )}
          <Questions questions={questions} onToday />
          {exercise && !none && <Exercise exercise={exercise} />}
          {can && (
            <details className="frame" open={Boolean(pace) || (permit?.pace?.behind && jobs.length > 0)} suppressHydrationWarning>
              <summary className="py-4 text-sm"><span className="grid gap-x-6 gap-y-1 @two/page:-ml-5 @two/page:grid-cols-names"><h2 className="font-semibold @two/page:pl-5"><span className="@two/page:whitespace-nowrap">When you have time</span></h2><span className="text-pretty text-quiet">{pace ?? can}</span></span></summary>
              <div className="space-y-6 pb-5">
                {later.length > 0 && (
                  <div>
                    <Rows rows={later.slice(0, LATER_AT_MOST)} />
                    {later.length > LATER_AT_MOST && <Link href="/applications" className="link-alone mt-1 text-sm">See all {later.length} on Applications</Link>}
                  </div>
                )}
                {jobs.length > 0 && kind !== "rest" && kind !== "top" && (
                  <section aria-labelledby="best-jobs">
                    <div className="flex items-baseline justify-between gap-6">
                      <h3 id="best-jobs" className="text-sm font-semibold">{HEADINGS[kind]}</h3>
                      {all.words && <Link href={all.href} className="link-alone -my-2 shrink-0 text-sm">{all.words}</Link>}
                    </div>
                    {kind === "near" && <p className="mt-1 text-pretty text-sm text-quiet">{list.length === 1 ? "This one scores" : "These score"} a little under 4.0.</p>}
                    <ul role="list" className="-mx-3 mt-1">
                      {jobs.map(({ job, href, todo }) => { const says = job.read && reasonsOf(job, { short: true }); return (
                        <li key={href}>
                          <Link href={href} className="row flex items-start gap-3">
                            <Tile name={job.company} />
                            <span className="min-w-0 flex-1">
                              <span className="flex flex-wrap justify-between gap-x-6">
                                <span className="min-w-0 flex-1 basis-40 text-sm font-medium">{job.title}</span>
                                <Fit score={job.score} className="shrink-0 text-sm" />
                              </span>
                              <span className="flex flex-wrap justify-between gap-x-6 text-xs text-quiet">
                                <span className="min-w-0 flex-1 basis-40">{job.company}, {job.place}</span>
                                {job.closing ? <span className="font-medium text-careful">{job.closing}</span> : job.trust.verdict === "check" ? <Trust verdict="check" /> : <span>{job.words}</span>}
                              </span>
                              {says?.why && <span className="mt-1 block max-w-reading text-pretty text-sm">{says.why}</span>}
                              {says?.fits && kind !== "near" && <Reason name="Why it fits" why={says.fits} />}
                              {says?.worry && <Reason name="Why it may not fit" why={says.worry} />}
                              {offersVisa(job) && <span className="mt-1 block text-sm">{offersVisa(job)}</span>}
                              {job.worked && <span className="mt-1 block text-sm">{workedThere(job.worked)}</span>}
                              {job.known.length > 0 && !job.known.some((name) => says?.why?.includes(name)) && <span className="mt-1 block text-sm">{youKnow(job.known)}</span>}
                              {todo && <span className={buttonVariants({ size: "sm", variant: "secondary", className: "mt-2" })}>{todo}</span>}
                            </span>
                          </Link>
                        </li>
                      ); })}
                    </ul>
                  </section>
                )}
              </div>
            </details>
          )}
        </div>
        <section aria-label="The end of today" className="mt-10 space-y-2 text-sm text-quiet">
          {!NOTHING_TO_DO.test(step.kind) && !works.some(isMaking) && <p className="text-lg font-semibold text-ink">Nothing else for today.</p>}
          {signed ? <Looking {...signed} said={signed.keeps && step.kind === "signed"} /> : pause ? step.kind !== "quiet" && <p>You are on a break until {longDay(pause.until)}. <Link href="/settings#morning" className="link">Change the day</Link></p>
            : !none && !jobs.length && kind !== "top" && (open > 0 || closest > 0 || next.href !== NONE_YET.href) && <p>{open ? <>{open === 1 ? "1 job is" : `${open} jobs are`} on <Link href="/jobs" className="link">Jobs</Link>, for later.</> : <>{next.href !== NONE_YET.href && "I have no strong match right now. "}{closest > 0 && <>Some come close. <Link href="/jobs" className="link">See the closest</Link></>}</>}</p>}
          {!none && <p>{done} <Link href="/activity" className="link whitespace-nowrap">See all activity</Link></p>}
          {copy && <Note title={copy.title} action={<Link href="/settings#copy" className={buttonVariants({ size: "sm", variant: "secondary" })}>Save a copy</Link>}>{copy.why}</Note>}
          {came?.ok && !came.back && <p>Callback is now version {came.to}. <a href={`https://github.com/getcallback/callback/releases/tag/v${came.to}`} target="_blank" rel="noreferrer" className="link">See what is new</a></p>}
          {newer && (button ? <Note title={`Version ${newer} of Callback is out.`} action={<UpdateButton small>Update now</UpdateButton>}>It takes a minute or two. I copy your files first.</Note> : <p>Version {newer} of Callback is out. <Link href="/settings#update" className="link">Update it</Link></p>)}
          {naukri && <p className="text-pretty">{naukri.says} <a href={naukri.open} target="_blank" rel="noreferrer" className="link">Open my profile</a>, or read <a href={naukri.source} target="_blank" rel="noreferrer" className="link">their page on this</a>.</p>}
        </section>
      </div>
    </div>
  );
}

const Reason = ({ name, why }: { name: string; why: string }) => <span className="mt-1 block max-w-reading text-pretty text-sm text-quiet"><span className="text-ink">{name}:</span> {why}</span>;
