"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/field";
import { Changed } from "@/components/ui/changed";
import { Note } from "@/components/ui/note";
import { Prose } from "@/components/ui/prose";
import { cn } from "@/lib/cn";
import { useDraft } from "@/lib/use-draft";
import { useRewrite } from "@/lib/use-rewrite";
import type { Act } from "./first-meeting";
import { Say } from "./say";
import { Title } from "./title";
import type { Meeting } from "./types";

/** cv.md has "CV --" and one contact line under another; on screen those are a name, under the title of the page, and separate lines. */
const asRead = (cv: string) => cv.replace(/^# (CV -- )?/m, "## ").replaceAll(" -- ", ", ").replace(/(\S)\n(?=\S)/g, "$1  \n");

/** Who I think they are, said as I would say it to an employer, for them to put right. */
export function Introduction({ view, act, busy, error, onRight, onAnother }: { view: Meeting; act: Act; busy: boolean; error: string | null; onRight: () => void; onAnother: () => void }) {
  const [words, setWords] = useDraft("first-fix");
  const [clash, setClash] = useState(false);
  const wrong = clash ? view.problem?.message : error ?? view.problem?.message;
  const intro = view.intro!;
  /** They answered, and I could not put it in yet, so nothing is asked again. */
  const kept = view.behind !== null && !view.reading;
  const asks = intro.unsure.length > 0 && !kept;
  const { limit } = (!error && !clash && view.problem) || { limit: false };
  const fix = async () => { if (words.trim() && !busy && await act({ do: "fix", words })) setWords(""); };
  return (
    <>
      <Title>This is how I would introduce you</Title>
      <div aria-live="polite" aria-busy={view.reading} className={cn("transition-opacity", view.reading && "opacity-40")}>
        <p className="mt-3 text-pretty text-lg leading-relaxed">{intro.text}</p>
        <dl className="mt-6 space-y-4">
          <div><dt className="text-sm font-semibold">Your strongest proof</dt><dd className="text-pretty">{intro.proof}</dd></div>
          {asks && <div><dt className="text-sm font-semibold">What I would ask you</dt>{intro.unsure.map((doubt) => <dd key={doubt} className="text-pretty [&+dd]:mt-2">{doubt}</dd>)}</div>}
        </dl>
      </div>
      {view.reading ? <p data-said className="mt-6 text-sm text-quiet">I am putting that in, here and in your CV. It takes up to a minute.</p> : (
        <div className="mt-4">
          {/* One button: with nothing written all of it is right, and with words there is something to put right. */}
          <Say label={asks ? "Your answer, or what I should change" : "What I should change"} placeholder={asks ? "Your answer, or what I should change" : "If something is wrong, say it here"} value={words} onChange={setWords} onSend={() => void fix()}>
            {(finish) => words.trim() ? <Button disabled={busy} onClick={() => { finish(); return fix(); }}>Save this</Button> : <Button variant={asks ? "secondary" : "primary"} disabled={busy} onClick={() => { finish(); return onRight(); }}>{asks ? "Go on without an answer" : kept ? "Go on" : "That is right"}</Button>}
          </Say>
        </div>
      )}
      {wrong && <Note kind={limit ? "plain" : "problem"} title={wrong} className="mt-4" action={view.problem && !view.problem.final && !error ? <Button size="sm" variant="secondary" onClick={() => act({ do: "retry" })}>{limit ? "Try now" : "Try again"}</Button> : undefined}>{kept && !error && !clash && "What you wrote is saved, and you can go on meanwhile."}</Note>}
      <CvAsRead view={view} act={act} busy={busy} clash={clash} onClash={setClash} onAnother={onAnother} />
    </>
  );
}

export function CvAsRead({ view, act, busy, clash, onClash, onAnother }: { view: Meeting; act: Act; busy: boolean; /** The CV was changed in another window, and this one has edits. */ clash: boolean; onClash: (clash: boolean) => void; onAnother?: () => void }) {
  const { markdown, street } = view.cv!;
  const { text: kept, from, write, drop, open, setOpen } = useRewrite("first-cv", markdown);
  const fold = useRef<HTMLDetailsElement>(null);
  useEffect(() => { if (open && fold.current) fold.current.open = true; }, [open]);
  const text = open ? kept : null;
  const close = () => { drop(); setOpen(false); onClash(false); };
  const save = async (began = from) => {
    const saved = await act({ do: "cv", text: kept, from: began });
    if (saved) close();
    onClash(saved === undefined);
  };
  return (
    <details ref={fold} className="mt-10 border-y border-line">
      <summary className="press rounded-lg py-3 text-sm font-medium hover:text-link">The CV I will work from</summary>
      <div className="pb-6 pt-1">
        <p className="text-sm text-quiet">{view.told ? "I made it from what you told me" : "I put it into my format"}, and every number and link in it is from you. Every CV and letter I write comes from this. A one-page CV leaves some of it out, such as a summary. {street}</p>
        {text === null ? <div tabIndex={0} role="region" aria-label="Your CV as I read it" className="mt-4 h-[60dvh] overflow-y-auto rounded-xl border border-line px-5 py-4 text-sm"><Prose>{asRead(markdown)}</Prose></div>
          : <Textarea mic={false} autoFocus aria-label="Your CV" value={text} onChange={(event) => write(event.target.value)} className="mt-4 h-[60dvh] px-5 py-4 text-sm" />}
        {clash && text !== null && <Changed now={markdown} onMine={() => void save(markdown)} onOther={close} />}
        <div className="mt-4 flex flex-wrap gap-2">
          {text === null ? <><Button variant="secondary" onClick={() => setOpen(true)}>Change something</Button>{onAnother && <Button variant="ghost" onClick={onAnother}>{view.told ? "Change what I told you" : "Use another file"}</Button>}</>
            : <><Button variant="secondary" disabled={busy || view.reading} onClick={() => save()}>Save my CV</Button><Button variant="ghost" onClick={close}>Cancel</Button></>}
        </div>
      </div>
    </details>
  );
}
