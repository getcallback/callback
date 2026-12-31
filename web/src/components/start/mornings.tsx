"use client";

import { useEffect, useState } from "react";
import type { Schedule } from "@/components/settings/morning";
import { Button } from "@/components/ui/button";
import { send } from "@/components/you/post";
import { clock } from "@/lib/applications.mjs";
import { focusHere } from "@/lib/use-opener";

/** They said that I look only when they ask. Going back and on again does not ask anew. */
let declined = false;

/** The one question at the end of the first meeting that is about me. A yes is the switch in Settings, and only then does a Mac ask whether I may show alerts. After a no, or no answer, Today asks later. */
export function Mornings() {
  const [schedule, setSchedule] = useState<Schedule | null>(null);
  const [said, setSaid] = useState<"yes" | "no" | null>(null);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => { void send<Schedule>("/api/schedule", undefined, "GET").then(({ data }) => setSchedule(data)); }, []);
  if (!schedule?.can || declined || (schedule.installed && !said)) return said === "no" ? <Said>I look when you ask me to.</Said> : null;
  const yes = async () => {
    setSaving(true);
    const { data, error } = await send<Schedule>("/api/schedule", { on: true });
    setSaving(false);
    setProblem(error);
    if (data) { setSchedule(data); setSaid("yes"); }
  };
  if (said) return <Said>{`I look every day at ${clock(schedule.time)}, if this computer is on. You can turn it off in Settings.`}</Said>;
  return (
    <section aria-labelledby="mornings" className="mt-6 rounded-2xl bg-soft px-5 py-4 [&_button]:scroll-mb-40">
      <h2 id="mornings" className="text-pretty font-medium">Shall I look for new jobs every morning and tell you when something matters?</h2>
      <p className="mb-3 mt-1 text-pretty text-sm text-quiet">Then new jobs are ready when you get up. I interrupt you at most three times a day, and before an interview.</p>
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" disabled={saving} onClick={yes}>{saving ? "One moment" : "Yes, every morning"}</Button>
        <Button variant="ghost" disabled={saving} onClick={() => { declined = true; setSaid("no"); }}>Only when I ask</Button>
      </div>
      {problem && <p role="alert" className="mt-2 text-sm font-medium text-problem">{problem}</p>}
    </section>
  );
}

const Said = ({ children }: { children: string }) => <div className="mt-6 rounded-2xl bg-soft px-5 py-4"><p ref={focusHere} tabIndex={-1} className="text-pretty text-sm text-quiet outline-none">{children}</p></div>;
