"use client";

import { useState } from "react";
import { OneQuestion } from "@/components/you/one-question";
import { useTalk } from "@/components/you/use-talk";
import { count } from "./looking";

/** While I look for the first job: up to three questions about their best work. The rest of the talk is offered on Today, days later. */
export function Quick() {
  const { view, busy, error, act } = useTalk(null);
  /** One they went back to. */
  const [at, setAt] = useState<string | null>(null);
  const [moved, setMoved] = useState(false);
  const go = (id: string | null) => { setMoved(true); setAt(id); };
  if (!view) return null;
  const quick = view.questions.filter((q) => q.quick);
  const open = quick.filter((q) => q.state === "open");
  const q = quick.find(({ id }) => id === at) ?? open[0];
  if (q) {
    const place = quick.indexOf(q);
    const nth = !view.planning && count(quick, q.id); // more may come while I choose
    return (
      <section aria-label="Quick questions about your work" className="mb-10 mt-10">
        <OneQuestion key={q.id} level="h2" q={q} place={`A quick question for your first CV${nth ? `, ${nth}` : ""}`} first={false} moved={moved} busy={busy} error={error} act={act} onBack={place > 0 ? () => go(quick[place - 1].id) : undefined} onward={() => go(null)} />
      </section>
    );
  }
  return view.planning && quick.length > 0 && <p data-said data-wait className="at-work mt-10 text-quiet">Thank you. I am thinking about what else to ask.</p>;
}
