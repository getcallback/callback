"use client";

import { useState } from "react";
import Link from "next/link";
import { Button, buttonVariants } from "@/components/ui/button";
import { Filter } from "@/components/ui/field";
import { Note } from "@/components/ui/note";
import { dayWords, roundWords } from "@/lib/interviews/words.mjs";
import type { JobRow, PastRow, Round, Start } from "@/lib/interviews/types";
import { Pane, Points } from "./pane";

export function RoundPane({ round, jobs, past, problem, onStart, onPick }: {
  round: Round; jobs: JobRow[]; past: PastRow[]; problem: string | null; onStart: Start; onPick: (key: string) => void;
}) {
  const [n, setN] = useState("");
  const [write, setWrite] = useState(round.language);
  const [starting, setStarting] = useState(false);
  const mine = past.filter((entry) => entry.kind === "practice" && entry.round === round.id);
  const unfinished = mine.find((entry) => !entry.done);
  return (
    <Pane
      title={round.name}
      facts={<span>{round.about}</span>}
      actions={<>
        {unfinished && <Link href={`/interviews/${unfinished.id}`} className={buttonVariants({ variant: "primary" })}>Continue</Link>}
        <Button variant={unfinished ? "secondary" : "primary"} disabled={starting} onClick={async () => { setStarting(true); await onStart(round.id, n || null, { write }); setStarting(false); }}>{starting ? "Starting" : "Start practising"}</Button>
        <label className="max-w-full">
          <span className="sr-only">For which job</span>
          <Filter wide value={n} onChange={(event) => setN(event.target.value)} className="max-w-field">
            <option value="">For no particular job</option>
            {jobs.map((job) => <option key={job.n} value={job.n}>For {job.company}, {job.title}</option>)}
          </Filter>
        </label>
        {round.languages && round.languages.length > 1 && (
          <Filter wide aria-label="Language to write in" value={write} onChange={(event) => setWrite(event.target.value)}>
            {round.languages.map((name) => <option key={name} value={name}>In {name}</option>)}
          </Filter>
        )}
      </>}
    >
      {problem && <Note kind="problem" title={problem} />}
      <Points title="What they listen for" items={round.listens} />
      <section>
        <h3 className="text-lg font-semibold">How it goes</h3>
        {round.code
          ? <p className="mt-3">I give you {round.id === "test" ? `${round.questions} problems, one at a time` : "a problem"}. You write code and say what you are thinking. {round.tested ? <>I run Python, JavaScript, TypeScript and SQL on tests and explain what fails. Any other language I follow by hand.</> : <>I read your code line by line, follow it on an example and look for the input that breaks it. I do not run it.</>} A clock shows how long you have taken and never stops you.</p>
          : <p className="mt-3">I ask about {round.questions} questions, one at a time, and ask again where your answer is not clear. After each answer I tell you what I think of it, before the next one. At the end I tell you what to work on. Answer out loud if you can: it is closer to the real thing.</p>}
        <p className="mt-3 text-pretty text-sm text-quiet">{round.reported ? "I write most of the questions myself. When one comes from a real interview, I say who reported it, with the link." : "I write the questions myself. They are typical for this round, and do not come from any company."} Pick a job above and I will use its post, what candidates say about the company, and what you are weak in for it.</p>
      </section>
      {round.turned_down && round.turned_down.length > 0 && (
        <section>
          <h3 className="text-lg font-semibold">Why others were rejected</h3>
          <p className="mt-1 text-sm text-quiet">Each comes from one person, so it may not be true for you.</p>
          <ul className="rows">
            {round.turned_down.map(({ why, company, by, url }) => <li key={url}>{company && `${company}. `}{why} <a href={url} target="_blank" rel="noreferrer" className="link">Said by {by}</a></li>)}
          </ul>
        </section>
      )}
      {mine.length > 0 && (
        <section>
          <h3 className="text-lg font-semibold">Your last rounds</h3>
          <ul className="mt-1">
            {mine.slice(0, 5).map((entry) => (
              <li key={entry.id}>
                <button type="button" onClick={() => onPick(`past-${entry.id}`)} className="row -mx-3 flex min-h-11 w-[calc(100%+1.5rem)] items-baseline justify-between gap-6 text-left text-sm">
                  <span className="font-semibold">{entry.company ?? "No particular job"}, {dayWords(entry.at)}</span>
                  <span>{entry.done ? roundWords(entry) : "Not finished"}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </Pane>
  );
}
