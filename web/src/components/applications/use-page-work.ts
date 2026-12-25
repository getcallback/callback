"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "@/lib/use-router";
import { useWork } from "@/components/job-list/use-work";
import type { Work } from "@/lib/agent/types";

export const isRunning = (item?: Work) => item?.status === "running" || item?.status === "queued";

/** The agent's work on this page, by its kind. New parts load as it goes on, and work that has ended counts as running until the page shows what came of it. */
export function usePageWork(...subjects: (string | null)[]) {
  const router = useRouter();
  const work = useWork();
  const mine = work.filter((item) => subjects.includes(item.subject));
  const [shown, setShown] = useState(mine);
  const [, load] = useTransition();
  const progress = work.length ? mine.map((item) => `${item.id}${item.status}${item.step}`).join() : null;
  const seen = useRef<string | null>(null);
  useEffect(() => {
    if (progress === null) return;
    // Both show at once: the page as it is now, and the work that made it so.
    load(() => { setShown(mine); if (seen.current !== null && seen.current !== progress) router.refresh(); });
    seen.current = progress;
  }, [progress, router]); // eslint-disable-line react-hooks/exhaustive-deps -- `progress` says when `mine` changed
  const find = (kind: string) => {
    const [now, then] = [mine, shown].map((list) => list.find((item) => item.kind === kind));
    return isRunning(then) && !isRunning(now) ? then : now;
  };
  return { find, /** What goes on when their Claude account is back. */ waiting: mine.find((item) => item.status === "waiting") };
}
