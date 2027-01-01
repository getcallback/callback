"use client";

import { startTransition, useEffect, useMemo, useOptimistic, useRef, useState } from "react";
import { flushSync } from "react-dom";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { Button, buttonVariants } from "@/components/ui/button";
import { Filter, Search } from "@/components/ui/field";
import { Fit } from "@/components/ui/fit";
import { Head } from "@/components/ui/head";
import { KeepPlace } from "@/components/ui/keep-place";
import { Empty, Said } from "@/components/ui/note";
import { ListHead, PickList } from "@/components/ui/pick-list";
import { Tile } from "@/components/ui/tile";
import type { Application, Weighed } from "@/lib/agent/types";
import { arranged, rowOf, showRest, SORTS, unnamed } from "@/lib/applications.mjs";
import { readOffers } from "@/lib/offers.mjs";
import { fits } from "@/lib/room";
import { searchFor } from "@/lib/search.mjs";
import { useRouter } from "@/lib/use-router";
import { firstsWords } from "@/lib/work-result.mjs";
import { today } from "./band";
import { PANE, PaneShape } from "./pane-shape";
import { PasteReply } from "./paste-reply";
import { Copy } from "./words";

/** What they sent, for an unemployment office. `undated`: how many are not in it, because I do not know their day. */
export type SentList = { count: number; undated: number; text: string };

/** A list they can see whole needs no search, and no other order. */
const AT_A_GLANCE = 8;
/** An answer from this computer is there sooner. Until then what they read stays. */
const SLOW_MS = 400;
/** Two rows closer to each other than this come from a key that is held down. */
const HELD_MS = 150;
const LIST = "/applications";
const PASTE = "Paste what a company wrote";
const BESIDE = "offers";

/** How this window last had the list, so that it is the same when they come back to it. */
const kept = { sort: SORTS[0][0], all: false };

type Row = (Application & { id: string; entry: true }) | { id: string; entry: false; title: string; companies: string[]; lean: string | null };

/** The company, the job, and what is next: the same three in every group. `work`: where getting it ready stands, while it is not done. */
function Entry({ entry, work }: { entry: Application; work?: string }) {
  const { act, fact, careful } = rowOf(entry, today(), work);
  return (
    <>
      <Tile name={entry.company} />
      <span className="min-w-0 flex-1">
        <span className="flex justify-between gap-x-4">
          <span className="line-clamp-2 min-w-0 text-sm font-medium">{unnamed(entry.company)}</span>
          {/* The fit is for deciding. Once it is ready or sent, it has done its work. */}
          {entry.stage === "looked" && <Fit score={entry.score} className="shrink-0 text-sm" />}
        </span>
        <span className="line-clamp-2 text-xs text-quiet">{entry.title}</span>
        {(act || fact || careful) && <span className="line-clamp-3 text-pretty text-xs">{act && <span className="font-medium">{act}{(fact || careful) && ". "}</span>}{careful && <span className="font-medium text-careful">{careful}{fact && ". "}</span>}{fact && <span className="text-quiet">{fact.replace(/ (?=[ap]m\b)/g, "\u00a0")}</span>}</span>}
      </span>
    </>
  );
}

/** The list of applications beside the one that is open. `weighed`: which offer I would take. */
export function ApplicationsScreen({ applications, weighed, office, preparing, children }: { applications: Application[]; weighed: Weighed["said"]; office: SentList | null; /** What I am getting ready, or stopped halfway. */ preparing: { job: string; status: string; company: string; /** Why it waits, when it does. */ error?: string | null }[]; children: React.ReactNode }) {
  const router = useRouter();
  const path = usePathname();
  const asked = useSearchParams().has("wrote");
  const here = path.slice(LIST.length + 1) || null;
  /** Its row is marked at once, and the page comes a moment later. */
  const [picked, pick] = useOptimistic(here);
  const [pasting, setPasting] = useState(asked);
  useEffect(() => setPasting(asked), [asked]);
  const [sort, setSort] = useState(kept.sort);
  const [query, setQuery] = useState("");
  const [all, setAll] = useState(kept.all);
  useEffect(() => { Object.assign(kept, { sort, all }); }, [sort, all]);

  const many = applications.length > AT_A_GLANCE;
  const offers = readOffers(applications);
  const { parts, rest } = arranged(applications, { sort, all: all || query.trim() !== "", today: today() });
  // Before anything else the offers, because they are decided together.
  const usual = arranged(applications, { sort: SORTS[0][0], all: true, today: today() }).parts[0]?.items[0]?.n;
  const first = offers.length > 1 ? BESIDE : usual;
  const chosen = picked ?? first;
  // What they opened from elsewhere is in the list, whatever has come of it.
  if (!all && rest.some(({ items }) => items.some(({ n }) => n === chosen))) setAll(true);

  const rows = useMemo(() => new Map(applications.map((entry): [string, Row] => [entry.n, { ...entry, id: entry.n, entry: true }])), [applications]);
  const fit = searchFor(query);
  const beside: Row[] = offers.length > 1 && !query.trim() ? [{ id: BESIDE, entry: false, title: "Your offers beside each other", companies: offers.map(({ company }) => unnamed(company)), lean: weighed && (weighed.close ? `I would lean to ${weighed.company}` : `I would take ${weighed.company}`) }] : [];
  const listed = [
    ...(beside.length ? [{ id: BESIDE, rows: beside }] : []),
    ...parts.map(({ id, title, items }) => { const found = items.filter(({ company, title }) => fit(`${unnamed(company)} ${title}`)); return { id, name: title, count: found.length, rows: found.map(({ n }) => rows.get(n)!) }; }),
  ];
  const workOf = (entry: Application) => preparing.find(({ job }) => job === entry.job_id)?.status;
  const making = preparing.filter(({ status }) => status !== "failed");
  const firsts = making.length > 0 && firstsWords(making);

  // Beside the list there is always one open. The address says which, so what they do there is about that one.
  useEffect(() => {
    if (here || asked || !first) return;
    const look = () => { if (fits("two")) startTransition(() => { pick(first); router.replace(`${LIST}/${first}`); }); };
    look();
    const room = new ResizeObserver(look);
    room.observe(document.getElementById("main-content")!);
    return () => room.disconnect();
  }, [here, asked, first, router, pick]);

  const moving = picked !== here;
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!moving) return;
    const timer = setTimeout(() => setSlow(true), SLOW_MS);
    return () => { clearTimeout(timer); setSlow(false); };
  }, [moving]);
  // On a phone the list stays until the page is there. Without it the window has no place to keep for Back.
  const open = here !== null || pasting || slow;

  const paste = useRef<HTMLElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (pasting) paste.current?.querySelector("textarea")?.focus(); }, [pasting]);
  const stepped = useRef(false);
  /** On a phone it covers the list, so Back has to close it. */
  const openPaste = () => {
    setPasting(true);
    stepped.current = !fits("two");
    window.history[stepped.current ? "pushState" : "replaceState"](null, "", `${path}?wrote`);
  };
  const closePaste = () => {
    flushSync(() => setPasting(false));
    opener.current?.focus();
    if (stepped.current) window.history.back();
    else window.history.replaceState(null, "", path);
    stepped.current = false;
  };

  const newest = useRef({ at: -Infinity });
  const go = (id: string | null) => {
    if (pasting && (id === null || id === here)) return closePaste();
    if (id === null) {
      // The browser has the list as they left it, when that is where they came from.
      const { entries, currentEntry } = "navigation" in window ? { entries: window.navigation.entries(), currentEntry: window.navigation.currentEntry } : { entries: [], currentEntry: null };
      return currentEntry && entries[currentEntry.index - 1]?.url === new URL(LIST, location.href).href ? window.history.back() : router.push(LIST);
    }
    if (id === here) return;
    setPasting(false);
    const { at } = newest.current;
    const mine = newest.current = { at: performance.now() };
    startTransition(async () => {
      pick(id);
      // Only the page of the row where they stop is asked for, or they would wait for every page on the way.
      if (mine.at - at < HELD_MS) await new Promise((done) => setTimeout(done, HELD_MS));
      if (newest.current !== mine) return;
      // Beside the list a click is no step of its own, or Back would go through every one they looked at.
      startTransition(() => router[fits("two") ? "replace" : "push"](`${LIST}/${id}`));
    });
  };

  return (
    <PickList
      alone={!applications.length && !pasting}
      label="Applications"
      asked={query}
      back="Applications"
      parts={listed}
      chosenId={pasting ? undefined : chosen}
      open={open}
      hrefOf={(id) => (id ? `${LIST}/${id}` : LIST)}
      onPick={go}
      head={<>
        {!open && <KeepPlace />}
        <ListHead title="Applications" action={many && <Filter aria-label="Sort by" value={sort} onChange={(e) => setSort(e.target.value)} className="-mx-3">{SORTS.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</Filter>}>
          {many && <Search aria-label="Search your applications" placeholder="Search company or job" value={query} onChange={(e) => setQuery(e.target.value)} className="mt-3" />}
          <Button ref={opener} variant="secondary" size="sm" aria-expanded={pasting} onClick={pasting ? closePaste : openPaste} className="mt-3">{PASTE}</Button>
        </ListHead>
      </>}
      empty={!applications.length ? (
        <Empty title={firsts ? firsts.title : "No applications yet."} action={<Link href={firsts ? "/activity" : "/jobs"} className={buttonVariants()}>{firsts ? "See how far I am" : "See your jobs"}</Link>}>
          {firsts ? <Said>{firsts.why}</Said> : "Choose a job, and I write the CV, the letter and the answers."}
        </Empty>
      ) : query.trim() ? <>
        <p className="font-semibold">No application with these words.</p>
        <Button variant="secondary" size="sm" className="mt-4" onClick={() => setQuery("")}>Clear the search</Button>
      </> : <p className="font-semibold">Nothing is open.</p>}
      foot={<>
        {rest.length > 0 && <Button variant="ghost" size="sm" className="mt-4 -ml-3 text-left" onClick={() => setAll(true)}>{showRest(rest)}</Button>}
        {office && office.count > 0 && (
          <details className="mt-6 text-sm">
            <summary className="font-medium">A list of what you sent, for an unemployment office</summary>
            <p className="my-3">Many offices ask where you applied. This is what you told me you sent. Your office may want more, so check its own form. If you have not asked for benefit yet, ask early, even when you are not sure you can get it.</p>
            {office.undated > 0 && <p className="my-3">{office.undated === 1 ? "One more is" : `${office.undated} more are`} not in the list, because I do not know the day you sent {office.undated === 1 ? "it" : "them"}.</p>}
            <Copy text={office.text} label="Copy the list" />
          </details>
        )}
      </>}
      stateOf={(row) => (row.entry ? `${workOf(row)}` : "")}
      renderRow={(row) => (row.entry ? <Entry entry={row} work={workOf(row)} /> : (
        <>
          <Tile name={String(row.companies.length)} />
          <span className="min-w-0 flex-1"><span className="block text-sm font-medium">{row.title}</span><span className="line-clamp-2 text-xs text-quiet">{row.lean ?? new Intl.ListFormat("en").format(row.companies)}</span></span>
        </>
      ))}
    >
      {/* On a phone the title of the list is not there while one of them is open. */}
      {open && <h1 className="sr-only @two/page:hidden">Applications</h1>}
      {pasting && (
        <article ref={paste} aria-label={PASTE} onKeyDown={(event) => { if (event.key !== "Escape") return; event.stopPropagation(); closePaste(); }} className={PANE}>
          <Head level="h2" title={PASTE} />
          <div className="page-edge pt-6 @two/page:pb-24"><div className="max-w-reading space-y-6">
            <PasteReply applications={applications} main asked />
            <p className="text-sm text-quiet">They called you? <Link href="/applications/call" className="link">Write down what they said</Link></p>
          </div></div>
        </article>
      )}
      {!pasting && slow && <PaneShape />}
      <div className={pasting || slow ? "hidden" : moving ? "contents @max-two/page:hidden" : "contents"}>{children}</div>
    </PickList>
  );
}
