"use client";

import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import Link from "next/link";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Button, buttonVariants } from "@/components/ui/button";
import { Field, Input, Select, Textarea } from "@/components/ui/field";
import { Note } from "@/components/ui/note";
import { Skeleton } from "@/components/ui/skeleton";
import { askAgent, useWorkItem } from "@/components/job-list/use-work";
import { dayWords, dueRound, midSentence } from "@/lib/interviews/words.mjs";
import { noMarkdownImages } from "@/lib/markdown-options.mjs";
import { statusName } from "@/lib/statuses.mjs";
import { useDraft } from "@/lib/use-draft";
import { useOpener } from "@/lib/use-opener";
import type { JobRow, PastRow, Plan, Planned, Round, RoundId, RoundSet, Start, Target, Tracks } from "@/lib/interviews/types";
import { callWords, today } from "@/components/applications/band";
import { Stopped, WithGaps } from "./feedback";
import { FoldRow, Pane, PaneLoading } from "./pane";
import { RoundsPart } from "./rounds-part";
import { send, useSession } from "./use-session";

type Found = { target: Target; plan: Planned | null; rounds: RoundSet };
type Wish = Pick<Planned, "date" | "round" | "hours" | "notes">;
const HOURS = 2;

/** One application's interviews: practise for it, plan the days before it, and what they are likely to ask. */
export function JobPane({ n, row, past, tracks, problem, onStart, onDebrief }: { n: string; row?: JobRow; past: PastRow[]; tracks: Tracks; problem: string | null; onStart: Start; onDebrief: () => void }) {
  const date = row?.date ?? null;
  const [found, setFound] = useState<Found | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [tries, setTries] = useState(0);
  const [stuck, setStuck] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [planning, setPlanning] = useState(false);
  const planButton = useOpener(planning);
  const planHeading = useOpener<HTMLHeadingElement>(planning);
  const study = useWorkItem("evaluate", found?.target.job_id ?? "");
  useEffect(() => {
    let live = true;
    setFailed(null);
    void send<Found>(`/api/interviews?job=${n}`, undefined, "GET").then(({ data, error }) => {
      if (!live) return;
      if (data) setFound(data);
      else setFailed(error);
    });
    return () => { live = false; };
  }, [n, tries, study?.status]);

  if (failed) return <div className="page-edge page-top"><Note kind="problem" title={failed} action={<Button size="sm" variant="secondary" onClick={() => setTries((count) => count + 1)}>Try again</Button>} /></div>;
  if (!found) return <PaneLoading />;
  const { target, rounds } = found;
  const every = [...rounds.likely, ...rounds.others];
  const start = (id: RoundId) => onStart(id, target.n);
  // Once the day is over, so is its plan.
  const plan = found.plan && found.plan.date >= today() ? found.plan : null;
  // One round to start with: the one they stopped in, or what their plan has for today, or the likely one.
  const due = rounds.carry_on ? null : dueRound(plan?.plan, past, today());
  const next = every.find((round) => round.id === (due ?? rounds.start.id))!;
  const carryOn = due ? past.find((entry) => entry.kind === "practice" && !entry.done && entry.round === due)?.id : rounds.carry_on;
  const makePlan = async (wish: Wish) => {
    const { data, error } = await send<{ plan: Planned }>("/api/interviews", { do: "plan", n, ...wish });
    if (data) {
      flushSync(() => setFound({ ...found, plan: data.plan }));
      planHeading.current?.focus();
    }
    return error;
  };
  // When I know the day, I plan it at once, and they change what I got wrong.
  const planIt = async () => { if (date) setStuck(await makePlan({ date, round: next.id, hours: HOURS, notes: "" })); else setPlanning(true); };
  const reports = target.research?.interviews ?? [];
  const studying = study?.status === "queued" || study?.status === "running";
  return (
    <Pane
      title={target.title} tile={target.company}
      facts={<><span>{target.company}</span><Link href={`/applications/${target.n}`} className="link-alone">Open the application</Link>{!date && /^(interview|assessment)$/i.test(target.status) && <span>{statusName(target.status)}</span>}{date && <span>Interview: {callWords(date, row!.time)}</span>}</>}
      actions={<>
        {carryOn && <Link href={`/interviews/${carryOn}`} className={buttonVariants({ variant: "primary" })}>Continue</Link>}
        <Button variant={carryOn ? "secondary" : "primary"} disabled={starting} onClick={async () => { setStarting(true); await start(next.id); setStarting(false); }}>{starting ? "Starting" : carryOn ? "Start a new one" : "Start practising"}</Button>
        {row?.booked && !plan && !planning && <Button ref={planButton} variant="secondary" onClick={planIt}>Plan my practice</Button>}
        {(date ? date <= today() : !/^(evaluated|applied)$/i.test(target.status)) && <Button variant="ghost" onClick={onDebrief}>Go over what they asked</Button>}
      </>}
    >
      {(problem ?? stuck) && <Note kind="problem" title={(problem ?? stuck)!} />}
      <p className="text-lg leading-relaxed"><strong>Next: {next.name}.</strong> {due ? "Your plan has it for today." : rounds.start.why} It takes about {next.minutes} minutes.</p>
      {planning
        ? <PlanForm n={target.n} before={plan} day={date} rounds={every} next={next.id} onCancel={() => setPlanning(false)} onPlan={async (wish) => { const error = await makePlan(wish); if (!error) setPlanning(false); return error; }} />
        : plan && <PlanReading key={plan.at} heading={planHeading} initial={plan} onStart={start} onPlan={makePlan} onMade={(made) => setFound({ ...found, plan: made })} onChange={() => setPlanning(true)} />}
      <RoundsPart
        target={target} rounds={rounds} tracks={tracks} past={past} onStart={start}
        onChanged={async () => { const { data, error } = await send<Found>(`/api/interviews?job=${n}`, undefined, "GET"); if (data) setFound(data); else setFailed(error); }}
      />
      {target.questions.length + target.gaps.length > 0 && (
        <section>
          <h3 className="text-lg font-semibold">What they may ask you about</h3>
          <ul className="divide-y divide-line">
            {target.questions.map((q) => (
              <li key={q.question}>
                <FoldRow title={q.question} className="space-y-2 text-sm">
                  <p><strong>Why they ask.</strong> {q.why}</p>
                  <p><strong>Answer with.</strong> {q.use}</p>
                </FoldRow>
              </li>
            ))}
            {target.gaps.map((g) => <li key={g.gap}><FoldRow title={g.gap} className="text-sm"><p>{g.answer}</p></FoldRow></li>)}
          </ul>
        </section>
      )}
      {reports.length > 0 && (
        <section>
          <h3 className="text-lg font-semibold">What candidates and the company say</h3>
          <ul className="rows">{reports.map((r) => <li key={r.fact}>{r.fact} <a href={r.source} target="_blank" rel="noreferrer" className="link">{new URL(r.source).hostname.replace(/^www\./, "")}</a></li>)}</ul>
        </section>
      )}
      {!target.questions.length && (
        <Note
          title={studying ? `${study?.step ?? "Starting"}.` : `I have not looked into how ${target.company} interviews yet.`}
          action={!studying && target.job_id ? <Button size="sm" variant="secondary" onClick={async () => setFailed(await askAgent("evaluate", target.job_id!, `${target.company}: study the job`))}>Study the job</Button> : undefined}
        >
          {studying ? "It continues if you leave." : "I can search for their real rounds and questions. You can also practise now: I will use the post and your CV."}
        </Note>
      )}
      {target.notes && <section><h3 className="text-lg font-semibold">Notes from my study</h3><div className="prose mt-3"><ReactMarkdown remarkPlugins={[remarkGfm]} {...noMarkdownImages}>{target.notes}</ReactMarkdown></div></section>}
    </Pane>
  );
}

function PlanForm({ n, before, day, rounds, next, onPlan, onCancel }: { n: string; before: Planned | null; day: string | null; rounds: Round[]; next: RoundId; onPlan: (wish: Wish) => Promise<string | null>; onCancel: () => void }) {
  const [date, setDate] = useState(day ?? "");
  const [round, setRound] = useState<RoundId>(before?.round ?? next);
  const [hours, setHours] = useState(String(before?.hours ?? HOURS));
  const [notes, setNotes] = useDraft(`plan-${n}`, undefined, before?.notes);
  const [problem, setProblem] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  const plan = async (event: React.FormEvent) => {
    event.preventDefault();
    setSending(true);
    const error = await onPlan({ date, round, hours: Number(hours), notes });
    if (!error) return setNotes(before?.notes ?? "");
    setSending(false);
    setProblem(error);
  };
  return (
    <form onSubmit={plan} onKeyDown={(event) => { if (event.key === "Escape") onCancel(); }} className="border-b border-line pb-10">
      <h3 ref={heading} tabIndex={-1} className="text-lg font-semibold focus-visible:outline-none!">Plan my practice</h3>
      <div className="mt-3 grid gap-4 sm:grid-cols-3">
        <Field label="Day of the interview"><Input type="date" required min={today()} value={date} onChange={(event) => setDate(event.target.value)} /></Field>
        <Field label="Round"><Select value={round} onChange={(event) => setRound(event.target.value as RoundId)}>{rounds.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</Select></Field>
        <Field label="Hours a day"><Input type="number" required min={0.5} max={12} step={0.5} value={hours} onChange={(event) => setHours(event.target.value)} /></Field>
        <Field label="Anything you know about it" hint="Who is interviewing, the format, what the recruiter said." className="sm:col-span-3"><Textarea value={notes} onChange={(event) => setNotes(event.target.value)} className="field-sizing-content" /></Field>
      </div>
      {problem && <p role="alert" className="mt-3 text-sm font-medium text-problem">{problem}</p>}
      <div className="mt-6 flex gap-2"><Button type="submit" variant="secondary" disabled={sending}>{sending ? "Saving" : "Plan my practice"}</Button><Button variant="ghost" onClick={onCancel}>Cancel</Button></div>
    </form>
  );
}

/** `onMade`: I have written the days, so the page knows what to start with. */
function PlanReading({ heading, initial, onStart, onPlan, onMade, onChange }: { heading: React.Ref<HTMLHeadingElement>; initial: Planned; onStart: (round: RoundId) => Promise<void>; onPlan: (wish: Wish) => Promise<string | null>; onMade: (plan: Planned) => void; onChange: () => void }) {
  const { session } = useSession(initial);
  useEffect(() => { if (session.plan && !initial.plan) onMade(session); });
  const [problem, setProblem] = useState<string | null>(null);
  const { plan, working, problems, date, round, hours, notes } = session;
  return (
    <section className="border-b border-line pb-10">
      <div className="flex items-baseline justify-between gap-6">
        <h3 ref={heading} tabIndex={-1} className="text-lg font-semibold focus-visible:outline-none!">Your plan</h3>
        {!working.plan && <Button variant="ghost" size="sm" onClick={onChange}>Change it</Button>}
      </div>
      <p className="text-sm text-quiet">{hours} {hours === 1 ? "hour" : "hours"} a day, until {midSentence(dayWords(date))}.</p>
      {problem && <Note kind="problem" title={problem} className="mt-3" />}
      {working.plan && <div role="status" className="mt-3"><p className="text-quiet">Planning your days. This takes about half a minute, and continues if you leave.</p><div className="mt-4 space-y-3"><Skeleton className="h-6 w-full" /><Skeleton className="h-6 w-4/5" /><Skeleton className="h-6 w-3/5" /></div></div>}
      {problems.plan && !working.plan && <div className="mt-3"><Stopped problem={problems.plan} what="I could not finish the plan." safe="" onRetry={async () => setProblem(await onPlan({ date, round, hours, notes }))} /></div>}
      {plan && !working.plan && <PlanBody plan={plan} day={date} onStart={onStart} />}
    </section>
  );
}

/** `day`: the day of the interview. What to read right before it opens by itself then. */
function PlanBody({ plan, day: last, onStart }: { plan: Plan; day: string; onStart: (round: RoundId) => Promise<void> }) {
  const now = today();
  return (
    <>
      <ol className="rows">
        {plan.days.filter((day) => day.date >= now).map((day) => (
          <li key={day.date} className="grid items-baseline gap-x-6 gap-y-1 sm:grid-cols-dates">
            <p className={`text-sm ${day.date === now ? "font-semibold" : ""}`}>{dayWords(day.date)}</p>
            <div>
              <p className="font-semibold">{day.focus}</p>
              <ul className="mt-1 space-y-1 text-sm">
                {day.tasks.map((task) => (
                  <li key={task.do} className="flex items-baseline gap-3">
                    <span className="w-14 shrink-0 text-quiet">{task.minutes} min</span>
                    <span className="flex-1">{task.do}</span>
                    {task.round && <button type="button" onClick={() => onStart(task.round!)} aria-label={`Start it: ${task.do}`} className="link-alone -my-2 shrink-0">Start it</button>}
                  </li>
                ))}
              </ul>
            </div>
          </li>
        ))}
      </ol>
      <FoldRow title="Read this 15 minutes before" open={last === now}>
        <p className="border-l-2 border-line pl-4 text-lg leading-relaxed"><WithGaps text={plan.anchor} /></p>
        <ul className="rows">{plan.remember.map((line) => <li key={line}><WithGaps text={line} /></li>)}</ul>
        <h4 className="mt-6 font-semibold">Your first sentence for each</h4>
        <dl className="mt-1 space-y-3 text-sm">{plan.likely.map((q) => <div key={q.question}><dt className="font-semibold">{q.question}</dt><dd><WithGaps text={q.open_with} /></dd></div>)}</dl>
        <h4 className="mt-6 font-semibold">Ask them</h4>
        <ul className="rows text-sm">{plan.ask_them.map((q) => <li key={q}>{q}</li>)}</ul>
      </FoldRow>
    </>
  );
}
