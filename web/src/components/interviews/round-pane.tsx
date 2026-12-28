"use client";

import { useState } from "react";
import Link from "next/link";
import { Button, buttonVariants } from "@/components/ui/button";
import { Filter } from "@/components/ui/field";
import { Note } from "@/components/ui/note";
import { dayAndPlace, pastWords } from "@/lib/interviews/words.mjs";
import type { JobRow, PastRow, Round, Start } from "@/lib/interviews/types";
import { unnamed } from "@/lib/applications.mjs";
import { FoldRow, Pane, Points } from "./pane";
import { RUNS_AS } from "./run-code";

export const STOP = "Stop when you like: I keep your place.";

/** One round for no job in particular. For a job, they open it in the list. */
export function RoundPane({ round, past, jobs, problem, onStart, onPick }: {
  round: Round; past: PastRow[]; jobs: JobRow[]; problem: string | null; onStart: Start; onPick: (key: string) => void;
}) {
  const [write, setWrite] = useState(round.language);
  const [starting, setStarting] = useState(false);
  const mine = past.filter((entry) => entry.kind === "practice" && entry.round === round.id);
  const unfinished = mine.find((entry) => !entry.ended && entry.n === null);
  const tried = mine.filter((entry) => entry.ended || entry.answers > 0);
  const booked = jobs.find((job) => job.booked && job.round === round.id);
  return (
    <Pane
      title={round.name}
      facts={<span>{round.about}</span>}
      actions={<>
        {unfinished && <Link href={`/interviews/${unfinished.id}`} className={buttonVariants({ variant: "primary" })}>Continue</Link>}
        <Button variant={unfinished ? "secondary" : "primary"} disabled={starting} onClick={async () => { setStarting(true); await onStart(round.id, null, { write }); setStarting(false); }}>{starting ? "Starting" : unfinished ? "Start a new one" : "Start practising"}</Button>
        {!unfinished && round.languages && round.languages.length > 1 && (
          <Filter wide aria-label="Language to write in" value={write} onChange={(event) => setWrite(event.target.value)}>
            {round.languages.map((name) => <option key={name} value={name}>In {name}</option>)}
          </Filter>
        )}
      </>}
    >
      {problem && <Note kind="problem" title={problem} />}
      {booked && <Note title={unnamed(`You have this round at ${booked.company}.`)}>This practice is for no company. <Link href={`/interviews?application=${booked.n}`} className="link">{unnamed(`Practise it for ${booked.company}`)}</Link>, and I ask from their post.</Note>}
      <section>
        <h3 className="text-lg font-semibold">How it goes</h3>
        {round.code
          ? <p className="mt-3">I write {round.id === "test" ? `${round.questions} problems for you, one at a time` : "a problem for you"}. You write code and say what you are thinking. {round.tested && write && RUNS_AS[write] ? "I run it on tests and explain what fails." : "I read it line by line and follow it on an example. I do not run it."} {STOP}</p>
          : <p className="mt-3">I write about {round.questions} questions for you, one at a time. I tell you how to make each answer better, after it or at the end: you choose when it starts. Answer out loud if you can. {STOP}</p>}
      </section>
      <Points title="What they listen for" items={round.listens} />
      {tried.length > 0 && (
        <section>
          <h3 className="text-lg font-semibold">Your last rounds</h3>
          <ul className="mt-1">
            {tried.slice(0, 5).map((entry) => (
              <li key={entry.id}>
                <button type="button" onClick={() => onPick(`past-${entry.id}`)} className="row -mx-3 flex min-h-11 w-[calc(100%+1.5rem)] items-baseline justify-between gap-6 text-left text-sm">
                  <span className="min-w-0 font-medium wrap-anywhere">{dayAndPlace(entry)}</span>
                  <span className="shrink-0">{pastWords(entry)}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {round.turned_down && round.turned_down.length > 0 && (
        <FoldRow title="Why others were rejected">
          <p className="text-sm text-quiet">Each comes from one person, so it may not be true for you.</p>
          <ul className="rows">
            {round.turned_down.map(({ why, company, by, url }) => <li key={why}>{company && `${company}. `}{why} <a href={url} target="_blank" rel="noreferrer" className="link">Said by {by}</a></li>)}
          </ul>
        </FoldRow>
      )}
    </Pane>
  );
}
