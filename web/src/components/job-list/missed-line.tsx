"use client";

import { useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Note } from "@/components/ui/note";
import { send } from "@/components/you/post";
import type { Missed } from "@/lib/agent/types";

/** Why no search showed them a job that they brought, and the one change that lets the next one like it through. After it, what else stands in the way. */
export function MissedLine({ id, missed: loaded }: { id: string; missed: Missed }) {
  const [missed, setMissed] = useState<Missed | null>(loaded);
  /** What I just changed, and what stood here before it. */
  const [made, setMade] = useState<{ id: string; done: string; before: Missed } | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const ask = async <T,>(body: { fix: string } | { undo: string }) => {
    setBusy(true);
    const { data, error } = await send<T>(`/api/jobs/${id}/missed`, body);
    setBusy(false);
    setProblem(error);
    return data;
  };
  const fix = async (before: Missed, kind: string) => {
    const data = await ask<{ id: string; done: string; next: Missed | null }>({ fix: kind });
    if (!data) return;
    setMade({ id: data.id, done: data.done, before });
    setMissed(data.next);
  };
  const undo = async ({ id: change, before }: { id: string; before: Missed }) => {
    if (!await ask({ undo: change })) return;
    setMade(null);
    setMissed(before);
  };
  return (
    <div className="space-y-2">
      {made && <Note kind="good" title={made.done} action={<Button size="sm" variant="secondary" disabled={busy} onClick={() => undo(made)}>Undo</Button>} />}
      {missed && <p>{missed.says ?? `${made ? "One more thing keeps a job like this from you:" : "My search did not show you this job, because"} ${missed.why}.`} {missed.way && <Link href={missed.way.href} className="link">{missed.way.label}</Link>}</p>}
      {/* The next change is another button, so the second press of an impatient hand does not make it. */}
      {missed?.fix && <Button key={missed.fix.kind} size="sm" variant="secondary" disabled={busy} onClick={() => fix(missed, missed.fix!.kind)}>{missed.fix.label}</Button>}
      {problem && <Note kind="problem" title={problem} />}
    </div>
  );
}
