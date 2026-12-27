"use client";

import Link from "next/link";
import { Said } from "@/components/ui/note";
import type { Looked, Work } from "@/lib/agent/types";
import { clockAt } from "@/lib/applications.mjs";
import { dayWords, midSentence } from "@/lib/interviews/words.mjs";
import { useWorkItem } from "./use-work";

/** The piece of work that does at once what I do each morning. */
export const LOOK = ["morning", "all"] as const;

/** "today at 2:02 pm" */
function when(at: string) {
  const time = new Date(at);
  return `${midSentence(dayWords(time.toLocaleDateString("en-CA"))).replace(/^(?!to|yes)/, "on ")} at ${clockAt(time)}`;
}

function came({ found, good }: Looked) {
  if (found === undefined) return "";
  return found === 0 ? " and found nothing new" : ` and found ${found.toLocaleString("en-IN")} new ${found === 1 ? "post" : "posts"}, ${good || "none"} worth your time`;
}

/** Under the title: what I am doing about new jobs now, or when I last looked and what came of it. */
export function LookLine({ looking, looked, problem }: { looking: Work | undefined; looked: Looked | null; problem: string | null }) {
  const asked = useWorkItem(...LOOK);
  const failed = problem ?? (asked?.status === "failed" && !asked.stopped ? asked.error ?? "I could not look for new jobs. Try again." : null);
  return (
    <div role="status" className="mt-1 text-xs text-quiet">
      {looking ? <p>{looking.status === "queued" ? "I look for new jobs as soon as I finish what I am doing" : looking.step ?? "Starting"}. You can leave this page.</p>
        : asked?.status === "waiting" ? <p><Said>{`${asked.error} ${/signed out/.test(asked.error ?? "") ? "Sign in, and I go on looking by myself." : "I go on looking when it is back."}`}</Said></p>
        : <>
          {failed && <p className="font-medium text-problem"><Said>{failed}</Said></p>}
          {looked && <p suppressHydrationWarning>I last looked {when(looked.at)}{came(looked)}.{looked.left > 0 && ` I read the best 40 each time, and the other ${looked.left === 1 ? "one waits" : `${looked.left.toLocaleString("en-IN")} wait`} for my next look.`}{looked.good === 0 && <> I can also <Link href="/settings#where" className="link">look at more companies</Link>.</>}</p>}
        </>}
    </div>
  );
}
