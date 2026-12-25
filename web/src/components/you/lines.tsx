"use client";

import { useId, useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/field";
import { Note } from "@/components/ui/note";
import { cn } from "@/lib/cn";
import type { Entry } from "@/lib/you/types";
import { send } from "./post";

type Draft = Entry & { on: boolean };
/** What is on their CV now, and what is only in their history, because the page has no place for it. */
export type Added = { added: string[]; kept: string[] };

/** The exact lines I would write, each to change or leave out. Only their press puts one on the CV. `talk`: they come from the talk about their work. */
export function Lines({ entries, talk = false, onAdded, onNone, children }: { entries: Entry[]; talk?: boolean; onAdded: (added: Added) => void; onNone: () => unknown; children?: React.ReactNode }) {
  const [drafts, setDrafts] = useState<Draft[]>(() => entries.map((entry) => ({ ...entry, on: true })));
  const [adding, setAdding] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const picked = drafts.filter((d) => d.on);
  const add = async () => {
    setAdding(true);
    const { data, error } = await send<Added>("/api/you/add", { talk, entries: picked.map(({ section, role, title, entry, instead }) => ({ section, role, title, entry, instead })) }, "PUT");
    setAdding(false);
    setProblem(error ?? null);
    if (data) onAdded(data);
  };
  return (
    <>
      <p>Nothing goes on your CV until you press the button. Change any word, or take out the tick beside a line you do not want.{drafts.some(({ entry }) => entry.slice(nameIn(entry).length).includes("**")) && " The ** signs only mark bold words, so leave them as they are."}</p>
      <ol className="rows mt-1">{drafts.map((draft, i) => <Line key={i} draft={draft} onEdit={(change) => setDrafts((all) => all.map((d, at) => (at === i ? { ...d, ...change } : d)))} />)}</ol>
      {children}
      {problem && <Note kind="problem" title={problem} className="mt-4" />}
      <div className="mt-6 flex flex-wrap gap-2">
        <Button onClick={add} disabled={!picked.length || adding}>{adding ? "Adding" : "Put on my CV"}</Button>
        <Button variant="ghost" disabled={adding} onClick={onNone}>Do not add anything</Button>
      </div>
    </>
  );
}

/** The dash that marks a line in the file, and the name of a project, which stands above it. Neither is anything they have to read or keep. */
const nameIn = (line: string) => line.match(/^- (?:\*\*[^*]+\*\*(?: \([^)]*\))? -- )?/)?.[0] ?? "";

function Line({ draft, onEdit }: { draft: Draft; onEdit: (change: Partial<Draft>) => void }) {
  const id = useId();
  const [place, title, project] = draft.role?.split(" | ") ?? [];
  const kept = nameIn(draft.entry);
  return (
    <li className="flex gap-3">
      <input id={id} type="checkbox" checked={draft.on} onChange={(e) => onEdit({ on: e.target.checked })} className="mt-1" />
      <div className={cn("min-w-0 flex-1", !draft.on && "opacity-55")}>
        <label htmlFor={id} className="block font-semibold">{draft.title} <span className="font-normal text-quiet">goes under {title ? `${project ?? title}, ${place.split(" -- ")[0]}` : draft.section}</span></label>
        {draft.instead && <p className="mt-2 text-sm text-quiet">Your CV says now: {draft.instead.slice(nameIn(draft.instead).length).replaceAll("**", "")}</p>}
        <Textarea aria-label={`The ${draft.instead ? "new line" : "lines"} for ${draft.title}`} value={draft.entry.slice(kept.length)} disabled={!draft.on} onChange={(e) => onEdit({ entry: kept + e.target.value })} rows={Math.min(12, Math.ceil(draft.entry.length / 62) + draft.entry.split("\n").length)} className="mt-2 min-h-0 field-sizing-content text-sm" />
        <details className="mt-1 text-sm">
          <summary className="font-medium text-link">Where each fact came from</summary>
          <ul className="space-y-2">{draft.facts.map((fact) => <li key={fact.fact}>{fact.fact}<q className="block border-l-2 border-line pl-4 text-quiet">{fact.quote}</q></li>)}</ul>
        </details>
      </div>
    </li>
  );
}

/** What came of their press. */
export const AddedNote = ({ added: { added, kept } }: { added: Added }) => (
  <Note kind="good" className="mb-4" title={added.length ? `On your CV now: ${added.join(", ")}.` : kept.length ? `Kept with your history: ${kept.join(", ")}.` : "Your CV already says that, so I added nothing."} action={<Link href="/you/cv" className="min-h-8 link text-sm">{added.length ? "See it on your CV" : "Open your CV"}</Link>}>
    {added.length > 0 && `Every CV I write from now on starts from it. The ones I have already written stay as they are.${kept.length ? ` Your CV page has no place for this, so I keep it with your history and use it where a job asks for it: ${kept.join(", ")}.` : ""}`}
    {!added.length && kept.length > 0 && "Your CV page has no place for it. I use it in the CVs I write for a job that asks for it."}
  </Note>
);
