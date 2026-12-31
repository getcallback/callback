"use client";

import { useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/field";
import { Note } from "@/components/ui/note";
import { sends } from "@/components/ui/press";
import { send } from "@/components/you/post";
import { clock, clockAt } from "@/lib/applications.mjs";
import { dayWords, longDay } from "@/lib/interviews/words.mjs";
import { say } from "@/lib/keep-focus";

export type Schedule = { /** Whether this kind of computer can do it. */ can: boolean; installed: boolean; time: string; next: string | null; last: { at: string; found: number; good: number; closed: number; problems: string[] } | null; /** The break they planned, while it lasts. */ pause: { until: string } | null };

const when = (at: string) => `${dayWords(at)} at ${clockAt(at)}`;
const tomorrow = () => { const day = new Date(); day.setDate(day.getDate() + 1); return day.toLocaleDateString("en-CA"); };
const count = (n: number, what: string) => `${n.toLocaleString("en-IN")} ${what}${n === 1 ? "" : "s"}`;

/** A wedding, exams, a trip: nothing is searched and nothing asked until the day they name. */
function Break({ pause, installed, onChange }: { pause: Schedule["pause"]; /** I look by myself each morning. */ installed: boolean; onChange: (schedule: Schedule) => void }) {
  const [day, setDay] = useState(pause?.until ?? "");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const save = async (until: string | null) => {
    setBusy(true);
    const { data, error } = await send<Schedule>("/api/schedule", { pause: until });
    setBusy(false);
    setProblem(error);
    if (!data) return;
    onChange(data);
    setDay(until ?? "");
    say(until ? `You are taking a break until ${longDay(until)}.` : "Your break is over.");
  };
  return (
    <section aria-labelledby="break" className="space-y-3 pt-6">
      <h3 id="break" className="font-semibold">{pause ? `You are taking a break until ${longDay(pause.until)}` : "Take a break"}</h3>
      <p>{pause ? "I look for no jobs and ask you nothing. I still tell you about an interview, an offer, a test or a reply that cannot wait." : "For a wedding, exams or a trip. I look for no jobs and ask you nothing. I still tell you about an interview, an offer or a test."} On the day you are back, {installed && "I continue by myself, and "}Today says what passed.</p>
      <form onSubmit={sends(() => save(day))} className="flex flex-wrap items-end gap-2">
        <Field label="The day you are back" className="min-w-0 max-w-field flex-1 basis-40"><Input type="date" required min={tomorrow()} value={day} onChange={(event) => { setDay(event.target.value); setProblem(null); }} /></Field>
        <Button type="submit" variant="secondary" className="min-h-11" disabled={busy || day === pause?.until}>{busy ? "Saving" : pause ? "Change the day" : "Take a break"}</Button>
        {pause && <Button variant="ghost" className="min-h-11" disabled={busy} onClick={() => save(null)}>End the break</Button>}
      </form>
      {problem && <Note kind="problem" title={problem} />}
    </section>
  );
}

/** `signed`: what they chose, in words, while the search rests because of it. */
export function Morning({ schedule: loaded, signed, refused }: { schedule: Schedule; signed: string | null; /** Their Mac does not let me show alerts. */ refused: boolean }) {
  const [schedule, setSchedule] = useState(loaded);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const { installed, time, next, pause } = schedule;
  const last = pause ? null : schedule.last; // a morning on a break looks for nothing, and that is no news
  const turn = async () => {
    setBusy(true);
    const { data, error } = await send<Schedule>("/api/schedule", { on: !installed });
    setBusy(false);
    setProblem(error);
    if (!data) return;
    setSchedule(data);
    say(data.installed ? "I look every morning now." : "I look only when you ask now.");
  };
  if (signed) return <p>{signed}, so I do not look for new jobs. To start again, press Look for jobs again on <Link href="/jobs" className="link">Jobs</Link>.</p>;
  const rest = <Break pause={pause} installed={installed} onChange={setSchedule} />;
  if (!schedule.can) return <div><p>This computer cannot start me by itself, because on Linux that needs systemd. After the first search I look when you ask, with the button on <Link href="/jobs" className="link">Jobs</Link>.</p>{rest}</div>;
  return (
    <div className="space-y-4">
      <p>{installed ? `Every day at ${clock(time)} I look for new jobs, remove the closed ones and get the best few ready, until six are waiting for you to send. When you have been away for more than three days, I get no more of them ready until you are back.` : `I can look for new jobs every day at ${clock(time)} and get the best few ready, until six are waiting for you to send. This is off, so I look only when you ask.`}</p>
      {(next || last) && (
        <dl className="rows border-y border-line">
          {next && <div className="grid items-baseline gap-x-6 @sentence:grid-cols-names"><dt className="text-sm text-quiet">Next</dt><dd suppressHydrationWarning>{when(next)}</dd></div>}
          {last && <div className="grid items-baseline gap-x-6 @sentence:grid-cols-names"><dt className="text-sm text-quiet">Last time</dt><dd><span suppressHydrationWarning>{when(last.at)}</span><span className="block text-sm text-quiet">{last.found ? `I found ${count(last.found, "new post")}, ${last.good || "none"} worth your time.` : "I found nothing new."}{last.closed > 0 && ` ${count(last.closed, "job")} on your list had closed.`}</span></dd></div>}
        </dl>
      )}
      {last && last.problems.length > 0 && <Note kind="problem" title="Part of it did not work last time."><ul role="list">{last.problems.map((line) => <li key={line}>{line}</li>)}</ul></Note>}
      {problem && <Note kind="problem" title={problem} />}
      <Button variant="secondary" disabled={busy} onClick={turn}>{busy ? "One moment" : installed ? "Stop looking every morning" : "Look every morning"}</Button>
      <p className="text-sm text-quiet">{installed ? "If this computer is asleep or off then, I start when it is on again and you are signed in." : "Each search downloads about 110 MB. When something matters, I tell you: at most three times a day, and before an interview."}</p>
      {installed && refused && <p className="text-sm text-quiet">Your Mac does not let me show you alerts. To allow them, open System Settings, then Notifications, then Callback.</p>}
      {rest}
    </div>
  );
}
