"use client";

import { useState } from "react";
import { askAgent, useWorkItem } from "@/components/job-list/use-work";
import { SwitchAccount } from "@/components/settings/claude";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/field";
import { Note } from "@/components/ui/note";
import { cn } from "@/lib/cn";
import { TellMe } from "@/components/applications/tell-me";
import type { Kit } from "@/lib/agent/types";
import { byFacts, getAt, lineSaying, onlyListed } from "@/lib/cv-page/edits.mjs";
import { putOnPage, standing } from "@/lib/cv-page/left-out.mjs";
import { plain } from "@/lib/cv-page/paper.mjs";
import { BareLines } from "./line-panel";
import type { Cv, LeftOut } from "@/lib/cv-page/types";
import { useDraft } from "@/lib/use-draft";
import { whenBack } from "@/lib/when-back.mjs";

/** The agent starts from the saved CV, so edits that are not saved yet go along with the request. */
const withEdits = (wish: string, { candidate, summary, experience, projects, skills, awards, certifications }: Cv) => `${wish}\n\nThey have edited the page since it was saved. Start from this version instead of <cv_now>, and keep every line they did not ask about word for word:\n${JSON.stringify({ headline: candidate.title, summary, experience, projects, skills, awards, certifications })}`;

export function SidePanel({ n, cv, dirty, jobId, company, asks, told, leftOut, picked, onPick, onChange }: {
  n: string; cv: Cv; dirty: boolean; told: NonNullable<Kit["cv"]>["told"]; jobId: string; company: string; asks: { need: string; line: string | null }[]; leftOut: LeftOut[];
  picked: string | null; onPick: (need: string | null, path: string | null) => void; onChange: (cv: Cv, item: string) => void;
}) {
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const job = useWorkItem("cv", jobId);
  // Only a change they asked for here takes the words with it when it is done.
  const [wish, setWish] = useDraft(`cv-wish-${jobId}`, job?.input?.wish ? job.status : undefined);
  const busy = sending || job?.status === "queued" || job?.status === "running";

  const ask = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!wish.trim() || busy) return;
    setSending(true);
    const failed = await askAgent("cv", jobId, `${company}: change the CV`, { wish: dirty ? withEdits(wish.trim(), cv) : wish.trim() });
    setSending(false);
    setProblem(failed);
  };
  const askFor = (what: string) => {
    const line = `Put this back: ${what}`;
    if (!wish.includes(line)) setWish([wish.trim(), line].filter(Boolean).join("\n"));
    document.getElementById("cv-wish")?.focus();
  };

  const needs = asks.map(({ need, line }) => ({ need, path: lineSaying(cv, line), facts: byFacts(cv, line) }));
  const proven = needs.filter(({ path, facts }) => (path && !onlyListed(path)) || facts).length;
  return (
    <>
      <form onSubmit={ask} className="px-5 pb-6">
        <label htmlFor="cv-wish" className="text-base font-semibold">Ask for a change</label>
        <Textarea id="cv-wish" value={wish} onChange={(event) => setWish(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) void ask(event); }} placeholder="Start with my newest project, and take out the oldest one" className="mt-3 text-sm" />
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
          <Button type="submit" variant="secondary" aria-disabled={busy || !wish.trim()}>Rewrite</Button>
          <p role="status" className="min-w-0 flex-1 text-sm text-quiet">{busy ? `${job?.step ?? "Starting"}. It takes about a minute. The new page then replaces this one, and Undo brings yours back.` : ""}</p>
        </div>
        {problem && <Note kind="problem" title={problem} className="mt-4" />}
        {job?.status === "done" && !busy && !wish && Array.isArray(job.result?.not_done) && <Note title="I did not do all of it." className="mt-4">{(job.result.not_done as string[]).join(" ")}</Note>}
        {job?.status === "failed" && !busy && <Note kind="problem" title="I could not make that change." className="mt-4">{job.error}</Note>}
        {job?.status === "waiting" && <Note title={job.error!} className="mt-4" action={<SwitchAccount />}>I will continue with this {whenBack(job.error)}.</Note>}
      </form>

      {needs.length > 0 && (
        <section className="border-t border-line pt-6">
          <h2 className="px-5 text-base font-semibold">What the job asks for</h2>
          <p className="px-5 text-sm text-quiet">This page shows {proven} of the {needs.length} things they would like.</p>
          <ul role="list" className="mt-1 px-2">
            {needs.map(({ need, path, facts }) => {
              const on = Boolean(path) && picked === need;
              return (
                <li key={need}>
                  {path ? (
                    <button type="button" aria-pressed={on} onClick={() => onPick(on ? null : need, on ? null : path)} className="row block w-full text-left text-sm aria-pressed:bg-wash">
                      <span className="font-medium">{need}</span>
                      <span className={cn("line-clamp-2 text-xs", onlyListed(path) ? "text-careful" : "text-quiet")}>{onlyListed(path) ? "Only in your list of skills" : plain(getAt(cv, path))}</span>
                    </button>
                  ) : (
                    <div className="px-3 py-2 text-sm">
                      <span className="font-medium">{need}</span>
                      <span className={cn("block text-xs", facts ? "text-quiet" : "text-careful")}>{facts ? { dates: "Your dates show it", studies: "Your education shows it" }[facts] : "Nothing on the page proves this"}</span>
                      {/* What they say here has the page written again, from the one that is saved. */}
                      {!facts && (dirty ? <span className="block text-xs text-quiet">Have you done this? Save your edits, then tell me here.</span> : <TellMe n={n} about={need} as="need" told={told} />)}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <BareLines cv={cv} onPick={(path) => onPick(null, path)} />

      {leftOut.length > 0 && (
        <section className="pt-6">
          <h2 className="px-5 text-base font-semibold">What I left out</h2>
          <ul role="list" className="rows px-5">
            {leftOut.map(({ what, why, extra, link }) => {
              const state = standing(cv, what, extra);
              return (
                <li key={what} className="text-sm">
                  <span className="font-medium">{what}</span>
                  <span className="block text-xs text-quiet">{why}</span>
                  {state === "on" ? <span className="flex min-h-8 items-center text-quiet">On the page</span>
                    : !link && <Button variant="ghost" size="sm" className="-ml-3 text-link" aria-label={`${state === "off" ? "Put it on the page" : "Ask for it back"}: ${what}`} onClick={() => { if (state === "detail" || !extra) return askFor(what); const put = putOnPage(cv, extra); onChange(put.cv, put.item); }}>{state === "off" ? "Put it on the page" : "Ask for it back"}</Button>}
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </>
  );
}
