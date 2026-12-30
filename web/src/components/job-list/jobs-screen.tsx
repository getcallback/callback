"use client";

import { startTransition, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "@/lib/use-router";
import { Trust } from "@/components/ui/fit";
import { Filter, Search } from "@/components/ui/field";
import { Button, buttonVariants } from "@/components/ui/button";
import { ListHead, ListLine, ListLines, PickList, PickRow } from "@/components/ui/pick-list";
import { send } from "@/components/you/post";
import { readAhead } from "@/lib/ahead";
import { askWhileSeen } from "@/lib/once.mjs";
import { searchable, searchFor } from "@/lib/search.mjs";
import { useAddress } from "@/lib/use-address";
import { useCommand } from "@/lib/use-command";
import { useTitle } from "@/lib/use-title";
import type { Correction, JobView, Looked } from "@/lib/agent/types";
import { youKnow } from "@/lib/you/known-words.mjs";
import { MOVES, PutRight, takeBack, tell, type Wrong } from "@/components/corrections/wrong";
import { Empty, Note } from "@/components/ui/note";
import { Looking } from "@/components/today/looking";
import { detailOf, JobDetail } from "./job-detail";
import { arrange, countOf, EVERY, listIn, listOf, openOn, REST, restOf, type JobRow, type Jobs, type Show } from "./job-row";
import { LeftOut } from "./left-out";
import { LOOK, LookLine } from "./look-line";
import { markOpened, useOpened } from "./use-opened";
import { askAgent, useAdding, useLooking, usePreparing } from "./use-work";

/** The lists behind the first page, in the order their lines stand there. */
const LISTS: { id: Exclude<Show, "first">; label: string; about: string }[] = [
  { id: "new", label: "New jobs", about: "Good matches I found in the last day." },
  { id: "more", label: "More good matches", about: "4.0 or more, and open when I last looked." },
  { id: "stretch", label: "Harder to get", about: "Good jobs that ask for more years than you have." },
  { id: "passed", label: "Not for me", about: "Jobs you said no to, and jobs that break your limits." },
  { id: "rest", label: "The rest", about: "Weak matches, likely fakes, closed jobs and pages I could not read." },
];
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

/** The one thing that sets a row apart: what runs out, then what I did, then a doubt that can stop them, then what helps them there. The job itself says the rest. */
function flagOf({ closing, note, trust, known, sponsor }: JobRow, mine: string | null) {
  if (closing) return <span className="font-medium text-careful">{closing}</span>;
  if (mine) return <span className="font-medium text-ink">{mine}</span>;
  if (trust === "check") return note ? <span className="font-medium text-careful">{note}</span> : <Trust verdict="check" />;
  if (known.length) return <span className="text-ink">{youKnow(known)}</span>;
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
  const { few, under, lists } = useMemo(() => arrange(fitting, lead), [fitting, lead]);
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
    return (Object.keys(counts) as JobView[]).reduce((sum, id) => sum + (id !== lead && listOf(id) === show ? counts[id]! : 0), 0);
  };

  const looking = useLooking();
  /** The job on show when the list last read itself again, so a better one arriving never replaces what they are reading. */
  const [held, setHeld] = useState<string | null>(null);
  // An address can ask for one part of the last list, by the name it had when it was a list of its own.
  const part = view === "rest" ? REST.find(([id]) => id === asList)?.[0] : undefined;
  const chosen = gone || (lost && !whole) ? null : picked ?? [...shown, ...(view === "first" ? lists.more : [])].find((row) => row.id === held) ?? shown.find((row) => row.view === part) ?? shown[0] ?? null;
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
    const again = () => { setHeld(chosenId); return reload(); };
    if (wasGrowing.current && !growing) void again(); // what the end of the look found, and when that was
    wasGrowing.current = growing;
    if (!growing) return;
    return askWhileSeen(again, REFRESH_MS);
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
  const addressOf = (show: Show) => ({ view: show === "first" || show === "new" ? null : show, place: show === "new" ? "new" : place === "any" ? null : place });
  const here = addressOf(view);
  const pick = (id: string | null) => change({ ...here, job: id });
  const hrefTo = (show: Show) => {
    const to = new URLSearchParams(Object.entries(addressOf(show)).filter((entry): entry is [string, string] => entry[1] !== null)).toString();
    return `/jobs${to && `?${to}`}`;
  };
  /** The last job they passed on or put right, for as long as it can be taken back. */
  const [last, setLast] = useState<{ row: JobRow; kind: Wrong; entry: Correction | null; /** No job came after it. */ end: boolean; /** Why it could not be taken back. */ wrong?: string } | null>(null);
  const [back, setBack] = useState<JobRow | null>(null);
  /** The job they passed on or brought back, when that did not save. */
  const [unsaved, setUnsaved] = useState<{ id: string; why: string } | null>(null);

  /** The row under this one, or the one that takes its place when it goes. */
  const after = (row: JobRow, goes = true): JobRow | undefined => {
    const at = shown.findIndex((entry) => entry.id === row.id);
    return shown[at + 1] ?? (goes && view === "first" && !searches && at >= 0 ? arrange(fitting.filter((entry) => entry !== row), lead).lists.first[at] : undefined);
  };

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
  const undo = async () => {
    const { row, kind, entry, end } = last!;
    const wrong = entry && (await takeBack(entry.id));
    if (wrong) return setLast({ row, kind, entry, end, wrong });
    if (kind === "no") return void pass(row, false);
    setLast(null);
    change({ job: row.id });
    void reload();
  };
  useCommand(last && { id: "undo", title: last.kind === "no" ? "Undo Not for me" : "Undo", key: "mod+z", run: undo });
  useCommand(canLook && !busy && { id: "look", title: "Look for new jobs", run: look });
  const off = last && (last.kind === "no" || MOVES.includes(last.kind));
  const moved = last && (last.wrong ?? (!off ? "Saved." : `${last.kind === "no" ? `${last.row.company} is in Not for me.` : `Saved. ${last.row.company} is off this list.`}${last.end ? " That was the last one." : ""}`));
  const note = last && <PutRight key={`${last.row.id}${last.kind}`} about={{ job: last.row.id }} kind={last.kind} entry={last.entry} title={moved!} onLine={(entry) => { setLast({ ...last, entry }); void reload(); }} onUndo={undo} />;

  // What they put right about a job that stays on show belongs with it. The rest is about the job before this one, and never stands in the page of this one.
  const stays = last && last.row.id === chosen?.id && !off;
  const said = stays ? null : note;

  const next = chosen && after(chosen, false);
  const list = LISTS.find(({ id }) => id === view);
  const label = list?.label ?? "Jobs";
  useTitle([picked && `${picked.title}, ${picked.company}`, list?.label, "Jobs"].filter(Boolean).join(", "));
  /** What they can see whole needs no search. */
  const many = narrowed || rows.length > AT_FIRST;
  const sent = searches ? fitting.filter((row) => row.view === "applied" && row.application) : [];
  /** No list has what they search for. */
  const nowhere = whole && searches && !shown.length && !sent.length;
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
    const count = narrowed ? entry.rows.length : counts[entry.id] ?? 0;
    return {
      ...entry, count, rows: open ? entry.rows : entry.rows.slice(0, AT_FIRST),
      more: !open && entry.rows.length > AT_FIRST && <Button variant="ghost" size="sm" className="mt-1" onClick={() => showAll(entry.id, entry.rows[AT_FIRST].id)}>Show all {figure(count)}</Button>,
    };
  }) : view === "first" ? [
    { id: "first", name: lead === "best" ? `Look at ${few.length === 1 ? "this one" : "these"} first` : "No good match yet. These come closest.", rows: few },
    { id: "more", name: LISTS[1].label, count: under.length, rows: under },
  ] : [{ id: view, rows: shown }];
  /** The window counts the new ones beside "Jobs", so this page says which they are, unless they are all there is on it. */
  const lines = LISTS.map((entry) => ({ ...entry, count: lengthOf(entry.id) })).filter(({ id, count }) => count > 0 && (id !== "new" || lists.new.length !== lists.first.length || lists.first.some((row) => !row.isNew)));
  const lookLine = signed ? <Looking {...signed} /> : <LookLine looking={looking} looked={looked} problem={noLook} onLook={canLook && !busy ? look : null} />;
  return (
    <PickList
      alone={!rows.length && !gone}
      label={label}
      asked={search || place !== "any" ? `${search} ${place}` : ""}
      back={label}
      parts={parts}
      whole={whole}
      chosenId={chosen?.id}
      open={Boolean(picked) || gone}
      hrefOf={(id) => (id ? `/jobs?job=${id}` : "/jobs")}
      onPick={pick}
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
        <Empty title={looking ? "I am reading the first posts now." : "No jobs yet."} action={<Link href={looking ? "/activity" : "/you#want"} className={buttonVariants({ variant: looking ? "secondary" : "primary" })}>{looking ? "See how far I am" : "Change what I look for"}</Link>}>
          {looking ? "They show up here as I read them." : "Add a place or a kind of work, and I find more."}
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
        {(searches || view === "rest") && <LeftOut query={search.trim()} searched={many} none={nowhere} onPick={(id) => change({ view: null, job: id })} />}
      </>}
      said={said}
      stateOf={(row) => `${opened.has(row.id) && row.id !== picked?.id} ${mixed} ${row.ids.some((id) => preparing.includes(id))}`}
      renderRow={(row) => {
        const named = row.view === "fake" || row.view === "closed" || row.view === "unread"; // its heading says what is to say
        return (
          <PickRow opened={opened.has(row.id) && row.id !== picked?.id} tile={row.company} title={row.title} under={`${row.company}, ${row.place}`} score={named ? null : row.score}
            side={!named && flagOf(row, row.ids.some((id) => preparing.includes(id)) ? "Getting ready" : mixed && row.ready ? "Ready" : null)} />
        );
      }}
    >
      {/* On a phone the title of the list is not there while a job is open. */}
      {(picked || gone) && <h1 className="sr-only @two/page:hidden">Jobs</h1>}
      {chosen && <JobDetail key={chosen.id} row={chosen} country={country} onPass={pass} onApplied={applied} unsaved={unsaved?.id === chosen.id ? unsaved.why : null} onNext={next ? () => pick(next.id) : null} back={back?.id === chosen.id && chosen.view !== "passed" ? label : null} onSay={say} before={said} saved={stays ? note : null} said={last?.entry?.at} />}
      {gone && <div className="page-edge page-top"><Note title="This job is no longer on your list." action={<a href="#add-job" className={buttonVariants({ variant: "secondary", size: "sm" })}>Add it again</a>}>Pick another one from the list. If its post is still up, you can add it again.</Note></div>}
    </PickList>
  );
}
