"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, Input, Textarea } from "@/components/ui/field";
import { Note } from "@/components/ui/note";
import { Takes } from "@/components/ui/takes";
import { cn } from "@/lib/cn";
import { CV_UPLOAD_ACCEPT, cvUploadError } from "@/lib/cv/upload.mjs";
import { useDraft } from "@/lib/use-draft";
import type { Act } from "./first-meeting";
import type { Way } from "./looking";
import { Steps } from "./steps";
import { Title } from "./title";
import type { Meeting } from "./types";

/** What comes back, and who sends it. */
export const PROMISE = "I come back with one real job, and a CV and letter written for it. Nothing goes to an employer until you send it.";

type Told = { name: string; words: string };

export function GiveCv({ found, way, own, busy, error, told, onTold, onWay, onDraft, onGive, onExisting, onCancel }: { found: boolean; way: Way; /** They have written some of it here. */ own: boolean; busy: boolean; error: string | null; told: Told; onTold: (told: Told) => void; onWay: (way: Way, back: boolean) => void; /** To what they began here before, which is no step of theirs. */ onDraft: (step: string | ((now: string) => string)) => void; onGive: (cv: File | string, own?: boolean) => void; onExisting: () => void; onCancel?: () => void }) {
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
  const to = (next: Way) => onWay(next, next === "file");
  const said = wrong ?? (past ? null : error);
  /** Where the button beside a problem leads. A picture has no text that they could paste. */
  const out = way === "file" && !/ is a picture\b/.test(said ?? "") ? "paste" : "tell";
  const instead = way !== "tell" && <Button size="sm" variant="secondary" onClick={() => to(out)}>{out === "paste" ? "Paste the text instead" : "Tell me instead"}</Button>;
  const problem = said && <Note kind="problem" title={said} className="mt-4" action={found ? undefined : instead} />;
  if (found) {
    return (
      <>
        <Title>I found your CV</Title>
        <p className="mt-3 max-w-sentence text-pretty text-lg text-quiet">It is here from before. I will read it and ask you a few questions. Then {PROMISE}</p>
        <Button className="mt-6" disabled={busy} onClick={onExisting}>{busy ? "Opening it" : "Start with this CV"}</Button>
        {problem}
      </>
    );
  }
  return (
    <>
      <Title>Time to find your next job</Title>
      <p id="what-happens" className="mt-3 max-w-sentence text-pretty text-lg text-quiet">{way === "tell" ? "No CV is fine. Tell me what you have done, and I will write a first one from it. Then answer a few questions, and" : "Give me your CV and answer a few questions."} {PROMISE} It takes a few minutes of your time, and about ten of mine.</p>
      {way === "tell" ? (
        <form className="mt-10 space-y-4" onSubmit={(event) => { event.preventDefault(); hand(`${told.name.trim()}\n\n${told.words.trim()}`, true); }}>
          <Field label="Your name" className="max-w-field"><Input autoFocus autoComplete="name" aria-describedby="what-happens" required value={told.name} disabled={busy} onChange={(event) => onTold({ ...told, name: event.target.value })} /></Field>
          <Field label="What have you done so far?" hint="What you studied or where you worked, one thing you made or did there, and what you used. A few lines are enough.">
            <Textarea required placeholder="I finished a degree in physics in June. For our lab I made a booking app in Python, and the whole department uses it now." value={told.words} disabled={busy} onChange={(event) => onTold({ ...told, words: event.target.value })} className="min-h-40" />
          </Field>
          <div className="flex flex-wrap gap-2 pt-2"><Button type="submit" disabled={busy || !told.name.trim() || !told.words.trim()}>{busy ? "Opening it" : "Start with this"}</Button><Button variant="ghost" disabled={busy} onClick={() => to("file")}>I have a CV</Button></div>
        </form>
      ) : way === "paste" ? (
        <form className="mt-10" onSubmit={(event) => { event.preventDefault(); hand(text); }}>
          <Textarea mic={false} autoFocus aria-label="The text of your CV" placeholder="Paste all of it. How it looks does not matter." value={text} disabled={busy} onChange={(event) => setText(event.target.value)} className="min-h-64" />
          <div className="mt-6 flex flex-wrap gap-2"><Button type="submit" disabled={busy || !text.trim()}>{busy ? "Opening it" : "Read my CV"}</Button><Button variant="ghost" disabled={busy} onClick={() => to("file")}>Choose a file</Button></div>
        </form>
      ) : (
        <div
          onDragOver={(event) => { event.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
          onDrop={(event) => { event.preventDefault(); setOver(false); give(event.dataTransfer.files[0]); }}
          onClick={() => { if (!busy) picker.current?.click(); }}
          className={cn("press mt-10 grid min-h-64 cursor-pointer place-content-center justify-items-center gap-1 rounded-3xl border border-dashed px-5 py-10 text-center", over ? "border-accent bg-wash" : "border-edge/60 hover:border-edge hover:bg-soft")}
        >
          <p className="text-lg font-semibold">{busy ? "Opening it" : <><span className="pointer-coarse:hidden">Drop your CV here</span><span className="hidden pointer-coarse:inline">Your CV</span></>}</p>
          <p className="text-sm text-quiet">A PDF or a Word file</p>
          <input ref={picker} type="file" accept={CV_UPLOAD_ACCEPT} hidden onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; give(file); }} onClick={(event) => event.stopPropagation()} />
          <Button className="mt-4" disabled={busy} onClick={(event) => { event.stopPropagation(); picker.current?.click(); }}>Choose a file</Button>
        </div>
      )}
      {problem}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-x-6 gap-y-2 text-sm">
        <p className="text-quiet">It is saved on this computer. I send the text to Claude to read it, and to nobody else.</p>
        <span className="flex flex-wrap gap-x-6">
          {way === "file" && !(said && out === "paste") && <button type="button" className="link min-h-11" onClick={() => to("paste")}>Paste the text instead</button>}
          {way === "file" && <button type="button" className="link min-h-11" onClick={() => to("tell")}>I do not have a CV</button>}
          {onCancel && <button type="button" className="link min-h-11" onClick={onCancel}>Keep the one you gave me</button>}
        </span>
      </div>
    </>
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
          <Note kind={view.problem.limit ? "plain" : "problem"} title={view.problem.message} className="mt-4" action={view.problem.limit && <Button size="sm" variant="secondary" disabled={busy} onClick={() => act({ do: "retry" })}>Try now</Button>}>{view.problem.limit && `${/used up/.test(view.problem.message) ? "You pay nothing more. " : ""}What you gave me is saved. You can close this page and come back later.`}</Note>
          {!view.problem.limit && <div className="mt-4 flex flex-wrap gap-2">
            {view.problem.more ? <Button onClick={() => onAnother("tell")}>Tell me more</Button> : !view.problem.final && <Button disabled={busy} onClick={() => act({ do: "retry" })}>Try again</Button>}
            {!(told && view.problem.more) && <Button variant={view.problem.final ? "primary" : "ghost"} onClick={() => onAnother("file")}>{told ? "Change what I told you" : "Use another file"}</Button>}
          </div>}
        </>
      ) : error ? <Note kind="problem" title={error} className="mt-4" /> : <p role="status" className="mt-3 text-pretty text-quiet"><Takes seconds={20} /></p>}
      <Steps steps={steps} stopped={view.problem !== null} />
    </>
  );
}
