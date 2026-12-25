"use client";

import Link from "next/link";
import { useState } from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import { OneQuestion } from "@/components/you/one-question";
import { useTalk } from "@/components/you/use-talk";
import { count } from "./looking";
import { Title } from "./title";

/** While I look for the first job: up to three questions about their best work, and then, once, the talk about the rest of it. */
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
  if (view.planning) return quick.length > 0 && <p role="status" className="mt-10 text-quiet">Thank you. I am thinking about what else to ask.</p>;
  if (!view.offer) return null;
  return (
    <section className="mb-10 mt-10">
      <Title level="h2">Do you have ten minutes to tell me about your work?</Title>
      <p className="mt-3 text-pretty text-quiet">Employers look for what changed because of you. Your CV does not say it everywhere, and only you know it. Stop at any moment, or do it later, on the You page.</p>
      <div className="mt-6 flex flex-wrap gap-2">
        <Link href="/you/talk" className={buttonVariants()}>Start</Link>
        <Button variant="ghost" disabled={busy} onClick={() => act({ do: "later" })}>Not now</Button>
      </div>
    </section>
  );
}
