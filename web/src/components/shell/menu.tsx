"use client";

import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useRouter } from "@/lib/use-router";
import { Ellipsis, Search } from "lucide-react";
import { eachDay } from "@/lib/each-day.mjs";
import { stay } from "@/lib/stay.mjs";
import { CALL, IN_REACH, MENU, SETTINGS, isHere } from "@/lib/nav-destinations.mjs";
import { brokeOff, isAt, nameOf, worthSaying } from "@/lib/work-result.mjs";
import { cn } from "@/lib/cn";
import { Wordmark } from "@/components/shell/wordmark";
import { AccountStatus, useAccountSays, useUpdateSays } from "@/components/shell/account-status";
import { WorkStatus } from "@/components/shell/work-status";
import { GotoField } from "@/components/goto/goto-field";
import { openGoto } from "@/components/goto/open";
import { SIGNS } from "@/components/goto/signs";
import { stepBack } from "@/components/ui/back";
import { say } from "@/lib/keep-focus";
import { isGone, markSeen, useBlocked, useGone, useNews, useWork } from "@/components/job-list/use-work";

/** One place in the menu: its sign beside its name, and in the strip of a narrow window above it. The choice moves at once, as in every list, so nothing here fades. */
const PLACE = "flex min-h-9 items-center gap-3 rounded-lg px-2 text-sm finger:min-h-11 max-strip:min-h-14 max-strip:gap-4 max-strip:px-3 max-strip:text-lg strip:max-words:min-h-12 strip:max-words:flex-col strip:max-words:justify-center strip:max-words:gap-1 strip:max-words:px-0 strip:max-words:text-2xs strip:low:min-h-10 strip:low:finger:min-h-11";
const LOOK = (here: boolean) => (here ? "bg-pick font-semibold text-ink shadow-pick [&_svg]:text-link" : "font-medium text-quiet hover:bg-fill hover:text-ink active:bg-fill-strong active:text-ink");

/** `at`: the page they are on or have pressed. */
function Tab({ href, label, name, at }: { href: string; label: React.ReactNode; name?: string; at: string }) {
  const here = isHere(href, at);
  const Icon = SIGNS[href];
  return (
    <Link
      href={href}
      aria-label={name}
      aria-current={here ? "page" : undefined}
      className={cn(PLACE, LOOK(here))}
    >
      <Icon aria-hidden strokeWidth={1.75} className="size-5" />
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
const spot = (here: boolean) => cn("flex flex-auto active:opacity-50 flex-col items-center justify-center gap-1 text-xs", here ? "font-semibold text-ink [&_svg]:text-link" : "font-medium text-quiet");

/** The three things the button can say, each with a shape of its own, because a colour alone says nothing to some people. */
const MARKS = {
  stopped: { say: "something stopped", shape: "rotate-45 bg-problem" },
  ready: { say: "something is ready for you", shape: "rounded-full bg-accent" },
  working: { say: "I am working", shape: "rounded-full border-2 border-accent" },
};

const Mark = ({ shape, className }: { shape: string; className: string }) => <span aria-hidden className={cn(shape, className)} />;

/** While the app does not answer, reading a page again would lose it: the browser shows its own page of an error instead. */
const answers = async () => { if (!(await fetch("/icon.svg", { cache: "no-store" })).ok) throw new Error(); };

/** On the page of something I finished, they have seen it. Anywhere else the menu shows that it is ready or that it stopped, and a screen reader hears it. `onMove`: the address is another one now. */
function Opened({ onMove }: { onMove: () => void }) {
  const [path, search, news, work] = [usePathname(), useSearchParams(), useNews(), useWork()];
  const here = news.find(({ href }) => isAt(href, path, search))?.key;
  useEffect(() => { if (here) void markSeen(here); }, [here]);
  useEffect(onMove, [`${path}?${search}`, onMove]);
  const heard = useRef(new Date().toISOString());
  useEffect(() => {
    const since = heard.current;
    heard.current = new Date().toISOString();
    for (const { key, at, say: words } of news) if (key !== here && at > since) say(words);
    for (const item of brokeOff(work)) if ((item.endedAt ?? "") > since) say(`${nameOf(item)}: this stopped.`);
  }, [work]); // eslint-disable-line react-hooks/exhaustive-deps -- once for each new list of the work
  return null;
}

/** The recruiter rings on this phone, wherever they are in the app, and does not wait. */
const ON_THE_BAR: { href: string; label: string; name?: string }[] = [...MENU.filter(({ href }) => IN_REACH.includes(href)), { href: CALL.href, label: "Call", name: CALL.label }];
/** What a phone has under More. The call has its own place on the bar. */
const REST = [...MENU.filter(({ href }) => !IN_REACH.includes(href)), SETTINGS];

/** `drawn`: false in the window of the Mac, whose sidebar is the menu. What happens here without being seen goes on. */
export function Menu({ drawn }: { drawn: boolean }) {
  const path = usePathname();
  // The place they press is marked at once, and its page comes a moment later, or not at all when they go back or open something else before that.
  const [pressed, press] = useState<string | null>(null);
  const moved = useCallback(() => press(null), []);
  const work = worthSaying(useWork());
  const news = useNews();
  // Work that waits for Claude goes on by itself, so it is not a stop.
  const [blocked, gone] = [useBlocked(), useGone()];
  const at = (!gone && pressed) || path;
  const go = (event: React.MouseEvent) => {
    const link = (event.target as Element).closest("a");
    if (link && !event.metaKey && !event.ctrlKey && !event.shiftKey) press(link.pathname);
  };
  const mark = blocked || gone || brokeOff(work).length ? MARKS.stopped : news.length && path !== "/" ? MARKS.ready : work.some((item) => item.status === "running") ? MARKS.working : null;
  const [says, update] = [useAccountSays(), useUpdateSays()];
  const more = useRef<HTMLDialogElement>(null);
  const router = useRouter();
  // Back shows the page as it was. The agent may have changed it since, so read it again. Not in the same moment, or the page waits for what is read.
  useEffect(() => {
    const again = () => setTimeout(() => void answers().then(() => router.refresh(), () => {}));
    window.addEventListener("popstate", again);
    return () => window.removeEventListener("popstate", again);
  }, [router]);
  // Once Callback has stopped the page stays. The menu says why, and where it has no room for words it opens for that.
  useEffect(() => {
    const pages = (window as { navigation?: EventTarget }).navigation; // not in every browser
    const hold = stay({ answers, origin: location.origin, go: (url) => location.assign(url), gone: () => { isGone(); if (!matchMedia("(min-width: 80rem)").matches && !more.current?.open) more.current?.showModal(); } });
    pages?.addEventListener("navigate", hold);
    return () => pages?.removeEventListener("navigate", hold);
  }, []);
  // A window made wider hides More, and what is hidden and still open lets nobody press anything.
  useEffect(() => {
    const steps = ["(min-width: 40rem)", "(min-width: 80rem)"].map((step) => matchMedia(step));
    const close = () => more.current?.close();
    for (const step of steps) step.addEventListener("change", close);
    return () => { for (const step of steps) step.removeEventListener("change", close); };
  }, []);
  // A page left open says what was true on the day it was read.
  useEffect(() => eachDay({
    read: async () => { await answers(); router.refresh(); },
    here: () => void fetch("/api/visit", { method: "POST", body: JSON.stringify({ today: path === "/" }) }).catch(() => {}), // the next page they open says it again
  }), [router, path]);
  const opened = <Suspense fallback={null}><Opened onMove={moved} /></Suspense>;
  if (!drawn) return opened;
  return (
    <>
      {opened}
      <aside aria-label="Menu" onClick={go} className="sticky top-0 z-40 hidden h-dvh w-[14rem] shrink-0 flex-col overflow-y-auto border-r border-line px-3 strip:flex strip:max-words:w-[5.25rem] strip:max-words:px-1 print:hidden">
        <Link href="/" aria-label="Callback, go to Today" className="press ml-2 mt-5 w-fit rounded-lg hover:opacity-70 strip:max-words:mx-auto strip:max-words:[&_span_span]:sr-only strip:low:hidden"><Wordmark /></Link>
        <GotoField className="mt-5 max-words:hidden" />
        <button type="button" aria-haspopup="dialog" aria-label="Go to, or paste anything" onClick={() => openGoto()} className={cn(PLACE, LOOK(false), "mt-4 w-full words:hidden strip:low:mt-1")}><Search aria-hidden strokeWidth={1.75} className="size-5" />Go to</button>
        <nav aria-label="Main" className="mt-3 space-y-1 strip:max-words:mt-1 strip:low:mt-0 strip:low:space-y-0">{MENU.map((item) => <Tab key={item.href} {...item} at={at} />)}</nav>
        {/* What comes and goes stands where nothing is above it to move. */}
        <div className="mt-auto space-y-1 pb-3 pt-6 strip:max-words:pt-3 strip:low:space-y-0 strip:low:pb-1 strip:low:pt-1">
          <div className="space-y-1 max-words:hidden"><WorkStatus /><AccountStatus /></div>
          {/* The strip has no room for a sentence, so a press opens it. */}
          {(mark || says || update) && <button type="button" aria-haspopup="dialog" aria-label={mark ? `News, ${mark.say}` : says ?? update!.title} onClick={() => more.current?.showModal()} className={cn(PLACE, LOOK(false), "w-full words:hidden")}><Mark {...(mark ?? (says ? MARKS.stopped : MARKS.ready))} className="size-3" />News</button>}
          <Tab {...CALL} at={at} label={<><span className="max-words:hidden">{CALL.label}</span><span className="words:hidden">Call</span></>} name={CALL.label} />
          <Tab {...SETTINGS} at={at} />
        </div>
      </aside>
      <nav aria-label="Main" onClick={go} className="bar sticky bottom-0 z-30 order-last flex border-t border-line bg-page px-1 strip:hidden print:hidden">
        {ON_THE_BAR.map(({ href, label, name }) => {
          const [here, Icon] = [isHere(href, at), SIGNS[href]];
          return <Link key={href} href={href} onClick={goTo} aria-label={name} aria-current={here ? "page" : undefined} className={spot(here)}><Icon aria-hidden strokeWidth={1.75} className="size-5" />{label}</Link>;
        })}
        <button type="button" aria-haspopup="dialog" aria-label={mark ? `More, ${mark.say}` : undefined} onClick={() => more.current?.showModal()} className={spot(REST.some(({ href }) => isHere(href, at)))}>
          <span className="relative"><Ellipsis aria-hidden strokeWidth={1.75} className="size-5" />{mark && <Mark {...mark} className="absolute right-0 top-0 size-2" />}</span>
          More
        </button>
      </nav>
      <dialog
        ref={more} aria-label="More"
        onClick={(event) => { go(event); if (event.target === more.current || (event.target as Element).closest("a")) more.current?.close(); }}
        className="from-below mx-0 mb-0 mt-auto w-screen max-w-none rounded-t-3xl bg-raised text-ink shadow-float backdrop:bg-black/40 strip:mb-3 strip:ml-[5.75rem] strip:w-64 strip:rounded-2xl strip:bg-raised strip:backdrop:bg-transparent words:hidden"
      >
        <div className="space-y-1 px-3 pt-3 strip:pb-3">
          <WorkStatus />
          <AccountStatus />
          <div className="space-y-1 strip:hidden">
            <button type="button" onClick={() => { more.current?.close(); openGoto(); }} className={cn(PLACE, LOOK(false), "w-full")}><Search aria-hidden strokeWidth={1.75} className="size-5" />Go to, or paste anything</button>
            {REST.map((item) => <Tab key={item.href} {...item} at={at} />)}
          </div>
        </div>
        {/* It is where More was, so the thumb stays where it is. */}
        <div className="bar flex justify-end px-1 strip:hidden"><button type="button" onClick={() => more.current?.close()} className="dims px-4 text-sm font-medium text-quiet">Close</button></div>
      </dialog>
    </>
  );
}
