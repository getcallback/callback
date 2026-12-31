"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Textarea } from "@/components/ui/field";
import { Note } from "@/components/ui/note";
import { Press } from "@/components/ui/press";
import { Skeleton } from "@/components/ui/skeleton";
import { Takes } from "@/components/ui/takes";
import { dayWords, midSentence } from "@/lib/interviews/words.mjs";
import { useDraft } from "@/lib/use-draft";
import type { OtherDate, PastRow, Plan, Planned, Round, RoundId } from "@/lib/interviews/types";
import { today } from "@/components/applications/band";
import { Stopped } from "./feedback";
import { FoldRow, Part } from "./pane";
import { useSession } from "./use-session";

export type Wish = Pick<Planned, "date" | "round" | "hours" | "notes" | "auto">;
const HOURS = 2;

export function PlanForm({ n, before, day, rounds, next, onPlan, onCancel }: { n: string; before: Planned | null; day: string | null; rounds: Round[]; next: RoundId; onPlan: (wish: Wish) => Promise<string | null>; onCancel: () => void }) {
  // With the day in the name: once a company sets another one, a day typed before that is an old one.
  const [date, setDate] = useDraft(`plan-day-${n}-${day}`, undefined, day ?? "");
  const [round, setRound] = useDraft(`plan-round-${n}`, undefined, before?.round ?? next);
  const [hours, setHours] = useDraft(`plan-hours-${n}`, undefined, String(before?.hours ?? HOURS));
  const [notes, setNotes] = useDraft(`plan-${n}`, undefined, before?.notes);
  const [problem, setProblem] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  const plan = async (event: React.FormEvent) => {
    event.preventDefault();
    setSending(true);
    const error = await onPlan({ date, round: round as RoundId, hours: Number(hours), notes });
    if (!error) {
      setDate(day ?? "");
      setRound(before?.round ?? next);
      setHours(String(before?.hours ?? HOURS));
      setNotes(before?.notes ?? "");
      return;
    }
    setSending(false);
    setProblem(error);
  };
  return (
    <form onSubmit={plan} onKeyDown={(event) => { if (event.key === "Escape") onCancel(); }} className="space-y-6">
      <h3 ref={heading} tabIndex={-1} className="text-lg font-semibold">Plan my practice</h3>
      <div className="grid gap-4 @sentence:grid-cols-3">
        <Field label="Day of the interview"><Input type="date" required min={today()} value={date} onChange={(event) => setDate(event.target.value)} /></Field>
        <Field label="Round"><Select value={round} onChange={(event) => setRound(event.target.value)}>{rounds.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</Select></Field>
        <Field label="Hours a day"><Input type="number" required min={0.5} max={12} step={0.5} value={hours} onChange={(event) => setHours(event.target.value)} /></Field>
        <Field label="Anything you know about it" hint="Who is interviewing, the format, what the recruiter said." className="@sentence:col-span-3"><Textarea value={notes} onChange={(event) => setNotes(event.target.value)} className="field-sizing-content" /></Field>
      </div>
      {problem && <p role="alert" className="text-sm font-medium text-problem">{problem}</p>}
      <div className="flex gap-2"><Button type="submit" variant="secondary" disabled={sending}>{sending ? "Saving" : "Plan my practice"}</Button><Button variant="ghost" onClick={onCancel}>Cancel</Button></div>
    </form>
  );
}

/** `enough`: they have practised, and the rest of today is for resting. `fold`: the days before it are nearly over, so it is one press away. `onMade`: I have written the days, so the page knows what to start with. */
export function PlanPart({ heading, initial, past, others, enough, fold, onStart, onPlan, onMade, onChange }: { heading: React.Ref<HTMLHeadingElement>; initial: Planned; past: PastRow[]; others: OtherDate[]; enough: boolean; fold: boolean; onStart: (round: RoundId) => Promise<void>; onPlan: (wish: Wish) => Promise<string | null>; onMade: (plan: Planned) => void; onChange: () => void }) {
  const { session, error, gone } = useSession(initial);
  useEffect(() => { if (session.plan && session.plan !== initial.plan && !session.working.plan) onMade(session); });
  const [problem, setProblem] = useState<string | null>(null);
  const { plan, working, problems, date, round, hours, notes, auto } = session;
  const [open] = useState(!plan || Boolean(working.plan || problems.plan));
  return (
    <Part title="Your plan" heading={heading} fold={fold} open={open}>
      <div className="flex items-baseline justify-between gap-6">
        <p className="text-sm text-quiet">{date !== today() && !enough && <>{hours} {hours === 1 ? "hour" : "hours"} a day, until {midSentence(dayWords(date))}.</>}</p>
        {(!working.plan || gone) && <Button variant="ghost" size="sm" className="-mr-3 -my-2" onClick={onChange}>Change it</Button>}
      </div>
      {(error ?? problem) && <Note kind="problem" title={(error ?? problem)!} className="mt-3" />}
      {working.plan && !gone && <div data-said data-wait className="mt-3"><p className="at-work text-quiet">Planning your days. <Takes seconds={30} /> It continues if you leave.</p><div className="mt-4 space-y-3"><Skeleton className="h-6 w-full" /><Skeleton className="h-6 w-4/5" /><Skeleton className="h-6 w-3/5" /></div></div>}
      {problems.plan && !working.plan && <div className="mt-3"><Stopped problem={problems.plan} what="I could not finish the plan." safe="" onRetry={async () => setProblem(await onPlan({ date, round, hours, notes, auto }))} /></div>}
      {plan && !working.plan && <Days plan={plan} past={past} others={others} enough={enough} onStart={onStart} />}
    </Part>
  );
}

/** The first day is open, and the ones after it are one press away: today is all they have to think about. */
function Days({ plan, past, others, enough, onStart }: { plan: Plan; past: PastRow[]; others: OtherDate[]; enough: boolean; onStart: (round: RoundId) => Promise<void> }) {
  const now = today();
  return (
    <ol role="list" className="mt-1 divide-y divide-line">
      {plan.days.filter((day) => (enough ? day.date > now : day.date >= now)).map((day, at) => (
        <li key={day.date}>
          <FoldRow open={!at && !enough} title={<><span className="font-semibold">{dayWords(day.date)}.</span> {day.focus}</>}>
            {others.filter(({ date }) => date === day.date).map(({ what }) => <p key={what} className="mb-3 text-sm font-medium">{what}</p>)}
            <ul role="list" className="space-y-1 text-sm">
              {day.tasks.map((task) => (
                <li key={task.do} className="flex items-baseline gap-3">
                  <span className="w-14 shrink-0 text-quiet">{task.minutes} min</span>
                  <span className="letters flex-1">{task.do}</span>
                  {task.round && day.date === now && <TaskState task={task} past={past.filter((entry) => entry.kind === "practice" && entry.round === task.round)} onStart={() => onStart(task.round!)} />}
                </li>
              ))}
            </ul>
          </FoldRow>
        </li>
      ))}
    </ol>
  );
}

/** `past`: their practices of the round this task is for. */
function TaskState({ task, past, onStart }: { task: Plan["days"][number]["tasks"][number]; past: PastRow[]; onStart: () => void }) {
  const stopped = past.find((entry) => !entry.ended);
  const press = "link-alone -my-2 shrink-0";
  if (past.some((entry) => entry.ended === today())) return <span className="shrink-0 text-quiet">Done</span>;
  return stopped ? <Link href={`/interviews/${stopped.id}`} aria-label={`Continue: ${task.do}`} className={press}>Continue</Link>
    : <Press type="button" onClick={onStart} aria-label={`Practise: ${task.do}`} className={press}>Practise</Press>;
}
