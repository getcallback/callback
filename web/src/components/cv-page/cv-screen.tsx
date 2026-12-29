"use client";

import { startTransition, useCallback, useDeferredValue, useEffect, useEffectEvent, useMemo, useReducer, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "@/lib/use-router";
import { useWorkItem } from "@/components/job-list/use-work";
import { Button, buttonVariants } from "@/components/ui/button";
import { Back } from "@/components/ui/back";
import { Note } from "@/components/ui/note";
import { Tabs } from "@/components/ui/tabs";
import { send as post } from "@/components/you/post";
import { StillOld } from "@/components/you/still-old";
import { cn } from "@/lib/cn";
import { say } from "@/lib/keep-focus";
import { useDraft } from "@/lib/use-draft";
import { useMac } from "@/lib/use-mac";
import { addTo, afterSave, getAt, hide, lineHolding, linesOf, lookOf, sectionOf, setAt, withEdits, withLookOf } from "@/lib/cv-page/edits.mjs";
import { openKept } from "@/lib/cv-page/kept.mjs";
import { paperText, plain } from "@/lib/cv-page/paper.mjs";
import type { Check, Cv, CvFile, LeftOut, Problem, Row, Stays } from "@/lib/cv-page/types";
import type { Kit } from "@/lib/agent/types";
import type { Old } from "@/lib/you/types";
import { Copy } from "@/components/applications/words";
import { unnamed } from "@/lib/applications.mjs";
import { BareLines, LinePanel } from "./line-panel";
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

type Failure = { error: string; problems?: Problem[]; stale?: boolean; vouch?: string[] };

/** From this width on only the page scrolls, and the notes over it stay in sight. */
const isWide = () => matchMedia("(min-width: 1200px)").matches;

type Said = "kept" | "rewritten" | null;
/** After a change by hand the page is no longer the new version I wrote, and its Undo would take back their own change. */
const notNew = (said: Said): Said => (said === "rewritten" ? null : said);

export function CvScreen({ file, job }: { file: CvFile; job: ForJob | null }) {
  const router = useRouter();
  const [state, send] = useReducer(step, { cv: file.cv, past: [], future: [], by: "other", last: null });
  const { cv } = state;
  const [saved, setSaved] = useState({ cv: file.cv, version: file.version, hasPdf: file.hasPdf });
  const [saving, setSaving] = useState(false);
  const mac = useMac();
  const [failure, setFailure] = useState<Failure | null>(null);
  /** What their save did not change. `same`: they have just had it changed in their history too. */
  const [stays, setStays] = useState<(Stays & { same?: boolean }) | null>(null);
  const [said, setNotice] = useState<Said>(null);
  /** Edits they had not saved when the CV changed. They stay until they are brought back or discarded, whatever is edited meanwhile. */
  const [aside, setOlder] = useState<Cv[]>([]);
  const older = useMemo(() => aside.filter((one) => one !== cv), [aside, cv]); // Undo can put one back on the page
  const notice = said ?? (older.length ? "outdated" : null);
  const [picked, setPicked] = useState<Pick>({ need: null, path: null });
  const [side, setSide] = useState<"words" | "look">("words");
  const [fresh, setFresh] = useState<Set<string> | null>(null);
  const [at, setAtLine] = useState<{ path: string; row: Row } | null>(null);
  // Not urgent, or 50 letters without a pause between them (a key held down on a slow computer) look to React like a circle that never ends.
  const onLine = useCallback((path: string, row: Row) => startTransition(() => setAtLine({ path, row })), []);
  /** What stands beside the page follows a moment later, so a key press never waits for it. */
  const calm = useDeferredValue(cv);
  const checks = useMemo(() => (job?.checks ?? []).flatMap((check) => { const path = lineHolding(calm, check.line); return path ? [{ ...check, path }] : []; }), [job?.checks, calm]);
  const checkPaths = useMemo(() => checks.map(({ path }) => path), [checks]);
  const dirty = cv !== saved.cv;
  const [news, setNews] = useDraft("whats-new");

  const change = useCallback((next: Cv, path: string | null = null) => {
    send({ type: "change", cv: next, path, at: Date.now() });
    setFresh(null);
    setNotice(notNew);
  }, []);
  const [canUndo, canRedo] = [state.past.length > 0, state.future.length > 0];
  const undo = useCallback(() => { say(canUndo ? "Undone." : "There is nothing to undo."); send({ type: "undo" }); setNotice(notNew); }, [canUndo]);
  const redo = useCallback(() => { say(canRedo ? "It is back." : "There is nothing to bring back."); send({ type: "redo" }); }, [canRedo]);

  // Unsaved edits live in this browser until they are saved, so closing the tab loses nothing. Each window has its own place for them, or two of them would write over each other.
  const key = `callback:cv:${job?.n ?? "approved"}`;
  const [mine] = useState(() => `${key}:${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`);
  /** The places that I read when this window opened. They go once this one has what was in them. */
  const read = useRef<string[]>([]);
  const [ready, setReady] = useState(false);
  const bringBack = useEffectEvent(() => {
    try {
      read.current = Object.keys(localStorage).filter((one) => one === key || one.startsWith(`${key}:`));
      const kept = openKept(read.current.map((one) => JSON.parse(localStorage.getItem(one) ?? "null")), file.version);
      if (kept.cv) change(kept.cv);
      if (kept.cv && !kept.older.length) setNotice("kept");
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
    if (file.version === saved.version) return;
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
    setNotice("rewritten");
  });
  useEffect(() => arrive(), [file.version]);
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

  /** `vouch`: the lines they say are true. What I refused stays in sight until I have checked again. */
  const save = useEffectEvent(async (vouch?: string[]) => {
    if (saving || (!dirty && saved.hasPdf)) return;
    setSaving(true);
    say("Checking the facts.");
    if (!vouch) setFailure(null);
    setStays(null);
    setNotice(null);
    const sent = cv;
    try {
      const res = await fetch("/api/cv-page", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ n: job?.n ?? null, version: saved.version, cv: sent, vouch }) });
      const body = await res.json();
      if (res.ok) {
        const now = afterSave(sent, sent);
        send({ type: "saved", sent, now });
        setSaved({ cv: now, version: body.version, hasPdf: true });
        setFailure(null);
        setPicked({ need: null, path: null });
        if (body.stays?.still.length || body.stays?.old.length || body.stays?.unsent) setStays(body.stays);
        else say("Saved.");
        router.refresh(); // their history can say something else now
      } else {
        setFailure(body as Failure);
        if (isWide()) setPicked({ need: null, path: (body as Failure).problems?.find((problem) => problem.path)?.path ?? null });
      }
    } catch {
      setFailure({ error: "The app did not answer, so nothing was saved. Your edits are still here." });
    }
    setSaving(false);
  });
  const answer = useRef<HTMLDivElement>(null);
  useEffect(() => { if ((failure || stays) && !isWide()) answer.current?.scrollIntoView({ block: "center" }); }, [failure, stays]);
  const [saveAsked, setSaveAsked] = useState<{ vouch?: string[] } | null>(null);
  const askSave = useCallback((vouch?: string[]) => setSaveAsked({ vouch }), []);
  useEffect(() => { if (saveAsked) void save(saveAsked.vouch); }, [saveAsked]);

  const onKey = useEffectEvent((event: KeyboardEvent) => {
    if (!(event.metaKey || event.ctrlKey)) return;
    const pressed = event.key.toLowerCase();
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
  /** The lines I refused, ready in the box where they can tell me more. */
  const carry = () => {
    const lines = failure!.problems!.filter(({ path, why, open }) => path && (open || !why)).map(({ path }) => plain(getAt(cv, path!)));
    setNews([news, ...new Set(lines)].filter((line, i) => line && (!i || !news.includes(line))).join("\n"));
  };
  const pdf = job ? `/api/cv-page?n=${job.n}` : "/api/cv-page";
  const upToDate = !dirty && saved.hasPdf;
  const saveButton = (size?: "sm") => (
    <>
      {dirty && !saving && <span className="whitespace-nowrap text-sm text-careful max-sm:sr-only">Not saved yet</span>}
      <Button size={size} variant={upToDate ? "ghost" : "primary"} className={cn((upToDate || saving) && "aria-disabled:opacity-100")} aria-disabled={saving || upToDate} onClick={() => askSave()} title={mac ? "⌘S" : "Ctrl+S"}>{saving ? "Checking the facts" : upToDate ? "Saved" : "Save"}</Button>
    </>
  );
  const copy = useMemo(() => <Copy text={paperText(calm)} label="Copy as text" />, [calm]);
  const words = useMemo(() => (
    <>
      <LinePanel n={job?.n ?? null} cv={calm} at={at} checks={checks.filter(({ path }) => path === at?.path)} onUse={(path, text) => change(setAt(calm, path, text))} onBack={(path) => setPicked({ need: null, path, enter: true })} />
      {!job && <BareLines cv={calm} onPick={(path) => setPicked({ need: null, path })} />}
      {job && (
        <SidePanel n={job.n} told={job.told} cv={calm} dirty={dirty} jobId={job.jobId} company={job.company} asks={job.asks} leftOut={job.leftOut} picked={picked.need} onPick={(need, path) => setPicked({ need, path })} onChange={(next, item) => { change(next); setPicked({ need: null, path: item }); }} />
      )}
    </>
  ), [calm, at, checks, job, dirty, picked.need, change]);
  const unproven = failure?.problems?.filter(({ why, open }) => open || !why) ?? [];
  return (
    <div className="flex flex-col lg:h-[calc(100dvh-1rem)]">
      <header className="flex flex-wrap items-end justify-between page-top gap-x-6 gap-y-3 px-5 pb-4 lg:flex-nowrap">
        <div className="min-w-0">
          <Back href={job ? `/applications/${job.n}` : "/you"} label={job ? unnamed(`${job.company} application`) : "You"} />
          <h1 className="text-xl font-semibold md:text-2xl">{job ? unnamed(`Your CV for ${job.company}`) : "Your CV"}</h1>
          <p className="text-sm text-quiet">{job ? job.title : <><span className="max-md:hidden">Click any line to change it. </span>Every CV I write for a job starts from this one.</>}</p>
          {!job && file.mayChoose && (
            <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
              <span>A CV for a job takes</span>
              <Tabs label="How long a CV for a job may be" value={String(pages)} options={[["1", "One page"], ["2", "Up to two pages"]]} onChange={choosePages} />
            </div>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2 lg:shrink-0 lg:flex-nowrap">
          {copy}
          {saved.hasPdf && <a href={pdf} target="_blank" rel="noreferrer" title={dirty ? "Opens the last version you saved" : undefined} className={buttonVariants({ variant: "secondary" })}>Open the PDF</a>}
          <span className="flex items-center gap-2 max-lg:hidden">{saveButton()}</span>
        </div>
      </header>
      {job && job.untrue.length > 0 && saved.version === file.version && (
        <div className="px-5 pb-4"><Note title="This CV is not ready to send.">You told me this is not true: {job.untrue.map((line) => `“${line.replace(/\.$/, "")}”`).join(", ")}. Change it here, then save.</Note></div>
      )}
      {(failure || stays || notice) && (
        <div ref={answer} className="px-5 pb-4">
          {failure ? (
            <Note kind="problem" title={failure.error} action={failure.stale ? <Button size="sm" variant="secondary" onClick={() => router.refresh()}>Show the new version</Button> : <span className="flex flex-wrap gap-2">{failure.vouch && <Button size="sm" variant="secondary" aria-disabled={saving} onClick={() => askSave(failure.vouch)}>{saving ? "Checking the facts" : "It is true. Change Your work too"}</Button>}<Button size="sm" variant="ghost" onClick={() => { setFailure(null); setPicked({ need: null, path: null }); }}>Close</Button></span>}>
              {!failure.vouch && unproven.length > 0 && (unproven.every(({ before }) => before)
                ? <p>If it is true, change it under <Link href="/you/work#all" className="link">Your work</Link> first, then save here again. If it is not, take it out. Your edits here stay.</p>
                : <p>If it is true, <Link href="/you/work" onClick={carry} className="link">add it to Your work</Link>. I put the line there for you. If it is not, take it out. Your edits here stay.</p>)}
              {failure.problems?.map(({ path, title, why }) => (
                <p key={title + why} className="mt-1"><span className="font-semibold text-ink">{title}</span> {why} {path && <button type="button" onClick={() => showLine(path)} className="link">Show the line</button>}</p>
              ))}
              {failure.vouch && [...new Set(unproven.map(({ before }) => before))].filter(Boolean).map((before) => <p key={before} className="mt-1">Your work says: “{before}”</p>)}
              {failure.vouch && <p className="mt-1">If it is not true, take it out. Your edits here stay.</p>}
            </Note>
          ) : stays ? !dirty && (<>
            <Note kind="good" title="Saved." action={stays.still.length > 0 && <Button size="sm" variant="secondary" disabled={saving} onClick={() => alsoInHistory()}>{saving ? "Changing it" : `Change ${stays.still.length > 1 ? "them" : "it"} there too`}</Button>}>
              {stays.same && <p>Your work says the same now.</p>}
              {stays.still.map(({ was }) => <p key={was}>Your work still says “{plain(was).replace(/^[-*+•]\s+/, "")}”</p>)}
              {stays.unsent > 0 && !stays.old.some(({ n }) => n) && <p>The <Link href="/applications" className="link">{stays.unsent === 1 ? "CV" : `${stays.unsent} CVs`} you have not sent yet</Link> {stays.unsent === 1 ? "stays as it is" : "stay as they are"}.</p>}
            </Note>
            {stays.old.length > 0 && <StillOld key={JSON.stringify(stays.old)} old={stays.old} className="mt-3" />}
          </>) : notice === "kept" ? dirty && (
            <Note title="I kept the edits you had not saved." action={<Button size="sm" variant="secondary" onClick={() => { change(saved.cv); setNotice(null); }}>Discard them</Button>}>Save when you are ready.</Note>
          ) : notice === "outdated" ? (
            <Note title={dirty ? "I kept other edits you had not saved." : "This CV changed after your last unsaved edits."} action={<span className="flex flex-wrap gap-2"><Button size="sm" variant="secondary" onClick={() => { change(job ? older[0] : withEdits(saved.cv, older[0], [file.history, saved.cv, { ...older[0], experience: [] }], { unsaved: true })); setOlder([...older.slice(1), ...(dirty ? [cv] : [])]); }}>Bring my edits back</Button><Button size="sm" variant="ghost" onClick={() => setOlder([])}>Discard them</Button></span>}>{dirty ? "If you bring them back, I also keep the ones on the page now." : "This is the newer version."}</Note>
          ) : (
            <Note kind="good" title="The new version is on the page." action={<Button size="sm" variant="secondary" onClick={() => { undo(); setNotice(null); setFresh(null); }}>Undo</Button>}>{fresh?.size ? `${fresh.size === 1 ? "1 line" : `${fresh.size} lines`} changed. ` : ""}Its PDF is saved.</Note>
          )}
        </div>
      )}
      <div className="min-h-0 flex-1 border-t border-line lg:grid lg:grid-cols-aside">
        <Paper cv={cv} main={!job} pages={pages} by={state.by} css={file.css} larger={file.larger} smaller={file.smaller} pick={picked} checks={checkPaths} onLine={onLine} fresh={fresh} history={file.history} onChange={change} onUndo={undo} onRedo={redo} canUndo={canUndo} canRedo={canRedo} onSave={askSave} save={saveButton("sm")} onLook={() => { setSide("look"); requestAnimationFrame(() => document.getElementById("cv-side")?.scrollIntoView()); }} />
        <aside id="cv-side" aria-label="About this CV" className="min-h-0 scroll-mt-24 border-line pb-10 max-lg:border-t lg:overflow-y-auto lg:border-l">
          <div className="px-5 pt-4"><Tabs label="Beside the page" value={side} options={[["words", "Words"], ["look", "Look"]]} onChange={setSide} /></div>
          {side === "look" && <LookPanel cv={cv} main={!job} onChange={change} onAdd={() => { const own = addTo(cv, "own"); change(own.cv); setPicked({ need: null, path: own.item, enter: true }); }} />}
          {/* What they began to write here stays while they look at the other side. */}
          <div hidden={side !== "words"}>
          {words}
          </div>
        </aside>
      </div>
    </div>
  );
}
