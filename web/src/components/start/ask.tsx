"use client";

import { useRef, useState } from "react";
import { Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/field";
import { Press } from "@/components/ui/press";
import { cn } from "@/lib/cn";
import { useDraft } from "@/lib/use-draft";
import type { Act } from "./first-meeting";
import { Say } from "./say";
import type { Question } from "./types";

/** `from`: when the answer they began from was given. */
export type Answer = { picked: string[]; said: string; /** The last day of their permit. */ ends?: string; skipped?: boolean; from?: string | null };

/** An answer that is one tap away. A box in front means more than one can be picked. */
export function Choice({ on, many, className, children, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement> & { on: boolean; many?: boolean }) {
  return (
    <Press type="button" aria-pressed={on} className={cn("press inline-flex min-h-11 max-w-full items-center gap-3 rounded-xl px-4 py-2 text-left font-medium active:scale-[0.98] aria-disabled:opacity-60", on ? "bg-wash text-link shadow-[inset_0_0_0_1.5px_var(--accent)]" : "bg-fill hover:bg-fill-strong", className)} {...props}>
      {many && <span aria-hidden className={cn("grid size-5 shrink-0 place-items-center rounded-sm", on ? "bg-action text-action-ink" : "shadow-[inset_0_0_0_1.5px_var(--edge)]")}>{on && <Check strokeWidth={3} className="size-3" />}</span>}
      <span className="min-w-0">{children}</span>
    </Press>
  );
}

/** The ways to answer one question: tap, type or speak. */
export function Ask({ q, busy, button, onAnswer, children }: { q: Question; busy: boolean; button: string; onAnswer: (answer: Answer) => ReturnType<Act>; children?: React.ReactNode }) {
  const [picked, setPicked] = useState(q.answered ? q.picked : q.suggested);
  // Kept in this browser until it is saved, so a reload in the middle of a sentence loses nothing.
  const [said, setSaid] = useDraft(`first-${q.id}`, undefined, q.said);
  const [ends, setEnds] = useState(q.day?.value ?? "");
  // Half a day reads as an empty box, and that would mean that the permit has no end.
  const dayBox = useRef<HTMLInputElement>(null);
  const [half, setHalf] = useState(false);
  const hasDay = (value?: string) => Boolean(q.day && value && value !== "free");
  const [from, setFrom] = useState<string | null | undefined>(q.at);
  // I understood it from an earlier answer while this one was open. What they have started here stays.
  const [answered, setAnswered] = useState(q.answered);
  if (q.answered !== answered) {
    setAnswered(q.answered);
    if (!said.trim() && !picked.length) { setPicked(q.picked); setFrom(q.at); }
  }
  // What I understood while they type does not move the box under their hands.
  const [options, setOptions] = useState(q.options);
  if (options !== q.options && !said.trim()) setOptions(q.options);
  const [empty, setEmpty] = useState(false);
  // Nothing ticked is an answer to what I should never bring.
  const given = picked.length > 0 || said.trim() !== "" || q.id === "never";
  const send = async (answer: Answer) => {
    const saved = await onAnswer({ ...answer, from });
    if (saved) setSaid(q.said);
    if (saved === undefined) setFrom(undefined); // they have seen the other answer now, so the next press is meant
  };
  const give = () => {
    if (busy) return;
    const cut = hasDay(picked[0]) && Boolean(dayBox.current?.validity.badInput);
    setHalf(cut);
    if (cut) return;
    if (given) void send({ picked, said, ...(hasDay(picked[0]) && { ends }) });
    else setEmpty(true);
  };
  const tap = (value: string) => {
    // One answer is enough here, so the tap gives it. Unless they typed something too, or a day goes with it: then they are still at it.
    if (q.many || said.trim() || hasDay(value)) setPicked(picked.includes(value) ? picked.filter((entry) => entry !== value) : q.many ? [...picked, value] : [value]);
    else { setPicked([value]); void send({ picked: [value], said: "" }); }
  };
  return (
    <>
      {options.length > 0 && (
        <div role="group" aria-label={q.ask} className="mb-4 flex flex-wrap gap-2">
          {options.map((option) => <Choice key={option.value} on={picked.includes(option.value)} many={q.many} disabled={busy} onClick={() => tap(option.value)}>{option.name}</Choice>)}
        </div>
      )}
      {q.hint && <p className="-mt-2 mb-4 text-sm text-quiet">{q.hint}</p>}
      {q.day && hasDay(picked[0]) && <Field label="If the permit you have now ends on a set day, which one?" hint={q.day.hint} error={half ? "I need the whole day: day, month and year." : undefined} className="mb-6 max-w-field"><Input ref={dayBox} type="date" max="9999-12-31" value={ends} onChange={(event) => { setEnds(event.target.value); setHalf(false); }} /></Field>}
      {q.box ? (
        <Say label={options.length ? `${q.ask} In your own words` : q.ask} placeholder={q.box} value={said} onChange={setSaid} onSend={give} note={false}>
          {(finish) => <><Button disabled={busy} onClick={() => { finish(); give(); }}>{button}</Button>{children}</>}
        </Say>
      ) : <div className="flex flex-wrap gap-2"><Button disabled={busy} onClick={give}>{button}</Button>{children}</div>}
      {empty && !given && <p role="alert" className="mt-3 text-sm font-medium text-problem">{!options.length ? "Write a few words first." : `Pick ${q.many ? "at least one" : "one"}${q.box ? ", or write your own" : ""}.`}</p>}
    </>
  );
}
