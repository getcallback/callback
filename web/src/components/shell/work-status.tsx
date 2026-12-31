"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useBlocked, useGone, useNews, useWork } from "@/components/job-list/use-work";
import { cn } from "@/lib/cn";
import { STOPPED } from "@/lib/stopped";
import { isPaused } from "@/lib/when-back.mjs";
import { brokeOff, nameOf, worthSaying } from "@/lib/work-result.mjs";

/** One small line of news in the menu. */
export const LINE = "press block min-h-9 content-center rounded-lg px-2 py-2 text-xs text-quiet hover:bg-fill hover:text-ink finger:min-h-11 max-words:px-3";

type Says = { key: string; href: string; title?: string; line: string; /** I am at it now. */ runs?: boolean; /** The name of a job, which can be long. */ cut?: boolean };

/** What the agent is doing right now, in one line, and what I finished that they have not opened. Nothing when it is idle. The menu says it here, and the window of the Mac in its sidebar. */
export function useWorkSays(): Says[] {
  const work = worthSaying(useWork());
  const [finished] = useNews();
  const onToday = usePathname() === "/"; // which has what I finished and what stopped in its own list
  const news = onToday ? null : finished;
  const blocked = useBlocked();
  const running = work.filter((item) => item.status === "running");
  const next = work.filter((item) => item.status === "queued");
  const queued = next.length;
  const more = running.length + queued - 1;
  const stopped = onToday ? [] : brokeOff(work);
  // It goes on by itself when their Claude account is back, so it asks nothing of them.
  const held = work.filter((item) => item.status === "waiting");
  const waiting = held.length;
  const now = { key: "now", href: "/activity" };
  return [
    ...(news ? [{ key: news.key, href: news.href, title: news.say, line: news.label }] : []),
    ...(blocked ? [{ ...now, title: "I cannot save my work", line: "See why" }]
      : running.length ? [{ ...now, title: nameOf(running[0]), line: `${running[0].step ?? "Starting"}${more > 0 ? `. And ${more} more ${more === 1 ? "thing" : "things"}` : ""}`, runs: true }]
      // It begins in a moment, and the page about it says already that I am at it.
      : queued && !waiting ? [{ ...now, title: nameOf(next[0]), line: `Starting${more > 0 ? `. And ${more} more ${more === 1 ? "thing" : "things"}` : ""}`, runs: true }]
      : stopped.length === 1 ? [{ ...now, title: nameOf(stopped[0]), line: "This stopped. See why", cut: true }]
      : stopped.length ? [{ ...now, line: `${stopped.length} things stopped. See why` }]
      : waiting ? [{ ...now, line: held.every((item) => isPaused(item.error)) ? "I paused my own work" : `${waiting + queued} waiting for Claude` }] : []),
  ];
}

export function WorkStatus() {
  const says = useWorkSays();
  if (useGone()) return <p data-said className="px-2 py-2 text-xs font-medium text-problem max-words:px-3">{STOPPED}</p>;
  return says.map(({ key, href, title, line, runs, cut }) => (
    <Link key={key} href={href} className={LINE}>
      {title && (runs
        ? <span className="flex items-center gap-2 font-medium text-ink"><span aria-hidden className="size-2 shrink-0 animate-breathe rounded-full bg-accent" /><span className="truncate">{title}</span></span>
        : <span className={cn("block font-medium text-ink", cut && "truncate")}>{title}</span>)}
      {runs ? <span className="block pl-4">{line}</span> : line}
    </Link>
  ));
}
