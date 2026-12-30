"use client";

import { Button } from "@/components/ui/button";
import { Note } from "@/components/ui/note";
import { cn } from "@/lib/cn";
import { Ask, type Answer } from "./ask";
import type { Act } from "./first-meeting";
import { progress, stepOf } from "./looking";
import { InView, Place } from "./room";
import { Rows } from "./rows";
import { Title } from "./title";
import type { Meeting, Question } from "./types";

/** What I took from an answer. Their own words stand there, breathing, until I have understood them. */
export const Noted = ({ q }: { q: Question }) => <span className={cn("relative", q.pending && "animate-breathe")}>{q.words}{q.pending && <span className="sr-only">, I am saving this</span>}</span>;

/** One question at a time. Back goes to the one before, and all of them are on the last page. `act` goes on to the next one. */
export function Talk({ view, act, busy, error, at, nth, onBack }: { view: Meeting; act: Act; busy: boolean; error: string | null; at: string; /** "3 of 9". */ nth: string; onBack: () => void }) {
  const { questions, look, aside } = view;
  const here = questions.filter((entry) => stepOf(entry) === at || entry.id === at);
  // What I know already is on the last page.
  const rows = here.filter((entry) => !entry.known);
  const q = rows[0] ?? here[0];
  // One question that is left of a page stands by itself. What I read elsewhere is no question: its page says what a tick does.
  const page = (rows.length > 1 || q.page?.id === "leads") && q.page;
  const answer = (given: Answer) => act({ do: "answer", id: q.id, asked: q.ask, ...given });
  /** The lowest they would take, on the page of the pay. One I know already is on the last page. */
  const lowest = questions.find((entry) => entry.within === q.id && !entry.known);
  const failed = questions.find((entry) => entry.problem);
  const looking = progress(look);
  const why = page ? page.why : q.why;
  const notes = error ? <InView className="mt-6"><Note kind="problem" title={error} /></InView>
    : !failed ? aside && <p className="mt-6 text-pretty text-sm text-quiet">{aside}</p> : <Note kind={failed.limit ? "plain" : "problem"} title={`I could not read your answer about “${failed.name}”. ${failed.problem}`} className="mt-6" action={!failed.final && <Button size="sm" variant="secondary" disabled={busy} onClick={() => act({ do: "retry" })}>{failed.limit ? "Try now" : "Try again"}</Button>} />;
  const skipped = { picked: [], said: "", skipped: true };
  // With something ticked for them, or where nothing is an answer, Next already is the way past.
  const skips = !q.needed && !q.suggested.length && !q.optional;
  const beside = looking && <p className="min-w-0 flex-1 basis-64 text-pretty pl-3 text-sm text-quiet @max-sentence:pl-0">{looking}</p>;
  // Another question in the place of this one begins anew. What they wrote is kept beside it, and comes along.
  return (
    <div key={page ? page.id : `${q.id} ${q.ask}`} className="flex flex-1 animate-settle flex-col">
      <Place nth={nth} busy={busy} onBack={onBack} />
      <Title>{page ? page.title : q.ask}</Title>
      {why && <p className="mt-3 text-pretty text-quiet">{why}</p>}
      <div className="mt-6 flex flex-1 flex-col">
        {page ? <Rows step={page.id} rows={rows} busy={busy} notes={notes} onAnswer={(all) => act({ do: "answer", rows: all })}>{skips && <Button variant="ghost" disabled={busy} onClick={() => act({ do: "answer", rows: rows.map(({ id }) => ({ id, ...skipped })) })}>Skip</Button>}{beside}</Rows>
          : <Ask q={q} lowest={lowest} busy={busy} button="Next" alone onAnswer={answer} onSkip={skips ? () => answer(skipped) : undefined} notes={notes}>{beside}</Ask>}
      </div>
    </div>
  );
}
