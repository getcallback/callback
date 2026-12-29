"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Note } from "@/components/ui/note";
import type { Exercise } from "@/lib/interviews/types";
import { useCommand } from "@/lib/use-command";
import { Pace } from "./pace";
import { Pane } from "./pane";
import { STOP } from "./round-pane";

/** The short exercise that Today offers, for whoever looks for it here. */
export function ExercisePane({ exercise, problem, onStart }: { exercise: Exercise; problem: string | null; onStart: () => Promise<unknown> }) {
  const [starting, setStarting] = useState(false);
  const title = exercise.id ? "Continue" : "Practise";
  const practise = async () => { setStarting(true); await onStart(); setStarting(false); };
  const keys = useCommand({ id: "practise", title, main: true, run: practise });
  return (
    <Pane
      title={exercise.title} facts={<span>A short exercise of about {exercise.minutes} minutes.</span>}
      actions={<Button variant="primary" disabled={starting} aria-keyshortcuts={keys} onClick={practise}>{starting ? "Starting" : title}</Button>}
    >
      {problem && <Note kind="problem" title={problem} />}
      <p>{exercise.why} {!exercise.id && STOP}</p>
      {!exercise.id && <Pace />}
    </Pane>
  );
}
