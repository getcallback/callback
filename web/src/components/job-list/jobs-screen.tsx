"use client";

import { Fragment, startTransition, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "@/lib/use-router";
import { Trust } from "@/components/ui/fit";
import { Filter, Search } from "@/components/ui/field";
import { Button, buttonVariants } from "@/components/ui/button";
import { PickList, PickRow } from "@/components/ui/pick-list";
import { send } from "@/components/you/post";
import { cn } from "@/lib/cn";
import { useAddress } from "@/lib/use-address";
import { useTitle } from "@/lib/use-title";
import type { Correction, JobView, Looked } from "@/lib/agent/types";
import { youKnow } from "@/lib/you/known-words.mjs";
import { MOVES, PutRight, takeBack, tell, type Wrong } from "@/components/corrections/wrong";
import { Empty, Note } from "@/components/ui/note";
import { Looking } from "@/components/today/looking";
import { JobDetail } from "./job-detail";
import { countOf, listIn, listOf, openOn, REST, restOf, type JobRow, type Jobs, type List } from "./job-row";
import { LeftOut } from "./left-out";
import { LOOK, LookLine } from "./look-line";
import { markOpened, useOpened } from "./use-opened";
import { askAgent, useAdding, useLooking, usePreparing } from "./use-work";

const LISTS: { id: List; label: string; about: string }[] = [
  { id: "best", label: "Best matches", about: "Jobs that score 4.0 or more and were open when I last looked." },
  { id: "stretch", label: "Harder to get", about: "Good jobs that ask for more years than you have." },
  { id: "passed", label: "Not for me", about: "Jobs you said no to, which you can bring back, and jobs that break your limits." },
  { id: "rest", label: "The rest", about: "Weaker matches, posts that look fake, jobs that have closed and pages I could not read." },
];
const nameOf = (list: List) => LISTS.find(({ id }) => id === list)!.label;
/** How many rows each part of the last list opens with. */
const AT_FIRST = 10;

type City = { name: string; words: string[] };
/** How often the list reads itself again while the agent is finding jobs. */
const REFRESH_MS = 15_000;

function matches(row: JobRow, place: string, city: City | undefined, words: string[]) {
  if (place === "remote" && !row.remote) return false;
  if (place === "new" && !row.isNew) return false;
  // Typing a city's old name finds it too.
  const text = `${row.title} ${row.company} ${row.place}`.toLowerCase().replace("bengaluru", "bengaluru bangalore").replace("gurugram", "gurugram gurgaon");
  if (city && !city.words.some((name) => text.includes(name))) return false;
  return words.every((word) => text.includes(word));
}

/** The one thing that sets a row apart: what runs out first, then what I did, then what to be careful about. The job itself says the rest. */
function flagOf({ closing, note, trust }: JobRow, mine: string | null) {
  if (closing) return <span className="font-medium text-careful">{closing}</span>;
  if (mine) return <span className="font-medium text-ink">{mine}</span>;
  if (note && trust !== "fake") return <span className={cn(trust === "check" && "font-medium text-careful")}>{note}</span>;
  return trust !== "verified" && <Trust verdict={trust} />;
}

/** All the jobs, as this window last had them, so that Back finds the list whole. */
let kept: JobRow[] | null = null;

const figure = (n: number) => n.toLocaleString("en-IN");

export function JobsScreen({ start, cities, country, looked: lastLook, signed, alerts }: { start: Jobs; cities: City[]; country: string; looked: Looked | null; /** They gave me a job alert in the last 30 days. */ alerts: boolean; /** The company they signed with, or stay at: the search rests. */ signed: { n: string; company: string; keeps: boolean } | null }) {
  const [rows, setRows] = useState(start.whole ? start.rows : kept ?? start.rows);
  const [whole, setWhole] = useState(start.whole || kept !== null);
  useEffect(() => { if (whole) kept = rows; }, [rows, whole]);
  const [looked, setLooked] = useState(lastLook);
  useEffect(() => setLooked(lastLook), [lastLook]);
  const [address, change] = useAddress("/jobs");
  // A link opens its job on whichever list the job is on, even under its second listing's id.
  const asked = address.get("job");
  const named = (all: JobRow[]) => all.find((row) => row.ids.includes(asked ?? "")) ?? null;
  const picked = named(rows);
  useTitle(picked ? `${picked.title}, ${picked.company}, Jobs` : "Jobs");
  const opened = useOpened();
  useEffect(() => { if (picked) markOpened(picked.ids); }, [picked]);
  const lost = Boolean(asked) && !picked;
  const gone = lost && whole && !named(start.rows);
  const usual = listOf(openOn(rows))!;
  const view = (picked && listOf(picked.view)) ?? listIn(address.get("view")) ?? usual;
  const inAddress = (id: string) => (id === usual ? null : id);
  const city = cities.find(({ name }) => name === address.get("place"));
  const place = city?.name ?? ["remote", "new"].find((id) => id === address.get("place")) ?? "any";
  const query = address.get("q") ?? "";
  const search = useDeferredValue(query);
  const shown = useMemo(() => {
    const words = search.toLowerCase().split(/\s+/).filter(Boolean);
    const here = rows.filter((row) => listOf(row.view) === view && matches(row, place, city, words));
    return view === "rest" ? restOf(here).flatMap((part) => part.rows) : here;
  }, [rows, view, place, city, search]);
  // Said on a row only while it tells one job from another.
  const mixed = shown.some((row) => row.ready) && !shown.every((row) => row.ready);
  const counts = useMemo(() => (whole ? countOf(rows) : start.counts), [rows, whole, start]);
  const total = (list: List) => (Object.keys(counts) as JobView[]).reduce((sum, id) => sum + (listOf(id) === list ? counts[id]! : 0), 0);

  const looking = useLooking();
  /** The job on show when the list last read itself again, so a better one arriving never replaces what they are reading. */
  const [held, setHeld] = useState<string | null>(null);
  // An address can ask for one part of the last list, by the name it had when it was a list of its own.
  const part = REST.find(([id]) => id === address.get("view"))?.[0];
  const chosen = gone || (lost && !whole) ? null : picked ?? shown.find((row) => row.id === held) ?? shown.find((row) => row.view === part) ?? shown[0] ?? null;
  const chosenId = chosen?.id ?? null;
  useEffect(() => { if (part && part !== shown[0]?.view) document.getElementById(`part-${part}`)?.scrollIntoView(); }, []); // eslint-disable-line react-hooks/exhaustive-deps -- only on arrival
  /** The rest of the list did not come. */
  const [short, setShort] = useState(false);
  /** How often they moved a job themselves. */
  const moves = useRef(0);
  // Not router.refresh(): under another address Next builds this screen anew, and what they are typing would be lost.
  const reload = useCallback(async () => {
    const before = moves.current;
    const res = await fetch("/api/jobs", { cache: "no-store" }).catch(() => null);
    const now = res?.ok ? ((await res.json().catch(() => null)) as { rows: JobRow[]; looked: Looked | null } | null) : null;
    if (!now) return setShort(true);
    if (before !== moves.current) return void reload(); // read before the job they just moved
    startTransition(() => { setRows(now.rows); setWhole(true); setLooked(now.looked); });
  }, []);
  // The first page brings only the start of thousands of jobs.
  useEffect(() => { if (start.whole) { setRows(start.rows); setWhole(true); } else void reload(); }, [start, reload]);
  const busy = Boolean(looking);
  const growing = useAdding() || busy;
  const wasGrowing = useRef(growing);
  useEffect(() => {
    const again = () => { setHeld(chosenId); void reload(); };
    if (wasGrowing.current && !growing) again(); // what the end of the look found, and when that was
    wasGrowing.current = growing;
    if (!growing) return;
    const timer = setInterval(again, REFRESH_MS);
    return () => clearInterval(timer);
  }, [growing, chosenId, reload]);
  const preparing = usePreparing();
  const wasPreparing = useRef(preparing.length);
  useEffect(() => {
    if (preparing.length < wasPreparing.current) { setHeld(chosenId); void reload(); } // one is ready now, and its row says so
    wasPreparing.current = preparing.length;
  }, [preparing.length, chosenId, reload]);
  const [noLook, setNoLook] = useState<string | null>(null);
  const canLook = !signed && (rows.length > 0 || Boolean(country));
  const look = async () => setNoLook(await askAgent(...LOOK, "Looking for new jobs"));
  /** The list on show, kept in the address when what is open on it changes. */
  const here = { view: inAddress(view) };
  const pick = (id: string | null) => change({ ...here, job: id });
  /** The last job they passed on or put right, for as long as it can be taken back. */
  const [last, setLast] = useState<{ row: JobRow; kind: Wrong; entry: Correction | null; /** No job came after it. */ end: boolean; /** Why it could not be taken back. */ wrong?: string } | null>(null);
  const ended = Boolean(last?.end) && !picked;
  // On a phone the list comes back where they left it, and what I say about the last job is at its top.
  useEffect(() => {
    if (!ended) return;
    const up = () => requestAnimationFrame(() => setTimeout(() => scrollTo(0, 0))); // the browser puts them back at the end of the next frame
    addEventListener("popstate", up, { once: true });
    return () => removeEventListener("popstate", up);
  }, [ended]);
  const [back, setBack] = useState<JobRow | null>(null);
  /** The job they passed on or brought back, when that did not save. */
  const [unsaved, setUnsaved] = useState<{ id: string; why: string } | null>(null);

  /** The row under this one. */
  const after = (row: JobRow): JobRow | undefined => shown[shown.findIndex((entry) => entry.id === row.id) + 1];

  /** Pass on a job, or take it back. */
  const pass = async (row: JobRow, done: boolean) => {
    setUnsaved(null);
    const move = (to: JobView) => { moves.current += 1; setRows((all) => all.map((entry) => (entry.id === row.id ? { ...entry, view: to } : entry))); };
    const under = after(row);
    move(done ? "passed" : row.home);
    setLast(done ? { row, kind: "no", entry: null, end: !under } : null);
    setBack(done ? null : row);
    change(done ? { ...here, job: picked && under ? under.id : null } : { job: row.id });
    const { error } = await send(`/api/jobs/${row.id}`, { passed: done }, "PUT");
    moves.current += 1;
    if (!error) return;
    move(row.view);
    setLast(null);
    setBack(null);
    change({ job: row.id });
    setUnsaved({ id: row.id, why: error });
  };

  const router = useRouter();
  /** It is among their applications now, so Back from there opens this list and not the job. On a phone the list is already the step before. */
  const applied = (row: JobRow, n: string) => {
    const href = `/applications/${n}?applied=1`;
    if ((window.history.state as { list?: unknown } | null)?.list) return router.replace(href);
    setHeld(row.id);
    window.history.replaceState(null, "", here.view ? `/jobs?view=${here.view}` : "/jobs");
    router.push(href);
  };

  /** Something is wrong with a job. Resolves to an error sentence, or null. */
  const say = async (row: JobRow, kind: Wrong) => {
    const { data, error } = await tell({ job: row.id }, kind);
    if (!data) return error;
    const under = after(row);
    setLast({ row, kind, entry: data, end: !under });
    setBack(null);
    change({ ...here, job: MOVES.includes(kind) ? under?.id ?? null : row.id });
    void reload();
    return null;
  };
  const undo = async () => {
    const { row, kind, entry, end } = last!;
    const wrong = entry && (await takeBack(entry.id));
    if (wrong) return setLast({ row, kind, entry, end, wrong });
    if (kind === "no") return void pass(row, false);
    setLast(null);
    change({ job: row.id });
    void reload();
  };
  const off = last && (last.kind === "no" || MOVES.includes(last.kind));
  const moved = last && (last.wrong ?? (!off ? "Saved." : `${last.kind === "no" ? `${last.row.title} at ${last.row.company} is now in Not for me.` : `Saved. ${last.row.title} at ${last.row.company} is off this list.`}${last.end ? " That was the last one." : ""}`));
  const note = last && <PutRight key={`${last.row.id}${last.kind}`} about={{ job: last.row.id }} kind={last.kind} entry={last.entry} title={moved!} onLine={(entry) => { setLast({ ...last, entry }); void reload(); }} onUndo={undo} />;

  // What they put right about a job that stays on show belongs with it. The rest is about the job before this one.
  const stays = last && last.row.id === chosen?.id && !off;

  const next = chosen && after(chosen);
  const { label, about } = LISTS.find((list) => list.id === view)!;
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  const narrowed = Boolean(query) || place !== "any";
  /** A list they can see whole needs no search. */
  const many = narrowed || rows.length > AT_FIRST;
  // A search that finds nothing here says where it would.
  const found = shown.length || !narrowed ? [] : rows.filter((row) => matches(row, place, city, words));
  const elsewhere = LISTS.map((list) => ({ ...list, found: found.filter((row) => listOf(row.view) === list.id).length })).filter((list) => list.found);
  const sent = found.filter((row) => row.view === "applied" && row.application);
  /** No list has what they search for. */
  const nowhere = whole && Boolean(words.length) && !shown.length && !elsewhere.length && !sent.length;
  const fresh = place === "new";
  /** The best ones have their new ones under them, and so has any other list that a link or a search opened on its new ones. */
  const newOf = fresh ? view : "best";
  const ofAll = (n: number, on: boolean) => (on && narrowed && shown.length < n ? `${figure(shown.length)} of ${figure(n)}` : figure(n));
  const [all, setAll] = useState<JobView[]>([]);
  /** The button is gone after this, so the keyboard goes on from the first row that was not there. */
  const showAll = (id: JobView, first: string) => {
    setAll([...all, id]);
    requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-row="${first}"]`)?.focus({ preventScroll: true }));
  };
  const parts = view !== "rest" ? [{ id: view, rows: shown }] : restOf(shown).map((entry) => {
    const open = all.includes(entry.id) || entry.rows.slice(AT_FIRST).some((row) => row.id === chosenId);
    return {
      ...entry, count: narrowed ? entry.rows.length : counts[entry.id], rows: open ? entry.rows : entry.rows.slice(0, AT_FIRST),
      more: !open && entry.rows.length > AT_FIRST && <Button variant="ghost" size="sm" className="mt-1" onClick={() => showAll(entry.id, entry.rows[AT_FIRST].id)}>Show all {figure(narrowed ? entry.rows.length : counts[entry.id] ?? 0)}</Button>,
    };
  });
  return (
    <PickList
      alone={!rows.length && !gone}
      label={label}
      asked={narrowed ? `${query} ${place}` : ""}
      back="Jobs"
      parts={parts}
      whole={whole}
      chosenId={chosen?.id}
      open={Boolean(picked) || gone}
      hrefOf={(id) => (id ? `/jobs?job=${id}` : "/jobs")}
      onPick={pick}
      head={<>
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-2">
          <h1 className="text-2xl font-semibold">Jobs</h1>
          <span className="flex gap-2">
            <a href="#add-job" className={buttonVariants({ variant: "secondary", size: "sm" })}>Add a job</a>
            {canLook && <Button variant="secondary" size="sm" disabled={busy} onClick={look}>Look for new jobs</Button>}
          </span>
        </div>
        {signed ? <div className="mt-3"><Looking {...signed} /></div> : <LookLine looking={looking} looked={looked} problem={noLook} />}
        {alerts && <Link href="/jobs/alerts" className="link-alone text-xs">What I found in your job alerts</Link>}
        {short && !whole && <Note kind="problem" title="I could not load all of your jobs." action={<Button size="sm" variant="secondary" onClick={() => { setShort(false); void reload(); }}>Try again</Button>} className="mt-3" />}
        {usual !== "best" && view === usual && <p className="mt-3 text-pretty text-sm">I have no good match for you yet. These come closest, and each one says why it may not fit.</p>}
        {rows.length > 0 && <>{many && <Search aria-label="Search these jobs" placeholder="Search title, company or place" value={query} onChange={(e) => change({ ...here, q: e.target.value, job: null })} className="mt-3" />}
        <div className={cn("flex gap-1", many ? "mt-2" : "mt-3")}>
          <Filter on aria-label="List" value={fresh ? "new" : view} onChange={({ target: { value } }) => change({ view: inAddress(value === "new" ? newOf : value), ...((fresh || value === "new") && { place: value === "new" ? "new" : null }), job: null })}>
            {LISTS.filter((list) => list.id === "best" || list.id === view || total(list.id)).map((list) => <Fragment key={list.id}>
              <option value={list.id}>{list.label} ({ofAll(total(list.id), list.id === view && !fresh)})</option>
              {many && list.id === newOf && <option value="new">{list.id === "best" ? "New best matches" : `${list.label}, new ones`}{whole && ` (${ofAll(rows.filter((row) => listOf(row.view) === newOf && row.isNew).length, fresh)})`}</option>}
            </Fragment>)}
          </Filter>
          {many && <Filter on={place !== "any" && !fresh} aria-label="Place" value={fresh ? "any" : place} onChange={(e) => change({ ...here, place: e.target.value === "any" ? null : e.target.value, job: null })}>
            <option value="any">Anywhere</option>
            <option value="remote">Remote</option>
            {cities.map(({ name }) => <option key={name} value={name}>{name}</option>)}
          </Filter>}
        </div></>}
        {/* On a phone what is said beside a list is not there once nothing is open. */}
        {off && !picked && !gone && <div className="mt-3 lg:hidden">{note}</div>}
      </>}
      empty={!rows.length ? (
        <Empty title={looking ? "I am reading the first posts now." : "No jobs yet."} action={<Link href={looking ? "/activity" : "/you#want"} className={buttonVariants({ variant: looking ? "secondary" : "primary" })}>{looking ? "See what I am doing" : "See what I look for"}</Link>}>
          {looking ? "Each job shows up here as I finish it." : "Add a place or a kind of work, and I have more jobs to look at."}
        </Empty>
      ) : !whole ? !short && <p className="text-sm text-quiet">I am going through all of them.</p> : <>
        <p className="font-semibold">{query ? `Not found in ${nowhere && place === "any" ? "any of your lists" : label}.` : place === "new" ? `Nothing new in ${label} in the last day.` : narrowed ? `None in ${label}.` : "Nothing here yet."}</p>
        {(elsewhere.length > 0 || sent.length > 0) && <ul className="mt-1 text-sm">
          {elsewhere.map((list) => <li key={list.id}><button type="button" onClick={() => change({ view: inAddress(list.id), job: null })} className="link min-h-11">{figure(list.found)} in {list.label}</button></li>)}
          {sent.length > 0 && <li><Link href={sent.length === 1 ? `/applications/${sent[0].application}` : "/applications"} className="link inline-flex min-h-11 items-center">{sent.length} in Applications</Link></li>}
        </ul>}
        {narrowed
          ? <Button variant="secondary" size="sm" className="mt-4" onClick={() => change({ q: null, place: null })}>{query ? "Clear the search" : place === "new" ? "Show the older ones" : "Show them anywhere"}</Button>
          : <p className="mt-1 text-sm text-quiet">{about}{view === "best" && !looking && <> I can <Link href="/settings#where" className="link">look at more companies</Link>.</>}</p>}
      </>}
      foot={<LeftOut query={search.trim()} searched={many} none={nowhere} onPick={(id) => change({ view: null, job: id })} />}
      stateOf={(row) => `${opened.has(row.id) && row.id !== picked?.id} ${mixed} ${row.ids.some((id) => preparing.includes(id))}`}
      renderRow={(row) => {
        const named = row.view === "fake" || row.view === "closed" || row.view === "unread"; // its heading says what is to say
        return (
          <PickRow opened={opened.has(row.id) && row.id !== picked?.id} tile={row.company} title={row.title} under={`${row.company}, ${row.place}`} score={named ? null : row.score} more={[row.sponsor, row.known.length && youKnow(row.known)].filter(Boolean).join(" ") || null}
            side={!named && flagOf(row, row.ids.some((id) => preparing.includes(id)) ? "Getting ready" : mixed && row.ready ? "Ready" : null)} />
        );
      }}
    >
      {/* On a phone the title of the list is not there while a job is open. */}
      {(picked || gone) && <h1 className="sr-only lg:hidden">Jobs</h1>}
      {chosen && <JobDetail key={chosen.id} row={chosen} country={country} onPass={pass} onApplied={applied} unsaved={unsaved?.id === chosen.id ? unsaved.why : null} onNext={next ? () => pick(next.id) : null} back={back?.id === chosen.id && chosen.view !== "passed" ? nameOf(listOf(chosen.view) ?? usual) : null} onSay={say} before={last && last.row.id !== chosen.id ? note : null} saved={stays ? note : null} said={last?.entry?.at} />}
      {!chosen && last && !gone && <div className="page-edge page-top">{note}</div>}
      {gone && <div className="page-edge page-top"><Note title="This job is no longer on your list." action={<a href="#add-job" className={buttonVariants({ variant: "secondary", size: "sm" })}>Add it again</a>}>Pick another one from the list. If its post is still up, you can add it again.</Note></div>}
    </PickList>
  );
}
