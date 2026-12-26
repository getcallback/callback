"use client";

import Link from "next/link";
import { useState } from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import { OneQuestion } from "@/components/you/one-question";
import { useTalk } from "@/components/you/use-talk";
import { count } from "./looking";
import { Title } from "./title";

/** While I look for the first job: up to three questions about their best work, and then, once, the ways to bring in the rest of it: I look for it, or I ask. */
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
  if (view.later) return null;
  return (
    <section className="mb-10 mt-10">
      <Title level="h2">What have you done that your CV does not say?</Title>
      <p className="mt-3 text-pretty text-quiet">There may be projects, papers, courses, or something that changed because of your work. I can look for it in your GitHub or a folder, and you say what I may read.{view.offer && " Or I ask you, for about ten minutes."} It can wait, under Your work on the You page.</p>
      <div className="mt-6 flex flex-wrap gap-2">
        <Link href="/you/work#look" className={buttonVariants()}>Help me find it</Link>
        {view.offer && <Link href="/you/talk" className={buttonVariants({ variant: "secondary" })}>Ask me</Link>}
        <Button variant="ghost" disabled={busy} onClick={() => act({ do: "later" })}>Not now</Button>
      </div>
    </section>
  );
}
