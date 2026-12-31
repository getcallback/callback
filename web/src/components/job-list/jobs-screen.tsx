"use client";

import { startTransition, useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "@/lib/use-router";
import { Trust } from "@/components/ui/fit";
import { Filter, Search } from "@/components/ui/field";
import { Button, buttonVariants } from "@/components/ui/button";
import { ListHead, ListLine, ListLines, PickList, PickRow } from "@/components/ui/pick-list";
import { inTurn, send } from "@/components/you/post";
import { readAhead } from "@/lib/ahead";
import { nowhere } from "@/lib/keep-focus";
import { askWhileSeen, oneAtATime } from "@/lib/once.mjs";
import { searchable, searchFor } from "@/lib/search.mjs";
import { useAddress } from "@/lib/use-address";
import { useCommand } from "@/lib/use-command";
import { useTitle } from "@/lib/use-title";
import { waitsToLook } from "@/lib/work-result.mjs";
import type { Correction, JobView, Looked } from "@/lib/agent/types";
import { workedThere, youKnow } from "@/lib/you/known-words.mjs";
import { MOVES, PutRight, reasonNow, takeBack, tell, type Wrong } from "@/components/corrections/wrong";
import { Empty, Note } from "@/components/ui/note";
import { Looking } from "@/components/today/looking";
import { CompareJobs } from "./compare-jobs";
import { detailOf, JobDetail } from "./job-detail";
import { arrange, byMoreThanScore, countOf, endOf, EVERY, figureOf, lengthIn, listIn, listOf, openOn, REST, restOf, type JobRow, type Jobs, type Show, viewIn } from "./job-row";
import { LeftOut } from "./left-out";
import { LOOK, LookLine } from "./look-line";
import { markOpened, useOpened } from "./use-opened";
import { askAgent, useAdding, useLooking, usePreparing, useWork } from "./use-work";

/** The lists behind the first page, in the order their lines stand there. */
const LISTS: { id: Exclude<Show, "first">; label: string; about: string }[] = [
  { id: "new", label: "New jobs", about: "Good matches I found in the last day." },
  { id: "more", label: "More good matches", about: "4.0 or more, and open when I last looked." },
  { id: "later", label: "Kept for later", about: "Jobs to decide on later. One that closes soon is back on top." },
  { id: "stretch", label: "Harder to get", about: "Good jobs that ask for more years than you have." },
  { id: "passed", label: "Not for me", about: "Jobs you said no to, and jobs that break your limits." },
  { id: "rest", label: "The rest", about: "Weak matches, likely fakes, closed jobs and pages I could not read." },
];
/** Side by side, more than these are too narrow to read. */
const COMPARED_AT_MOST = 3;
/** How many rows each part opens with, where there are several. */
const AT_FIRST = 10;

type City = { name: string; words: string[] };
/** How often the list reads itself again while the agent is finding jobs. */
const REFRESH_MS = 15_000;

function matches(row: JobRow, place: string, city: City | undefined, fits: (text: string) => boolean) {
  if (place === "remote" && !row.remote) return false;
  const text = searchable(`${row.title} ${row.company} ${row.place}`);
  if (city && !city.words.some((name) => text.includes(searchable(name)))) return false;
  return fits(text);
}

/** The one thing that sets a row apart: what runs out, then what I did, then a doubt that can stop them, then what helps them there. The job itself says the rest. `said`: on a phone the sentence of the row names who they know. */
function flagOf(row: JobRow, mine: string | null, said = false) {
  const { closing, note, trust, known, worked, sponsor, asks, lifts } = row;
  const inside = worked ? workedThere(worked) : known.length ? youKnow(known) : null;
  if (closing) return <span className="font-medium text-careful">{closing}</span>;
  if (mine) return <span className="font-medium text-ink">{mine}</span>;
  if (asks) return <span className="text-ink">{inside}</span>;
  if (trust === "check") return note ? <span className="font-medium text-careful">{note}</span> : <Trust verdict="check" />;
  const ends = endOf(row); // why it stands under others with a lower score
  if (ends) return <span className="text-ink">{ends}</span>;
  if (lifts) return <span className="text-ink">One thing missing</span>;
  if (inside) return <span className={said && !worked ? "text-ink @max-two/page:hidden" : "text-ink"}>{inside}</span>;
  return sponsor ? <span className="text-ink">{sponsor}</span> : note;
}

/** All the jobs, as this window last had them, so that Back finds the list whole. */
let kept: JobRow[] | null = null;

const figure = (n: number) => n.toLocaleString("en-IN");

export function JobsScreen({ start, cities, country, looked: lastLook, signed, alerts, links }: { start: Jobs; cities: City[]; country: string; looked: Looked | null; /** They gave me a job alert in the last 30 days. */ alerts: boolean; /** How many jobs I have for them on sites that I may not read. Null when there is nothing on that page, also none that they said no to. */ links: number | null; /** The company they signed with, or stay at: the search rests. */ signed: { n: string; company: string; keeps: boolean } | null }) {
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
  const opened = useOpened();
  const lost = Boolean(asked) && !picked;
  const gone = lost && whole && !named(start.rows);
  const lead = openOn(rows);
  const city = cities.find(({ name }) => name === address.get("place"));
  const place = city?.name ?? (address.get("place") === "remote" ? "remote" : "any");
  const query = address.get("q") ?? "";
  const search = useDeferredValue(query);
  const fitting = useMemo(() => { const fits = searchFor(search); return rows.filter((row) => matches(row, place, city, fits)); }, [rows, place, city, search]);
  const { back: soon, few, ask, under, lists } = useMemo(() => arrange(fitting, lead), [fitting, lead]);
  const asList = address.get("view");
  // "best" and the closest there is are the first page, whatever it is called in an old link.
  const inAddress: Show = address.get("place") === "new" ? "new" : asList === "more" ? "more" : asList === lead || asList === "best" ? "first" : (listIn(asList) as Show | null) ?? "first";
  // A link opens its job on whichever list the job is on.
  const holds = (show: Show) => (show === "first" && search.trim() ? listOf(picked!.view) !== null : lists[show].includes(picked!));
  const view = !picked || holds(inAddress) ? inAddress : LISTS.find(({ id }) => id !== "new" && lists[id].includes(picked))?.id ?? "first";
  /** From the first page they search every list at once, and each list has its own heading then. */
  const searches = view === "first" && Boolean(search.trim());
  const shown = useMemo(() => (searches ? restOf(fitting, EVERY).flatMap((part) => part.rows) : view === "rest" ? restOf(lists.rest).flatMap((part) => part.rows) : lists[view]), [searches, fitting, lists, view]);
  // Said on a row only while it tells one job from another.
  const mixed = shown.some((row) => row.ready) && !shown.every((row) => row.ready);
  const counts = useMemo(() => (whole ? countOf(rows) : start.counts), [rows, whole, start]);
  const narrowed = Boolean(query) || place !== "any";
  /** How long a list is, also while only the start of each is here. */
  const lengthOf = (show: Show) => {
    if (whole || narrowed || show === "first" || show === "new") return lists[show].length;
    if (show === "more") return lists.more.length && (counts[lead] ?? 0) - few.length;
    return (Object.keys(counts) as JobView[]).reduce((sum, id) => sum + (id !== lead && listOf(id) === show ? lengthIn(counts, id, ask) : 0), 0);
  };

  const looking = useLooking();
  const waits = useWork().some(waitsToLook);
  /** The job on show when the list last read itself again, so a better one arriving never replaces what they are reading. */
  const [held, setHeld] = useState<string | null>(null);
  // An address can ask for one part of the last list, by the name it had when it was a list of its own.
  const part = view === "rest" ? REST.find(([id]) => id === asList)?.[0] : undefined;
  /** The jobs they look at side by side. One that they open takes their place. */
  const beside = asked ? [] : [...new Set((address.get("compare") ?? "").split(",").flatMap((id) => rows.find((row) => row.ids.includes(id)) ?? []))];
  const compares = beside.length > 1;
  /** The open job lies over the comparison they opened it from, so its Back leads there. */
  const over = Boolean(asked && address.get("compare"));
  const chosen = gone || compares || (lost && !whole) ? null : picked ?? [...shown, ...(view === "first" ? lists.more : [])].find((row) => row.id === held) ?? shown.find((row) => row.view === part) ?? shown[0] ?? null;
  const chosenId = chosen?.id ?? null;
  useEffect(() => { if (part && part !== shown[0]?.view) document.getElementById(`part-${part}`)?.scrollIntoView(); }, []); // eslint-disable-line react-hooks/exhaustive-deps -- only on arrival
  /** The rest of the list did not come. */
  const [short, setShort] = useState(false);
  /** How often they moved a job themselves, and how many of those are still being saved. */
  const moves = useRef(0);
  const unsettled = useRef(0);
  /** The list came while one was, so I read it once more when all of them are. */
  const due = useRef(false);
  // Not router.refresh(): under another address Next builds this screen anew, and what they are typing would be lost.
  const reload = useCallback(async () => {
    const before = moves.current;
    const res = await fetch("/api/jobs", { cache: "no-store" }).catch(() => null);
    const now = res?.ok ? ((await res.json().catch(() => null)) as { rows: JobRow[]; looked: Looked | null } | null) : null;
    if (!now) return setShort(true);
    if (unsettled.current) return void (due.current = true);
    if (before !== moves.current) return void reload(); // read before the job they just moved was saved
    startTransition(() => { setRows(now.rows); setWhole(true); setLooked(now.looked); });
  }, []);
  // The first page brings only the start of thousands of jobs.
  useEffect(() => { if (start.whole) { setRows(start.rows); setWhole(true); } else void reload(); }, [start, reload]);
  const busy = Boolean(looking);
  const growing = useAdding() || busy;
  const wasGrowing = useRef(growing);
  useEffect(() => {
    const again = () => { setHeld(chosenId); return reload(); };
    if (wasGrowing.current && !growing) void again(); // what the end of the look found, and when that was
    wasGrowing.current = growing;
    if (!growing) return;
    return askWhileSeen(again, REFRESH_MS);
  }, [growing, chosenId, reload]);
  const preparing = usePreparing();
  const wasPreparing = useRef(preparing.length);
  useEffect(() => {
    if (preparing.length !== wasPreparing.current) { setHeld(chosenId); void reload(); } // one is ready now, and its row says so. One I begin with is no longer kept for later.
    wasPreparing.current = preparing.length;
  }, [preparing.length, chosenId, reload]);
  const [noLook, setNoLook] = useState<string | null>(null);
  const canLook = !signed && (rows.length > 0 || Boolean(country));
  const look = async () => setNoLook(await askAgent(...LOOK, "Looking for new jobs"));
  /** The list on show, kept in the address when what is open on it changes. */
  const addressOf = (show: Show) => ({ view: show === "first" || show === "new" ? null : show, place: show === "new" ? "new" : place === "any" ? null : place });
  const here = { ...addressOf(view), compare: null };
  const canCompare = lead === "best" && few.length > 1 && view === "first" && !searches;
  /** The ones they compared last, for as long as this page is open. */
  const [compared, setCompared] = useState<string | null>(null);
  const compare = (ids: string) => { setCompared(ids); change({ ...here, job: null, compare: ids }); };
  const toCompare = () => {
    const last = compared?.split(",").every((id) => few.some((row) => row.id === id)); // they can have said no to one since
    compare(last ? compared! : few.slice(0, COMPARED_AT_MOST).map(({ id }) => id).join(","));
    requestAnimationFrame(() => document.querySelector<HTMLElement>("#beside h2")?.focus({ preventScroll: true }));
  };
  // Back on the list alone, the keyboard goes on from the button that led to the comparison.
  const wasComparing = useRef(compares);
  useLayoutEffect(() => { // before the page looks for a place itself
    if (wasComparing.current && !compares && !asked && nowhere()) document.getElementById("compare")?.focus({ preventScroll: true });
    wasComparing.current = compares;
  }, [compares, asked]);
  useCommand(canCompare && !compares && { id: "compare", title: "Compare the best jobs", run: toCompare });
  const pick = (id: string | null, stays = !id && over) => {
    if (id && last?.why) setLast({ ...last, why: undefined }); // they went on, so I ask no longer
    setUnsaved(null);
    change(stays ? { job: id } : { ...here, job: id });
  };
  const hrefTo = (show: Show) => {
    const to = new URLSearchParams(Object.entries(addressOf(show)).filter((entry): entry is [string, string] => entry[1] !== null)).toString();
    return `/jobs${to && `?${to}`}`;
  };
  /** The last job they passed on, kept for later or put right, for as long as it can be taken back. */
  const [last, setLast] = useState<{ row: JobRow; kind: Wrong | "later"; /** They took it off that list. */ off?: boolean; entry: Correction | null; /** No job came after it. */ end: boolean; /** What their reason may be, until they open another job themselves. */ why?: string[]; /** Why it could not be taken back. */ wrong?: string } | null>(null);
  const [back, setBack] = useState<JobRow | null>(null);
  /** The job they passed on, kept or brought back, when that did not save. */
  const [unsaved, setUnsaved] = useState<{ id: string; company: string; why: string } | null>(null);
  /** The job in the address now, also for a save that ends later. */
  const at = useRef(asked);
  useEffect(() => { at.current = asked; }, [asked]);

  /** The row under this one, or the one that takes its place when it goes. */
  const after = (row: JobRow, goes = true): JobRow | undefined => {
    const at = shown.findIndex((entry) => entry.id === row.id);
    return shown[at + 1] ?? (goes && view === "first" && !searches && at >= 0 ? arrange(fitting.filter((entry) => entry !== row), lead).lists.first[at] : undefined);
  };

  /** Pass on a job or keep it for later, or take either back. `undo`: the row is as it was before, and they want to see it again. */
  const put = async (row: JobRow, to: "passed" | "later", done: boolean, { why, undo = false }: { why?: string[]; undo?: boolean } = {}) => {
    setUnsaved(null);
    const move = (view: JobView, back = false) => { moves.current += 1; setRows((all) => all.map((entry) => (entry.id === row.id ? { ...entry, view, back } : entry))); };
    const under = after(row);
    move(undo ? row.view : done ? to : row.home, undo && row.back);
    const goes = !undo && (done || (to === "later" && row.home === "closed")); // one that has closed is nothing to come back to
    setLast(goes ? { row, kind: to === "later" ? "later" : "no", off: !done, entry: null, end: !under, why } : null);
    setBack(goes ? null : row);
    const job = !goes ? row.id : picked && under ? under.id : null;
    change(goes ? { ...here, job } : { job });
    unsettled.current += 1;
    const error = await inTurn<string | null>(`job ${row.id}`, null, async () => (await send(`/api/jobs/${row.id}`, { [to]: done }, "PUT")).error);
    unsettled.current -= 1;
    moves.current += 1;
    if (due.current && !unsettled.current) { due.current = false; void reload(); }
    if (!error) return;
    move(row.view, row.back);
    setLast((now) => (now?.row.id === row.id ? null : now));
    setBack((now) => (now?.id === row.id ? null : now));
    if (at.current === job) change({ job: row.id }); // unless they have opened another one since
    setUnsaved({ id: row.id, company: row.company, why: error });
  };

  const router = useRouter();
  /** It is among their applications now, so Back from there opens this list and not the job. On a phone the list is already the step before. */
  const applied = (row: JobRow, n: string) => {
    const href = `/applications/${n}?applied=1`;
    if ((window.history.state as { list?: unknown } | null)?.list) return router.replace(href);
    setHeld(row.id);
    window.history.replaceState(null, "", view === "first" ? "/jobs" : view === "new" ? "/jobs?place=new" : `/jobs?view=${view}`);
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
  const [once] = useState(() => oneAtATime(async () => {}));
  const undo = () => once(async () => {
    const { row, kind, off } = last!;
    const entry = await reasonNow(row.id, last!.entry);
    const wrong = entry && (await takeBack(entry.id));
    if (wrong) return setLast({ ...last!, entry, wrong });
    if (kind === "no" || kind === "later") return void put(row, kind === "no" ? "passed" : "later", Boolean(off), { undo: true });
    setLast(null);
    change({ job: row.id });
    void reload();
  });
  useCommand(last && { id: "undo", title: last.kind === "no" ? "Undo Not for me" : last.kind === "later" && !last.off ? "Undo Keep for later" : "Undo", key: "mod+z", run: undo });
  useCommand(canLook && !busy && { id: "look", title: "Look for new jobs", run: look });
  const off = last && (last.kind === "no" || last.kind === "later" || MOVES.includes(last.kind));
  const moved = last && (last.wrong ?? (!off ? "Saved." : `${last.kind === "no" ? `${last.row.company} is in Not for me.` : last.kind === "later" ? last.off ? `${last.row.company} is off this list.` : `${last.row.company} is in Kept for later.${last.row.closing ? ` Its post ${last.row.closing.replace("C", "c")}.` : ""}` : `Saved. ${last.row.company} is off this list.`}${last.end ? " That was the last one." : ""}`));
  const note = last && (last.kind === "later" ? <div data-said className="flex items-center gap-2 text-sm"><p className="min-w-0 flex-1 text-pretty">{moved}</p><Button size="sm" variant="secondary" onClick={undo}>Undo</Button></div> : <PutRight key={`${last.row.id}${last.kind}`} about={{ job: last.row.id }} kind={last.kind} entry={last.entry} title={moved!} why={last.why} onLine={(entry) => { setLast((now) => now && (now.row.id === last.row.id ? { ...now, entry } : now)); void reload(); }} onUndo={undo} />);

  // What they put right about a job that stays on show belongs with it. The rest is about the job before this one, and never stands in the page of this one.
  const stays = last && last.row.id === chosen?.id && !off;
  const said = unsaved && unsaved.id !== chosen?.id ? <Note kind="problem" title={`${unsaved.company}: ${unsaved.why}`} /> : stays ? null : note;

  const next = chosen && after(chosen, false);
  const list = LISTS.find(({ id }) => id === view);
  const label = list?.label ?? "Jobs";
  const behind = over ? "Side by side" : label;
  useTitle([picked && `${picked.title}, ${picked.company}`, list?.label, "Jobs"].filter(Boolean).join(", "));
  /** What they can see whole needs no search. */
  const many = narrowed || rows.length > AT_FIRST;
  const sent = searches ? fitting.filter((row) => row.view === "applied" && row.application) : [];
  /** No list has what they search for. */
  const none = whole && searches && !shown.length && !sent.length;
  /** What the other lists have of it, when this one has nothing. */
  const elsewhere = view === "first" || shown.length ? 0 : fitting.length;
  const [all, setAll] = useState<JobView[]>([]);
  /** The button is gone after this, so the keyboard goes on from the first row that was not there. */
  const showAll = (id: JobView, first: string) => {
    setAll([...all, id]);
    requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-row="${first}"]`)?.focus({ preventScroll: true }));
  };
  const groups = searches || view === "rest" ? restOf(shown, searches ? EVERY : REST) : null;
  const parts = groups ? groups.map((entry) => {
    const open = all.includes(entry.id) || groups.length === 1 || entry.rows.slice(AT_FIRST).some((row) => row.id === chosenId);
    const count = narrowed ? entry.rows.length : lengthIn(counts, entry.id, ask);
    return {
      ...entry, count, rows: open ? entry.rows : entry.rows.slice(0, AT_FIRST),
      more: !open && entry.rows.length > AT_FIRST && <Button variant="ghost" size="sm" className="mt-1" onClick={() => showAll(entry.id, entry.rows[AT_FIRST].id)}>Show all {figure(count)}</Button>,
    };
  }) : view === "first" ? [
    { id: "soon", name: soon.length === 1 ? "You kept this one, and it closes soon" : "You kept these, and they close soon", rows: soon },
    { id: "first", beside: canCompare && <Button id="compare" variant="ghost" size="sm" className="-my-1 -mr-3 ml-auto aria-pressed:bg-fill-strong aria-pressed:text-ink" aria-pressed={compares} onClick={compares ? () => pick(null) : toCompare}>Compare</Button>, name: lead === "best" ? `Look at ${few.length === 1 ? "this one" : "these"} first` : rows.some((row) => row.view === "later" && row.home === "best") ? "These come closest after those you kept" : "No good match yet. These come closest.", rows: few, more: lead === "best" && byMoreThanScore([...few, ...under]) && <p className="px-3 pt-2 text-pretty text-sm text-quiet">This is the order in which I would apply, so a lower score can come first.</p> },
    { id: "ask", name: "You know somebody there, so ask first", rows: ask },
    { id: "more", name: lead === "best" ? LISTS[1].label : "More that come close", count: under.length, rows: under },
  ] : [{ id: view, rows: shown }];
  /** The window counts the new ones beside "Jobs", so this page says which they are, unless they are all there is on it. */
  const lines = LISTS.map((entry) => ({ ...entry, count: lengthOf(entry.id) })).filter(({ id, count }) => count > 0 && (id !== "new" || lists.new.length !== few.length + under.length));
  const lookLine = signed ? <Looking {...signed} /> : <LookLine looking={looking} looked={looked} problem={noLook} onLook={canLook && !busy ? look : null} />;
  const drawRow = (row: JobRow) => {
    const is = viewIn(row);
    const named = is === "fake" || is === "closed" || is === "unread"; // its heading says what is to say
    const pay = figureOf({ ...row, view: is });
    // Where the job is not beside the list, the few to look at first say here why they stand there. Beside it, the job says it.
    const why = few.includes(row) ? row.why : null;
    return (
      <PickRow opened={opened.has(row.id) && row.id !== picked?.id} tile={row.company} title={row.title} under={<>{row.company}, {row.place}{pay && <>, <span className="inline-block">{pay}</span></>}</>} score={named ? null : row.score}
        side={named ? row.view === "later" && REST.find(([id]) => id === is)![1] : flagOf(row, row.ids.some((id) => preparing.includes(id)) ? "Getting ready" : mixed && row.ready ? "Ready" : null, row.known.some((name) => why?.includes(name)))}
        says={why} />
    );
  };
  /** On a phone the list is not beside the job, so its end leads on: to the job after it, or from the last one to the list. */
  const onward = next
    ? <section aria-labelledby="onward"><h3 id="onward" className="text-sm font-semibold">The next job</h3><a href={`/jobs?job=${next.id}`} onClick={(event) => { if (event.metaKey || event.ctrlKey || event.shiftKey) return; event.preventDefault(); pick(next.id); }} className="row -mx-3 mt-1 flex gap-3 px-3 py-2">{drawRow(next)}</a></section>
    : <p className="text-sm text-quiet">This is the last one here. <button type="button" onClick={() => pick(null)} className="link -my-3 py-3">Back to {behind}</button></p>;
  return (
    <PickList
      alone={!rows.length && !gone}
      label={label}
      asked={search || place !== "any" ? `${search} ${place}` : ""}
      back={behind}
      parts={parts}
      whole={whole}
      chosenId={chosen?.id}
      open={Boolean(picked) || gone || compares}
      hrefOf={(id) => (id ? `/jobs?job=${id}` : "/jobs")}
      onPick={(id) => pick(id)}
      onNear={(id) => readAhead(detailOf(id))}
      onRead={(id) => markOpened(rows.find((row) => row.id === id)!.ids)}
      head={<ListHead title={label} about={list?.about} back={list && { href: hrefTo("first"), label: "Jobs", onGo: () => setHeld(null) }} action={!list && <a href="#add-job" className={buttonVariants({ variant: "secondary", size: "sm" })}>Add a job</a>}>
        {short && !whole && <Note kind="problem" title="I could not load all of your jobs." action={<Button size="sm" variant="secondary" onClick={() => { setShort(false); void reload(); }}>Try again</Button>} className="mt-3" />}
        {rows.length > 0 && many && <div className="mt-3 flex flex-wrap gap-2">
          <Search aria-label="Search these jobs" placeholder="Search" value={query} onChange={(e) => change({ ...here, q: e.target.value, job: null })} className="min-w-0 grow basis-40" />
          {view !== "new" && <Filter wide on={place !== "any"} aria-label="Place" value={place} onChange={(e) => change({ ...here, place: e.target.value === "any" ? null : e.target.value, job: null })}>
            <option value="any">Anywhere</option>
            <option value="remote">Remote</option>
            {cities.map(({ name }) => <option key={name} value={name}>{name}</option>)}
          </Filter>}
        </div>}
      </ListHead>}
      empty={!rows.length ? (
        <Empty title={looking ? "I am reading the first posts now." : waits ? "Your first jobs are not here yet." : "No jobs yet."} action={<Link href={looking || waits ? "/activity" : "/you#want"} className={buttonVariants({ variant: looking || waits ? "secondary" : "primary" })}>{looking || waits ? "See how far I am" : "Change what I look for"}</Link>}>
          {looking ? "They show up here as I read them." : waits ? "My look for them is not finished. They show up here as I read them." : "Add a place or a kind of work, and I find more."}
        </Empty>
      ) : !whole ? !short && <p className="text-sm text-quiet">I am going through all of them.</p> : <>
        <p className="font-semibold">{query ? `Not found in ${list ? label : place === "any" ? "any of your lists" : `${place === "remote" ? "remote jobs" : place}`}.` : place !== "any" ? `No ${list ? "job" : "good match"} ${place === "remote" ? "is remote" : `in ${place}`}.` : view === "new" ? "Nothing new in the last day." : list ? "Nothing here now." : "No good match now."}</p>
        {query && elsewhere > 0 && <button type="button" onClick={() => change({ view: null, job: null })} className="link mt-1 min-h-11 text-sm">Look in all your jobs ({figure(elsewhere)})</button>}
        {narrowed && <div><Button variant="secondary" size="sm" className="mt-4" onClick={() => change({ q: null, place: null })}>{query ? "Clear the search" : "Show them anywhere"}</Button></div>}
        {!narrowed && !list && !looking && <p className="mt-1 text-sm text-quiet">I can <Link href="/settings#where" className="link">look at more companies</Link>.</p>}
      </>}
      foot={<>
        {sent.length > 0 && <ListLines><ListLine away href={sent.length === 1 ? `/applications/${sent[0].application}` : "/applications"} label="Applications" count={sent.length} /></ListLines>}
        {!list && !searches && (lines.length > 0 || links !== null) && <ListLines>
          {lines.map(({ id, label: name, count }) => <ListLine key={id} href={hrefTo(id)} label={name} count={count} onGo={() => setHeld(null)} />)}
          {links !== null && <ListLine away href="/jobs/links" label="On sites I may not read" count={links} />}
        </ListLines>}
        {!list && !searches && <div className="mt-6 space-y-2">{lookLine}{alerts && <Link href="/jobs/alerts" className="link-alone text-xs">What I found in your job alerts</Link>}</div>}
        {(searches || view === "rest") && <LeftOut query={search.trim()} searched={many} none={none} onPick={(id) => change({ view: null, job: id })} />}
      </>}
      said={said}
      stateOf={(row) => `${few.includes(row)} ${opened.has(row.id) && row.id !== picked?.id} ${mixed} ${row.ids.some((id) => preparing.includes(id))}`}
      renderRow={drawRow}
    >
      {/* On a phone the title of the list is not there while a job is open. */}
      {(picked || gone || compares) && <h1 className="sr-only @two/page:hidden">Jobs</h1>}
      {compares && <CompareJobs jobs={beside.slice(0, COMPARED_AT_MOST)} among={few} onChange={(ids) => compare(ids.join(","))} onPick={(id) => pick(id, true)} />}
      {chosen && <JobDetail key={chosen.id} row={chosen} country={country} onPass={(row, done, why) => put(row, "passed", done, { why })} onKeep={(row, done) => put(row, "later", done)} onApplied={applied} unsaved={unsaved?.id === chosen.id ? unsaved.why : null} onNext={next ? () => pick(next.id) : null} onward={onward} back={back?.id === chosen.id && chosen.view !== "passed" ? label : null} onSay={say} before={said} saved={stays ? note : null} said={last?.entry?.at} />}
      {gone && <div className="page-edge page-top"><Note title="This job is no longer on your list." action={<a href="#add-job" className={buttonVariants({ variant: "secondary", size: "sm" })}>Add it again</a>}>Pick another one from the list. If its post is still up, you can add it again.</Note></div>}
    </PickList>
  );
}
