"use client";

import { Button } from "@/components/ui/button";
import { Note } from "@/components/ui/note";
import { cn } from "@/lib/cn";
import { Ask, type Answer } from "./ask";
import type { Act } from "./first-meeting";
import { asked, place, progress } from "./looking";
import { InView, Place } from "./room";
import { Title } from "./title";
import type { Meeting, Question } from "./types";

/** What I took from an answer. Their own words stand there, breathing, until I have understood them. */
export const Noted = ({ q }: { q: Question }) => <span className={cn("relative", q.pending && "animate-breathe")}>{q.words}{q.pending && <span className="sr-only">, I am saving this</span>}</span>;

/** One question at a time. Back goes to the one before, and all of them are on the last page. `act` goes on to the next one. */
export function Talk({ view, act, busy, error, at, onBack }: { view: Meeting; act: Act; busy: boolean; error: string | null; at: string; onBack: (to: string) => void }) {
  const { questions, look } = view;
  const q = questions.find((entry) => entry.id === at)!;
  const mine = asked(questions, q.id);
  const nth = mine.indexOf(q);
  const answer = (given: Answer) => act({ do: "answer", id: q.id, ...given });
  const failed = questions.find((entry) => entry.problem);
  const looking = progress(look);
  return (
    <div key={q.id} className="flex flex-1 animate-settle flex-col">
      <Place nth={place(questions, q.id)} busy={busy} onBack={() => onBack(nth ? mine[nth - 1].id : "introduction")} />
      <Title>{q.ask}</Title>
      {q.why && <p className="mt-3 text-pretty text-quiet">{q.why}</p>}
      <div className="mt-6 flex flex-1 flex-col">
        <Ask q={q} busy={busy} button="Next" alone onAnswer={answer} notes={error ? <InView className="mt-6"><Note kind="problem" title={error} /></InView>
          : failed && <Note kind={failed.limit ? "plain" : "problem"} title={`I could not read your answer about “${failed.name}”. ${failed.problem}`} className="mt-6" action={!failed.final && <Button size="sm" variant="secondary" disabled={busy} onClick={() => act({ do: "retry" })}>{failed.limit ? "Try now" : "Try again"}</Button>} />}>
          {/* With something ticked for them, or where nothing is an answer, Next already is the way past. */}
          {!q.needed && !q.suggested.length && q.id !== "never" && <Button variant="ghost" disabled={busy} onClick={() => answer({ picked: [], said: "", skipped: true })}>Skip</Button>}
          {looking && <p className="min-w-0 flex-1 basis-64 text-pretty pl-3 text-sm text-quiet @max-sentence:pl-0">{looking}</p>}
        </Ask>
      </div>
    </div>
  );
}
