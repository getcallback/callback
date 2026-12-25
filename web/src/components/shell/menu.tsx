"use client";

import { Suspense, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useRouter } from "@/lib/use-router";
import { BriefcaseBusiness, Building2, FileText, MessageCircle, SlidersHorizontal, Sun, UserRound, type LucideIcon } from "lucide-react";
import { MENU, SETTINGS, isHere } from "@/lib/nav-destinations.mjs";
import { isAt, worthSaying } from "@/lib/work-result.mjs";
import { cn } from "@/lib/cn";
import { Wordmark } from "@/components/shell/wordmark";
import { AccountStatus } from "@/components/shell/account-status";
import { WorkStatus } from "@/components/shell/work-status";
import { markSeen, useNews, useWork } from "@/components/job-list/use-work";

const ICONS: Record<string, LucideIcon> = { "/": Sun, "/jobs": BriefcaseBusiness, "/companies": Building2, "/applications": FileText, "/interviews": MessageCircle, "/you": UserRound, "/settings": SlidersHorizontal };

// The open page's tab is a small sheet of the page's own colour, so the two read as one surface.
function Tab({ href, label, onPick }: { href: string; label: string; onPick?: () => void }) {
  const here = isHere(href, usePathname());
  const Icon = ICONS[href];
  return (
    <Link
      href={href}
      onClick={onPick}
      aria-current={here ? "page" : undefined}
      className={cn(
        "press flex min-h-9 items-center gap-3 rounded-lg px-2 text-sm max-md:min-h-14 max-md:gap-4 max-md:px-3 max-md:text-lg",
        here ? "bg-page font-semibold text-ink shadow-ring max-md:bg-fill max-md:shadow-none" : "font-medium text-quiet hover:bg-fill hover:text-ink",
      )}
    >
      <Icon aria-hidden strokeWidth={1.75} className={cn("size-5", here && "text-link")} />
      {label}
    </Link>
  );
}

function Contents({ onPick }: { onPick?: () => void }) {
  return (
    <>
      {/* On a phone, or at 200 percent, the end of the menu is below the edge, and what the dot on the button means is there. */}
      {onPick && <WorkStatus onPick={onPick} />}
      <nav aria-label="Main" className="mt-6 space-y-1 px-3 max-md:mt-3">
        {MENU.map((item) => <Tab key={item.href} {...item} onPick={onPick} />)}
      </nav>
      <div className="mt-auto pt-6">
        {!onPick && <WorkStatus />}
        <AccountStatus />
        <div className="mt-1 px-3 pb-3"><Tab {...SETTINGS} onPick={onPick} /></div>
      </div>
    </>
  );
}

/** The three things the button can say, each with a shape of its own, because a colour alone says nothing to some people. */
const MARKS = {
  stopped: { say: "something stopped", shape: "rotate-45 rounded-paper bg-problem" },
  ready: { say: "something is ready for you", shape: "rounded-full bg-accent" },
  working: { say: "I am working", shape: "rounded-full border-2 border-accent" },
};

/** On the page of something I finished, they have seen it. */
function Opened() {
  const [path, search, news] = [usePathname(), useSearchParams(), useNews()];
  const here = news.find(({ href }) => isAt(href, path, search))?.key;
  useEffect(() => { if (here) void markSeen(here); }, [here]);
  return null;
}

export function Menu() {
  const [open, setOpen] = useState(false);
  const work = worthSaying(useWork());
  const news = useNews();
  // Work that waits for Claude goes on by itself, so it is not a stop.
  const mark = work.some((item) => item.status === "failed" && !item.stopped) ? MARKS.stopped : news.length ? MARKS.ready : work.some((item) => item.status === "running") ? MARKS.working : null;
  const dialog = useRef<HTMLDialogElement>(null);
  const router = useRouter();
  // Back shows the page as it was. The agent may have changed it since, so read it again.
  useEffect(() => {
    const again = () => router.refresh();
    window.addEventListener("popstate", again);
    return () => window.removeEventListener("popstate", again);
  }, [router]);
  useEffect(() => {
    if (open) dialog.current?.showModal();
    else dialog.current?.close();
  }, [open]);
  return (
    <>
      <Suspense fallback={null}><Opened /></Suspense>
      <aside className="sticky top-0 z-40 hidden h-dvh w-[14rem] shrink-0 flex-col overflow-y-auto md:flex print:hidden">
        <Link href="/" aria-label="Callback, go to Today" className="press ml-5 mt-5 w-fit hover:opacity-70"><Wordmark /></Link>
        <Contents />
      </aside>
      <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b border-line bg-page pl-5 pr-2 md:hidden print:hidden">
        <Link href="/" aria-label="Callback, go to Today" className="press hover:opacity-70"><Wordmark /></Link>
        <button type="button" onClick={() => setOpen(true)} className="press flex min-h-11 items-center gap-2 rounded-lg px-3 text-sm font-medium hover:bg-fill">{mark && <span aria-hidden className={cn("size-2", mark.shape)} />}Menu{mark && <span className="sr-only">, {mark.say}</span>}</button>
      </header>
      <dialog ref={dialog} aria-label="Menu" onClose={() => setOpen(false)} className="m-0 h-dvh max-h-none w-screen max-w-none bg-page text-ink open:flex open:flex-col md:hidden">
        <div className="flex h-14 items-center justify-between pl-5 pr-2">
          <Wordmark />
          <button type="button" onClick={() => setOpen(false)} className="press min-h-11 rounded-lg px-3 text-sm font-medium hover:bg-fill">Close</button>
        </div>
        <Contents onPick={() => setOpen(false)} />
      </dialog>
    </>
  );
}
