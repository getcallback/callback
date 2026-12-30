"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/field";
import { Note } from "@/components/ui/note";
import { sends } from "@/components/ui/press";
import { Source } from "@/components/ui/source";
import type { DidFirst } from "@/lib/agent/types";
import { useDraft } from "@/lib/use-draft";
import { useOnce } from "@/lib/use-once";
import { onDay } from "./band";

/** One thing they can do before they write to somebody there, and what came of it in their own words. `name`: what their unsaved words are kept under. `save` gives back what went wrong. */
export function SmallFirst({ heading: Heading = "h3", name, first, did, save }: { heading?: "h3" | "h4"; name: string; first: { what: string; where: string } | null | undefined; did: DidFirst | null | undefined; save: (did: { words: string; link: string } | null) => Promise<string | null> }) {
  const [open, setOpen] = useState(false);
  const [words, setWords] = useDraft(`did-${name}`);
  const [link, setLink] = useDraft(`did-link-${name}`);
  const [problem, setProblem] = useState<string | null>(null);
  const once = useOnce();
  const keep = (next: { words: string; link: string } | null) => once(async () => {
    const wrong = await save(next);
    setProblem(wrong);
    if (wrong) return;
    setOpen(false);
    // Undo opens the same two lines again with what they had written.
    setWords(next ? "" : did?.words ?? "");
    setLink(next ? "" : did?.link ?? "");
  });
  if (!first && !did) return null;
  return (
    <section className="rounded-2xl bg-soft px-5 py-4 text-sm">
      <Heading className="font-semibold">Something small first</Heading>
      <p className="mt-1 text-pretty">{did?.what ?? first?.what} {!did && first && <Source href={first.where} />}</p>
      {did ? (
        <>
          <p className="mt-2 text-pretty break-words">You did it {onDay(new Date(did.at).toLocaleDateString("en-CA"))}: “{did.words}” {did.link && <Source href={did.link} />}</p>
          <p className="mt-1 text-quiet">What I write to them from now on can say so, in your words.</p>
          <Button size="sm" variant="ghost" className="-ml-3 mt-2" aria-label="Undo that you did it" onClick={() => keep(null)}>Undo</Button>
        </>
      ) : (
        <>
          <p className="mt-1 text-quiet">About an evening, and yours to do or to leave. It may show them more than a letter can.</p>
          {open ? (
            <form className="mt-3 space-y-3" onSubmit={sends(() => keep({ words, link }))}>
              <Field label="What came out"><Input autoFocus required maxLength={600} value={words} onChange={(e) => setWords(e.target.value)} /></Field>
              <Field label="A link to it, if there is one"><Input inputMode="url" maxLength={500} value={link} onChange={(e) => setLink(e.target.value)} /></Field>
              <div className="flex flex-wrap gap-2"><Button type="submit" size="sm" variant="secondary">Save</Button><Button size="sm" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button></div>
            </form>
          ) : <Button size="sm" variant="secondary" className="mt-3" onClick={() => setOpen(true)}>I did it</Button>}
        </>
      )}
      {problem && <Note className="mt-3" kind="problem" title={problem} />}
    </section>
  );
}
