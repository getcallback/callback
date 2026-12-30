"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/field";
import { Note } from "@/components/ui/note";
import { inTurn, send, settled } from "@/components/you/post";
import type { Correction, JobView } from "@/lib/agent/types";
import { cn } from "@/lib/cn";
import { LEVEL, yearsSaid } from "@/lib/level.mjs";
import { useDraft } from "@/lib/use-draft";
import { useOpener } from "@/lib/use-opener";

/** What can be wrong, as they would say it, and the one line that helps me put it right. */
const JOB = {
  closed: { says: "It has closed", asks: "How do you know?" },
  open: { says: "It is still open", asks: "How do you know?" },
  not_real: { says: "It is not real", asks: "How did you notice?" },
  real: { says: "It is real", asks: "How do you know?" },
  not_them: { says: "It is another company", asks: "Which company is it?" },
  pay: { says: "The pay is wrong", asks: "What does it pay?" },
  place: { says: "The place is wrong", asks: "Where is it?" },
  level: { says: "The level is wrong", asks: "How many years does it ask for?" },
  no: { says: "It is not for me", asks: "Why not?" },
} as const;
const COMPANY = {
  not_real: { says: "It is not real", asks: "How did you notice?" },
  not_them: { says: "I read about another company", asks: "What is their website?" },
} as const;
export type Wrong = keyof typeof JOB;
/** These take a job off the list it is on. The pay, the place and the level only change what I say about it. */
export const MOVES: readonly Wrong[] = ["closed", "not_real", "not_them"];

type About = { job: string } | { company: string };
export const tell = (about: About, kind: string, line = "") => send<Correction>("/api/corrections", { ...about, kind, line });
/** An error sentence, or null once it is taken back, also when that was in another window. */
export const takeBack = async (id: string) => {
  const { error, gone } = await send("/api/corrections", { id }, "DELETE");
  return gone ? null : error;
};

/** Their reason once that is saved, so that Undo takes back what they pressed a moment ago too. `entry`: the one on the screen. */
export const reasonNow = (job: string, entry: Correction | null) => settled(`reason ${job}`, entry);

/** At the end of what they read: a quiet button, and once pressed, what can be wrong. On a job I call closed or fake, that can be me. `onSay` gives back an error sentence, or null. */
export function SomethingWrong({ company = false, view, onSay }: { company?: boolean; view?: JobView; onSay: (kind: Wrong) => Promise<string | null> }) {
  const [state, setState] = useState<"closed" | "open" | "saving">("closed");
  const [problem, setProblem] = useState<string | null>(null);
  const box = useRef<HTMLElement>(null);
  const open = state !== "closed";
  const opener = useOpener(open);
  useEffect(() => {
    if (!open) return;
    box.current?.querySelector("button")?.focus();
    box.current?.scrollIntoView({ block: "nearest" });
  }, [open]);
  if (!open) return <Button ref={opener} variant="ghost" onClick={() => setState("open")}>Tell me what is wrong</Button>;
  const kinds = (company ? Object.keys(COMPANY) : [view === "closed" ? "open" : "closed", view === "fake" ? "real" : "not_real", "not_them", "pay", "place", "level"]) as Wrong[];
  const say = async (kind: Wrong) => {
    setState("saving");
    const wrong = await onSay(kind);
    setProblem(wrong);
    setState(wrong ? "open" : "closed");
  };
  // The button starts a little to the left, so that its words line up with the text. This starts where the text does.
  return (
    <section ref={box} aria-label="What is wrong?" onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); setState("closed"); } }} className="ml-4 w-[calc(100%-1rem)] rounded-2xl bg-soft px-5 py-4">
      <h3 className="font-semibold">What is wrong?</h3>
      <div className="mt-3 flex flex-wrap gap-2">
        {kinds.map((kind) => <Button key={kind} variant="secondary" disabled={state === "saving"} onClick={() => say(kind)}>{(company ? COMPANY[kind as keyof typeof COMPANY] : JOB[kind]).says}</Button>)}
        <Button variant="ghost" onClick={() => setState("closed")}>Cancel</Button>
      </div>
      <p className="mt-3 text-sm text-quiet">I change it at once, and you can undo it.</p>
      {problem && <p role="alert" className="mt-3 text-sm font-medium text-problem">{problem}</p>}
    </section>
  );
}

/** After a no: the likely reasons as taps, and a box for any other. It takes no focus and stays as high as it is, so what they read next does not move. A second tap takes the reason back, and what they wrote stays in the box, whatever they tap after it. `row`: on a phone it stands over what they read, so the taps are one row to push along. */
export function WhyNot({ job, reasons, entry, row = false, onLine }: { job: string; reasons: string[]; entry: Correction | null; row?: boolean; onLine: (entry: Correction | null) => void }) {
  const [line, setLine] = useDraft(`right-${job}-no`);
  const [open, setOpen] = useState(false);
  /** What they just pressed, until it is saved. */
  const [pressed, setPressed] = useState<string | null>();
  const [problem, setProblem] = useState<string | null>(null);
  const opener = useOpener(open);
  const said = pressed === undefined ? entry?.line ?? null : pressed;
  const say = (words: string | null) => {
    setPressed(words);
    void inTurn(`reason ${job}`, entry, async (was, last) => {
      const { data, error } = words ? await tell({ job }, "no", words) : { data: null, error: was && (await takeBack(was.id)) };
      if (last()) {
        setPressed(undefined);
        setProblem(error);
        onLine(error ? was : data);
        if (!error && words === line.trim()) setOpen(false);
      }
      return error ? was : data;
    });
  };
  return (
    <div onKeyDown={(e) => { if (open && e.key === "Escape") { e.stopPropagation(); setOpen(false); } }}>
      <p role="status" className="text-sm text-quiet">{said ? "Saved. I keep that in mind." : "Why not?"}</p>
      <div role="group" aria-label="Why not?" className={cn("mt-2 flex flex-wrap gap-2", row && "max-strip:-mx-5 max-strip:-mb-1 max-strip:flex-nowrap max-strip:overflow-x-auto max-strip:px-5 max-strip:py-1 max-strip:[scrollbar-width:none]")}>
        {[...reasons, ...(said && !reasons.includes(said) ? [said] : [])].map((words) => <Button key={words} size="sm" variant="secondary" aria-pressed={words === said} className="aria-pressed:bg-wash aria-pressed:text-link" onClick={() => say(words === said ? null : words)}><span className="truncate">{words}</span></Button>)}
        <Button ref={opener} size="sm" variant="ghost" aria-expanded={open} onClick={() => setOpen(!open)}>{reasons.length ? "Something else" : "Tell me"}</Button>
      </div>
      {open && (
        <form onSubmit={(e) => { e.preventDefault(); if (line.trim()) say(line.trim()); }} className="mt-2 flex max-w-field flex-wrap items-center gap-2">
          <Input autoFocus aria-label="Why not?" value={line} onChange={(e) => setLine(e.target.value)} className="min-w-0 flex-1 basis-40" />
          <Button type="submit" variant="secondary" className="min-h-11" disabled={!line.trim()}>Save</Button>
        </form>
      )}
      {problem && <p role="alert" className="mt-2 text-sm font-medium text-problem">{problem}</p>}
    </div>
  );
}

/** What I did about it, the way back, and room for one line when they want to say more. `entry` is null for a job they passed on without saying why. `why`: what the reason may be, while the job they said no to is the last thing they did. */
export function PutRight({ about, kind, entry, title, why, onLine, onUndo }: { about: About; kind: Wrong; entry: Correction | null; title: string; why?: string[]; onLine: (entry: Correction | null) => void; onUndo: () => void }) {
  const [line, setLine] = useDraft(`right-${"company" in about ? about.company : about.job}-${kind}`);
  // These say nothing until I know what is right.
  const [state, setState] = useState<"closed" | "open" | "saving" | "saved">(/^(pay|place|level|not_them)$/.test(kind) && !entry?.line ? "open" : "closed");
  const [problem, setProblem] = useState<string | null>(null);
  const { asks } = "company" in about ? COMPANY[kind as keyof typeof COMPANY] : JOB[kind];
  /** For the level: they want to give the years. */
  const [years, setYears] = useState(false);
  const save = async (line: string) => {
    if (years && yearsSaid(line) === null) return setProblem("Give the years as a number from 0 to 40.");
    setState("saving");
    const { data, error } = await tell(about, kind, line);
    setProblem(error);
    setState(data ? "saved" : "open");
    if (data) { onLine(data); setLine(""); }
  };
  const buttons = <span className="flex shrink-0 gap-1">{state === "closed" && !why?.length && !(kind === "no" && entry?.line) && <Button size="sm" variant="ghost" onClick={() => setState("open")}>{asks}</Button>}<Button size="sm" variant="secondary" onClick={onUndo}>Undo</Button></span>;
  // A no is the most usual thing to say, so it takes one line, and one more for as long as I ask why.
  if (kind === "no" && state === "closed") return <><div data-said className="flex items-center gap-2 text-sm"><p className="min-w-0 flex-1 text-pretty">{title}</p>{buttons}</div>{why && why.length > 0 && "job" in about && <div className="mt-2"><WhyNot row job={about.job} reasons={why} entry={entry} onLine={onLine} /></div>}</>;
  return (
    <Note title={title} action={buttons}>
      {entry?.now}
      {state === "closed" ? null : state === "saved" ? <p className="mt-1">You told me: &ldquo;{entry?.line}&rdquo;</p> : kind === "level" && !years ? (
        <div role="group" aria-label="What is right?" className="mt-3 flex flex-wrap gap-2">
          {Object.values(LEVEL).map((words, i) => <Button key={words} size="sm" variant="secondary" autoFocus={!i} disabled={state === "saving"} onClick={() => save(words)}>{words}</Button>)}
          <Button size="sm" variant="ghost" disabled={state === "saving"} onClick={() => setYears(true)}>Another number of years</Button>
          {problem && <p role="alert" className="w-full font-medium text-problem">{problem}</p>}
        </div>
      ) : (
        <form onSubmit={(event) => { event.preventDefault(); void save(years && !/[a-z]/i.test(line) ? `${line.trim()} ${line.trim() === "1" ? "year" : "years"}` : line); }} className="mt-3 flex max-w-field flex-wrap items-end gap-2">
          <label className="min-w-0 flex-1 basis-40 text-ink"><span className="mb-2 block font-medium">{asks}</span><Input autoFocus inputMode={years ? "decimal" : undefined} value={line} onChange={(e) => setLine(e.target.value)} /></label>
          <Button type="submit" variant="secondary" className="min-h-11" disabled={!line.trim() || state === "saving"}>{state === "saving" ? "Saving" : "Save"}</Button>
          {problem && <p role="alert" className="w-full font-medium text-problem">{problem}</p>}
        </form>
      )}
    </Note>
  );
}
