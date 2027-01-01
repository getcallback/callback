"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/field";
import { Changed } from "@/components/ui/changed";
import { Note } from "@/components/ui/note";
import { Prose } from "@/components/ui/prose";
import { cn } from "@/lib/cn";
import { useCommand } from "@/lib/use-command";
import { useDraft } from "@/lib/use-draft";
import { useRewrite } from "@/lib/use-rewrite";
import { NOT, RIGHT, tapsFor } from "@/lib/you/doubts.mjs";
import { Choice, Line } from "./ask";
import type { Act } from "./first-meeting";
import { Foot, InView, Place } from "./room";
import { asRead } from "./sheet";
import { Title } from "./title";
import type { Meeting } from "./types";

/** What they tapped and wrote about each thing I ask. */
type Given = { tap?: string; said: string };
const wordsOf = ({ tap = "", said }: Given) => `${tap} ${said.trim()}`.trim();
/** One after the other. A draft from before there were several is one answer. */
function answersIn(draft: string): Given[] {
  try { const all: unknown = JSON.parse(draft); if (Array.isArray(all)) return all.map((one) => (one && typeof one === "object" ? { said: "", ...one } : { said: String(one ?? "") })); } catch { /* plain words */ }
  return draft ? [{ said: draft }] : [];
}

/** Who I think they are, said as I would say it to an employer, for them to put right. What I could not work out I ask one at a time, and all the answers go in together, because that takes a minute. */
export function Introduction({ view, act, busy, error, nth, onRight, onAnother }: { view: Meeting; act: Act; busy: boolean; error: string | null; nth: string; onRight: () => void; onAnother: () => void }) {
  const [draft, setDraft] = useDraft("first-fix");
  const [at, setAt] = useState(0);
  const [clash, setClash] = useState(false);
  const [editing, setEditing] = useState(false);
  const wrong = clash ? view.problem?.message : error ?? view.problem?.message;
  const intro = view.intro!;
  /** They answered, and I could not put it in yet, so nothing is asked again. */
  const kept = view.behind !== null && !view.reading;
  const doubts = kept ? [] : intro.unsure;
  const now = Math.min(at, Math.max(0, doubts.length - 1));
  const answers = answersIn(draft);
  // Without a question there is nothing that a tap could answer.
  const answer = (i: number): Given => ({ said: answers[i]?.said ?? "", ...(doubts[i] && { tap: answers[i]?.tap }) });
  const given = answer(now);
  const words = wordsOf(given);
  const box = useRef<HTMLTextAreaElement>(null);
  const write = (one: Given) => { const next = Array.from({ length: Math.max(answers.length, now + 1) }, (_, i) => (i === now ? one : answers[i] ?? { said: "" })); setDraft(next.some(wordsOf) ? JSON.stringify(next) : ""); };
  const taps = doubts.length ? tapsFor(doubts[now]) : [];
  const { limit } = (!error && !clash && view.problem) || { limit: false };
  const more = now < doubts.length - 1;
  const next = async (last = given) => {
    if (busy || view.reading) return;
    if (more) return setAt(now + 1);
    const said = Array.from({ length: Math.max(answers.length, now + 1) }, (_, i) => ({ words: wordsOf(i === now ? last : answer(i)), asked: doubts[i] ?? "" })).filter((one) => one.words);
    if (said.length && !(await act({ do: "fix", answers: said }))) return;
    setDraft("");
    setAt(0);
    // Nothing to put right, so nothing to look at again.
    if (said.every((one) => one.asked && one.words === RIGHT)) onRight();
  };
  /** Right, and what to leave out, say it all. What is not right they can say in the box. */
  const tap = (tapped: string) => {
    if (busy || view.reading) return;
    if (given.tap === tapped) return void write({ said: given.said });
    const last = { tap: tapped, said: given.said };
    write(last);
    if (tapped === NOT || given.said.trim()) box.current?.focus();
    else void next(last);
  };
  const button = words ? more ? "Next" : "Save this" : doubts.length ? "Skip this question" : kept ? "Continue" : "That is right";
  const quiet = doubts.length > 0 && !words;
  const keys = useCommand(!busy && !view.reading && !quiet && !editing && { id: "open", title: button, main: true, run: () => void next() });
  return (
    <>
      <Place nth={nth} busy={busy} onBack={now > 0 ? () => setAt(now - 1) : onAnother} />
      <Title>This is how I would introduce you</Title>
      <div aria-live="polite" aria-busy={view.reading} className={cn("transition-opacity", view.reading && "opacity-40")}>
        <p className="mt-3 text-pretty text-lg leading-relaxed">{intro.text}</p>
        <h2 className="mt-6 text-sm font-semibold">Your strongest proof</h2>
        <p className="text-pretty">{intro.proof}</p>
        {doubts.length > 0 && <div key={now} className="mt-6 animate-settle"><h2 className="text-sm font-semibold">{intro.again ? "What I would still ask you" : "What I would ask you"}{doubts.length > 1 && <span className="font-normal text-quiet"> {now + 1} of {doubts.length}</span>}</h2><p className="text-pretty">{doubts[now]}</p></div>}
      </div>
      {view.reading ? <p data-said className="mt-6 text-sm text-quiet">I am reading your answer. It takes up to a minute.</p>
        // One button: with nothing written all of it is right, and with words there is something to put right.
        : <div className="mt-4">
          {taps.length > 0 && <div key={now} className="mb-3 flex flex-wrap gap-2">{taps.map((one, i) => <Choice key={one} autoFocus={at > 0 && i === 0} on={given.tap === one} aria-disabled={busy} onClick={() => tap(one)}>{one.slice(0, -1)}</Choice>)}</div>}
          <Line key={`box-${now}`} ref={box} autoFocus={at > 0 && !taps.length} aria-label={doubts.length ? `Your answer, or what I should change. ${doubts[now]}` : "What I should change"} placeholder={given.tap === NOT ? "What is right?" : doubts.length ? "Your answer, or what I should change" : "If something is wrong, say it here"} value={given.said} readOnly={busy} onChange={(event) => write({ ...given, said: event.target.value })} onSend={() => { if (words) void next(); }} />
        </div>}
      {wrong && <InView className="mt-4"><Note kind={limit ? "plain" : "problem"} title={wrong} action={view.problem && !view.problem.final && !error ? <Button size="sm" variant="secondary" onClick={() => act({ do: "retry" })}>{limit ? "Try now" : "Try again"}</Button> : undefined}>{kept && !error && !clash && "What you wrote is saved, and you can go on meanwhile."}</Note></InView>}
      <CvAsRead view={view} act={act} busy={busy} clash={clash} onClash={setClash} onOpen={setEditing} onAnother={onAnother} />
      {!editing && <Foot><Button variant={quiet ? "secondary" : "primary"} disabled={busy || view.reading} aria-keyshortcuts={keys} onClick={() => void next()}>{button}</Button></Foot>}
    </>
  );
}

export function CvAsRead({ view, act, busy, clash, onClash, onOpen, onAnother }: { view: Meeting; act: Act; busy: boolean; /** They are changing it here, so going on would leave that behind. */ onOpen: (open: boolean) => void; /** The CV was changed in another window, and this one has edits. */ clash: boolean; onClash: (clash: boolean) => void; onAnother?: () => void }) {
  const { markdown, street } = view.cv!;
  const { text: kept, from, write, drop, open, setOpen } = useRewrite("first-cv", markdown);
  const fold = useRef<HTMLDetailsElement>(null);
  useEffect(() => { if (open && fold.current) fold.current.open = true; onOpen(open); }, [open, onOpen]);
  const text = open ? kept : null;
  const close = () => { drop(); setOpen(false); onClash(false); };
  const save = async (began = from) => {
    const saved = await act({ do: "cv", text: kept, from: began });
    if (saved) close();
    onClash(saved === undefined);
  };
  return (
    <details ref={fold} className="mt-6 border-y border-line">
      <summary className="rounded-lg py-3 text-sm font-medium hover:text-link">The CV I will work from</summary>
      <div className="pb-6 pt-1">
        <p className="text-sm text-quiet">Every number and link in it is from you, and every CV and letter I write starts from it. A one-page CV leaves some of it out. {street}</p>
        {text === null ? <div tabIndex={0} role="region" aria-label="Your CV as I read it" className="mt-4 h-[60dvh] overflow-y-auto rounded-xl border border-line px-5 py-4 text-sm"><Prose>{asRead(markdown)}</Prose></div>
          : <Textarea mic={false} autoFocus aria-label="Your CV" value={text} onChange={(event) => write(event.target.value)} className="mt-4 h-[60dvh] px-5 py-4 text-sm" />}
        {clash && text !== null && <Changed now={markdown} onMine={() => void save(markdown)} onOther={close} />}
        <div className="mt-4 flex flex-wrap gap-2">
          {text === null ? <><Button variant="secondary" onClick={() => setOpen(true)}>Edit my CV</Button>{onAnother && <Button variant="ghost" onClick={onAnother}>{view.told ? "Change what I told you" : "Use another file"}</Button>}</>
            : <><Button variant="secondary" disabled={busy || view.reading} onClick={() => save()}>Save my CV</Button><Button variant="ghost" onClick={close}>Cancel</Button></>}
        </div>
      </div>
    </details>
  );
}
