"use client";

import { useEffect, useEffectEvent, useId, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { Copy, Doubts } from "@/components/applications/words";
import { Button } from "@/components/ui/button";
import { Changed } from "@/components/ui/changed";
import { Field, Input, Select, Textarea } from "@/components/ui/field";
import { AI_IS_THEIRS } from "@/lib/apply/ai-directed-field.mjs";
import { checkboxSelections } from "@/lib/apply/checkbox-options.mjs";
import type { ApplyQuestion } from "@/lib/apply/types";
import { followed, same } from "@/lib/kept-words.mjs";
import { STOPPED } from "@/lib/stopped";
import { spoken } from "@/lib/typeset.mjs";
import { inLine } from "@/lib/unsaved.mjs";
import { dropWords, keepWords, keptWords } from "@/lib/use-rewrite";

export type Save = (id: string, value: string) => Promise<string | null>;

const SAVE_AFTER_MS = 700;
const AGAIN_AFTER_MS = 4_000;
/** This many choices can stand there to be read. More of them go into a list. */
const FEW = 5;
const INPUTS = ["email", "tel", "url", "number", "date"];
const box = "size-5 shrink-0";
const quoted = "mt-1 whitespace-pre-line text-base text-ink [overflow-wrap:anywhere]";

export function hintFor(q: ApplyQuestion) {
  if (q.why === "unread") return "Look at it in the form, or on the post, before you answer.";
  if (q.why === "ai") return "They wrote this one for AI tools, so I left it alone.";
  if (q.why === "ai_rule") return AI_IS_THEIRS;
  if (q.why === "fit") return q.maxLength && q.suggestion && q.suggestion.length > q.maxLength ? `${q.maxLength} characters here, so my answer has to be shorter.` : q.options.length ? "What I wrote is not one of the form’s choices." : "They want a number alone here.";
  return (q.yours && q.note) || undefined;
}

/** One question with the control the form has for it. It saves itself. What could not be saved stays in this browser and is saved when the app is back. */
export function QuestionField({ question: q, save, missing, focus }: { question: ApplyQuestion; save: Save; missing?: boolean; focus?: boolean }) {
  const [text, setText] = useState(q.value);
  const [problem, setProblem] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const waiting = useRef<string | null>(null);
  const open = useRef(true);
  const name = useId();
  // The number of a question is another one each time the form opens, so its words go by what it asks.
  const words = `${usePathname()} ${q.label}`;
  const [clash, setClash] = useState(false);
  const [turn] = useState(inLine);
  const store = () => turn(async () => {
    clearTimeout(timer.current);
    const next = waiting.current;
    if (next === null) return;
    waiting.current = null;
    const wrong = await save(q.id, next);
    if (wrong) waiting.current ??= next; // leaving the field, or the page, tries once more
    else dropWords(words, next);
    if (wrong === STOPPED && open.current) timer.current = setTimeout(() => void latest.current(), AGAIN_AFTER_MS);
    setProblem(wrong);
  });
  const latest = useRef(store);
  latest.current = store;
  useEffect(() => { open.current = true; return () => { open.current = false; void latest.current(); }; }, []);

  // What they change under You can change an answer here while it stands on the page.
  const said = useRef(q.value);
  useEffect(() => {
    const was = said.current;
    said.current = q.value;
    setText((now) => followed(now, was, q.value, waiting.current !== null));
  }, [q.value]);

  const change = (next: string, now = false) => {
    setText(next);
    keepWords(words, { text: next, from: q.value });
    setProblem(null);
    waiting.current = next;
    clearTimeout(timer.current);
    if (now) void store();
    else timer.current = setTimeout(() => void latest.current(), SAVE_AFTER_MS);
  };
  const bringBack = useEffectEvent(() => {
    const kept = keptWords(words);
    if (!kept || same(kept.text, q.value)) return;
    if (same(kept.from, q.value)) return change(kept.text, true);
    setText(kept.text);
    setClash(true);
  });
  useEffect(() => bringBack(), []);
  const error = problem ?? (missing && !text ? "The form cannot be filled in without this." : undefined);
  const alert = problem ? "alert" : undefined; // the keyboard goes to an empty field, which says so itself
  const control = { autoFocus: focus, "aria-required": q.required || undefined, "aria-invalid": error ? true : undefined, onBlur: () => void store() };
  const list = !q.options.length && q.type === "select" && "This is a list on the form. Type it the way the list would say it."; // in the form itself they choose
  const hint = [hintFor(q), list].filter(Boolean).join(" ") || undefined;
  const canType = !q.options.length && !["checkbox", "number", "date"].includes(q.type);

  return (
    <div>
      {q.type === "checkbox" && q.options.length ? (
        <fieldset>
          <legend className="text-sm font-semibold">{q.label}{hint && <span className="block text-xs font-normal text-quiet">{hint}</span>}</legend>
          {q.options.map((option) => {
            const picked = checkboxSelections(text, q.options);
            return (
              <label key={option} className="flex min-h-11 items-center gap-3 text-base">
                <input type="checkbox" className={box} checked={picked.includes(option)} aria-describedby={error && `${name}-wrong`} {...control} onChange={(e) => change(q.options.filter((one) => (one === option ? e.target.checked : picked.includes(one))).join(", "), true)} />
                {option}
              </label>
            );
          })}
          {error && <p id={`${name}-wrong`} role={alert} className="text-xs font-medium text-problem">{error}</p>}
        </fieldset>
      ) : q.options.length && q.options.length <= FEW ? (
        <fieldset role="radiogroup" aria-required={q.required || undefined} aria-describedby={error && `${name}-wrong`}>
          <legend className="mb-1 text-sm font-medium">{spoken(q.label)}{hint && <span className="block text-xs font-normal text-quiet">{hint}</span>}</legend>
          <div className="flex flex-wrap gap-x-6">
            {[...q.options, ...(q.required ? [] : [""])].map((option, at) => (
              <label key={option} className="flex min-h-9 items-center gap-2 text-sm finger:min-h-11">
                <input type="radio" name={name} className="size-4 shrink-0" checked={text === option} {...control} aria-required={undefined} autoFocus={focus && (text === option || (!text && !at))} onChange={() => change(option, true)} />
                {option || <span className="text-quiet">Leave it blank</span>}
              </label>
            ))}
          </div>
          {error && <p id={`${name}-wrong`} role={alert} className="text-xs font-medium text-problem">{error}</p>}
        </fieldset>
      ) : q.type === "checkbox" ? (
        <label className="flex min-h-11 items-start gap-3 text-base">
          <input type="checkbox" className={`${box} mt-1`} checked={text === "yes"} {...control} onChange={(e) => change(e.target.checked ? "yes" : "", true)} />
          <span>{q.label}{hint && <span className="block text-xs text-quiet">{hint}</span>}{error && <span role={alert} className="block text-xs font-medium text-problem">{error}</span>}</span>
        </label>
      ) : (
        <Field label={spoken(q.label)} hint={hint} error={error} empty={!problem}>
          {q.options.length ? (
            <Select value={text} {...control} onChange={(e) => change(e.target.value, true)}><option value="">Choose one</option>{q.options.map((option) => <option key={option}>{option}</option>)}</Select>
          ) : q.type === "textarea" ? (
            <Textarea value={text} {...control} onChange={(e) => change(e.target.value)} className="field-sizing-content" />
          ) : (
            <Input name={name} type={INPUTS.includes(q.type) ? q.type : "text"} value={text} {...control} autoComplete="off" onChange={(e) => change(e.target.value)} />
          )}
        </Field>
      )}
      <Doubts caution={q.caution} />
      {clash && <Changed now={q.value} onMine={() => { setClash(false); change(text, true); }} onOther={() => { setClash(false); dropWords(words, text); setText(q.value); }} />}
      {q.suggestion && !text && (
        <div className="mt-3 border-l-2 border-line pl-4 text-sm text-quiet">
          What I would answer
          <p className={quoted}>{q.suggestion}</p>
          {(q.fits || canType) && <Button variant="ghost" size="sm" className="-ml-3" onClick={() => change(q.suggestion!, true)}>Use this answer</Button>}
        </div>
      )}
    </div>
  );
}

const shown = (q: ApplyQuestion) => (q.type === "checkbox" && !q.options.length ? (q.value === "yes" ? "Ticked" : "Not ticked") : q.value);
const FROM = { profile: "From your profile", cv: "From your CV", letter: "Your letter", you: "You wrote this", kit: "" };

export function Row({ id, label, value, note, doubts, caution, action }: { id?: string; label: string; value?: string; note?: string; doubts?: ApplyQuestion["doubts"]; caution?: string; action?: React.ReactNode }) {
  return (
    <li id={id} className="scroll-mt-24 py-4 first:pt-0 last:pb-0">
      <div className="flex items-baseline justify-between gap-6">
        <span className="min-w-0 text-sm font-semibold [overflow-wrap:anywhere]">{label}</span>
        {action}
      </div>
      {value && <p className={quoted}>{value}</p>}
      {note && <p className="mt-1 text-xs text-quiet">{note}</p>}
      <Doubts claims={doubts} caution={caution} />
    </li>
  );
}

/** An answer that is ready. It opens into its field to be changed. */
export function AnswerRow({ question: q, save }: { question: ApplyQuestion; save: Save }) {
  const [open, setOpen] = useState(false);
  if (open) {
    return (
      <li className="py-4 first:pt-0 last:pb-0">
        <QuestionField question={q} save={save} focus />
        <Button variant="secondary" size="sm" className="mt-3" onClick={() => setOpen(false)}>Done</Button>
      </li>
    );
  }
  return (
    <Row id={`answer-${q.id}`} label={spoken(q.label)} value={shown(q) || "Left blank"} doubts={q.doubts} caution={q.caution} note={q.matched ? `From your answer to “${q.matched}”` : (q.from === "profile" || q.from === "cv") && q.note ? q.note : FROM[q.from ?? "kit"]}
      action={<Button variant="ghost" size="sm" className="-my-2 -mr-3" aria-label={`Change: ${spoken(q.label)}`} onClick={() => setOpen(true)}>Change</Button>} />
  );
}

/** An answer on its way into the form, in one line. */
export const GoesIn = ({ question: q }: { question: ApplyQuestion }) => (
  <span className="block truncate"><span className="font-medium">{spoken(q.label)}</span> {shown(q)}</span>
);

export const CopyRow = ({ label, value, note, doubts }: { label: string; value: string; note?: string; doubts?: ApplyQuestion["doubts"] }) => <Row label={label} value={value || "Only you can answer this one."} note={note} doubts={doubts} action={value ? <Copy text={value} what={label} /> : undefined} />;

export const FilledRow = ({ question: q }: { question: ApplyQuestion }) => <Row label={spoken(q.label)} value={shown(q) || "Left blank"} note={q.value ? undefined : q.note} />;
