"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import type { LeftOut as Left } from "@/lib/agent/types";
import { capital, ended } from "@/lib/typeset.mjs";
import { whenBack } from "@/lib/when-back.mjs";
import { askAgent, useWorkItem } from "./use-work";

/** They stop typing before I look again. */
const TYPED_MS = 300;

/** The jobs I left out by their title or by the years they ask for, each with the reason. There can be thousands, so nothing is asked for before this is open. `query`: what they search the page for, when it has a search (`searched`). `none`: no list has it, so it may be here. */
export function LeftOut({ query, searched, none, onPick }: { query: string; searched: boolean; none: boolean; onPick: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  useEffect(() => { if (none) setOpen(true); }, [none]);
  const [left, setLeft] = useState<Left | null>(null);
  const [failed, setFailed] = useState(false);
  const [again, setAgain] = useState(0);
  const loaded = left !== null;
  useEffect(() => {
    if (!open) return;
    const stop = new AbortController();
    const timer = setTimeout(async () => {
      const found = await fetch(`/api/jobs/left-out?q=${encodeURIComponent(query)}`, { signal: stop.signal }).then((res) => (res.ok ? (res.json() as Promise<Left>) : null)).catch(() => null);
      if (stop.signal.aborted) return;
      setFailed(!found);
      if (found) setLeft(found);
    }, loaded ? TYPED_MS : 0);
    return () => { clearTimeout(timer); stop.abort(); };
  }, [open, query, again]); // eslint-disable-line react-hooks/exhaustive-deps -- what has just loaded is no reason to load it again
  const more = left ? left.total - left.jobs.length : 0;
  return (
    <details open={open} onToggle={(event) => setOpen(event.currentTarget.open)} className="mt-6 border-t border-line pt-2">
      <summary className="text-sm font-semibold">Jobs I left out</summary>
      <p className="text-sm text-quiet">I went by the title, or by the years they ask for. When you change what you want, I look again at the last 30 days.</p>
      {failed ? <p role="alert" className="mt-3 text-sm font-medium text-problem">That did not load. <button type="button" onClick={() => { setFailed(false); setAgain(again + 1); }} className="link finger:min-h-11">Try again</button></p>
        : !left ? <p className="mt-3 text-sm text-quiet">One moment.</p>
        : <>
          {/* No status: the list above has said what the search found. */}
          <p className="mt-3 text-sm text-quiet">{!left.total ? (query ? `Nothing left out has “${query}” in it.` : "There are none now.") : more > 0 ? `The newest ${left.jobs.length} of ${left.total.toLocaleString("en-IN")}.${searched ? " The search at the top finds the others." : ""}` : null}</p>
          <ul role="list" className="rows">{left.jobs.map((job) => <OneLeft key={job.id} job={job} onPick={onPick} />)}</ul>
        </>}
    </details>
  );
}

function OneLeft({ job: { id, title, company, place, why }, onPick }: { job: Left["jobs"][number]; onPick: (id: string) => void }) {
  const item = useWorkItem("reread", id);
  const [problem, setProblem] = useState<string | null>(null);
  const name = company ? `${title} at ${company}` : title;
  const wrong = problem ?? (item?.status === "failed" ? item.error : null);
  return (
    <li className="text-sm wrap-anywhere">
      <p className="font-medium">{title}</p>
      <p className="text-xs text-quiet">{[company, place].filter(Boolean).join(", ")}</p>
      {why && <p className="mt-1">{ended(capital(why))}</p>}
      {wrong && <p role="alert" className="mt-1 font-medium text-problem">{wrong}</p>}
      {item?.status === "done" ? <button type="button" onClick={() => onPick(String(item.result?.job ?? id))} className="link mt-1 finger:min-h-11">See the job</button>
        : item && item.status !== "failed" ? <p data-said className="mt-1 text-quiet">{item.status === "waiting" ? `${item.error} I read it ${whenBack(item.error)}.` : `${item.step ?? "I read it next"}.`}</p>
        : <Button size="sm" variant="secondary" className="mt-2" aria-label={`Read it: ${name}`} onClick={async () => setProblem(await askAgent("reread", id, `Reading ${name}`))}>Read it for me</Button>}
    </li>
  );
}
