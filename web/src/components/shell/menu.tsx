"use client";

import { Suspense, useEffect, useRef } from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useRouter } from "@/lib/use-router";
import { BriefcaseBusiness, Building2, Ellipsis, FileText, MessageCircle, SlidersHorizontal, Sun, UserRound, type LucideIcon } from "lucide-react";
import { eachDay } from "@/lib/each-day.mjs";
import { stay } from "@/lib/stay.mjs";
import { IN_REACH, MENU, SETTINGS, isHere } from "@/lib/nav-destinations.mjs";
import { brokeOff, isAt, nameOf, worthSaying } from "@/lib/work-result.mjs";
import { cn } from "@/lib/cn";
import { Wordmark } from "@/components/shell/wordmark";
import { AccountStatus } from "@/components/shell/account-status";
import { LINE, WorkStatus } from "@/components/shell/work-status";
import { stepBack } from "@/components/ui/back";
import { say } from "@/lib/keep-focus";
import { isGone, markSeen, useBlocked, useGone, useNews, useWork } from "@/components/job-list/use-work";

const ICONS: Record<string, LucideIcon> = { "/": Sun, "/jobs": BriefcaseBusiness, "/companies": Building2, "/applications": FileText, "/interviews": MessageCircle, "/you": UserRound, "/settings": SlidersHorizontal };

// The open page's tab is a small sheet of the page's own colour, so the two read as one surface.
function Tab({ href, label }: { href: string; label: string }) {
  const here = isHere(href, usePathname());
  const Icon = ICONS[href];
  return (
    <Link
      href={href}
      aria-current={here ? "page" : undefined}
      className={cn(
        "press flex min-h-9 items-center gap-3 rounded-lg px-2 text-sm md:pointer-coarse:min-h-10 max-md:min-h-14 max-md:gap-4 max-md:px-3 max-md:text-lg",
        here ? "bg-page font-semibold text-ink shadow-ring max-md:bg-fill max-md:shadow-none" : "font-medium text-quiet hover:bg-fill hover:text-ink",
      )}
    >
      <Icon aria-hidden strokeWidth={1.75} className={cn("size-5", here && "text-link")} />
      {label}
    </Link>
  );
}

/** The place they are in already takes them to its top, as in other apps on a phone. */
function goTo(event: React.MouseEvent<HTMLAnchorElement>) {
  if (window.location.href !== event.currentTarget.href) return stepBack(event);
  event.preventDefault();
  window.scrollTo(0, 0);
}

/** One place on the bar of a phone: a sign with its name under it. */
const spot = (here: boolean) => cn("press flex flex-auto flex-col items-center justify-center gap-1 text-xs", here ? "font-semibold text-ink [&_svg]:text-link" : "font-medium text-quiet");

/** The three things the button can say, each with a shape of its own, because a colour alone says nothing to some people. */
const MARKS = {
  stopped: { say: "something stopped", shape: "rotate-45 bg-problem" },
  ready: { say: "something is ready for you", shape: "rounded-full bg-accent" },
  working: { say: "I am working", shape: "rounded-full border-2 border-accent" },
};

/** While the app does not answer, reading a page again would lose it: the browser shows its own page of an error instead. */
const answers = async () => { if (!(await fetch("/icon.svg", { cache: "no-store" })).ok) throw new Error(); };

/** On the page of something I finished, they have seen it. Anywhere else the menu shows that it is ready or that it stopped, and a screen reader hears it. */
function Opened() {
  const [path, search, news, work] = [usePathname(), useSearchParams(), useNews(), useWork()];
  const here = news.find(({ href }) => isAt(href, path, search))?.key;
  useEffect(() => { if (here) void markSeen(here); }, [here]);
  const heard = useRef(new Date().toISOString());
  useEffect(() => {
    const since = heard.current;
    heard.current = new Date().toISOString();
    for (const { key, at, say: words } of news) if (key !== here && at > since) say(words);
    for (const item of brokeOff(work)) if ((item.endedAt ?? "") > since) say(`${nameOf(item)}: this stopped.`);
  }, [work]); // eslint-disable-line react-hooks/exhaustive-deps -- once for each new list of the work
  return null;
}

/** The phone rings wherever they are in the app, so this is no place of its own and one press from all of them. */
const OnTheCall = () => <Link href="/applications/call" className={cn(LINE, "text-sm font-medium text-ink")}>A recruiter is calling</Link>;

const REST = [...MENU.filter(({ href }) => !IN_REACH.includes(href)), SETTINGS];

export function Menu() {
  const path = usePathname();
  const work = worthSaying(useWork());
  const news = useNews();
  // Work that waits for Claude goes on by itself, so it is not a stop.
  const [blocked, gone] = [useBlocked(), useGone()];
  const mark = blocked || gone || brokeOff(work).length ? MARKS.stopped : news.length ? MARKS.ready : work.some((item) => item.status === "running") ? MARKS.working : null;
  const more = useRef<HTMLDialogElement>(null);
  const router = useRouter();
  // Back shows the page as it was. The agent may have changed it since, so read it again. Not in the same moment, or the page waits for what is read.
  useEffect(() => {
    const again = () => setTimeout(() => void answers().then(() => router.refresh(), () => {}));
    window.addEventListener("popstate", again);
    return () => window.removeEventListener("popstate", again);
  }, [router]);
  // Once Callback has stopped the page stays. The menu says why, and on a phone it opens for that.
  useEffect(() => {
    const pages = (window as { navigation?: EventTarget }).navigation; // not in every browser
    const hold = stay({ answers, origin: location.origin, go: (url) => location.assign(url), gone: () => { isGone(); if (!matchMedia("(min-width: 48rem)").matches && !more.current?.open) more.current?.showModal(); } });
    pages?.addEventListener("navigate", hold);
    return () => pages?.removeEventListener("navigate", hold);
  }, []);
  // A window made wider hides More, and what is hidden and still open lets nobody press anything.
  useEffect(() => {
    const wide = matchMedia("(min-width: 48rem)");
    const close = () => more.current?.close();
    wide.addEventListener("change", close);
    return () => wide.removeEventListener("change", close);
  }, []);
  // A page left open says what was true on the day it was read.
  useEffect(() => eachDay({
    read: async () => { await answers(); router.refresh(); },
    here: () => void fetch("/api/visit", { method: "POST", body: JSON.stringify({ today: path === "/" }) }).catch(() => {}), // the next page they open says it again
  }), [router, path]);
  return (
    <>
      <Suspense fallback={null}><Opened /></Suspense>
      <aside aria-label="Menu" className="sticky top-0 z-40 hidden h-dvh w-[14rem] shrink-0 flex-col overflow-y-auto md:flex print:hidden">
        <Link href="/" aria-label="Callback, go to Today" className="press ml-5 mt-5 w-fit hover:opacity-70"><Wordmark /></Link>
        <nav aria-label="Main" className="mt-6 space-y-1 px-3">{MENU.map((item) => <Tab key={item.href} {...item} />)}</nav>
        {/* The first two come and go, so they stand where nothing is above them to move. */}
        <div className="mt-auto space-y-1 px-3 pb-3 pt-6">
          <WorkStatus />
          <AccountStatus />
          <OnTheCall />
          <Tab {...SETTINGS} />
        </div>
      </aside>
      <nav aria-label="Main" className="bar sticky bottom-0 z-30 order-last flex border-t border-line bg-page px-1 md:hidden print:hidden">
        {MENU.filter(({ href }) => IN_REACH.includes(href)).map(({ href, label }) => {
          const [here, Icon] = [isHere(href, path), ICONS[href]];
          return <Link key={href} href={href} onClick={goTo} aria-current={here ? "page" : undefined} className={spot(here)}><Icon aria-hidden strokeWidth={1.75} className="size-5" />{label}</Link>;
        })}
        <button type="button" aria-haspopup="dialog" aria-label={mark ? `More, ${mark.say}` : undefined} onClick={() => more.current?.showModal()} className={spot(REST.some(({ href }) => isHere(href, path)))}>
          <span className="relative"><Ellipsis aria-hidden strokeWidth={1.75} className="size-5" />{mark && <span aria-hidden className={cn("absolute right-[max(-0.5rem,-8px)] top-0 size-2", mark.shape)} />}</span>
          More
        </button>
      </nav>
      <dialog
        ref={more} aria-label="More"
        onClick={(event) => { if (event.target === more.current || (event.target as Element).closest("a")) more.current?.close(); }}
        className="mx-0 mb-0 mt-auto w-screen max-w-none rounded-t-3xl bg-page text-ink shadow-float backdrop:bg-black/40 md:hidden"
      >
        <div className="space-y-1 px-3 pt-3">
          <WorkStatus />
          <AccountStatus />
          <OnTheCall />
          {REST.map((item) => <Tab key={item.href} {...item} />)}
        </div>
        {/* It is where More was, so the thumb stays where it is. */}
        <div className="bar flex justify-end px-1"><button type="button" onClick={() => more.current?.close()} className="press px-4 text-sm font-medium text-quiet">Close</button></div>
      </dialog>
    </>
  );
}
