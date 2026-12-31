"use client";

import Link from "next/link";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { useAccount } from "@/components/shell/use-account";
import { Button } from "@/components/ui/button";
import { Field, Input, Textarea } from "@/components/ui/field";
import { Note } from "@/components/ui/note";
import { Press } from "@/components/ui/press";
import { Takes } from "@/components/ui/takes";
import { cn } from "@/lib/cn";
import { CV_UPLOAD_ACCEPT, cvUploadError } from "@/lib/cv/upload.mjs";
import { onDay } from "@/lib/interviews/words.mjs";
import { useCommand } from "@/lib/use-command";
import { useDraft } from "@/lib/use-draft";
import type { Act } from "./first-meeting";
import type { DoorKind, Way } from "./looking";
import { type Extra, More } from "./more";
import { Foot, InView, Room } from "./room";
import { Desk, Text } from "./sheet";
import { Steps } from "./steps";
import { Title } from "./title";
import type { Door, Meeting } from "./types";

/** What comes back, and who sends it. */
export const PROMISE = "I come back with one real job, and the CV and letter for it. Nothing reaches an employer until you send it.";
/** What happens once I have their CV. */
const comesNext = (door: Door | null) => (!door ? `Then I ask you a few questions. ${PROMISE}` : door.kind === "interview" ? `Then we prepare for your interview with ${door.company}. Everything else can wait.` : "Then I ask you a few questions, and write the CV and letter for the job you came with. Nothing reaches an employer until you send it.");
const PRIVATE = "It is saved on this computer. Only Claude gets the text, to read it.";

type Told = { name: string; words: string };

/** An interview that is coming, or a job they want, goes before the search. */
function Doors({ door, onDoor }: { door: Door | null; onDoor: (kind: DoorKind) => void }) {
  if (door) return <p className="mt-6 flex flex-wrap items-center gap-x-2">{door.kind === "interview" ? `Your interview with ${door.company} is ${onDay(door.on!)}.` : "I have the job you want."} <Press type="button" className="link finger:min-h-11" onClick={() => onDoor(door.kind)}>Change it</Press></p>;
  return (
    <div className="mt-8">
      <p className="text-sm text-quiet">If you already have one of these, I start with it.</p>
      <div className="mt-3 flex flex-wrap gap-2"><Button variant="secondary" onClick={() => onDoor("interview")}>I have an interview</Button><Button variant="secondary" onClick={() => onDoor("job")}>I have a job I want</Button></div>
    </div>
  );
}

/** `back`: the copy of their things that I found, above it all. Bringing that back is then the one green button. */
export function GiveCv({ through, found, more, extra, act, onExtra, door, onDoor, way, own, busy, error, told, back, onTold, onWay, onDraft, onGive, onExisting, onCancel }: { /** Which account their CV goes through. */ through: React.ReactNode; found: boolean; /** Their LinkedIn page, when they gave it. Undefined for a second CV. */ more?: string | null; extra: Extra; act: Act; onExtra: (extra: Extra) => void; door: Door | null; /** Not for a second CV: the meeting is under way. */ onDoor?: (kind: DoorKind) => void; way: Way; /** They have written some of it here. */ own: boolean; busy: boolean; error: string | null; told: Told; back?: React.ReactNode; onTold: (told: Told) => void; onWay: (way: Way, back: boolean) => void; /** To what they began here before, which is no step of theirs. */ onDraft: (step: string | ((now: string) => string)) => void; onGive: (cv: File | string, own?: boolean) => void; onExisting: () => void; onCancel?: () => void }) {
  const [over, setOver] = useState(false);
  const [text, setText] = useDraft("first-cv");
  // Whoever comes back to words they had not sent finds them open.
  const pasted = text.trim() !== "" && !onCancel;
  useEffect(() => { if (own) onDraft("tell"); }, [own, onDraft]);
  useEffect(() => { if (pasted) onDraft((now) => (now === "file" ? "paste" : now)); }, [pasted, onDraft]);
  const [wrong, setWrong] = useState<string | null>(null);
  /** They went another way since, so what went wrong before is over. */
  const [past, setPast] = useState(false);
  /** What went wrong last was with what they gave me beside the CV. */
  const [beside, setBeside] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const hand = (cv: File | string, own = false) => { setPast(false); setBeside(false); setWrong(null); onGive(cv, own); };
  const give = (file?: File) => {
    if (!file || busy) return;
    const problem = cvUploadError(file);
    setWrong(problem);
    if (!problem) hand(file);
  };
  const [was, setWas] = useState(way);
  if (was !== way) { setWas(way); setWrong(null); setPast(true); }
  const drops = way === "file" && !found;
  const land = useEffectEvent((file?: File) => give(file));
  // A file that lands beside the sheet is meant for it too. The browser would open it and leave this page.
  useEffect(() => {
    if (!drops) return;
    const on = (event: DragEvent) => { event.preventDefault(); setOver(true); };
    const off = (event: DragEvent) => { if (!event.relatedTarget) setOver(false); };
    const drop = (event: DragEvent) => { event.preventDefault(); setOver(false); land(event.dataTransfer?.files[0]); };
    window.addEventListener("dragover", on);
    window.addEventListener("dragleave", off);
    window.addEventListener("drop", drop);
    return () => { window.removeEventListener("dragover", on); window.removeEventListener("dragleave", off); window.removeEventListener("drop", drop); };
  }, [drops]);
  const choose = () => picker.current?.click();
  const keys = useCommand(drops && !busy && !back && { id: "open", title: "Choose a file", main: true, run: choose });
  const to = (next: Way) => onWay(next, next === "file");
  const about = beside || (way === "file" && /GitHub address/.test(error ?? ""));
  const said = wrong ?? (past || about ? null : error);
  /** Where the button beside a problem leads. A picture has no text that they could paste. */
  const out = way === "file" && !/ is a picture\b/.test(said ?? "") ? "paste" : "tell";
  const instead = way !== "tell" && <Button size="sm" variant="secondary" onClick={() => to(out)}>{out === "paste" ? "Paste the text instead" : "Tell me instead"}</Button>;
  const problem = said && <InView key={said} className="mt-4"><Note kind="problem" title={said} action={found ? undefined : instead} /></InView>;
  const fable = useAccount()?.fable;
  const also = more !== undefined && (
    <>
      <More file={more} extra={extra} busy={busy} error={about ? error : null} act={(body) => { setBeside(true); setWrong(null); return act(body); }} onExtra={onExtra} />
      {/* Last, because I hear of their plan a moment after the page is there. */}
      {fable && !fable.on && <p className="mt-6 text-pretty text-sm text-quiet">Your Claude plan has a stronger model, Fable. It uses more of your weekly limit, so it is off. <Link href="/settings#claude" className="link">Turn it on in Settings</Link></p>}
    </>
  );
  const keep = onCancel && <Button variant="ghost" disabled={busy} onClick={onCancel}>Keep the one you gave me</Button>;
  if (found) {
    return (
      <Room first={back}>
        <Title className="text-3xl">I found your CV</Title>
        <p className="mt-3 text-pretty text-lg text-quiet">{door ? `I read it. ${comesNext(door)}` : `I read it and ask you a few questions. Then ${PROMISE}`}</p>
        {through}
        <div><Button className="mt-6" disabled={busy} onClick={onExisting}>{busy ? "Opening it" : "Start with this CV"}</Button></div>
        {onDoor && <Doors door={door} onDoor={onDoor} />}
        {also}
        {problem}
      </Room>
    );
  }
  if (way === "tell") {
    const ready = told.name.trim() && told.words.trim();
    return (
      <Room first={back} paper={<Desk under={PRIVATE}><Text>{`## ${told.name.trim() || "Your name"}\n\n${told.words.trim()}`}</Text></Desk>}>
        <form className="flex flex-1 flex-col" onSubmit={(event) => { event.preventDefault(); if (ready) hand(`${told.name.trim()}\n\n${told.words.trim()}`, true); }}>
          <Title className="text-3xl">Tell me what you have done</Title>
          <p id="what-happens" className="mt-3 text-pretty text-lg text-quiet">I write your first CV from it. {door ? comesNext(door) : `Then I ask you a few questions, and ${PROMISE}`}</p>
          <div className="mt-6 space-y-4">
            <Field label="Your name" className="max-w-field"><Input autoFocus autoComplete="name" aria-describedby="what-happens" required value={told.name} readOnly={busy} onChange={(event) => onTold({ ...told, name: event.target.value })} /></Field>
            <Field label="What have you done so far?" hint="Where you studied or worked, one thing you did there, and what you used. A few lines are enough.">
              <Textarea required placeholder="I finished a degree in physics in June. For our lab I made a booking app in Python, and the whole department uses it now." value={told.words} readOnly={busy} onChange={(event) => onTold({ ...told, words: event.target.value })} className="field-sizing-content max-h-64 min-h-40 pr-12" />
            </Field>
          </div>
          {problem}
          <p className="mt-3 text-sm text-quiet @beside/page:hidden">{PRIVATE}</p>
          <Foot><Button type="submit" disabled={busy || !ready}>{busy ? "Opening it" : "Write my first CV"}</Button>{keep ?? <Button variant="ghost" disabled={busy} onClick={() => to("file")}>I have a CV</Button>}</Foot>
        </form>
      </Room>
    );
  }
  if (way === "paste") return (
    <Room first={back} paper={<Desk under={PRIVATE}><Text plain>{text}</Text></Desk>}>
      <form className="flex flex-1 flex-col" onSubmit={(event) => { event.preventDefault(); if (text.trim()) hand(text); }}>
        <Title className="text-3xl">Paste the text of your CV</Title>
        <p className="mt-3 text-pretty text-lg text-quiet">{comesNext(door)}</p>
        <Textarea mic={false} autoFocus aria-label="The text of your CV" placeholder="Paste all of it" value={text} readOnly={busy} onChange={(event) => setText(event.target.value)} className="mt-6 min-h-40 flex-1" />
        {problem}
        <p className="mt-3 text-sm text-quiet @beside/page:hidden">{PRIVATE}</p>
        <Foot><Button type="submit" disabled={busy || !text.trim()}>{busy ? "Opening it" : "Read my CV"}</Button><Button variant="ghost" disabled={busy} onClick={() => to("file")}>Choose a file</Button>{keep}</Foot>
      </form>
    </Room>
  );
  return (
    <Room first={back} lies after={<>{onDoor && <Doors door={door} onDoor={onDoor} />}{also}</>} paper={
      <>
        {/* The same sheet that their CV lies on a moment later. */}
        <div className="@beside/page:rounded-3xl @beside/page:bg-canvas @beside/page:p-6">
          <div onClick={() => { if (!busy) choose(); }} className={cn("press grid min-h-64 cursor-pointer place-content-center justify-items-center gap-1 rounded-3xl border border-dashed px-5 py-10 text-center @beside/page:aspect-[210/297] @beside/page:w-full @beside/page:rounded-paper @beside/page:border-0 @beside/page:shadow-paper", over ? "border-accent bg-wash" : "border-edge/60 bg-page hover:border-edge hover:bg-soft")}>
            <p className="text-lg font-semibold">{busy ? "Opening it" : <><span className="pointer-coarse:hidden">Drop your CV here</span><span className="hidden pointer-coarse:inline">Your CV</span></>}</p>
            <p className="text-sm text-quiet">A PDF or a Word file</p>
            <input ref={picker} type="file" accept={CV_UPLOAD_ACCEPT} hidden onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; give(file); }} onClick={(event) => event.stopPropagation()} />
            <Button variant={back ? "secondary" : "primary"} className="mt-4" disabled={busy} aria-keyshortcuts={keys} onClick={(event) => { event.stopPropagation(); choose(); }}>Choose a file</Button>
          </div>
        </div>
        {problem}
        <div className="mt-3 flex flex-wrap justify-center gap-x-2 text-sm">
          {!(said && out === "paste") && <Button size="sm" variant="ghost" className="text-link" onClick={() => to("paste")}>Paste the text instead</Button>}
          <Button size="sm" variant="ghost" className="text-link" onClick={() => to("tell")}>I do not have a CV</Button>
          {keep}
        </div>
      </>
    }>
      <Title className="text-3xl">{door ? "Now give me your CV" : "Give me your CV"}</Title>
      <p id="what-happens" className="mt-3 text-pretty text-lg text-quiet">{comesNext(door)}</p>
      <p className="mt-6 text-pretty text-quiet">{door?.kind === "interview" ? "I need a minute or two for it." : "You need a few minutes, and I need about ten."}</p>
      <p className="mt-2 text-pretty text-quiet">{PRIVATE}</p>
      {through}
    </Room>
  );
}

/** What I am doing with their CV right now, each part ticked as it is really done. */
export function Reading({ view, act, busy, error, onAnother }: { view: Meeting; act: Act; busy: boolean; error: string | null; onAnother: (way: "file" | "tell") => void }) {
  const { told } = view;
  const what = told ? "what you told me" : "your CV";
  const steps = [
    { words: `${told ? "Read" : "Opened"} ${view.file ?? "what you pasted"}: ${view.count.toLocaleString("en-IN")} words`, done: true },
    { words: told ? (view.copied ? "Made a first CV from it, and checked every number against yours" : "Making a first CV from it") : view.copied ? "Put it into my format, and checked every number against yours" : "Putting your CV into my format", done: view.copied },
    { words: view.introduced ? "Worked out how I would introduce you" : "Working out how I would introduce you", done: view.introduced },
    ...(view.more ? [{ words: `${view.more.read ? "Read" : "Reading"} what else you gave me`, done: view.more.read }] : []),
    ...(view.door?.kind === "interview" ? [{ words: `${view.door.n ? "Set up" : "Setting up"} your preparation for ${view.door.company}`, done: view.door.n !== null }] : []),
  ];
  return (
    <>
      <Title>{view.problem?.limit ? "I am waiting for Claude" : view.problem ? `I could not finish reading ${what}` : `I am reading ${what}`}</Title>
      {view.problem ? (
        <>
          <Note kind={view.problem.limit ? "plain" : "problem"} title={view.problem.message} className="mt-4" action={view.problem.limit && <Button size="sm" variant="secondary" disabled={busy} onClick={() => act({ do: "retry" })}>Try now</Button>}>{view.problem.limit && `${/used up/.test(view.problem.message) ? "You pay nothing more. " : ""}What you gave me is saved, so you can close this page.`}</Note>
          {!view.problem.limit && <div className="mt-4 flex flex-wrap gap-2">
            {view.problem.more ? <Button onClick={() => onAnother("tell")}>Tell me more</Button> : !view.problem.final && <Button disabled={busy} onClick={() => act({ do: "retry" })}>Try again</Button>}
            {!(told && view.problem.more) && <Button variant={view.problem.final ? "primary" : "ghost"} onClick={() => onAnother("file")}>{told ? "Change what I told you" : "Use another file"}</Button>}
          </div>}
        </>
      ) : error ? <Note kind="problem" title={error} className="mt-4" /> : <p data-said className="mt-3 text-pretty text-quiet"><Takes seconds={20} /></p>}
      <Steps steps={steps} stopped={view.problem !== null} />
    </>
  );
}
