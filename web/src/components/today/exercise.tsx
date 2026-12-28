"use client";

import { useState } from "react";
import { startExercise } from "@/components/interviews/start";
import { send } from "@/components/interviews/use-session";
import { Button } from "@/components/ui/button";
import type { Exercise as Offered } from "@/lib/interviews/types";
import { useRouter } from "@/lib/use-router";

/** One short exercise for a day when nothing is urgent. To say no is as easy as to start. */
export function Exercise({ exercise }: { exercise: Offered }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [skipped, setSkipped] = useState(false);
  const start = async () => {
    setBusy(true);
    setProblem(await startExercise(router, exercise));
    setBusy(false);
  };
  const skip = async () => {
    setSkipped(true);
    const { error } = await send("/api/interviews", { do: "not_today" });
    setProblem(error);
    if (error) setSkipped(false);
    else router.refresh();
  };
  if (skipped) return null;
  return (
    <section aria-labelledby="exercise" className="max-w-reading">
      <h2 id="exercise" className="text-lg font-semibold">If you have {exercise.minutes} minutes</h2>
      <p className="mt-3 text-pretty break-words font-medium">{exercise.title}</p>
      <p className="mb-3 mt-1 text-pretty text-sm text-quiet">{exercise.why}</p>
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" disabled={busy} onClick={start}>{exercise.id ? "Continue" : "Practise"}</Button>
        <Button variant="secondary" disabled={busy} onClick={skip}>Not today</Button>
      </div>
      {problem && <p role="alert" className="mt-2 text-sm font-medium text-problem">{problem}</p>}
    </section>
  );
}
