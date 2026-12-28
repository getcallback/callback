"use client";

import { useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Note } from "@/components/ui/note";
import { cn } from "@/lib/cn";
import { useRouter } from "@/lib/use-router";
import type { Old } from "@/lib/you/types";
import { send } from "./post";

const and = new Intl.ListFormat("en-GB");
const bare = (line: string) => line.replace(/\.$/, "");

/** What still says it the old way after they put their history right, and the one press that puts it right. A line I am not sure of is asked about on its own. */
export function StillOld({ old, className }: { old: Old[]; className?: string }) {
  const [sure, asked] = [old.filter((one) => one.sure), old.filter((one) => !one.sure)];
  return (
    <div className={cn("space-y-3", className)}>
      {sure.length > 0 && <Says old={sure} />}
      {[...new Set(asked.map(({ line }) => line))].map((line) => <Says key={line} old={asked.filter((one) => one.line === line)} ask />)}
    </div>
  );
}

function Says({ old, ask = false }: { old: Old[]; ask?: boolean }) {
  const router = useRouter();
  const [state, setState] = useState<"asked" | "busy" | "done" | { problem: string }>("asked");
  const best = old.filter(({ n }) => n === null);
  const made = old.filter(({ n }, i) => n !== null && old.findIndex((one) => one.n === n) === i).map((first) => ({ ...first, more: old.filter(({ n }) => n === first.n).length > 1 }));
  const mine = made.filter(({ job }) => job);
  const all = and.format(mine.map(({ company }) => company ?? ""));
  const one = ask || old.length === 1;
  const [{ now: instead }] = old;
  const right = async () => {
    setState("busy");
    const { error } = await send("/api/you/work", { do: "right", numbers: mine.map(({ n }) => n), best, lines: ask ? old.filter(({ n }) => n !== null) : [] });
    setState(error ? { problem: error } : "done");
    if (!error) router.refresh();
  };
  if (state === "done") {
    return <Note kind="good" title={mine.length ? `I am writing your ${mine.length === 1 ? "application" : "applications"} for ${all} again.` : best.length ? "What you do best says it the new way now." : "I keep it off every form until you change it."}>{mine.length > 0 && <>{best.length > 0 && "What you do best says it the new way now. "}Today says when {mine.length === 1 ? "it is" : "each one is"} ready.</>}</Note>;
  }
  return (
    <Note title={ask ? "Is this still true?" : one ? "This still says it the old way" : "These still say it the old way"} action={(ask || best.length + mine.length > 0) && <Button size="sm" variant="secondary" disabled={state === "busy"} onClick={right}>{state === "busy" ? "Putting it right" : ask && !instead ? "Take it out" : one ? "Put it right" : "Put them right"}</Button>}>
      {best.map(({ line, now }) => <p key={line} className="mt-1">What you do best says “{bare(line)}”. {!ask && (now ? `It becomes “${bare(now)}”.` : "I take that line out.")}</p>)}
      {made.map(({ n, job, company, line, more }) => <p key={n} className="mt-1">Your application for {company} says “{bare(line)}”{more && " and more of it"}. {!job && <Link href={`/applications/${n}/cv`} className="link">Change it there</Link>}</p>)}
      {ask && <p className="mt-1">{instead ? `Your history says “${bare(instead)}” now.` : "Your history does not say that any more."} If it is still true, leave it.</p>}
      {!ask && made.length > 0 && <p className="mt-1">I do not put {made.length === 1 ? "that one" : "these"} on a form until {made.length === 1 ? "it is" : "they are"} right. What you have sent stays as it is.</p>}
      {typeof state === "object" && <p role="alert" className="mt-1 font-medium text-problem">{state.problem}</p>}
    </Note>
  );
}
