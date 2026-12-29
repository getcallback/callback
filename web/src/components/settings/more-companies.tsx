"use client";

import { useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Note } from "@/components/ui/note";
import { askAgent, dropWork, stopWork, useWorkItem } from "@/components/job-list/use-work";
import { send } from "@/components/you/post";
import type { BrokenBoard, KnownCompany, NewCompany } from "@/lib/agent/types";
import type { Search } from "@/lib/you/types";
import { waitWords } from "@/lib/when-back.mjs";

const SHOWN = 5;
type Entry = { name: string; about: string };

/** Companies ticked from the start, and one button for all of them. */
function TickList({ title, intro, entries, action, busy: during, url, onDone }: { title: string; intro: string; entries: Entry[]; action: (n: number) => string; busy: string; url: string; onDone: (search: Search, n: number) => void }) {
  const [off, setOff] = useState<ReadonlySet<string>>(new Set());
  const [all, setAll] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const id = useId();
  const chosen = entries.filter(({ name }) => !off.has(name)).map(({ name }) => name);
  const flip = (name: string) => setOff((was) => { const next = new Set(was); if (!next.delete(name)) next.add(name); return next; });
  const go = async () => {
    setBusy(true);
    const { data, error } = await send<Search>(url, { names: chosen });
    setBusy(false);
    setProblem(error);
    if (data) onDone(data, chosen.length);
  };
  return (
    <section aria-labelledby={id} className="mb-6">
      <h3 id={id} className="font-semibold">{title}</h3>
      <p className="text-sm text-quiet">{intro}</p>
      <ul role="list" className="mt-1 divide-y divide-line">
        {(all ? entries : entries.slice(0, SHOWN)).map(({ name, about }) => (
          <li key={name}>
            <label className="row -mx-3 flex min-h-11 cursor-pointer items-center gap-3">
              <input type="checkbox" checked={!off.has(name)} aria-disabled={busy || undefined} onChange={() => { if (!busy) flip(name); }} />
              <span className="min-w-0 flex-1 @sentence:flex @sentence:items-baseline @sentence:justify-between @sentence:gap-4"><span className="block font-medium">{name}</span><span className="block text-sm text-quiet @sentence:text-right">{about}</span></span>
            </label>
          </li>
        ))}
      </ul>
      {problem && <Note kind="problem" title={problem} className="mt-3" />}
      <div className="mt-4 flex flex-wrap gap-2">
        <Button variant="secondary" disabled={busy || !chosen.length} onClick={go}>{busy ? during : action(chosen.length)}</Button>
        {entries.length > SHOWN && <Button variant="ghost" onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${entries.length}`}</Button>}
      </div>
    </section>
  );
}

const WRONG: Record<BrokenBoard["kind"], (board: BrokenBoard) => string> = {
  moved: () => "It moved, and I found the new page",
  gone: () => "The page is gone",
  unreadable: () => "I cannot read this page, so I never check it",
  other: ({ owner }) => `The page belongs to ${owner}`,
};

/** Pages on the list that stopped working, or were never theirs. Nothing here when all is well. */
export function BrokenBoards({ boards, onDone }: { boards: BrokenBoard[]; onDone: (search: Search) => void }) {
  if (!boards.length) return null;
  const n = boards.length;
  return <TickList title={n === 1 ? "One job page needs fixing" : `${n} job pages need fixing`} intro="I use the new page where there is one, and stop checking the others. Deselect any you do not want me to change."
    entries={boards.map((board) => ({ name: board.name, about: WRONG[board.kind](board) }))} action={(count) => (count ? `Fix ${count === 1 ? "it" : `these ${count}`}` : "Fix them")} busy="Fixing" url="/api/companies/boards" onDone={onDone} />;
}

/** Companies that had a good job I met elsewhere, and ones where they know people. Those without a job page I know open their own page, where I look for it. */
export function NewCompanies({ onDone }: { onDone: (search: Search) => void }) {
  const [{ companies, known }, setFound] = useState<{ companies: NewCompany[]; known: KnownCompany[] }>({ companies: [], known: [] });
  const [tries, setTries] = useState(0);
  useEffect(() => {
    let live = true;
    // Only a suggestion, so a failure leaves the page as it is.
    fetch("/api/companies/new").then((res) => (res.ok ? res.json() : { companies: [], known: [] })).then((body) => { if (live) setFound(body); }, () => {});
    return () => { live = false; };
  }, [tries]);
  const [ready, unknown] = [known.filter(({ entries }) => entries), known.filter(({ entries }) => !entries)];
  /** How many they just added, said where the list was, and where the keyboard goes on from. */
  const [added, setAdded] = useState(0);
  const said = useRef<HTMLDivElement>(null);
  if (!companies.length && !known.length && !added) return null;
  const add = (search: Search, n: number) => {
    setTries((n) => n + 1);
    setAdded(n);
    onDone(search);
    requestAnimationFrame(() => said.current?.focus());
  };
  return (
    <div className="mt-6">
      <div ref={said} tabIndex={-1} className="focus:outline-none">{added > 0 && <Note inText kind="good" className="mb-6" title={added === 1 ? "I am watching one more company." : `I am watching ${added} more companies.`} />}</div>
      {companies.length > 0 && <TickList title="Companies I would add" intro="Each had a job that fits you, and I do not check its own job page yet."
        entries={companies.map(({ name, score, jobs }) => ({ name, about: jobs === 1 ? `One job, a ${score.toFixed(1)} match` : `${jobs} jobs, the best a ${score.toFixed(1)} match` }))} action={watch} busy="Adding" url="/api/companies/new" onDone={add} />}
      {ready.length > 0 && <TickList title="Companies where you know people" intro="I do not look for jobs there yet, and a job is easier to get where someone knows you."
        entries={ready.map(({ name, people }) => ({ name, about: `You know ${people} people there` }))} action={watch} busy="Adding" url="/api/companies/new" onDone={add} />}
      {unknown.length > 0 && <WithoutPage companies={unknown} also={ready.length > 0} />}
    </div>
  );
}
const watch = (count: number) => (count ? `Watch ${count === 1 ? "it" : `these ${count}`}` : "Watch them");

function WithoutPage({ companies, also }: { companies: KnownCompany[]; also: boolean }) {
  const [all, setAll] = useState(false);
  const id = useId();
  return (
    <section aria-labelledby={id} className="mb-6">
      <h3 id={id} className="font-semibold">{also ? "You know people at these too" : "Companies where you know people"}</h3>
      <p className="text-sm text-quiet">I do not know their job pages. Open one and press Watch, and I look for it.</p>
      <ul role="list" className="mt-1 divide-y divide-line">
        {(all ? companies : companies.slice(0, SHOWN)).map(({ name, people }) => (
          <li key={name}><Link href={`/companies?company=${encodeURIComponent(name)}`} className="row -mx-3 block min-h-11 @sentence:flex @sentence:items-center @sentence:justify-between @sentence:gap-4"><span className="block font-medium">{name}</span><span className="block text-sm text-quiet">You know {people} people there</span></Link></li>
        ))}
      </ul>
      {companies.length > SHOWN && <Button variant="ghost" className="mt-3" onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${companies.length}`}</Button>}
    </section>
  );
}

const SUBJECT = "every company";

/** The long search, past the companies on the list. */
export function LookWider() {
  const item = useWorkItem("wider", SUBJECT);
  const [problem, setProblem] = useState<string | null>(null);
  const [stopping, setStopping] = useState(false);
  const live = item?.status === "queued" || item?.status === "running";
  const stop = async () => {
    setStopping(true);
    if (item!.status === "queued") await dropWork(item!.id);
    else setProblem(await stopWork(item!.id));
    setStopping(false);
  };
  const found = item?.status === "done" ? Number(item.result?.found ?? 0) : null;
  return (
    <section aria-label="Look at more companies" className="mb-6">
      <p>I can also go once through about 15,000 more companies. That is a big download and takes about an hour, and you can use Callback meanwhile.</p>
      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
        {/* One button for both, so it keeps the focus. */}
        <Button variant="secondary" aria-disabled={stopping || undefined} onClick={stopping ? undefined : live ? stop : async () => setProblem(await askAgent("wider", SUBJECT, "Looking at more companies"))}>{stopping ? "Stopping" : live ? "Stop looking" : "Look at more companies"}</Button>
        {/* It counts while I look. That is said once, when it begins, and not at every number. */}
        <p role="status" className="text-sm text-quiet">{live ? <span data-said aria-live="off">{item.step ?? "I will start in a moment"}</span> : item?.stopped ? item.error : item?.status === "waiting" ? waitWords(item.error) : found === null ? "" : found ? `Last time I found ${found} new ${found === 1 ? "job" : "jobs"}.` : "Last time I found nothing new."}{found !== null && item?.result?.note ? ` ${item.result.note}` : ""}</p>
      </div>
      {(problem ?? (item?.status === "failed" && !item.stopped ? item.error : null)) && <Note kind="problem" title={problem ?? item?.error ?? ""} className="mt-3" />}
    </section>
  );
}
