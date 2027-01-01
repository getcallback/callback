"use client";

import { startTransition, useEffect, useEffectEvent, useRef, useState } from "react";
import { useRouter } from "@/lib/use-router";
import { askAgent, useWorkItem } from "@/components/job-list/use-work";
import { SwitchAccount } from "@/components/settings/claude";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Textarea } from "@/components/ui/field";
import { Changed } from "@/components/ui/changed";
import { Note } from "@/components/ui/note";
import { AsWide, sends } from "@/components/ui/press";
import { Source } from "@/components/ui/source";
import type { Doubt, Fact, Kit } from "@/lib/agent/types";
import { doubtsOnce, hintUnder, permitAdded, permitSentence } from "@/lib/applications.mjs";
import { cn } from "@/lib/cn";
import { copyText } from "@/lib/copy";
import { leftBy } from "@/lib/kept-words.mjs";
import { spoken } from "@/lib/typeset.mjs";
import { inLine } from "@/lib/unsaved.mjs";
import { say } from "@/lib/keep-focus";
import { useDraft } from "@/lib/use-draft";
import { onSaveKey } from "@/lib/use-mac";
import { whenBack } from "@/lib/when-back.mjs";
import { dropWords, keepWords, keptWords } from "@/lib/use-rewrite";
import { today } from "./band";
import { Done } from "./done";

const SAVE_AFTER_MS = 700;
const AGAIN_AFTER_MS = 4_000;

type Left = Exclude<ReturnType<typeof leftBy>, null>;

/**
 * Text that saves itself a moment after the last key, and before the page closes. While the app is not running it is kept in this browser under
 * `name`, and it goes when the app is back. `from`: the words this window started from, so the server can see that somebody changed them since.
 */
export function useSaved(name: string, initial: string, save: (text: string, from: string) => Promise<Left | null>) {
  const router = useRouter();
  const [text, setText] = useState(initial);
  const [state, setState] = useState<"saved" | "typing" | Left>("saved");
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const dirty = useRef<string | null>(null);
  const from = useRef(initial);
  const open = useRef(true);
  // Every change they type has a number, and `known` is the last one the page on screen was read after.
  const typed = useRef(0);
  const [known, setKnown] = useState(0);
  const [turn] = useState(inLine);
  const flush = () => turn(async () => {
    clearTimeout(timer.current);
    const next = dirty.current;
    if (next === null) return true;
    dirty.current = null;
    const upTo = typed.current;
    const left = await save(next, from.current);
    if (left) {
      // Unsaved words stay on the screen, whatever the page loads next.
      dirty.current ??= next;
      setState(left);
      if ((left === "waiting" || "again" in left) && open.current) timer.current = setTimeout(() => void latest.current(), AGAIN_AFTER_MS);
      return false;
    }
    from.current = next;
    dropWords(name, next);
    // Typing went on while this was saving, and has its own timer.
    if (dirty.current !== null) return true;
    setState("saved");
    // The app keeps pages it has shown. Without this, Back would show the words from before.
    // The new page and its number arrive together.
    startTransition(() => { setKnown(upTo); router.refresh(); });
    return true;
  });
  const latest = useRef(flush);
  latest.current = flush;
  useEffect(() => {
    // A page read before their last words were saved knows less than the screen. Saving trims the end, and the space just typed there stays.
    if (typed.current !== known) return;
    from.current = initial;
    setText((now) => (now.trim() === initial.trim() ? now : initial));
  }, [initial, known]);
  const change = (next: string) => {
    setText(next);
    setState("typing");
    dirty.current = next;
    keepWords(name, { text: next, from: from.current });
    typed.current += 1;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void latest.current(), SAVE_AFTER_MS);
  };
  const bringBack = useEffectEvent(() => {
    const kept = keptWords(name);
    if (!kept) return;
    from.current = kept.from;
    change(kept.text);
  });
  useEffect(() => {
    open.current = true;
    bringBack();
    return () => { open.current = false; void latest.current(); };
  }, [name]);
  /** They have seen the other words: `now` goes, or theirs do. */
  const mine = (now: string) => { from.current = now; void flush(); };
  const other = (now: string) => {
    if (dirty.current !== null) dropWords(name, dirty.current);
    dirty.current = null;
    from.current = now;
    setText(now);
    setState("saved");
    startTransition(() => { setKnown(typed.current); router.refresh(); });
  };
  const onKeyDown = (event: React.KeyboardEvent) => onSaveKey(event, async () => { if (await flush()) say("Saved."); });
  return { text, state, change, flush, onKeyDown, mine, other };
}

/** Why their words are not saved yet, and what happens next. */
export function NotSaved({ of: { state, mine, other } }: { of: ReturnType<typeof useSaved> }) {
  if (state === "saved" || state === "typing") return null;
  if (state === "waiting") return <p role="alert" className="mt-2 text-sm font-medium text-careful">Not saved yet, because Callback is not running. I keep your words here and save them when it runs again.</p>;
  if ("now" in state) return <Changed now={state.now} onMine={() => mine(state.now)} onOther={() => other(state.now)} />;
  return <p role="alert" className="mt-2 text-sm font-medium text-problem">{state.error}</p>;
}

export async function patch(n: string, body: object) {
  const res = await fetch(`/api/applications/${n}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), keepalive: true }).catch(() => null);
  return leftBy(res?.status ?? null, res && !res.ok ? await res.json().catch(() => null) : null);
}

/** It keeps saying "Copied", so a list of these shows which ones went in already, until the text changes. */
export function Copy({ text, label = "Copy", what, className = "link-alone text-left text-sm" }: { text: string; label?: string; /** What it copies, for whoever hears the button and does not see what stands above it. */ what?: string; className?: string }) {
  const [copied, setCopied] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const copy = async () => { const wrong = await copyText(text); setProblem(wrong); if (!wrong) setCopied(text); };
  return (
    <button type="button" className={className} onClick={copy}>
      <span aria-live="polite">{problem ?? <AsWide most={label.length > 6 ? label : "Copied"}>{copied === text ? "Copied" : label}</AsWide>}</span>{what && <span className="sr-only">: {what}</span>}
    </button>
  );
}

/** What I cannot find in their history, what says more than their own line does, and pay they keep to themselves (`caution`). They may know better, so it only asks. */
export function Doubts({ claims: all = [], caution }: { claims?: Doubt[]; caution?: string }) {
  const claims = doubtsOnce(all);
  if (!claims.length && !caution) return null;
  const missing = claims.filter((doubt) => typeof doubt === "string");
  return (
    <div className="mt-2 space-y-1 text-sm text-careful">
      {caution && <p data-said>{caution}</p>}
      {missing.length > 0 && <p key={missing.join()} data-said>I cannot find {missing.map((claim) => `“${claim}”`).join(", ")} in Your work. Check it before you use it.</p>}
      {claims.map((doubt) => typeof doubt !== "string" && <p key={doubt.claim} data-said>“{doubt.claim}” may claim more than Your work says: “{doubt.line}”. Check it before you use it.</p>)}
    </div>
  );
}

const and = new Intl.ListFormat("en", { type: "conjunction" });

/** After a rewrite they asked for: what changed, and the way back to what was there. */
function Rewritten({ n, kit }: { n: string; kit: Kit }) {
  const { letter_before: before, answers = [] } = kit;
  if (before?.on !== today()) return null;
  const without = (list: { question: string }[], other: { question: string }[]) => list.filter((a) => !other.some((b) => b.question === a.question)).length;
  const [fresh, gone] = [without(answers, before.answers ?? []), without(before.answers ?? [], answers)];
  const same = !before.back && !fresh && !gone && kit.letter === before.letter && answers.every((a, i) => a.answer === before.answers?.[i]?.answer);
  const some = (count: number) => (count === 1 ? "One answer is" : `${count} answers are`);
  const unproven = !before.back && before.left_out?.length ? `I left out ${and.format(before.left_out)}: nothing you have told me shows it. If it is true, add it to Your work first.` : null;
  if (same) return <Note className="mb-4" title="I did not change anything.">{unproven ?? "What you asked for was there already."}</Note>;
  return (
    <div className="mb-4">
      <Done title={before.back ? "The letter and answers from before are back." : "The new letter and answers are here."} path={`/api/applications/${n}`} method="PATCH" body={{ swap: true }}>
        {!before.back && [fresh && `${some(fresh)} new.`, gone && `${some(gone)} gone.`, unproven].filter(Boolean).join(" ")}
      </Done>
    </div>
  );
}

const grow = "field-sizing-content";

/** Why nothing can be typed here, and for how long. `behind`: another piece of work for this job is done first. */
type Lock = "now" | "behind" | null;
const Locked = ({ lock }: { lock: Lock }) => <p data-said className="mb-4 text-sm font-medium">{lock === "behind" ? "I rewrite the letter and the answers when your CV is done. You can change them in about two minutes." : "I am rewriting the letter and the answers. You can change them in about half a minute."}</p>;

export function LetterPart({ n, kit, letter, jobId, company, locked, sent, sources }: { n: string; kit: Kit; letter: string; jobId: string | null; company: string; locked: Lock; /** The employer has it, so it stays as it went. */ sent: boolean; sources: Fact[] }) {
  const saved = useSaved(`letter-${n}`, letter, (words, from) => patch(n, { letter: words, from }));
  const { text, change, flush, onKeyDown } = saved;
  const [had] = useState(Boolean(letter));
  const [problem, setProblem] = useState<string | null>(null);
  const rewrite = useWorkItem("letter", jobId ?? "");
  const [wish, setWish] = useDraft(`wish-${n}`, rewrite?.status);
  const wrong = problem ?? (rewrite?.status === "failed" ? rewrite.error : null);
  const line = kit.letter_permit;
  // A German letter from an earlier version says it in English.
  const ask = async (words: string) => { if (await flush()) setProblem(await askAgent("letter", jobId!, `${company}: rewrite the letter and answers`, { wish: words })); };
  const permit = line && [permitSentence(line, text), permitSentence(line)].map((said) => said.replace(/\.$/, "")).find((said) => text.includes(said));
  // An empty sheet says nothing about what to do with it.
  if (!letter && !had && !text && kit.letter_unasked && !sent && !locked && jobId) return (
    <div className="max-w-reading">
      <Rewritten n={n} kit={kit} />
      <p>Their form has no place for a letter, so I wrote none.</p>
      <Button variant="secondary" className="mt-4" onClick={() => ask("Write a letter for this job. Their form has no place for one, and I want to have one.")}>Write one anyway</Button>
      {wrong && <p role="alert" className="mt-3 text-sm font-medium text-problem">{wrong}</p>}
    </div>
  );
  return (
    <div className="max-w-reading">
      {locked ? <Locked lock={locked} /> : !sent && <Rewritten n={n} kit={kit} />}
      {!sent && kit.letter_unasked && <p className="mb-4 text-sm">Their form has no place for a letter, so this one is only for you to keep or to send by email.</p>}
      {/* While nothing is written its place stays, so the sheet does not jump when they take everything out and start again. */}
      <div className={cn("mb-6 flex items-center gap-6", !text.trim() && "invisible")}><Copy text={text} what="the letter" /><a href={`/api/applications/${n}/file?letter`} target="_blank" rel="noreferrer" className="link-alone text-sm">Open as a PDF</a></div>
      {/* A sheet of paper is white in the dark too, and as long as what is on it. */}
      <div className={cn("grid", (letter || had) && "aspect-[210/297]")}><Textarea aria-label="Letter" readOnly={locked !== null || sent} value={text} onChange={(e) => change(e.target.value)} onBlur={flush} onKeyDown={onKeyDown} className={`${grow} h-full min-h-64 resize-none rounded-paper border-transparent bg-white px-6 py-8 leading-relaxed text-[#1c1c1e] shadow-paper @reading:px-14 @reading:py-14`} /></div>
      <NotSaved of={saved} />
      {!sent && permit && <p className="mt-2 text-sm">{permitAdded(permit, kit.evaluation?.where)} You can take it out here.</p>}
      <Doubts claims={kit.letter_doubts} />
      {sources.length > 0 && (
        <div className="mt-6">
          <h3 className="font-semibold">Read this before you send it</h3>
          <p className="text-sm text-quiet">The letter uses facts from {sources.length === 1 ? "this page" : "these pages"}, so they may ask you about {sources.length === 1 ? "it" : "them"}.</p>
          <ul role="list" className="rows text-sm">{sources.map(({ fact, source }) => <li key={source}>{fact} <Source href={source} /></li>)}</ul>
        </div>
      )}
      {jobId && (
        <form className="mt-6 flex flex-wrap items-end gap-3" onSubmit={sends(() => ask(wish))}>
          <Field label="Ask for a change" hint={locked ? "You can leave this page." : "I rewrite the letter and the answers, also the ones you typed. What only you can answer stays. You can undo it today."} className="min-w-0 flex-1 basis-64"><Input value={wish} readOnly={locked !== null} onChange={(e) => setWish(e.target.value)} placeholder="Shorter, and start with my newest project" /></Field>
          <Button type="submit" variant="secondary" className="min-h-11" disabled={!wish.trim() || locked !== null}>{locked ? "Rewriting" : "Rewrite"}</Button>
          {wrong ? <p role="alert" className="w-full text-sm font-medium text-problem">{wrong}</p>
            : rewrite?.status === "waiting" && <Note title={rewrite.error ?? "Your Claude plan is used up."} className="w-full" action={<SwitchAccount />}>I write the new version {whenBack(rewrite.error)}.</Note>}
        </form>
      )}
    </div>
  );
}

function Answer({ n, item, locked, sent }: { n: string; item: NonNullable<Kit["answers"]>[number]; locked: Lock; sent: boolean }) {
  const saved = useSaved(`answer-${n}-${item.question}`, item.answer, (answer, from) => patch(n, { question: item.question, answer, from }));
  const { text, change, flush, onKeyDown } = saved;
  // One that went out blank takes what they wrote on the form, and stays open while they type it.
  const [blank] = useState(!item.answer);
  const fixed = locked !== null || (sent && !blank);
  return (
    <li className="py-6 first:pt-0 last:pb-0">
      <Field label={spoken(item.question)} hint={hintUnder(item, text, sent)}>
        {item.options.length ? (
          <Select value={text} disabled={fixed} onChange={(e) => change(e.target.value)} onBlur={flush}><option value="">Choose one</option>{item.options.map((option) => <option key={option}>{option}</option>)}</Select>
        ) : (
          <Textarea value={text} readOnly={fixed} onChange={(e) => change(e.target.value)} onBlur={flush} onKeyDown={onKeyDown} className={`${grow} min-h-11 read-only:bg-fill`} />
        )}
      </Field>
      <NotSaved of={saved} />
      <Doubts claims={item.doubts} caution={sent ? undefined : item.caution} />
      {text && <div className="mt-1"><Copy text={text} what={spoken(item.question)} /></div>}
    </li>
  );
}

export function AnswersPart({ n, answers, intro, locked, sent }: { n: string; answers: NonNullable<Kit["answers"]>; /** Whose questions these are. */ intro: string | null; locked: Lock; sent: boolean }) {
  const [yours, mine] = [answers.filter((a) => a.needs_you), answers.filter((a) => !a.needs_you)];
  return (
    <div className="max-w-reading">
      {intro && <p className="mb-4 text-sm text-quiet">{intro}</p>}
      {locked && <Locked lock={locked} />}
      <ul role="list" className="divide-y divide-line">{[...yours, ...mine].map((item) => <Answer key={item.question} n={n} item={item} locked={locked} sent={sent} />)}</ul>
    </div>
  );
}
