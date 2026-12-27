"use client";

import { useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Note } from "@/components/ui/note";
import { useRouter } from "@/lib/use-router";
import type { Old } from "@/lib/you/types";
import { send } from "./post";

const and = new Intl.ListFormat("en-GB");
const bare = (line: string) => line.replace(/\.$/, "");

/** What still says it the old way after they put their history right, and the one press that puts it right. */
export function StillOld({ old, className }: { old: Old[]; className?: string }) {
  const router = useRouter();
  const [state, setState] = useState<"asked" | "busy" | "done" | { problem: string }>("asked");
  const best = old.filter(({ n }) => n === null);
  const made = old.filter(({ n }, i) => n !== null && old.findIndex((one) => one.n === n) === i).map((first) => ({ ...first, more: old.filter(({ n }) => n === first.n).length > 1 }));
  const mine = made.filter(({ job }) => job);
  const all = and.format(mine.map(({ company }) => company ?? ""));
  const one = old.length === 1;
  const right = async () => {
    setState("busy");
    const { error } = await send("/api/you/work", { do: "right", numbers: mine.map(({ n }) => n), best });
    setState(error ? { problem: error } : "done");
    if (!error) router.refresh();
  };
  if (state === "done") {
    return <Note kind="good" className={className} title={mine.length ? `I am writing your ${mine.length === 1 ? "application" : "applications"} for ${all} again.` : "What you do best says it the new way now."}>{mine.length > 0 && <>{best.length > 0 && "What you do best says it the new way now. "}Today says when {mine.length === 1 ? "it is" : "each one is"} ready.</>}</Note>;
  }
  return (
    <Note className={className} title={one ? "This still says it the old way" : "These still say it the old way"} action={best.length + mine.length > 0 && <Button size="sm" variant="secondary" disabled={state === "busy"} onClick={right}>{state === "busy" ? "Putting it right" : one ? "Put it right" : "Put them right"}</Button>}>
      {best.map(({ line, now }) => <p key={line} className="mt-1">What you do best says “{bare(line)}”. {now ? `It becomes “${bare(now)}”.` : "I take that line out."}</p>)}
      {made.map(({ n, job, company, line, more }) => <p key={n} className="mt-1">Your application for {company} says “{bare(line)}”{more && " and more of it"}. {!job && <Link href={`/applications/${n}/cv`} className="link">Change it there</Link>}</p>)}
      {made.length > 0 && <p className="mt-1">I do not put {made.length === 1 ? "that one" : "these"} on a form until {made.length === 1 ? "it is" : "they are"} right. What you have sent stays as it is.</p>}
      {typeof state === "object" && <p role="alert" className="mt-1 font-medium text-problem">{state.problem}</p>}
    </Note>
  );
}
