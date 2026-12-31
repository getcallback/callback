"use client";

import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import Link from "next/link";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Button, buttonVariants } from "@/components/ui/button";
import { Note } from "@/components/ui/note";
import { Source } from "@/components/ui/source";
import { askAgent, useWorkItem } from "@/components/job-list/use-work";
import { read } from "@/lib/ahead";
import { answeredWords, dayWords, dueRound, isUntold, midSentence, readyWords, restWords, startsIn, talkNow } from "@/lib/interviews/words.mjs";
import { noMarkdownImages } from "@/lib/markdown-options.mjs";
import { statusName } from "@/lib/statuses.mjs";
import { useCommand } from "@/lib/use-command";
import { useOpener } from "@/lib/use-opener";
import { useRouter } from "@/lib/use-router";
import type { JobRow, Meeting, OtherDate, PastRow, PayWords, Planned, RoundId, RoundSet, Start, Target, Tracks } from "@/lib/interviews/types";
import { callWords, today } from "@/components/applications/band";
import { unnamed, whoComes } from "@/lib/applications.mjs";
import { Pace } from "./pace";
import { Pane, PaneLoading, Part } from "./pane";
import { PlanForm, PlanPart, type Wish } from "./plan-part";
import { Likely, ReadBefore } from "./read-before";
import { HowItWent } from "./real-form";
import { STOP } from "./round-pane";
import { RoundsPart } from "./rounds-part";
import { DID_NOT_WORK, send } from "./use-session";

type Found = { target: Target; plan: Planned | null; rounds: RoundSet; meeting: Meeting | null; pay: PayWords | null; asks: string[]; others: OtherDate[] };
const LOOK_MS = 15_000;

/** The time, for a page that is open while the talk comes nearer. */
function useNow() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), LOOK_MS);
    return () => clearInterval(timer);
  }, []);
  return now;
}

/** One application's interviews. While one is ahead it is the page for that day: with whom, when, the link, and what to read. After it, the one question is how it went. */
export function JobPane({ n, round, jobs, past, tracks, problem, onStart, onDebrief }: { n: string; /** The one a link asks for, such as the one they are invited to. */ round: string | null; jobs: JobRow[]; past: PastRow[]; tracks: Tracks; problem: string | null; onStart: Start; onDebrief: () => void }) {
  const router = useRouter();
  const row = jobs.find((job) => job.n === n);
  const date = row?.date ?? null;
  const now = useNow();
  const [found, setFound] = useState<Found | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [tries, setTries] = useState(0);
  const [starting, setStarting] = useState(false);
  const [planning, setPlanning] = useState(false);
  const planButton = useOpener(planning);
  const planHeading = useOpener<HTMLHeadingElement>(planning);
  const study = useWorkItem("evaluate", found?.target.job_id ?? "");
  const join = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    let live = true;
    setFailed(null);
    read<Found>(`/api/interviews?job=${n}`).then((data) => { if (live) setFound(data); }, (err: Error) => { if (live) setFailed(err.message || DID_NOT_WORK); });
    return () => { live = false; };
  }, [n, tries, study?.status, date]);

  const { target, rounds, meeting } = found ?? {};
  const people = meeting ? whoComes(meeting) : [];
  const every = rounds ? [...rounds.likely, ...rounds.others] : [];
  const talk = target ? talkNow({ day: target.day, starts: meeting?.starts, minutes: meeting?.minutes, met: row?.met }, now) : null;
  const ahead = talk === "ahead" || talk === "today";
  // What they asked is worth the most while it is fresh, so nothing else is named to do.
  const asking = Boolean(talk === "over" && row && isUntold(row, past));
  const link = talk === "today" || talk === "during" ? meeting?.link ?? null : null;
  // Once the day is over, so is its plan.
  const plan = found?.plan && found.plan.date >= today() && talk !== "over" ? found.plan : null;
  // One round to start with: the one a link asks for, the one they stopped in, what their plan has for today, or the likely one.
  const named = every.find((one) => one.id === round)?.id;
  const planned = !rounds || rounds.carry_on ? null : dueRound(plan?.plan, past, today(), target);
  const due = named ?? planned;
  const next = every.find((round) => round.id === (due ?? rounds!.start.id));
  // An hour of practice helps the evening before, and a second one does not.
  const done = past.find((entry) => entry.kind === "practice" && entry.ended === today());
  const practised = Boolean(done);
  const rest = ahead ? restWords(target!.day, practised) : null;
  const ready = ahead ? readyWords(target!.booked, target!.day) : null;
  const calm = Boolean(rest) && (practised || talk === "today");
  // Enough for today, so nothing else is named to do.
  const enough = calm && talk !== "today";
  const carryOn = due ? past.find((entry) => entry.kind === "practice" && !entry.ended && entry.round === due)?.id : rounds?.carry_on;
  const answers = past.find((entry) => entry.id === carryOn)?.answers ?? 0;
  const start = (id: RoundId) => onStart(id, n);
  const practise = async () => { setStarting(true); await start(next!.id); setStarting(false); };
  // The one green button: the way in on the day, and before that the round to practise.
  const main = link ? "join" : !found || asking || calm || talk === "during" ? null : carryOn ? "go-on" : "practise";
  const keys = useCommand(main && {
    id: main, main: true, title: { join: "Join the interview", "go-on": "Continue", practise: "Practise" }[main],
    run: () => (main === "join" ? join.current?.click() : main === "go-on" ? router.push(`/interviews/${carryOn}`) : practise()),
  });

  if (failed) return <div className="page-edge page-top"><Note kind="problem" title={failed} action={<Button size="sm" variant="secondary" onClick={() => setTries((count) => count + 1)}>Try again</Button>} /></div>;
  if (!found || !target || !rounds || !next) return <PaneLoading />;
  const makePlan = async (wish: Wish) => {
    const { data, error } = await send<{ plan: Planned }>("/api/interviews", { do: "plan", n, ...wish });
    if (data) {
      flushSync(() => setFound({ ...found, plan: data.plan }));
      planHeading.current?.focus();
      router.refresh(); // the list names the day too
    }
    return error;
  };
  const reports = target.research?.interviews ?? [];
  const studying = study?.status === "queued" || study?.status === "running";
  const day = date ? callWords(date, row!.time) : asking ? dayWords(row!.met!) : null;
  const soon = talk === "today" ? startsIn(meeting?.starts, now) : null;
  /** The evening before and on the day, the days that led there are read no more. */
  const near = Boolean(rest) || talk === "during";
  const planPart = planning
    ? <PlanForm n={n} before={plan} day={date} rounds={every} next={next.id} onCancel={() => setPlanning(false)} onPlan={async (wish) => { const error = await makePlan(wish); if (!error) setPlanning(false); return error; }} />
    : plan && <PlanPart key={plan.at} heading={planHeading} initial={plan} past={past} others={found.others} enough={enough} fold={near} onStart={start} onPlan={makePlan} onMade={(made) => setFound({ ...found, plan: made })} onChange={() => setPlanning(true)} />;
  const inMain = planPart && (planning || !near);
  const title = unnamed(target.company === "?" ? target.title : target.company);
  const more = (
    <>
      {!inMain && planPart}
      <RoundsPart
        target={target} rounds={rounds} tracks={tracks} past={past} fold={Boolean(day)} onStart={start}
        onChanged={async () => { const { data, error } = await send<Found>(`/api/interviews?job=${n}`, undefined, "GET"); if (data) setFound(data); else setFailed(error); }}
      />
      {!ahead && talk !== "during" && target.questions.length + target.gaps.length > 0 && <Part title="What they may ask you about" fold={Boolean(day)}><Likely questions={target.questions} gaps={target.gaps} why /></Part>}
      {reports.length > 0 && <Part title="What candidates and the company say" fold={Boolean(day)}><ul role="list" className="rows">{reports.map((r) => <li key={r.fact}><p className="letters">{r.fact} <Source href={r.source} /></p></li>)}</ul></Part>}
      {target.notes && <Part title="Notes from my study" fold={Boolean(day)}><div className="prose"><ReactMarkdown remarkPlugins={[remarkGfm]} {...noMarkdownImages}>{target.notes}</ReactMarkdown></div></Part>}
    </>
  );
  return (
    <Pane
      title={day ? `${title}, ${midSentence(day)}` : title} tile={target.company}
      under={(date || asking) && meeting && <span className="text-ink">{[people.length > 0 && `With ${new Intl.ListFormat("en-GB").format(people.map(({ name, does }) => (does ? `${name} (${does})` : name)))}.`, meeting.round_name?.includes(", then ") ? `${meeting.round_name}.${meeting.minutes ? ` ${meeting.minutes} minutes in all.` : ""}` : [meeting.round_name, meeting.minutes && `${meeting.minutes} minutes`].filter(Boolean).join(", ").replace(/$/, (end, at) => (at ? "." : end)), date && meeting.there && `That is ${meeting.there}.`, soon].filter(Boolean).join(" ")}</span>}
      facts={<>
        {target.company !== "?" && <span>{target.title}</span>}
        {!date && /^(interview|assessment)$/i.test(target.status) && <span>{statusName(target.status)}</span>}
        <Link href={`/applications/${n}`} className="link-alone">Open the application</Link>
        {date && !link && talk !== "over" && meeting?.link && <a href={meeting.link} target="_blank" rel="noreferrer" className="link-alone wrap-anywhere">{meeting.link.replace(/^https?:\/\//, "")}</a>}
      </>}
      actions={!asking && <>
        {link && <a ref={join} href={link} target="_blank" rel="noreferrer" aria-keyshortcuts={keys} className={buttonVariants({ variant: "primary" })}>Join the interview</a>}
        {talk !== "during" && <>
          {carryOn && <Link href={`/interviews/${carryOn}`} aria-keyshortcuts={main === "go-on" ? keys : undefined} className={buttonVariants({ variant: main === "go-on" ? "primary" : "secondary" })}>Continue</Link>}
          <Button variant={main === "practise" ? "primary" : carryOn ? "ghost" : "secondary"} disabled={starting} aria-keyshortcuts={main === "practise" ? keys : undefined} onClick={practise}>{starting ? "Starting" : carryOn ? "Practise again" : "Practise"}</Button>
        </>}
        {row?.booked && !date && !plan && !planning && <Button ref={planButton} variant="secondary" onClick={() => setPlanning(true)}>Plan my practice</Button>}
        {(date || row?.met || !/^(evaluated|applied)$/i.test(target.status)) && <Button variant={talk === "during" || talk === "today" ? "secondary" : "ghost"} onClick={onDebrief}>Tell me how it went</Button>}
      </>}
      aside={day ? <div>{more}</div> : null}
    >
      {problem && <Note kind="problem" title={problem} />}
      {asking && <HowItWent key={n} rounds={every} jobs={jobs} job={n} titled />}
      {(talk === "today" || talk === "during") && meeting && !link && <Note title={target.app ? `It is on ${target.app}. I have no link to it.` : "I have no link to it."}>{target.app ? "Look for the link in their messages or in your calendar." : "If you meet online, look in their last message."}</Note>}
      {target.they_wrote && target.they_wrote.length > 0 && !asking && (
        <section>
          <h3 className="text-lg font-semibold">What they wrote about it</h3>
          <blockquote className="mt-3 space-y-1 border-l-2 border-line pl-4 text-lg leading-relaxed">{target.they_wrote.map((line) => <p key={line} className="break-words">&ldquo;{line}&rdquo;</p>)}</blockquote>
        </section>
      )}
      {asking || talk === "during" ? null : calm ? <div className="space-y-2"><p className="text-lg leading-relaxed"><strong>{rest}</strong>{done && <> <Link href={`/interviews/${done.id}`} className="link">Open the exercise</Link></>}</p>{ready && <p>{ready}</p>}</div> : <div className="space-y-2">
        <p className="text-lg leading-relaxed"><strong>Next: {next.name}.</strong> {next.id === planned ? "Your plan has it for today." : next.id === rounds.start.id ? rounds.start.why : ""} {rest}</p>
        {answers > 0 ? <p>{answeredWords(answers, next.questions)} {STOP}</p>
          : <p>It takes about {next.minutes} minutes: {next.code ? "you write code and say what you are thinking" : `about ${next.questions} questions, one at a time, spoken or typed`}. {STOP}</p>}
        {Boolean(next.panel?.length) && !people.some(({ does }) => does) && <p>Who will be there, as they wrote it: {new Intl.ListFormat("en-GB").format(next.panel!)}. I ask what people with these jobs ask.</p>}
        {ready && <p>{ready}</p>}
        {!carryOn && <Pace />}
      </div>}
      {inMain && planPart}
      {!target.questions.length && (
        <Note
          title={studying ? `${study?.step ?? "Starting"}.` : unnamed(`I have not looked into how ${target.company} interviews yet.`)}
          action={!studying && target.job_id ? <Button size="sm" variant="secondary" onClick={async () => setFailed(await askAgent("evaluate", target.job_id!, `${target.company}: study the job`))}>Study the job</Button> : undefined}
        >
          {studying ? "It continues if you leave." : target.job_id ? "I can search for their real rounds and questions. You can also practise now: I will use the post and your CV." : "I have no job post for this one. You can practise now: I will use your CV and the job title."}
        </Note>
      )}
      {(ahead || talk === "during") && <ReadBefore plan={plan?.plan ?? null} target={target} pay={found.pay} asks={found.asks} />}
      {!day && more}
    </Pane>
  );
}
