"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, Input, Textarea } from "@/components/ui/field";
import { Note } from "@/components/ui/note";
import { cn } from "@/lib/cn";
import { CV_UPLOAD_ACCEPT, cvUploadError } from "@/lib/cv/upload.mjs";
import { useDraft } from "@/lib/use-draft";
import type { Act } from "./first-meeting";
import { Steps } from "./steps";
import { Title } from "./title";
import type { Meeting } from "./types";

/** What comes back, and who sends it. */
export const PROMISE = "I come back with one real job, and a CV and letter written for it. Nothing goes to an employer until you send it.";

type Told = { name: string; words: string };

export function GiveCv({ found, own, busy, error, told, onTold, onGive, onExisting, onCancel }: { found: boolean; /** They started without a CV. */ own: boolean; busy: boolean; error: string | null; told: Told; onTold: (told: Told) => void; onGive: (cv: File | string, own?: boolean) => void; onExisting: () => void; onCancel?: () => void }) {
  const [over, setOver] = useState(false);
  const [way, setWay] = useState<"file" | "paste" | "tell">(own ? "tell" : "file");
  const [text, setText] = useDraft("first-cv");
  const [wrong, setWrong] = useState<string | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const give = (file?: File) => {
    if (!file || busy) return;
    const problem = cvUploadError(file);
    setWrong(problem);
    if (!problem) onGive(file);
  };
  const to = (next: typeof way) => { setWrong(null); setWay(next); };
  const tell = <Button size="sm" variant="secondary" onClick={() => to("tell")}>Tell me instead</Button>;
  const problem = (wrong ?? error) && <Note kind="problem" title={(wrong ?? error)!} className="mt-4" action={found || way === "tell" ? undefined : tell}>{!found && way === "file" && "A few lines about your work in your own words are enough too."}</Note>;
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
      <p className="mt-3 max-w-sentence text-pretty text-lg text-quiet">{way === "tell" ? "No CV is fine. Tell me what you have done, and I will write a first one from it. Then answer a few questions, and" : "Give me your CV and answer a few questions."} {PROMISE} It takes a few minutes of your time, and about ten of mine.</p>
      {way === "tell" ? (
        <form className="mt-10 space-y-4" onSubmit={(event) => { event.preventDefault(); setWrong(null); onGive(`${told.name.trim()}\n\n${told.words.trim()}`, true); }}>
          <Field label="Your name" className="max-w-field"><Input autoFocus autoComplete="name" required value={told.name} disabled={busy} onChange={(event) => onTold({ ...told, name: event.target.value })} /></Field>
          <Field label="What have you done so far?" hint="What you studied or where you worked, one thing you made or did there, and what you used. A few lines are enough.">
            <Textarea required placeholder="I finished a degree in physics in June. For our lab I made a booking app in Python, and the whole department uses it now." value={told.words} disabled={busy} onChange={(event) => onTold({ ...told, words: event.target.value })} className="min-h-40" />
          </Field>
          <div className="flex flex-wrap gap-2 pt-2"><Button type="submit" disabled={busy || !told.name.trim() || !told.words.trim()}>{busy ? "Opening it" : "Start with this"}</Button><Button variant="ghost" disabled={busy} onClick={() => to("file")}>I have a CV</Button></div>
        </form>
      ) : way === "paste" ? (
        <form className="mt-10" onSubmit={(event) => { event.preventDefault(); setWrong(null); onGive(text); }}>
          <Textarea autoFocus aria-label="The text of your CV" placeholder="Paste all of it. How it looks does not matter." value={text} disabled={busy} onChange={(event) => setText(event.target.value)} className="min-h-64" />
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
          {way === "file" && <button type="button" className="link min-h-11" onClick={() => to("paste")}>Paste the text instead</button>}
          {way === "file" && <button type="button" className="link min-h-11" onClick={() => to("tell")}>I do not have a CV</button>}
          {onCancel && <button type="button" className="link min-h-11" onClick={onCancel}>Keep the one you gave me</button>}
        </span>
      </div>
    </>
  );
}

/** What I am doing with their CV right now, each part ticked as it is really done. */
export function Reading({ view, act, busy, onAnother }: { view: Meeting; act: Act; busy: boolean; onAnother: () => void }) {
  const { told } = view;
  const what = told ? "what you told me" : "your CV";
  // A slow connection still gets there, so it says that and does not stop.
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (view.problem) return;
    const timer = setTimeout(() => setSlow(true), 40_000);
    return () => { clearTimeout(timer); setSlow(false); };
  }, [view.problem]);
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
          <Note kind={view.problem.limit ? "plain" : "problem"} title={view.problem.message} className="mt-4" action={view.problem.limit && <Button size="sm" variant="secondary" disabled={busy} onClick={() => void act({ do: "retry" })}>Try now</Button>}>{view.problem.limit && "What you gave me is saved. You can close this page and come back later."}</Note>
          {!view.problem.limit && <div className="mt-4 flex flex-wrap gap-2">
            {view.problem.more ? <Button onClick={onAnother}>Tell me more</Button> : <>{!view.problem.final && <Button disabled={busy} onClick={() => void act({ do: "retry" })}>Try again</Button>}<Button variant="ghost" onClick={onAnother}>{told ? "Change what I told you" : "Use another file"}</Button></>}
          </div>}
        </>
      ) : <p role="status" className="mt-3 text-pretty text-quiet">{slow ? "This is taking longer than usual. Your connection or Claude is slow, and I am still working." : "This takes about twenty seconds."}</p>}
      <Steps steps={steps} stopped={view.problem !== null} />
    </>
  );
}
