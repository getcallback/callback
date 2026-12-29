"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, Input, Textarea } from "@/components/ui/field";
import { Note } from "@/components/ui/note";
import { Takes } from "@/components/ui/takes";
import { cn } from "@/lib/cn";
import { CV_UPLOAD_ACCEPT, cvUploadError } from "@/lib/cv/upload.mjs";
import { useCommand } from "@/lib/use-command";
import { useDraft } from "@/lib/use-draft";
import type { Act } from "./first-meeting";
import type { Way } from "./looking";
import { Foot, InView, Room } from "./room";
import { Desk, Text } from "./sheet";
import { Steps } from "./steps";
import { Title } from "./title";
import type { Meeting } from "./types";

/** What comes back, and who sends it. */
export const PROMISE = "I come back with one real job, and the CV and letter for it. Nothing reaches an employer until you send it.";
const PRIVATE = "It is saved on this computer. Only Claude gets the text, to read it.";

type Told = { name: string; words: string };

/** `back`: the copy of their things that I found, above it all. Bringing that back is then the one green button. */
export function GiveCv({ found, way, own, busy, error, told, back, onTold, onWay, onDraft, onGive, onExisting, onCancel }: { found: boolean; way: Way; /** They have written some of it here. */ own: boolean; busy: boolean; error: string | null; told: Told; back?: React.ReactNode; onTold: (told: Told) => void; onWay: (way: Way, back: boolean) => void; /** To what they began here before, which is no step of theirs. */ onDraft: (step: string | ((now: string) => string)) => void; onGive: (cv: File | string, own?: boolean) => void; onExisting: () => void; onCancel?: () => void }) {
  const [over, setOver] = useState(false);
  const [text, setText] = useDraft("first-cv");
  // Whoever comes back to words they had not sent finds them open.
  const pasted = text.trim() !== "" && !onCancel;
  useEffect(() => { if (own) onDraft("tell"); }, [own, onDraft]);
  useEffect(() => { if (pasted) onDraft((now) => (now === "file" ? "paste" : now)); }, [pasted, onDraft]);
  const [wrong, setWrong] = useState<string | null>(null);
  /** They went another way since, so what went wrong before is over. */
  const [past, setPast] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const hand = (cv: File | string, own = false) => { setPast(false); setWrong(null); onGive(cv, own); };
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
  const said = wrong ?? (past ? null : error);
  /** Where the button beside a problem leads. A picture has no text that they could paste. */
  const out = way === "file" && !/ is a picture\b/.test(said ?? "") ? "paste" : "tell";
  const instead = way !== "tell" && <Button size="sm" variant="secondary" onClick={() => to(out)}>{out === "paste" ? "Paste the text instead" : "Tell me instead"}</Button>;
  const problem = said && <InView key={said} className="mt-4"><Note kind="problem" title={said} action={found ? undefined : instead} /></InView>;
  const keep = onCancel && <Button variant="ghost" disabled={busy} onClick={onCancel}>Keep the one you gave me</Button>;
  if (found) {
    return (
      <Room first={back}>
        <Title className="text-3xl">I found your CV</Title>
        <p className="mt-3 text-pretty text-lg text-quiet">I read it and ask you a few questions. Then {PROMISE}</p>
        <div><Button className="mt-6" disabled={busy} onClick={onExisting}>{busy ? "Opening it" : "Start with this CV"}</Button></div>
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
          <p id="what-happens" className="mt-3 text-pretty text-lg text-quiet">I write your first CV from it. Then I ask you a few questions, and {PROMISE}</p>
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
        <p className="mt-3 text-pretty text-lg text-quiet">Then I ask you a few questions. {PROMISE}</p>
        <Textarea mic={false} autoFocus aria-label="The text of your CV" placeholder="Paste all of it" value={text} readOnly={busy} onChange={(event) => setText(event.target.value)} className="mt-6 min-h-40 flex-1" />
        {problem}
        <p className="mt-3 text-sm text-quiet @beside/page:hidden">{PRIVATE}</p>
        <Foot><Button type="submit" disabled={busy || !text.trim()}>{busy ? "Opening it" : "Read my CV"}</Button><Button variant="ghost" disabled={busy} onClick={() => to("file")}>Choose a file</Button>{keep}</Foot>
      </form>
    </Room>
  );
  return (
    <Room first={back} lies paper={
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
      <Title className="text-3xl">Give me your CV</Title>
      <p id="what-happens" className="mt-3 text-pretty text-lg text-quiet">Then I ask you a few questions. {PROMISE}</p>
      <p className="mt-6 text-pretty text-quiet">You need a few minutes, and I need about ten.</p>
      <p className="mt-2 text-pretty text-quiet">{PRIVATE}</p>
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
