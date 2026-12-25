"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Note } from "@/components/ui/note";
import { cn } from "@/lib/cn";
import { Ask, type Answer } from "./ask";
import type { Act } from "./first-meeting";
import { asked, count, progress } from "./looking";
import { Title } from "./title";
import type { Meeting, Question } from "./types";

/** What I took from an answer. Their own words stand there, breathing, until I have understood them. */
export const Noted = ({ q }: { q: Question }) => <span className={cn("relative", q.pending && "animate-breathe")}>{q.words}{q.pending && <span className="sr-only">, I am saving this</span>}</span>;

/** One question at a time. Back goes to the one before, and all of them are on the last page. */
export function Talk({ view, act, busy, error, onStart }: { view: Meeting; act: Act; busy: boolean; error: string | null; onStart: () => void }) {
  const { questions, look } = view;
  const open = questions.find((q) => !q.answered)!;
  const [at, setAt] = useState(open.id);
  // A question can be answered in passing while I read another answer.
  const q = questions.find((entry) => entry.id === at) ?? open;
  const mine = asked(questions, q.id);
  const place = mine.indexOf(q);
  const answer = async (given: Answer) => {
    const next = await act({ do: "answer", id: q.id, ...given });
    if (next && "questions" in next) setAt(next.questions.find((entry) => !entry.answered)?.id ?? q.id);
    return next;
  };
  const failed = questions.find((entry) => entry.problem);
  const looking = progress(look);
  return (
    <>
      <div key={q.id} className="animate-settle">
        <div className="-ml-3 mb-3 flex items-center gap-1 text-sm text-quiet">
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => (place ? setAt(mine[place - 1].id) : onStart())}>Back</Button>
          <span className="tabular-nums">{count(questions, q.id) ?? "One more thing about that"}</span>
        </div>
        <Title>{q.ask}</Title>
        {q.why && <p className="mt-3 text-pretty text-quiet">{q.why}</p>}
        <div className="mt-6">
          <Ask q={q} busy={busy} button="Next" onAnswer={answer}>
            {/* With something ticked for them, or where nothing is an answer, Next already is the way past. */}
            {!q.needed && !q.suggested.length && q.id !== "never" && <Button variant="ghost" className="order-last" disabled={busy} onClick={() => void answer({ picked: [], said: "", skipped: true })}>Skip</Button>}
          </Ask>
        </div>
      </div>
      {error && <Note kind="problem" title={error} className="mt-6" />}
      {failed && !error && <Note kind={failed.limit ? "plain" : "problem"} title={`I could not read your answer about “${failed.name}”. ${failed.problem}`} className="mt-6" action={!failed.final && <Button size="sm" variant="secondary" disabled={busy} onClick={() => void act({ do: "retry" })}>{failed.limit ? "Try now" : "Try again"}</Button>} />}
      {looking && <p className="mt-10 text-sm text-quiet">{looking}</p>}
    </>
  );
}
