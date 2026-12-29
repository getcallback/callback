"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "@/lib/use-router";
import { DeleteButton } from "@/components/interviews/delete-button";
import { Button } from "@/components/ui/button";
import { Press } from "@/components/ui/press";
import { Note } from "@/components/ui/note";
import { cn } from "@/lib/cn";
import { longDay } from "@/lib/interviews/words.mjs";
import { STOPPED } from "@/lib/stopped";
import type { Network } from "@/lib/you/types";

const EXPORT = "https://www.linkedin.com/mypreferences/d/download-my-data";
const SHOWN = 6;
const FORGET = { ask: "Forget them", sure: "Forget all of them?", press: "Forget them", going: "Forgetting", keep: "Keep them" };
const named = (people: string[]) => (people.length > 2 ? `${people[0]}, ${people[1]} and ${people.length - 2} more` : people.join(" and "));

/** The LinkedIn connections they may have added, and the companies with a job for them where one of those people works. */
export function PeopleWhoCanHelp({ network }: { network: Network | null }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);
  const [all, setAll] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const give = async (file?: File) => {
    if (!file || busy) return;
    setBusy(true);
    const res = await fetch("/api/you/people", { method: "POST", body: file }).catch(() => null);
    setBusy(false);
    setProblem(res?.ok ? null : ((await res?.json().catch(() => null)) as { error?: string } | null)?.error ?? STOPPED);
    if (res?.ok) router.refresh();
  };
  const input = <input ref={picker} type="file" accept=".csv,.zip" hidden onChange={(e) => { void give(e.target.files?.[0]); e.target.value = ""; }} />;

  if (!network) {
    return (
      <div className="max-w-reading" onDragOver={(event) => { event.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={(event) => { event.preventDefault(); setOver(false); void give(event.dataTransfer.files[0]); }}>
        <p>Show me who you know, and I tell you when one of them works where there is a job for you. On LinkedIn, <a href={EXPORT} target="_blank" rel="noreferrer" className="link">ask for a copy of your connections</a>: tick Connections, then Request archive. They email you a file, and you drop it here.</p>
        <div className={cn("mt-4 flex flex-wrap items-center justify-between gap-x-6 gap-y-3 press rounded-2xl border border-dashed px-5 py-4", over ? "border-accent bg-wash" : "border-edge/60 hover:bg-soft")}>
          <p>{busy ? "Reading it" : "Drop the file here, just as it came."}</p>
          {input}
          <Button variant="secondary" disabled={busy} onClick={() => picker.current?.click()}>Choose a file</Button>
        </div>
        {problem && <Note kind="problem" title={problem} className="mt-4" />}
        <p className="mt-3 text-sm text-quiet">I keep names, companies, job titles and profile links on this computer, and leave the email addresses out. For a message to one of them, Claude reads that name, title and company. You send it yourself.</p>
      </div>
    );
  }
  const { companies, total, at, more } = network;
  return (
    <div className="max-w-reading">
      <p>{companies.length ? `You know someone at ${companies.length} ${companies.length === 1 ? "company that has" : "companies that have"} a job for you.` : "None of your connections work at a company that has a job for you right now. I check again whenever I find new jobs."}</p>
      {companies.length > 0 && (
        <ul className="-mx-3 mt-1">
          {(all ? companies : companies.slice(0, SHOWN)).map(({ name, people }) => (
            <li key={name}><Link href={`/companies?company=${encodeURIComponent(name)}`} className="row grid min-h-11 items-baseline gap-x-6 text-sm sm:grid-cols-names"><span className="font-medium wrap-anywhere">{name}</span><span className="text-quiet wrap-anywhere">{named(people)}</span></Link></li>
          ))}
        </ul>
      )}
      {!all && companies.length > SHOWN && <Button variant="ghost" className="-ml-4 mt-1" onClick={() => setAll(true)}>Show all {companies.length}</Button>}
      {more > 0 && <p className="mt-3">You know three or more people at {more === 1 ? "one company" : `${more} companies`} where I do not look for jobs yet. <Link href="/settings#where" className="link">{more === 1 ? "See it" : "See them"}</Link></p>}
      {problem && <Note kind="problem" title={problem} className="mt-4" />}
      <div className="mt-3 flex flex-wrap items-center gap-x-4 text-sm">
        {input}
        <span className="text-quiet">From your {total === 1 ? "one connection" : `${total.toLocaleString("en-IN")} connections`}, as of {longDay(at)}.</span>
        <Press type="button" disabled={busy} onClick={() => picker.current?.click()} className="min-h-11 link">Bring a newer file</Press>
        <DeleteButton url="/api/you/people" words={FORGET} onDeleted={() => router.refresh()} onProblem={setProblem} />
      </div>
    </div>
  );
}
