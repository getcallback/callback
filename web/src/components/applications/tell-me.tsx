"use client";

import { useState } from "react";
import { useRouter } from "@/lib/use-router";
import { askAgent, refresh, useWork } from "@/components/job-list/use-work";
import { Button } from "@/components/ui/button";
import { Changed } from "@/components/ui/changed";
import { Field, Textarea } from "@/components/ui/field";
import { Note } from "@/components/ui/note";
import { send } from "@/components/you/post";
import type { Kit } from "@/lib/agent/types";
import { useOpener } from "@/lib/use-opener";
import { useRewrite } from "@/lib/use-rewrite";

type Told = NonNullable<Kit["cv"]>["told"];
const SAY = { need: "I have done this", doubt: "I can answer this" };

/** One box beside a gap in the CV. What they say goes into their history, and the CV is written again with it. */
export function TellMe({ n, about, as, told = [] }: { n: string; about: string; as: keyof typeof SAY; told?: Told }) {
  const router = useRouter();
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<{ error: string; now?: string } | null>(null);
  const said = told.find((entry) => entry.about === about && !entry.gone);
  const { text: words, from, write, drop, open, setOpen } = useRewrite(`told-${n}-${about}`, said?.words ?? "");
  const opener = useOpener(open);
  if (said && !open) {
    return (
      <div data-said className="w-full text-sm text-quiet">
        <p>You told me: &ldquo;{said.words}&rdquo;</p>
        <p>{said.done ? "It is under Your work now, but no line on this page proves it yet. If there is more, tell me." : "It goes on the page next."}</p>
        {said.done && <button ref={opener} type="button" onClick={() => setOpen(true)} aria-label={`Say more: ${about}`} className="link min-h-11 @reading:min-h-8">Say more</button>}
      </div>
    );
  }
  if (!open) return <button ref={opener} type="button" onClick={() => setOpen(true)} aria-label={`${SAY[as]}: ${about}`} className="link min-h-11 text-sm @reading:min-h-8">{SAY[as]}</button>;
  const close = () => { setOpen(false); setProblem(null); };
  const done = () => { drop(); close(); router.refresh(); };
  const save = async (began = from) => {
    setSaving(true);
    const { error, now } = await send("/api/questions", { n, [as]: about, words, from: began }, "PUT");
    if (!error) await refresh();
    setSaving(false);
    if (error) setProblem({ error, now });
    else done();
  };
  return (
    <form onSubmit={(event) => { event.preventDefault(); void save(); }} onKeyDown={(event) => { if (event.key === "Escape") close(); }} className="mt-3 w-full">
      <Field label="What did you do, where, and what changed because of it?" hint="One sentence, as it was. No number is needed, and an interviewer may ask about it." error={problem && problem.now === undefined ? problem.error : undefined}>
        <Textarea name="words" required rows={2} autoFocus value={words} onChange={(event) => write(event.target.value)} className="min-h-0" />
      </Field>
      {problem?.now !== undefined && <Changed now={problem.now} onMine={() => void save(problem.now)} onOther={done} />}
      <div className="mt-3 flex flex-wrap gap-2">
        <Button type="submit" variant="secondary" disabled={saving}>{saving ? "Saving" : "Save"}</Button>
        <Button variant="ghost" onClick={close}>Cancel</Button>
      </div>
    </form>
  );
}

/** They told me something and the CV was not written again: Claude stopped halfway, or they answered a question of mine. Only their press starts it. */
export function NotOnPage({ told = [], letter, jobId, company }: { told?: Told; letter: boolean; jobId: string; company: string }) {
  const all = useWork();
  const work = all.filter((item) => item.subject === jobId && /^(cv|prepare)$/.test(item.kind));
  const [problem, setProblem] = useState<string | null>(null);
  if (!told.some((said) => !said.done) || !all.length || work.some((item) => /^(queued|running|waiting)$/.test(item.status))) return null;
  const again = async () => setProblem(await askAgent("cv", jobId, `${company}: CV`, { told: true }));
  return <Note title="What you told me is not on your CV for this job yet." action={<Button size="sm" variant="secondary" onClick={again}>Add it to this CV</Button>}>{problem ?? work.find((item) => item.kind === "cv")?.error ?? <>It is saved under Your work.{letter && <> The letter can say it too: <a href="#letter" className="link">ask for a change</a>.</>}</>}</Note>;
}
