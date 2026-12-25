"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Note } from "@/components/ui/note";
import { send } from "@/components/you/post";
import { focusHere } from "@/lib/use-opener";

type Title = { title: string; why: string };

/** Titles the user could win and is not searching for. Each one is added only when they press Add. `has`: the ones they have now. */
export function MoreTitles({ has, onAdd }: { has: string[]; onAdd: (title: string) => Promise<string | null> }) {
  const [titles, setTitles] = useState<Title[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const look = async () => {
    setBusy("look");
    const { data, error } = await send<{ titles: Title[] }>("/api/you/titles", {});
    setBusy(null);
    setProblem(error ?? null);
    if (data) setTitles(data.titles);
  };
  const add = async (title: string) => {
    setBusy(title);
    setProblem(await onAdd(title));
    setBusy(null);
  };
  return (
    <div className="mt-1" aria-live="polite">
      {problem && <Note kind="problem" title={problem} className="mb-3" />}
      {titles?.length === 0 && <p className="text-sm">Your search already has every title that suits you.</p>}
      {titles && titles.length > 0 && (
        <ul className="rows mb-3">
          {titles.map(({ title, why }) => (
            <li key={title} className="flex items-start justify-between gap-6">
              <div><p className="font-semibold">{title}</p><p className="text-sm">{why}</p></div>
              {has.includes(title) ? <p ref={focusHere} tabIndex={-1} aria-live="off" className="min-h-8 content-center text-sm font-medium text-good focus-visible:outline-none!">Added</p> : <Button size="sm" variant="secondary" disabled={busy !== null} onClick={() => void add(title)} aria-label={`Add ${title}`}>Add</Button>}
            </li>
          ))}
        </ul>
      )}
      {!titles?.length && <Button size="sm" variant="ghost" className="-ml-3" disabled={busy !== null} onClick={() => void look()}>{busy === "look" ? "Reading your history" : "Suggest more titles"}</Button>}
    </div>
  );
}
