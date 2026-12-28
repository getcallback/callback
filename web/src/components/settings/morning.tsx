"use client";

import { useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Note } from "@/components/ui/note";
import { send } from "@/components/you/post";
import { clock, clockAt } from "@/lib/applications.mjs";
import { useMac } from "@/lib/use-mac";

export type Schedule = { /** Whether this kind of computer can do it. */ can: boolean; installed: boolean; time: string; next: string | null; last: { at: string; found: number; good: number; closed: number; problems: string[] } | null };

const when = (at: string) => `${new Date(at).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" })} at ${clockAt(at)}`;
const jobs = (n: number) => `${n} ${n === 1 ? "job" : "jobs"}`;

/** `signed`: what they chose, in words, while the search rests because of it. */
export function Morning({ schedule: loaded, signed }: { schedule: Schedule; signed: string | null }) {
  const [schedule, setSchedule] = useState(loaded);
  const mac = useMac();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // launchd leaves out a run whose hour passed while the Mac was off. systemd and the server on Windows catch up.
  const missed = mac ? "If this Mac is asleep at that time, I start when it wakes. If it is shut down, I miss that day." : "If this computer is asleep or shut down at that time, I start once it is on again and you are signed in to it.";
  const { installed, time, last, next } = schedule;
  const turn = async () => {
    setBusy(true);
    const { data, error } = await send<Schedule>("/api/schedule", { on: !installed });
    setBusy(false);
    setProblem(error);
    if (data) setSchedule(data);
  };
  if (signed) return <p>{signed}, so I do not look for new jobs. To start again, press Look for jobs again on <Link href="/jobs" className="link">Jobs</Link>.</p>;
  if (!schedule.can) return <p>This computer cannot start me by itself, because on Linux that needs systemd. After the first search I look when you ask, with the button on <Link href="/jobs" className="link">Jobs</Link>.</p>;
  return (
    <div className="space-y-4">
      <p>{installed ? `Every day at ${clock(time)} I look for new jobs, read the 40 that suit you best, remove the ones that closed and get the best few ready, until six are waiting for you to send.` : `I can look for new jobs every day at ${clock(time)}, read the 40 that suit you best and get the best few ready, until six are waiting for you to send. This is off now, so after the first search I look only when you ask.`}</p>
      {(next || last) && (
        <dl className="rows border-y border-line">
          {next && <div className="grid items-baseline gap-x-6 sm:grid-cols-names"><dt className="text-sm text-quiet">Next</dt><dd suppressHydrationWarning>{when(next)}</dd></div>}
          {last && <div className="grid items-baseline gap-x-6 sm:grid-cols-names"><dt className="text-sm text-quiet">Last time</dt><dd><span suppressHydrationWarning>{when(last.at)}</span><span className="block text-sm text-quiet">{last.found ? `I found ${jobs(last.found)}, ${last.good || "none"} worth your time.` : "I found nothing new."}{last.closed > 0 && ` ${jobs(last.closed)} on your list had closed.`}</span></dd></div>}
        </dl>
      )}
      {last && last.problems.length > 0 && <Note kind="problem" title="Part of it did not work last time."><ul>{last.problems.map((line) => <li key={line}>{line}</li>)}</ul></Note>}
      {problem && <Note kind="problem" title={problem} />}
      <Button variant="secondary" disabled={busy} onClick={turn}>{busy ? "One moment" : installed ? "Turn it off" : "Turn it on"}</Button>
      <p className="text-sm text-quiet">{installed ? missed : "Each search downloads about 110 MB. I alert you at most once a day, when something needs you."}</p>
    </div>
  );
}
