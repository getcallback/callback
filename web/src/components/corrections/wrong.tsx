"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/field";
import { Note } from "@/components/ui/note";
import { send } from "@/components/you/post";
import type { Correction, JobView } from "@/lib/agent/types";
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
  no: { says: "It is not for me", asks: "Why not?" },
} as const;
const COMPANY = {
  not_real: { says: "It is not real", asks: "How did you notice?" },
  not_them: { says: "I read about another company", asks: "What is their website?" },
} as const;
export type Wrong = keyof typeof JOB;
/** These take a job off the list it is on. The pay and the place only change what I say about it. */
export const MOVES: readonly Wrong[] = ["closed", "not_real", "not_them"];

type About = { job: string } | { company: string };
export const tell = (about: About, kind: string, line = "") => send<Correction>("/api/corrections", { ...about, kind, line });
/** An error sentence, or null once it is taken back, also when that was in another window. */
export const takeBack = async (id: string) => {
  const { error, gone } = await send("/api/corrections", { id }, "DELETE");
  return gone ? null : error;
};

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
  const kinds = (company ? Object.keys(COMPANY) : [view === "closed" ? "open" : "closed", view === "fake" ? "real" : "not_real", "not_them", "pay", "place"]) as Wrong[];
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

/** What I did about it, the way back, and room for one line when they want to say more. `entry` is null for a job they passed on without saying why. */
export function PutRight({ about, kind, entry, title, onLine, onUndo }: { about: About; kind: Wrong; entry: Correction | null; title: string; onLine: (entry: Correction) => void; onUndo: () => void }) {
  const [line, setLine] = useDraft(`right-${"company" in about ? about.company : about.job}-${kind}`);
  // These say nothing until I know what is right.
  const [state, setState] = useState<"closed" | "open" | "saving" | "saved">(/^(pay|place|not_them)$/.test(kind) && !entry?.line ? "open" : "closed");
  const [problem, setProblem] = useState<string | null>(null);
  const { asks } = "company" in about ? COMPANY[kind as keyof typeof COMPANY] : JOB[kind];
  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    setState("saving");
    const { data, error } = await tell(about, kind, line);
    setProblem(error);
    setState(data ? "saved" : "open");
    if (data) { onLine(data); setLine(""); }
  };
  const buttons = <span className="flex shrink-0 gap-1">{state === "closed" && <Button size="sm" variant="ghost" onClick={() => setState("open")}>{asks}</Button>}<Button size="sm" variant="secondary" onClick={onUndo}>Undo</Button></span>;
  // A no is the most usual thing to say, so it takes one line and no more.
  if (kind === "no" && state === "closed") return <div data-said className="flex items-center gap-2 text-sm"><p className="min-w-0 flex-1 text-pretty">{title}</p>{buttons}</div>;
  return (
    <Note title={title} action={buttons}>
      {entry?.now}
      {state === "closed" ? null : state === "saved" ? <p className="mt-1">You told me: &ldquo;{entry?.line}&rdquo;</p> : (
        <form onSubmit={save} className="mt-3 flex max-w-field flex-wrap items-end gap-2">
          <label className="min-w-0 flex-1 basis-40 text-ink"><span className="mb-2 block font-medium">{asks}</span><Input autoFocus value={line} onChange={(e) => setLine(e.target.value)} /></label>
          <Button type="submit" variant="secondary" className="min-h-11" disabled={!line.trim() || state === "saving"}>{state === "saving" ? "Saving" : "Save"}</Button>
          {problem && <p role="alert" className="w-full font-medium text-problem">{problem}</p>}
        </form>
      )}
    </Note>
  );
}
