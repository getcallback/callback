"use client";

import { useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/field";
import { Note } from "@/components/ui/note";
import { cn } from "@/lib/cn";
import { useDraft } from "@/lib/use-draft";
import { fieldsOf, inFile, NotLikeThat, withFields, wordsOf } from "@/lib/you/fields.mjs";
import type { Entry } from "@/lib/you/types";
import { send } from "./post";
import { WorkFields, type Shown } from "./work-fields";

type Draft = Entry & { on: boolean; /** What they changed in a thing of several lines, such as a whole job. */ fields?: Shown[] };
/** What is on their CV now, and what is only in their history, because the page has no place for it. */
export type Added = { added: string[]; kept: string[]; /** How many CVs that are not sent yet it would help. Null where the page offers to write them again itself. */ cvs: number | null };

/** The exact lines I would write, each to change or leave out. Only their press puts one on the CV. `onNone` comes to null or false when that did not work. `talk`: they come from the talk about their work. `found`: I found them myself, and a new one goes into their history alone. `quiet`: the page has its one green button already. */
export function Lines({ entries, talk = false, found = false, quiet = false, onAdded, onNone, children }: { entries: Entry[]; talk?: boolean; found?: boolean; quiet?: boolean; onAdded: (added: Added) => void; onNone: () => unknown; children?: React.ReactNode }) {
  // Under the line as I proposed it, so that it finds its place again after a reload and beside other lines.
  const [kept, keep] = useDraft(`lines-${talk ? "talk" : found ? "found" : "told"}`, undefined, "{}");
  const changes = JSON.parse(kept) as Record<string, Partial<Draft>>;
  const drafts: Draft[] = entries.map((entry) => ({ ...entry, on: true, ...changes[entry.entry] }));
  const edit = (line: string, change: Partial<Draft>) => keep(JSON.stringify({ ...changes, [line]: { ...changes[line], ...change } }));
  /** They have said yes or no to these. */
  const settle = () => keep(JSON.stringify(Object.fromEntries(Object.entries(changes).filter(([line]) => !entries.some(({ entry }) => entry === line)))));
  const [adding, setAdding] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const picked = drafts.filter((d) => d.on);
  /** A line without its tick is a no: I keep it, so that no employer reads it. */
  const put = async (picked: Draft[]) => {
    let written: Omit<Entry, "facts">[];
    try {
      written = picked.map(({ section, role, title, entry, instead, fields }) => ({ section, role, title, entry: fields ? withFields(entry, fields, section) : entry, instead }));
    } catch (err) {
      if (!(err instanceof NotLikeThat)) throw err;
      return setProblem(err.message);
    }
    setAdding(true);
    const { data, error } = await send<Added>("/api/you/add", { talk, found: found ? entries.map(({ entry }) => entry) : undefined, left: entries.filter((_, i) => !picked.includes(drafts[i])).map(({ entry }) => entry), entries: written }, "PUT");
    setAdding(false);
    setProblem(error);
    return data;
  };
  const add = async () => { const data = await put(picked); if (data) { settle(); onAdded(data); } };
  const none = async () => { if (!await put([])) return; const left = await onNone(); if (left !== null && left !== false) settle(); };
  return (
    <>
      <p>{found ? "I keep a line under Your work, and use it in every CV for a job that asks for it." : "Nothing goes on your CV until you add it."} Change any word, and deselect a line that no employer should read.</p>
      <ol role="list" className="rows mt-1">{drafts.map((draft, i) => <Line key={i} draft={draft} proposed={entries[i].entry} onEdit={(change) => edit(entries[i].entry, change)} />)}</ol>
      {children}
      {problem && <Note kind="problem" title={problem} className="mt-4" />}
      <div className="mt-6 flex flex-wrap gap-2">
        <Button variant={quiet ? "secondary" : "primary"} onClick={add} disabled={!picked.length || adding}>{adding ? "Adding" : !found ? "Put on my CV" : picked.length === 1 ? "Add this line" : `Add these ${picked.length} lines`}</Button>
        <Button variant="ghost" disabled={adding} onClick={none}>{entries.length === 1 ? "Leave it out" : "Leave them all out"}</Button>
      </div>
    </>
  );
}

/** The dash that marks a line in the file, and the name of a project, which stands above it. Neither is anything they have to read or keep. */
const nameIn = (line: string) => line.match(/^- (?:\*\*[^*]+\*\*(?: \([^)]*\))? -- )?/)?.[0] ?? "";

/** `proposed`: the line as I wrote it, whose bold words stay bold while they change others. */
function Line({ draft, proposed, onEdit }: { draft: Draft; proposed: string; onEdit: (change: Partial<Draft>) => void }) {
  const [place, title, project] = draft.role?.split(" | ") ?? [];
  const kept = nameIn(proposed);
  return (
    <li>
      <label className="flex gap-3 font-semibold finger:py-3">
        <input type="checkbox" checked={draft.on} onChange={(e) => onEdit({ on: e.target.checked })} className="mt-1" />
        <span className={cn("min-w-0", !draft.on && "opacity-55")}>{draft.title}<span className="sr-only">, </span> <span className="font-normal text-quiet">goes under {title ? `${project ?? title}, ${place.split(" -- ")[0]}` : draft.section}</span></span>
      </label>
      <div className={cn("pl-8", !draft.on && "opacity-55")}>
        {draft.instead && <p className="mt-2 text-sm text-quiet">Your CV says now: {wordsOf(draft.instead.slice(nameIn(draft.instead).length))}</p>}
        {proposed.includes("\n") ? <fieldset disabled={!draft.on} aria-label={`The lines for ${draft.title}`} className="mt-2"><WorkFields fields={draft.fields ?? fieldsOf(proposed, draft.section)} part={draft.section} onChange={(fields) => onEdit({ fields })} /></fieldset>
          : <Textarea aria-label={`The ${draft.instead ? "new line" : "line"} for ${draft.title}`} value={wordsOf(draft.entry.slice(kept.length))} disabled={!draft.on} onChange={(e) => onEdit({ entry: kept + inFile(proposed.slice(kept.length), e.target.value) })} rows={Math.min(12, Math.ceil(draft.entry.length / 62) + 1)} className="mt-2 min-h-0 field-sizing-content text-sm" />}
        <details className="mt-1 text-sm">
          <summary className="font-medium text-link">Where each fact came from<span className="sr-only">, for {draft.title}</span></summary>
          <ul role="list" className="space-y-2">{draft.facts.map((fact) => <li key={fact.fact}>{fact.fact}<q className="block border-l-2 border-line pl-4 text-quiet">{fact.quote}</q></li>)}</ul>
        </details>
      </div>
    </li>
  );
}

/** Three names say more than a number, and ten do not. */
const listed = (titles: string[]) => (titles.length > 3 ? `${titles.length} lines` : titles.join(", "));
/** What came of their press. */
export const AddedNote = ({ added: { added, kept, cvs } }: { added: Added }) => (
  <Note kind="good" className="mb-4" title={added.length ? `On your CV now: ${listed(added)}.` : kept.length ? `Under Your work now: ${listed(kept)}.` : "Your CV already says that, so I added nothing."} action={<Link href="/you/cv" className="min-h-8 link text-sm">{added.length ? "See it on your CV" : "Open your CV"}</Link>}>
    {added.length > 0 && <p>Every CV I write from now on starts from it.{kept.length > 0 && ` I keep ${listed(kept)} under Your work, and use it where a job asks for it.`}</p>}
    {!added.length && kept.length > 0 && <p>I use {kept.length === 1 ? "it" : "each one"} in the CVs I write for a job that asks for it.</p>}
    {added.length + kept.length > 0 && cvs !== null && <p>{cvs ? <><Link href="/you/work" className="link">{cvs === 1 ? "A CV you have not sent yet" : `${cvs} CVs you have not sent yet`}</Link> could use it too.</> : "The CVs I have already written stay as they are."}</p>}
  </Note>
);
