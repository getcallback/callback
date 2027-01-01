"use client";

import { startTransition, useCallback, useDeferredValue, useEffect, useEffectEvent, useMemo, useReducer, useRef, useState } from "react";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { useRouter } from "@/lib/use-router";
import { useWorkItem } from "@/components/job-list/use-work";
import { Button, buttonVariants } from "@/components/ui/button";
import { IN_WINDOW, stepBack } from "@/components/ui/back";
import { Note } from "@/components/ui/note";
import { Tabs } from "@/components/ui/tabs";
import { send as post } from "@/components/you/post";
import { StillOld } from "@/components/you/still-old";
import { cn } from "@/lib/cn";
import { fits } from "@/lib/room";
import { say } from "@/lib/keep-focus";
import { letterOn } from "@/lib/commands.mjs";
import { copyText } from "@/lib/copy";
import { native } from "@/lib/native";
import { useCommand } from "@/lib/use-command";
import { addTo, afterSave, canSay, getAt, hide, lineHolding, linesOf, lookOf, sectionOf, setAt, tidy, withEdits, withLookOf } from "@/lib/cv-page/edits.mjs";
import { openKept } from "@/lib/cv-page/kept.mjs";
import { paperText, plain } from "@/lib/cv-page/paper.mjs";
import { takeOut } from "@/lib/cv-page/your-word.mjs";
import type { Check, Cv, CvFile, LeftOut, Problem, Row, Stays } from "@/lib/cv-page/types";
import type { Kit } from "@/lib/agent/types";
import type { Old } from "@/lib/you/types";
import { unnamed } from "@/lib/applications.mjs";
import { BareLines, LineField, LinePanel } from "./line-panel";
import { LookPanel } from "./look-panel";
import { Paper, type ChangedBy, type Pick } from "./paper";
import { SidePanel } from "./side-panel";

type ForJob = { n: string; jobId: string; company: string; title: string; asks: { need: string; line: string | null }[]; leftOut: LeftOut[]; /** What on it they said is not true. */ untrue: string[]; /** What I put on it in new words. */ checks: Check[]; told: NonNullable<Kit["cv"]>["told"] };

type State = { cv: Cv; past: Cv[]; future: Cv[]; by: ChangedBy; last: { path: string; at: number } | null };
type Action = { type: "change"; cv: Cv; path: string | null; at: number } | { type: "undo" } | { type: "redo" } | { type: "saved"; sent: Cv; now: Cv };

/** Typing in one line without a pause is one step to undo. */
function step(state: State, action: Action): State {
  if (action.type === "change") {
    const typing = action.path !== null && state.last?.path === action.path && action.at - state.last.at < 900;
    return { cv: action.cv, past: typing ? state.past : [...state.past.slice(-199), state.cv], future: [], by: action.path ? "typing" : "other", last: action.path ? { path: action.path, at: action.at } : null };
  }
  if (action.type === "saved") {
    const follow = (one: Cv) => (one === action.sent ? action.now : afterSave(one, action.sent));
    return { ...state, cv: follow(state.cv), past: state.past.map(follow), future: state.future.map(follow), by: "saved" };
  }
  const [from, to] = action.type === "undo" ? [state.past, state.future] : [state.future, state.past];
  const cv = from.at(-1);
  if (!cv) return state;
  const [left, kept] = [from.slice(0, -1), [...to, state.cv]];
  return { cv, past: action.type === "undo" ? left : kept, future: action.type === "undo" ? kept : left, by: "undo", last: null };
}

/** Why the last save did not go through, and the page it was about. */
type Failure = { error: string; problems?: Problem[]; stale?: boolean; cv?: Cv };
/** Long enough to take a change back, and no longer. */
const SAVE_AFTER_MS = 800;
type Side = "line" | "job" | "look";


/** What stays the old way after one save and the next: the newest word on each line. */
const together = (was: (Stays & { same?: boolean }) | null, next: Stays): Stays => ({
  still: [...(was?.still ?? []).filter(({ was: line }) => !next.still.some((one) => one.was === line)), ...next.still],
  old: [...(was?.old ?? []).filter(({ n, line }) => !next.old.some((one) => one.n === n && one.line === line)), ...next.old],
  unsent: next.unsent,
});

/** A save: the page it was given and the version that page has now, or null when it was not saved. */
type Saving = Promise<{ sent: Cv; version: string } | null>;
/** The save of each page that they have just left, while it is on its way. */
const left = new Map<string, Saving>();
/** The versions that this window saved. A page that was on its way while they went on writing, or came back, can still bring one. */
const ours = new Set<string>();

export function CvScreen({ file, job }: { file: CvFile; job: ForJob | null }) {
  const router = useRouter();
  const [state, send] = useReducer(step, { cv: file.cv, past: [], future: [], by: "other", last: null });
  const { cv } = state;
  const [saved, setSaved] = useState({ cv: file.cv, version: file.version, hasPdf: file.hasPdf });
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  /** What their save did not change. `same`: they have just had it changed in their history too. */
  const [stays, setStays] = useState<(Stays & { same?: boolean }) | null>(null);
  /** My new version is on the page. After a change by hand it is not that any more, and its Undo would take back their own change. */
  const [rewritten, setRewritten] = useState(false);
  /** Edits they had not saved when the CV changed. They stay until they are brought back or discarded, whatever is edited meanwhile. */
  const [aside, setOlder] = useState<Cv[]>([]);
  const older = useMemo(() => aside.filter((one) => one !== cv), [aside, cv]); // Undo can put one back on the page
  const [picked, setPicked] = useState<Pick>({ need: null, path: null });
  const [side, setSide] = useState<Side>(job ? "job" : "line");
  /** Where the page has no room beside it, the panel is a sheet under it, which they open and close. */
  const [open, setOpen] = useState(false);
  const [fresh, setFresh] = useState<Set<string> | null>(null);
  const [at, setAtLine] = useState<{ path: string; row: Row } | null>(null);
  // Not urgent, or 50 letters without a pause between them (a key held down on a slow computer) look to React like a circle that never ends.
  const onLine = useCallback((path: string, row: Row) => startTransition(() => setAtLine({ path, row })), []);
  /** The line they write in now. It is saved once they are done with it. */
  const [writing, setWriting] = useState<string | null>(null);
  const onLeave = useCallback(() => setWriting(null), []);
  /** What stands beside the page follows a moment later, so a key press never waits for it. */
  const calm = useDeferredValue(cv);
  const checks = useMemo(() => (job?.checks ?? []).flatMap((check) => { const path = lineHolding(calm, check.line); return path ? [{ ...check, path }] : []; }), [job?.checks, calm]);
  const checkPaths = useMemo(() => checks.map(({ path }) => path), [checks]);
  const dirty = cv !== saved.cv;

  const change = useCallback((next: Cv, path: string | null = null) => {
    send({ type: "change", cv: next, path, at: Date.now() });
    setWriting(path);
    setFresh(null);
    setRewritten(false);
  }, []);
  const [canUndo, canRedo] = [state.past.length > 0, state.future.length > 0];
  const undo = useCallback(() => { say(canUndo ? "Undone." : "There is nothing to undo."); send({ type: "undo" }); setRewritten(false); }, [canUndo]);
  const redo = useCallback(() => { say(canRedo ? "It is back." : "There is nothing to bring back."); send({ type: "redo" }); }, [canRedo]);

  // Unsaved edits live in this browser until they are saved, so closing the tab loses nothing. Each window has its own place for them, or two of them would write over each other.
  const key = `callback:cv:${job?.n ?? "approved"}`;
  const [mine] = useState(() => `${key}:${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`);
  /** The places that I read when this window opened. They go once this one has what was in them. */
  const read = useRef<string[]>([]);
  const [ready, setReady] = useState(false);
  /** Edits from before, on the CV with their details as they are now. */
  const laid = (edits: Cv) => withEdits(saved.cv, edits, [file.history, saved.cv, { ...edits, experience: [] }], { unsaved: true });
  /** They are back before the save of what they left has ended. Until then nothing else is saved, and nothing that comes in is news. */
  const [held, setHeld] = useState(() => left.has(key));
  const brought = useRef<Cv | null>(null);
  const cameBack = useEffectEvent((is: Awaited<Saving>) => {
    setHeld(false);
    const sent = brought.current;
    if (!is || is.version === saved.version || !sent) return;
    const now = afterSave(sent, sent);
    ours.add(saved.version); // the page can still have the version that this save took the place of
    send({ type: "saved", sent, now });
    setSaved({ cv: now, version: is.version, hasPdf: true });
  });
  useEffect(() => void left.get(key)?.then((is) => cameBack(is)), [key]);
  const asSaved = (edits: Cv) => JSON.stringify(withEdits(saved.cv, edits, [file.history, saved.cv, edits]));
  const bringBack = useEffectEvent(() => {
    try {
      read.current = Object.keys(localStorage).filter((one) => one === key || one.startsWith(`${key}:`));
      const kept = openKept(read.current.map((one) => JSON.parse(localStorage.getItem(one) ?? "null")), file.version, (edits) => asSaved(edits) === asSaved(saved.cv));
      if (kept.cv) change(brought.current = laid(kept.cv)); // it saves itself in a moment, and Undo takes it back
      setOlder(kept.older);
    } catch {
      // Storage is off or the draft is broken: start from the saved CV.
      read.current = []; // what I could not read stays where it is
    }
    setReady(true);
  });
  useEffect(() => bringBack(), []);
  useEffect(() => {
    if (!ready) return;
    try {
      if (dirty || older.length) localStorage.setItem(mine, JSON.stringify({ version: saved.version, at: Date.now(), cv: dirty ? cv : undefined, older }));
      else localStorage.removeItem(mine);
      for (const one of read.current.splice(0)) if (one !== mine) localStorage.removeItem(one);
    } catch {
      // Storage is off or full: the page still works, it only cannot survive a closed tab.
    }
  }, [ready, older, dirty, cv, saved.version, mine]);

  // The agent's new version arrives as new props. It goes on the page as one more step, so Undo brings the old one back.
  const arrive = useEffectEvent(() => {
    if (held || file.version === saved.version || ours.has(file.version)) return;
    const before = new Set(linesOf(cv).map(({ text }) => text));
    if (dirty) setOlder([...older, cv]);
    // What they changed in how it looks stays: I wrote its words again.
    const [was, now] = [saved.cv, cv].map((one) => JSON.stringify(lookOf(one)));
    change(dirty && was !== now ? withLookOf(file.cv, saved.cv, cv) : file.cv);
    setSaved({ cv: file.cv, version: file.version, hasPdf: file.hasPdf });
    setFresh(new Set(linesOf(file.cv).filter(({ text }) => !before.has(text)).map(({ path }) => path)));
    setPicked({ need: null, path: null });
    setFailure(null);
    setStays(null);
    setRewritten(true);
  });
  useEffect(() => arrive(), [file.version, held]);
  const rewrite = useWorkItem("cv", job?.jobId ?? "");
  const wasBusy = useRef(false);
  useEffect(() => {
    const busy = rewrite?.status === "queued" || rewrite?.status === "running";
    if (wasBusy.current && rewrite?.status === "done") router.refresh();
    wasBusy.current = busy;
  }, [rewrite?.status, router]);

  /** From the next CV I write. The ones that are there stay as they are. */
  const [pages, setPages] = useState(file.pages);
  const choosePages = async (id: string) => {
    const [was, next] = [pages, Number(id)];
    setPages(next);
    setFailure(null);
    const { error } = await post("/api/you/note", { key: "pages", value: next });
    if (error) { setPages(was); setFailure({ error }); }
  };

  /** The page I did not save. It is not asked for again until something in it is different. */
  const refused = useRef<Cv | null>(null);
  /** What they said is true, until a save has it. */
  const yes = useRef<string[]>([]);
  /** The save that is on its way. */
  const underway = useRef<Saving>(Promise.resolve(null));
  const put = (page: Cv, version: string, vouch: string[]) => fetch("/api/cv-page", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ n: job?.n ?? null, version, cv: page, vouch }) });
  const saveNow = async () => {
    setSaving(true);
    say("Checking the facts.");
    const [sent, vouch] = [cv, [...yes.current]];
    let is: { sent: Cv; version: string } | null = null;
    const fail = (why: Failure) => {
      const more = yes.current.length > vouch.length;
      if (!more) refused.current = sent;
      const problems = why.problems?.filter((problem) => !problem.vouch || !yes.current.includes(problem.vouch));
      if (more && !problems?.length) return;
      setFailure({ ...why, problems, cv: sent });
      setSide("line");
      setOpen(true);
      const path = problems?.find((problem) => problem.path)?.path;
      if (path && !writing) setPicked({ need: null, path });
    };
    try {
      const res = await put(sent, saved.version, vouch);
      const body = await res.json();
      if (res.ok) {
        const now = afterSave(sent, sent);
        ours.add(body.version);
        is = { sent, version: body.version };
        yes.current = yes.current.filter((one) => !vouch.includes(one));
        send({ type: "saved", sent, now });
        setSaved({ cv: now, version: body.version, hasPdf: true });
        setFailure(null);
        if (body.stays) setStays((was) => together(was, body.stays));
        say("Saved.");
        router.refresh(); // their history can say something else now
      } else fail(body as Failure);
    } catch {
      fail({ error: "The app did not answer, so nothing was saved. Your edits are still here." });
    }
    setSaving(false);
    return is;
  };
  const save = useEffectEvent(() => {
    if (saving || held) return;
    if (!dirty && saved.hasPdf) return say("Saved.");
    underway.current = saveNow();
  });
  /** They go to another page before what they wrote last is saved. It is saved all the same, after the save that is on its way, or the CV would go out without it. What cannot be saved waits here for them. */
  const leave = useEffectEvent(() => {
    if (!dirty) return;
    const last = async (): Saving => {
      const before = await (saving ? underway.current : left.get(key) ?? null);
      if (cv === refused.current) return null;
      let is = before;
      if (before?.sent !== cv) {
        const res = await put(before ? afterSave(cv, before.sent) : cv, before?.version ?? saved.version, [...yes.current]);
        if (!res.ok) return null;
        is = { sent: cv, version: ((await res.json()) as { version: string }).version };
        ours.add(is.version);
      }
      if (older.length) localStorage.setItem(mine, JSON.stringify({ version: saved.version, at: Date.now(), older }));
      else localStorage.removeItem(mine);
      router.refresh();
      return is;
    };
    const going = last().catch(() => null).finally(() => { if (left.get(key) === going) left.delete(key); });
    left.set(key, going);
  });
  useEffect(() => () => leave(), []);
  const askSave = useCallback(() => { refused.current = null; setWriting(null); setSaveAsked((was) => was + 1); }, []);
  const [saveAsked, setSaveAsked] = useState(0);
  useEffect(() => { if (saveAsked) void save(); }, [saveAsked]);
  // It saves by itself once they are done with a line, and never while they write in it.
  const settle = useEffectEvent(() => { if (cv !== refused.current) void save(); });
  useEffect(() => {
    if (!ready || !dirty || saving || held || writing) return;
    const timer = setTimeout(settle, SAVE_AFTER_MS);
    return () => clearTimeout(timer);
  }, [ready, dirty, saving, held, writing, cv]);

  /** What I ask about the page as it is now. A line that they changed since is checked again. */
  const questions = useMemo(() => (failure?.problems ?? []).filter(({ path }) => !path || !failure?.cv || JSON.stringify(getAt(failure.cv, path)) === JSON.stringify(getAt(cv, path))), [failure, cv]);
  const settled = (problem: Problem) => setFailure((was) => { const left = was?.problems?.filter((one) => one !== problem); return was && left?.length ? { ...was, problems: left } : null; });
  const isTrue = (problem: Problem) => { yes.current.push(problem.vouch!); settled(problem); askSave(); };
  const isNot = (problem: Problem) => { change(takeOut(saved.cv, cv, problem)); settled(problem); say("It is out. Undo brings it back."); };

  const onKey = useEffectEvent((event: KeyboardEvent) => {
    if (event.defaultPrevented || !(event.metaKey || event.ctrlKey)) return;
    const pressed = letterOn(event);
    const typing = (event.target as HTMLElement).matches('textarea, input:not([type="range"], [type="radio"], [type="color"])'); // there it takes back what they typed
    if (pressed === "s") askSave();
    else if (/^[zy]$/.test(pressed) && !typing) (event.shiftKey || pressed === "y" ? redo : undo)();
    else return;
    event.preventDefault();
  });
  useEffect(() => {
    const listen = (event: KeyboardEvent) => onKey(event);
    window.addEventListener("keydown", listen);
    return () => window.removeEventListener("keydown", listen);
  }, []);

  const alsoInHistory = async () => {
    setSaving(true);
    let { old } = stays!;
    for (const line of stays!.still) {
      const { data, error } = await post<{ old: Old[] }>("/api/you/work", line, "PATCH");
      if (error !== null) { setSaving(false); return setFailure({ error }); }
      old = [...old.filter((one) => !data.old.some(({ n, line }) => n === one.n && line === one.line)), ...data.old];
    }
    setSaving(false);
    setStays({ ...stays!, still: [], old, same: true });
  };

  /** A line in a section they hid brings the section back, or there is nothing to show. */
  const showLine = (path: string) => {
    const key = sectionOf(cv, path);
    if (cv.hidden?.includes(key)) change(hide(cv, key, false));
    setPicked({ need: null, path, enter: true });
  };
  const add = (next: Cv, path: string) => { change(next); setPicked({ need: null, path, enter: true }); };

  const pdf = job ? `/api/cv-page?n=${job.n}` : "/api/cv-page";
  /** They asked for the PDF, and it waits until it has the last words they wrote, or it is not the page they see. */
  const [pdfWaits, setPdfWaits] = useState<{ tab: Window | null } | null>(null);
  const openPdf = (event?: React.MouseEvent) => {
    if (!dirty || cv === refused.current) { if (!event) window.open(pdf, "_blank", "noreferrer"); return; }
    event?.preventDefault();
    setWriting(null);
    // A browser lets a press open a tab for a few seconds only, and the facts can take longer. The window of the Mac has no such limit.
    if (!pdfWaits) setPdfWaits({ tab: native() ? null : window.open("", "_blank") });
  };
  const goOn = useEffectEvent(() => {
    if (!pdfWaits || saving) return;
    if (dirty && cv !== refused.current) return void save();
    setPdfWaits(null);
    if (dirty) pdfWaits.tab?.close(); // what is in the way stands beside the page
    else if (pdfWaits.tab) pdfWaits.tab.location.href = pdf;
    else window.open(pdf, "_blank", "noreferrer");
  });
  useEffect(() => goOn(), [pdfWaits, saving, dirty, cv]);
  const [copied, setCopied] = useState(false);
  useEffect(() => { if (!copied) return; const timer = setTimeout(() => setCopied(false), 2_000); return () => clearTimeout(timer); }, [copied]);
  const copy = async () => { const wrong = await copyText(paperText(cv)); if (wrong) setFailure({ error: wrong }); else setCopied(true); say(wrong ?? "Copied."); };

  const wordsAt = (path: string) => plain(String(getAt(cv, path) ?? "")).trim();
  const first = questions.find(({ vouch }) => vouch);
  useCommand(dirty && !saving && { id: "save", title: "Save", key: "mod+s", main: !first, run: askSave });
  useCommand(canUndo && { id: "undo", title: "Undo", key: "mod+z", run: undo });
  useCommand(canRedo && { id: "redo", title: "Redo", key: "shift+mod+z", run: redo });
  const yesKeys = useCommand(first && { id: "yes", title: "Yes, keep it", main: true, run: () => isTrue(first) });
  const pdfKeys = useCommand(saved.hasPdf && { id: "pdf", title: "Open the PDF", key: "mod+p", run: () => openPdf() });

  // The help goes along with its line, and never past the end of the window.
  const region = useRef<HTMLDivElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const top = useRef(0);
  const follow = useCallback((y: number) => {
    top.current = y;
    const [el, room] = [card.current, region.current];
    if (!el || !room) return;
    el.style.marginTop = "0px";
    if (!fits("beside") || !el.offsetHeight) return;
    const [start, edge] = [el.getBoundingClientRect().top + room.scrollTop, room.getBoundingClientRect()];
    el.style.marginTop = `${Math.max(0, Math.min(y - start, edge.bottom - start - el.offsetHeight))}px`;
  }, []);
  useEffect(() => {
    const grows = new ResizeObserver(() => follow(top.current));
    if (card.current) grows.observe(card.current);
    return () => grows.disconnect();
  }, [follow]);
  useEffect(() => follow(top.current), [side, questions, failure, stays, rewritten, older, follow]);

  // A line they go to has its help beside it. One they chose in the list of the job leaves that list open.
  const helped = useEffectEvent((path: string) => { if (side !== "look" && path !== picked.path) setSide("line"); setOpen(true); });
  useEffect(() => { if (at?.path) helped(at.path); }, [at?.path]);

  const here = side === "line" ? questions.filter(({ path }) => path === at?.path) : [];
  const ask = (problem: Problem) => (
    <Note
      key={problem.title + problem.path} title={problem.title} className={here.includes(problem) ? "mx-5 mb-4" : undefined} action={<span className="flex flex-wrap gap-2">
        {problem.vouch && <Button size="sm" variant={problem === first ? "primary" : "secondary"} aria-keyshortcuts={problem === first ? yesKeys : undefined} onClick={() => isTrue(problem)}>Yes, keep it</Button>}
        {problem.path && (problem.vouch || wordsAt(problem.path)) && <Button size="sm" variant="secondary" onClick={() => isNot(problem)}>{wordsAt(problem.path) ? "Take it out" : "Put it back"}</Button>}
      </span>}
    >
      {problem.why && <p>{problem.why}</p>}
      {problem.vouch && <p>Yes adds it to Your work too.</p>}
      {problem.path && problem.path !== at?.path && <button type="button" onClick={() => showLine(problem.path!)} className="link min-h-8 finger:min-h-11">Show the line</button>}
    </Note>
  );

  const asked = useMemo(() => questions.flatMap(({ path }) => path ?? []), [questions]);
  const help = useMemo(() => (
    <LinePanel n={job?.n ?? null} cv={calm} at={at} writing={writing !== null} checks={checks.filter(({ path }) => path === at?.path)} onUse={(path, text) => change(setAt(calm, path, text))} onAdd={(path) => { change(setAt(calm, path, "")); setPicked({ need: null, path, enter: true }); }} onBack={(path) => setPicked({ need: null, path, enter: true })} />
  ), [job, calm, at, writing, checks, change]);
  const forJob = useMemo(() => job && (
    <SidePanel n={job.n} told={job.told} cv={calm} dirty={dirty} jobId={job.jobId} company={job.company} asks={job.asks} leftOut={job.leftOut} picked={picked.need} onPick={(need, path) => setPicked({ need, path })} onChange={(next, item) => { change(next); setPicked({ need: null, path: item }); }} />
  ), [calm, job, dirty, picked.need, change]);

  const still = stays?.still.filter(({ text }) => linesOf(calm).some((line) => line.text.trim() && text.endsWith(tidy(line.text)))) ?? [];
  const alone = !at || !(getAt(cv, at.path) || canSay(cv, at.path).length);
  const back = job ? unnamed(`${job.company} application`) : "You";
  const says = saving ? "Checking the facts" : questions.length ? `${questions.length === 1 ? "1 question" : `${questions.length} questions`} before I save` : failure ? "Not saved" : copied ? "Copied" : dirty ? "Not saved yet" : saved.hasPdf ? "Saved" : "It has no PDF yet";
  const tabs = (value: Side | "", onChange: (id: Side) => void) => <Tabs label="Beside the page" value={value as Side} options={[["line", "This line"], ...(job ? [["job", "The job"] as [Side, string]] : []), ["look", "Look"]]} onChange={onChange} />;
  return (
    <div id="cv" className="flex flex-col" style={{ height: "calc(100dvh - var(--floor))" }}>
      <Paper
        cv={cv} main={!job} pages={pages} by={state.by} css={file.css} larger={file.larger} smaller={file.smaller} pick={picked} checks={checkPaths} asked={asked} follow={side === "line" ? at?.path ?? null : null} onFollow={follow}
        onLine={onLine} onLeave={onLeave} fresh={fresh} history={file.history} onChange={change} onUndo={undo} onRedo={redo} canUndo={canUndo} canRedo={canRedo} onSave={askSave} more={[{ name: saved.hasPdf ? "Open the PDF" : "Make the PDF", act: saved.hasPdf ? () => openPdf() : askSave, className: "@min-[19.5rem]/page:hidden" }, { name: "Copy as text", act: () => void copy() }]}
        title={(
          <div className="flex min-w-0 flex-1 items-center gap-2 @sentence/page:flex-initial">
            <Link href={job ? `/applications/${job.n}` : "/you"} onClick={stepBack} aria-label={back} title={back} className={cn("press -ml-1 grid size-8 shrink-0 place-items-center rounded-lg text-quiet hover:bg-fill hover:text-ink finger:size-11", IN_WINDOW)}><ArrowLeft aria-hidden className="size-5" /></Link>
            <div className="min-w-0">
              <h1 className="text-base font-semibold in-data-[window=mac]:sr-only"><span className="block truncate">{job ? unnamed(`Your CV for ${job.company}`) : "Your CV"}</span></h1>
              {/* As wide as what it says while it saves, so the tools beside it stay where they are. */}
              <p className="flex gap-3 text-xs text-quiet"><span className={cn("max-w-full shrink-0 before:invisible before:block before:h-0 before:content-['Checking_the_facts'] @beside/page:before:content-['1_question_before_I_save']", (questions.length > 0 || failure) && !saving && "font-medium text-careful")}>{says}</span>{job && <span title={job.title} data-may-cut className="min-w-0 truncate">{job.title}</span>}</p>
            </div>
          </div>
        )}
        actions={saved.hasPdf
          ? <a href={pdf} target="_blank" rel="noreferrer" aria-keyshortcuts={pdfKeys} title={failure ? "The last version I saved" : undefined} onClick={openPdf} className={cn(buttonVariants({ variant: "secondary", size: "sm" }), "@max-[19.5rem]/page:hidden")}><span><span className="@max-reading/page:sr-only">Open the </span>PDF</span></a>
          : <Button size="sm" variant="secondary" aria-disabled={saving} onClick={() => askSave()} className="@max-[19.5rem]/page:hidden">Make the PDF</Button>}
        tabs={tabs(open ? side : "", (id) => { setOpen(!open || id !== side); setSide(id); })}
      >
        <aside id="cv-side" aria-label="About this CV" className={cn("flex min-h-0 flex-col border-line @max-beside/page:max-h-[45%] @max-beside/page:border-t @beside/page:border-l", !open && "@max-beside/page:hidden")}>
          <div className="px-5 pb-3 pt-4 @max-beside/page:hidden">{tabs(side, setSide)}</div>
          <div ref={region} className="min-h-0 flex-1 overflow-y-auto @max-beside/page:pt-4"><div className="letters">
            <div className="space-y-3 px-5 empty:hidden not-empty:pb-4">
              {/* A question stands beside its line while they are in it, and up here while they are elsewhere. */}
              {questions.filter((problem) => !here.includes(problem)).map(ask)}
              {job && job.untrue.length > 0 && saved.version === file.version && <Note title="This CV is not ready to send.">You told me this is not true: {job.untrue.map((line) => `“${line.replace(/\.$/, "")}”`).join(", ")}. Change it here.</Note>}
              {failure && !questions.length && (!failure.problems?.length || failure.stale) && <Note kind="problem" title={failure.error} action={failure.stale ? <Button size="sm" variant="secondary" onClick={() => { ours.clear(); router.refresh(); }}>Show the new version</Button> : dirty && <Button size="sm" variant="secondary" aria-disabled={saving} onClick={() => askSave()}>Try again</Button>} />}
              {older.length > 0 && <Note title={dirty ? "I kept other edits you had not saved." : "This CV changed after your last edits."} action={<span className="flex flex-wrap gap-2"><Button size="sm" variant="secondary" onClick={() => { change(job ? older[0] : laid(older[0])); setOlder([...older.slice(1), ...(dirty ? [cv] : [])]); }}>Bring my edits back</Button><Button size="sm" variant="ghost" onClick={() => setOlder([])}>Discard them</Button></span>}>{dirty ? "If you bring them back, I also keep the ones on the page now." : "This is the newer version."}</Note>}
              {rewritten && <Note kind="good" title="The new version is on the page." action={<Button size="sm" variant="secondary" onClick={() => { undo(); setFresh(null); }}>Undo</Button>}>{fresh?.size ? `${fresh.size === 1 ? "1 line" : `${fresh.size} lines`} changed.` : ""}</Note>}
              {still.length > 0 && (
                <Note title={still.length > 1 ? "Your work still says these the old way." : "Your work still says it the old way."} action={<Button size="sm" variant="secondary" aria-disabled={saving} onClick={() => !saving && void alsoInHistory()}>Change {still.length > 1 ? "them" : "it"} there too</Button>}>
                  {still.map(({ was }) => <p key={was}>“{plain(was).replace(/^[-*+•]\s+/, "")}”</p>)}
                </Note>
              )}
              {stays?.same && !still.length && <Note kind="good" title="Your work says the same now." />}
              {stays && stays.old.length > 0 && <StillOld key={JSON.stringify(stays.old)} old={stays.old} />}
            </div>
            {side === "look" && (
              <LookPanel cv={cv} main={!job} onChange={change} onAdd={() => { const own = addTo(cv, "own"); add(own.cv, own.item); }}>
                {!job && file.mayChoose && (
                  <div className="mb-6 flex flex-wrap items-center justify-between gap-2 text-sm">
                    <span className="font-medium">A CV for a job takes</span>
                    <Tabs label="How long a CV for a job may be" value={String(pages)} options={[["1", "One page"], ["2", "Up to two pages"]]} onChange={choosePages} />
                  </div>
                )}
              </LookPanel>
            )}
            {/* What they began to write here stays while they look at the other side. */}
            {job && <div hidden={side !== "job"} className="pb-10">{forJob}</div>}
            <div ref={card} hidden={side !== "line"} className="pb-6">
              {here.map(ask)}
              <div className="flex flex-col px-5">
                {at && getAt(cv, at.path) !== undefined && <LineField key={at.path} cv={cv} path={at.path} onChange={change} onLeave={onLeave} />}
                {help}
              </div>
              {alone && <BareLines cv={calm} onPick={(path) => setPicked({ need: null, path, enter: true })} />}
              {stays && stays.unsent > 0 && !dirty && <p className="px-5 pt-4 text-xs text-quiet">The <Link href="/applications" className="link">{stays.unsent === 1 ? "CV" : `${stays.unsent} CVs`} you have not sent yet</Link> {stays.unsent === 1 ? "stays as it is" : "stay as they are"}.</p>}
            </div>
          </div></div>
        </aside>
      </Paper>
    </div>
  );
}
