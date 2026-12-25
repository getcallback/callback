"use client";

import { useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Note } from "@/components/ui/note";
import { send } from "@/components/you/post";

export type Schedule = { /** Whether this kind of computer can do it. */ can: boolean; installed: boolean; time: string; next: string | null; last: { at: string; found: number; good: number; closed: number; problems: string[] } | null };

const when = new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", hour12: false });
const jobs = (n: number) => `${n} ${n === 1 ? "job" : "jobs"}`;

export function Morning({ schedule: loaded, signed }: { schedule: Schedule; signed: string | null }) {
  const [schedule, setSchedule] = useState(loaded);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const { installed, time, last, next } = schedule;
  const turn = async () => {
    setBusy(true);
    const { data, error } = await send<Schedule>("/api/schedule", { on: !installed });
    setBusy(false);
    setProblem(error ?? null);
    if (data) setSchedule(data);
  };
  if (signed) return <p>You signed with {signed}, so I do not look for new jobs. To start again, press Look for jobs again on <Link href="/jobs" className="link">Jobs</Link>.</p>;
  if (!schedule.can) return <p>I look once by myself after your first job is ready, and after that when you ask, with the button on Jobs. Each time I read the 40 posts that suit you best. Looking every morning by myself works only on a Mac for now.</p>;
  return (
    <div className="space-y-4">
      <p>{installed ? `Every day at ${time} I look for new jobs, read the 40 that suit you best, remove the ones that closed and get the best few ready.` : `I can look for new jobs every day at ${time}. I read the 40 that suit you best, remove the ones that closed and get the best few ready. This is off now. After your first job is ready, I look once by myself. Then I look only when you ask.`} {!installed && <>To ask, press Look for new jobs on <Link href="/jobs" className="link">Jobs</Link>.</>} You get at most one alert, and only when something needs you. Each search downloads about 110 MB.</p>
      <p>You can stop me on <Link href="/activity" className="link">Activity</Link> at any time.</p>
      {(next || last) && (
        <dl className="rows border-y border-line">
          {next && <div className="grid items-baseline gap-x-6 sm:grid-cols-names"><dt className="text-sm text-quiet">Next</dt><dd suppressHydrationWarning>{when.format(new Date(next))}</dd></div>}
          {last && <div className="grid items-baseline gap-x-6 sm:grid-cols-names"><dt className="text-sm text-quiet">Last time</dt><dd><span suppressHydrationWarning>{when.format(new Date(last.at))}</span><span className="block text-sm text-quiet">{last.found ? `I found ${jobs(last.found)}, ${last.good || "none"} worth your time.` : "I found nothing new."}{last.closed > 0 && ` ${jobs(last.closed)} on your list had closed.`}</span></dd></div>}
        </dl>
      )}
      {last && last.problems.length > 0 && <Note kind="problem" title="Part of it did not work last time."><ul>{last.problems.map((line) => <li key={line}>{line}</li>)}</ul></Note>}
      {problem && <Note kind="problem" title={problem} />}
      <Button variant="secondary" disabled={busy} onClick={turn}>{busy ? "One moment" : installed ? "Turn it off" : "Turn it on"}</Button>
      <p className="text-sm text-quiet">If this computer is asleep at that time, I start when it wakes. If it is shut down, I miss that day.</p>
    </div>
  );
}
