"use client";

import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Said } from "@/components/ui/note";
import type { Looked, Work } from "@/lib/agent/types";
import { whenAt } from "@/lib/applications.mjs";
import { whenBack } from "@/lib/when-back.mjs";
import { waitsToLook } from "@/lib/work-result.mjs";
import { useWork, useWorkItem } from "./use-work";

/** The piece of work that does at once what I do each morning. */
export const LOOK = ["morning", "all"] as const;

function came({ found, good }: Looked) {
  if (found === undefined) return "";
  return found === 0 ? " and found nothing new" : ` and found ${found.toLocaleString("en-IN")} new ${found === 1 ? "post" : "posts"}, ${good || "none"} worth your time`;
}

/** What I am doing about new jobs now, or when I last looked, what came of it, and the button to look again (`onLook`, or null while I may not). */
export function LookLine({ looking, looked, problem, onLook }: { looking: Work | undefined; looked: Looked | null; problem: string | null; onLook: (() => void) | null }) {
  const asked = useWorkItem(...LOOK);
  const waits = useWork().find(waitsToLook);
  const failed = problem ?? (asked?.status === "failed" && !asked.stopped ? asked.error ?? "I could not look for new jobs. Try again." : null);
  return (
    <div className="space-y-2">
    <div role="status" className="text-xs text-quiet">
      {/* It counts while I look. That is said once, when it begins, and not at every number. */}
      {looking ? <p data-said aria-live="off" className={looking.status === "running" ? "at-work" : undefined}>{looking.status === "queued" ? "I look for new jobs as soon as I finish what I am doing" : looking.step ?? "Starting"}. You can leave this page.</p>
        : waits ? <p><Said>{`${waits.error} ${/signed out/.test(waits.error ?? "") ? "Sign in, and I go on looking by myself." : `I go on looking ${whenBack(waits.error)}.`}`}</Said></p>
        : <>
          {failed && <p className="font-medium text-problem"><Said>{failed}</Said></p>}
          {looked && <p suppressHydrationWarning>I last looked {whenAt(looked.at)}{came(looked)}.{looked.left > 0 && ` I read the best 40 each time. The other ${looked.left === 1 ? "one waits" : `${looked.left.toLocaleString("en-IN")} wait`}.`}{looked.good === 0 && <> I can also <Link href="/settings#where" className="link">look at more companies</Link>.</>}</p>}
        </>}
    </div>
    {onLook && <Button variant="secondary" size="sm" onClick={onLook}>Look for new jobs</Button>}
    </div>
  );
}
