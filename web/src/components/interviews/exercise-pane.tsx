"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Note } from "@/components/ui/note";
import type { Exercise } from "@/lib/interviews/types";
import { Pane } from "./pane";
import { STOP } from "./round-pane";

/** The short exercise that Today offers, for whoever looks for it here. */
export function ExercisePane({ exercise, problem, onStart }: { exercise: Exercise; problem: string | null; onStart: () => Promise<unknown> }) {
  const [starting, setStarting] = useState(false);
  return (
    <Pane
      title={exercise.title} facts={<span>A short exercise of about {exercise.minutes} minutes.</span>}
      actions={<Button variant="primary" disabled={starting} onClick={async () => { setStarting(true); await onStart(); setStarting(false); }}>{starting ? "Starting" : exercise.id ? "Continue" : "Start practising"}</Button>}
    >
      {problem && <Note kind="problem" title={problem} />}
      <p>{exercise.why} {!exercise.id && STOP}</p>
    </Pane>
  );
}
