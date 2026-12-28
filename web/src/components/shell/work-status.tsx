"use client";

import Link from "next/link";
import { useBlocked, useGone, useNews, useWork } from "@/components/job-list/use-work";
import { STOPPED } from "@/lib/stopped";
import { brokeOff, nameOf, worthSaying } from "@/lib/work-result.mjs";

/** One small line of news in the menu. */
export const LINE = "press block min-h-9 content-center rounded-lg px-2 py-2 text-xs text-quiet hover:bg-fill hover:text-ink finger:min-h-11 max-md:px-3";

/** What the agent is doing right now, in one line, and what I finished that they have not opened. Nothing shows when it is idle. */
export function WorkStatus() {
  const work = worthSaying(useWork());
  const [news] = useNews();
  const [blocked, gone] = [useBlocked(), useGone()];
  const running = work.filter((item) => item.status === "running");
  const queued = work.filter((item) => item.status === "queued").length;
  const more = running.length + queued - 1;
  const stopped = brokeOff(work);
  // It goes on by itself when their Claude account is back, so it asks nothing of them.
  const waiting = work.filter((item) => item.status === "waiting").length;
  if (gone) return <p data-said className="px-2 py-2 text-xs font-medium text-problem max-md:px-3">{STOPPED}</p>;
  return <>
    {news && <Link href={news.href} className={LINE}><span className="block font-medium text-ink">{news.say}</span>{news.label}</Link>}
    {blocked ? <Link href="/activity" className={LINE}><span className="block font-medium text-ink">I cannot save my work</span>See why</Link> : (running.length > 0 || queued > 0 || stopped.length > 0 || waiting > 0) && <Link href="/activity" className={LINE}>
      {running.length ? (
        <>
          <span className="flex items-center gap-2 font-medium text-ink"><span aria-hidden className="size-2 shrink-0 animate-breathe rounded-full bg-accent" /><span className="truncate">{nameOf(running[0])}</span></span>
          <span className="block pl-4">{running[0].step ?? "Starting"}{more > 0 && `. And ${more} more ${more === 1 ? "thing" : "things"}`}</span>
        </>
      ) : queued && !waiting ? `${queued} waiting to start` : stopped.length === 1 ? (
        <><span className="block truncate font-medium text-ink">{nameOf(stopped[0])}</span>This stopped. See why</>
      ) : stopped.length ? `${stopped.length} things stopped. See why` : `${waiting + queued} waiting for Claude`}
    </Link>}
  </>;
}
