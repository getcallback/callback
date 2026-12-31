"use client";

import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import { useCommand } from "@/lib/use-command";
import { useDraft } from "@/lib/use-draft";
import { type Answer, Choice, hasDay, isEcho, LastDay, Line } from "./ask";
import type { Act } from "./first-meeting";
import { Foot, InView } from "./room";
import type { Question } from "./types";

type Given = Pick<Answer, "picked" | "said"> & { ends: string };
const drafted = (draft: string): Record<string, Partial<Given>> => { try { const all: unknown = JSON.parse(draft); return all && typeof all === "object" ? (all as Record<string, Partial<Given>>) : {}; } catch { return {}; } };

/** Small questions that share a page, each a line of taps. One button keeps all of them, and what they leave open is not kept. */
export function Rows({ step, rows, busy, notes, onAnswer, children }: { step: string; rows: Question[]; busy: boolean; notes?: React.ReactNode; onAnswer: (rows: (Answer & { id: string; asked: string })[]) => ReturnType<Act>; children?: React.ReactNode }) {
  // Kept in this browser until it is saved, taps and words alike.
  const [draft, setDraft] = useDraft(`first-${step}`);
  const mine = drafted(draft);
  const given = (q: Question): Given => ({ picked: q.answered ? q.picked : q.suggested, said: q.said, ends: q.day?.value ?? "", ...mine[q.id] });
  const write = (q: Question, change: Partial<Given>) => { setDraft(JSON.stringify({ ...mine, [q.id]: { ...given(q), ...change } })); setEmpty(false); };
  /** When the answers they began from were given. Null once they have seen that another window has others. */
  const [from, setFrom] = useState<Record<string, string | null> | null>(() => Object.fromEntries(rows.map(({ id, at }) => [id, at])));
  const [empty, setEmpty] = useState(false);
  const [half, setHalf] = useState(false);
  const dayBox = useRef<HTMLInputElement>(null);
  const open = (q: Question) => !given(q).picked.length && !given(q).said.trim();
  const give = async () => {
    if (busy) return;
    const cut = rows.some((q) => hasDay(q, given(q).picked[0])) && Boolean(dayBox.current?.validity.badInput);
    const nothing = rows.every((q) => !q.optional && open(q));
    setHalf(cut);
    setEmpty(nothing);
    if (cut || nothing) return;
    const saved = await onAnswer(rows.map((q) => { const { picked, said, ends } = given(q); return { id: q.id, asked: q.ask, picked, said, skipped: open(q), ...(hasDay(q, picked[0]) && { ends }), ...(from && { from: from[q.id] ?? null }) }; }));
    if (saved) setDraft("");
    if (saved === undefined) setFrom(null);
  };
  const press = () => { if (!isEcho()) void give(); };
  const keys = useCommand(!busy && { id: "open", title: "Next", main: true, run: press });
  return (
    <>
      <div className="grid gap-6">
        {rows.map((q) => {
          const { picked, said, ends } = given(q);
          const tap = (value: string) => write(q, { picked: picked.includes(value) ? picked.filter((one) => one !== value) : q.many ? [...picked, value].slice(-(q.most ?? Infinity)) : [value] });
          return (
            <section key={q.id} data-asks={q.id}>
              <h2 id={q.id} className="font-semibold">{q.row ?? q.ask}</h2>
              {q.hint && <p id={`${q.id}-hint`} className="mt-1 text-pretty text-sm text-quiet">{q.hint}</p>}
              {q.options.length > 0 && <div role="group" aria-label={q.ask} aria-describedby={q.hint ? `${q.id}-hint` : undefined} className={cn("mt-3 gap-2", step === "leads" || q.id === "next:size" ? "grid" : "flex flex-wrap")}>{q.options.map((option) => <Choice key={option.value} on={picked.includes(option.value)} many={q.many} disabled={busy} onClick={() => tap(option.value)}>{option.name}{q.id === "next:size" && <span className="ml-1 text-sm font-normal text-quiet"> {option.about}</span>}</Choice>)}</div>}
              {hasDay(q, picked[0]) && <div className="mt-4"><LastDay q={q} box={dayBox} value={ends} half={half} onDay={(day) => { write(q, { ends: day }); setHalf(false); }} /></div>}
              {q.box && <div className="mt-3"><Line aria-label={q.ask} placeholder={q.box} value={said} readOnly={busy} onChange={(event) => write(q, { said: event.target.value })} onSend={() => void give()} /></div>}
            </section>
          );
        })}
      </div>
      {empty && <InView className="mt-3"><p role="alert" className="text-sm font-medium text-problem">Pick at least one, or skip it.</p></InView>}
      {notes}
      <Foot><Button disabled={busy} aria-keyshortcuts={keys} onClick={press}>Next</Button>{children}</Foot>
    </>
  );
}
