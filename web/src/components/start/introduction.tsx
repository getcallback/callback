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

/** cv.md has "CV --" and one contact line under another; on screen those are a name and separate lines. */
const asRead = (cv: string) => cv.replace(/^# CV -- /m, "# ").replaceAll(" -- ", ", ").replace(/(\S)\n(?=\S)/g, "$1  \n");

/** Who I think they are, said as I would say it to an employer, for them to put right. */
export function Introduction({ view, act, busy, error, onRight, onAnother }: { view: Meeting; act: Act; busy: boolean; error: string | null; onRight: () => void; onAnother: () => void }) {
  const [fixing, setFixing] = useState(false);
  const [words, setWords] = useDraft("first-fix");
  const [clash, setClash] = useState(false);
  const wrong = clash ? view.problem?.message : error ?? view.problem?.message;
  const intro = view.intro!;
  const fix = async () => {
    if (!words.trim() || busy) return;
    if (await act({ do: "fix", words })) { setFixing(false); setWords(""); }
  };
  return (
    <>
      <Title>This is how I would introduce you</Title>
      <div aria-live="polite" aria-busy={view.reading} className={cn("transition-opacity", view.reading && "opacity-40")}>
        <p className="mt-3 text-pretty text-lg leading-relaxed">{intro.text}</p>
        <dl className="mt-6 space-y-4">
          <div><dt className="text-sm font-semibold">Your strongest proof</dt><dd className="text-pretty">{intro.proof}</dd></div>
          {intro.unsure.length > 0 && <div><dt className="text-sm font-semibold">What I would ask you</dt>{intro.unsure.map((doubt) => <dd key={doubt.what} className="text-pretty">{doubt.what}</dd>)}</div>}
        </dl>
      </div>
      {view.reading ? <p data-said className="mt-6 text-sm text-quiet">I am correcting that, here and in your CV. It takes up to a minute.</p> : fixing ? (
        <div className="mt-6">
          <p className="mb-3 font-medium">What should I change?</p>
          <Say autoFocus label="What should I change?" placeholder="I led that project, and I am not looking for frontend work" value={words} onChange={setWords} onSend={() => void fix()}>
            {(finish) => <><Button disabled={busy || !words.trim()} onClick={() => { finish(); void fix(); }}>Correct it</Button><Button variant="ghost" className="order-last" onClick={() => setFixing(false)}>Cancel</Button></>}
          </Say>
        </div>
      ) : (
        <div className="mt-6 flex flex-wrap gap-2">
          <Button disabled={busy} onClick={onRight}>That is right</Button>
          <Button variant="secondary" disabled={busy} onClick={() => setFixing(true)}>{intro.unsure.length ? "Answer or correct this" : "Something is wrong"}</Button>
        </div>
      )}
      {wrong && <Note kind="problem" title={wrong} className="mt-4" action={view.problem && !error ? <Button size="sm" variant="secondary" onClick={() => act({ do: "retry" })}>Try again</Button> : undefined} />}
      <CvAsRead view={view} act={act} busy={busy} clash={clash} onClash={setClash} onAnother={onAnother} />
    </>
  );
}

function CvAsRead({ view, act, busy, clash, onClash, onAnother }: { view: Meeting; act: Act; busy: boolean; /** The CV was changed in another window, and this one has edits. */ clash: boolean; onClash: (clash: boolean) => void; onAnother: () => void }) {
  const { markdown, check } = view.cv!;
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
    <details ref={fold} open={check.length > 0 || undefined} className="mt-10 border-y border-line">
      <summary className="press rounded-lg py-3 text-sm font-medium hover:text-link">The CV I will work from{check.length > 0 && <span className="font-normal text-careful">, with {check.length} {check.length === 1 ? "thing" : "things"} to check</span>}</summary>
      <div className="pb-6 pt-1">
        <p className="text-sm text-quiet">{view.told ? "I made it from what you told me" : "I put it into my format"}, and every number and link in it is from you. Check it: every CV and letter I write comes from this.</p>
        {check.length > 0 && <Note className="mt-4" title="Check these"><ul className="mt-1 list-disc space-y-1 pl-5">{check.map((line) => <li key={line}>{line}</li>)}</ul></Note>}
        <div className="mt-4 overflow-hidden rounded-xl border border-line">
          {text === null ? <div tabIndex={0} role="region" aria-label="Your CV as I read it" className="h-[60dvh] overflow-y-auto px-5 py-4 text-sm"><Prose>{asRead(markdown)}</Prose></div>
            : <Textarea autoFocus aria-label="Your CV" value={text} onChange={(event) => write(event.target.value)} className="h-[60dvh] border-0 px-5 py-4 text-sm" />}
        </div>
        {clash && text !== null && <Changed now={markdown} onMine={() => void save(markdown)} onOther={close} />}
        <div className="mt-4 flex flex-wrap gap-2">
          {text === null ? <><Button variant="secondary" onClick={() => setOpen(true)}>Change something</Button><Button variant="ghost" onClick={onAnother}>{view.told ? "Change what I told you" : "Use another file"}</Button></>
            : <><Button variant="secondary" disabled={busy || view.reading} onClick={() => void save()}>Save my CV</Button><Button variant="ghost" onClick={close}>Cancel</Button></>}
        </div>
      </div>
    </details>
  );
}
