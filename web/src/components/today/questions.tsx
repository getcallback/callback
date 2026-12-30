"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "@/lib/use-router";
import { Button, buttonVariants } from "@/components/ui/button";
import { Field, Input, noLetters, Select, Textarea } from "@/components/ui/field";
import { Press } from "@/components/ui/press";
import { send } from "@/components/you/post";
import { cn } from "@/lib/cn";
import type { Question as Asked, QuestionAnswer } from "@/lib/agent/types";
import { ended } from "@/lib/typeset.mjs";
import { useCommand } from "@/lib/use-command";
import { useDraft } from "@/lib/use-draft";
import { focusHere } from "@/lib/use-opener";
import { Part } from "./part";

/** A form can offer a hundred countries. Past this many answers, buttons are harder to read than a list. */
const BUTTONS_MAX = 6;

/** Keeps one answer. Without a `value` it takes the answer back. An empty `error` is one that the page says itself. */
export type Keep = (change: { id: string; value?: string; words?: string }) => Promise<{ data: Asked | null; error: string | null }>;
const keepHere: Keep = (change) => send<Asked>("/api/questions", change, change.value === undefined ? "DELETE" : "POST");

/** The answers to one question: buttons, and a box when only words will do. `onWriting`: a box is open, or closed again. */
export function Answers({ question: { id, choices, words, what, quote }, size, keep = keepHere, onAnswer, onCancel, onWriting }: { question: Asked; size?: "sm"; keep?: Keep; onAnswer: (answer: QuestionAnswer) => void; onCancel?: () => void; onWriting?: (by: 1 | -1) => void }) {
  // Which box is open: one choice's own, or the free one. A question without choices starts with it, and so does one they answered in words of their own.
  const [open, setOpen] = useState<{ value: string; label: string; date: boolean; pick?: { name: string; on: boolean }[] } | null>(choices.length && !words?.value ? null : { value: "", label: words!.label, date: words!.type === "date" });
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const start = words?.value ?? words?.start;
  const [typed, setTyped] = useDraft(`question-${id}`, undefined, start);
  const writing = Boolean(open);
  useEffect(() => {
    if (!writing || !onWriting) return;
    onWriting(1);
    return () => onWriting(-1);
  }, [writing, onWriting]);
  const give = async (value: string, said = "") => {
    setSaving(true);
    setProblem(null);
    const { data, error } = await keep({ id, value, words: said });
    setSaving(false);
    if (data) { setTyped(start ?? ""); onAnswer(data.answer!); }
    else setProblem(error);
  };
  return (
    <div role="group" aria-label={quote ? `${what} ${quote}` : what}>
      {open?.pick ? (
        <form onSubmit={(event) => { event.preventDefault(); void give(open.value, open.pick!.filter(({ on }) => on).map(({ name }) => name).join(", ")); }}>
          <fieldset>
            <legend className="text-sm font-medium">{open.label}</legend>
            <ul role="list" className="my-2">
              {open.pick.map(({ name, on }) => (
                <li key={name}><label className="flex min-h-11 cursor-pointer items-center gap-3"><input type="checkbox" checked={on} onChange={() => setOpen({ ...open, pick: open.pick!.map((one) => (one.name === name ? { ...one, on: !on } : one)) })} />{name}</label></li>
              ))}
            </ul>
          </fieldset>
          <Button type="submit" variant="secondary" disabled={saving || !open.pick.some(({ on }) => on)}>{saving ? "Saving" : "Write it for me to send"}</Button>
          <Button variant="ghost" onClick={() => setOpen(null)}>Back</Button>
        </form>
      ) : open ? (
        <form className="flex max-w-sentence flex-wrap items-end gap-2" onSubmit={(event) => { event.preventDefault(); void give(open.value, typed); }}>
          <Field label={open.label} className="min-w-40 flex-1 @max-sentence:min-w-full">{open.date ? <Input value={typed} onChange={(event) => setTyped(event.target.value)} type="date" required autoFocus={choices.length > 0} />
            : <Textarea rows={1} value={typed} onChange={(event) => setTyped(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); event.currentTarget.form?.requestSubmit(); } }} required autoFocus={choices.length > 0} className="field-sizing-content min-h-11" />}</Field>
          <Button type="submit" variant="secondary" className="min-h-11" disabled={saving}>{saving ? "Saving" : "Save"}</Button>
          {choices.length > 0 && <Button variant="ghost" className="min-h-11" onClick={() => setOpen(null)}>Back</Button>}
        </form>
      ) : choices.length > BUTTONS_MAX ? (
        <Select aria-label={what} defaultValue="" disabled={saving} className="max-w-field" onKeyDown={noLetters} onChange={(event) => void give(event.target.value)}>
          <option value="" disabled>Choose an answer</option>
          {choices.map(({ value, say }) => <option key={value} value={value}>{say}</option>)}
        </Select>
      ) : (
        <div className="flex flex-wrap gap-2">
          {choices.map(({ value, say, href, told, best, words: more }) => (href ? (/^https:/.test(href)
            // A page outside the app opens in their browser, and that press is the answer.
            ? <a key={value} href={href} target="_blank" rel="noreferrer" className={buttonVariants({ variant: "secondary" })} onClick={() => give(value)}>{say}</a>
            : <Link key={value} href={href} className={buttonVariants({ variant: "secondary" })} onClick={told ? () => void give(value) : undefined}>{say}</Link>) : (
            <Button key={value} size={size} variant={best || !choices.some((other) => other.best) ? "secondary" : "ghost"} className="max-w-full whitespace-normal text-left" disabled={saving} onClick={() => (more ? setOpen({ value, label: more.label, date: false, pick: more.pick }) : give(value))}>{say}</Button>
          )))}
          {words && <Button size={size} variant={choices.some((choice) => choice.best) ? "ghost" : "secondary"} disabled={saving} onClick={() => setOpen({ value: "", label: words.label, date: words.type === "date" })}>{words.label}</Button>}
          {onCancel && <Button variant="ghost" onClick={onCancel}>Cancel</Button>}
        </div>
      )}
      {problem && <p role="alert" className="mt-2 text-sm font-medium text-problem">{problem}</p>}
    </div>
  );
}

/** One line of theirs. What they press stands in it at once, and one press takes it back. `now`: the one they pressed last. */
function OneLine({ line, answer, now, keep, onAnswer, onWriting }: { line: Asked; answer: QuestionAnswer | null; now: boolean; keep: Keep; onAnswer: (answer: QuestionAnswer | null) => void; onWriting?: (by: 1 | -1) => void }) {
  const [problem, setProblem] = useState<string | null>(null);
  const undo = async () => {
    const { error } = await keep({ id: line.id });
    setProblem(error);
    if (error === null) onAnswer(null);
  };
  const keys = useCommand(now && answer && { id: "undo", title: "Undo", key: "mod+z", run: undo });
  const says = answer && (line.choices.find(({ value }) => value === answer.value) ?? { makes: answer.value.replaceAll("**", "") }).makes;
  return (
    <li className="py-4">
      <p key={String(Boolean(answer))} ref={now ? focusHere : undefined} tabIndex={-1} className="mb-3 border-l-2 border-line pl-4 text-pretty break-words outline-none">{says || line.quote}</p>
      {answer ? (
        <div className="flex flex-wrap items-baseline gap-x-4">
          <p className="text-sm font-medium text-good">{answer.done}</p>
          <Press type="button" onClick={undo} aria-label={`Undo: ${line.quote}`} aria-keyshortcuts={keys} className="link min-h-11 text-sm">Undo</Press>
        </div>
      ) : <Answers question={line} size="sm" keep={keep} onAnswer={onAnswer} onWriting={onWriting} />}
      {problem && <p role="alert" className="mt-2 text-sm font-medium text-problem">{problem}</p>}
    </li>
  );
}

/** Lines of their CV that do not say what they did, all together. `onChange` gets the last answer once every line has one, and null before. */
export function Lines({ question: { what, why, otherwise, lines = [] }, heading: Heading = "p", keep = keepHere, onChange, onWriting }: { question: Asked; heading?: "p" | "h2"; keep?: Keep; onChange?: (answer: QuestionAnswer | null) => void; onWriting?: (by: 1 | -1) => void }) {
  const [answers, setAnswers] = useState<Record<string, QuestionAnswer | null | undefined>>(() => Object.fromEntries(lines.map(({ id, answer }) => [id, answer])));
  const [last, setLast] = useState<string | null>(null);
  const open = lines.some(({ id }) => !answers[id]);
  const answered = (id: string, answer: QuestionAnswer | null) => {
    const next = { ...answers, [id]: answer };
    setAnswers(next);
    setLast(id);
    onChange?.(lines.every((line) => next[line.id]) ? answer : null);
  };
  return (
    <>
      <Heading className="text-pretty font-medium">{open ? what : "Thank you. This is what your CV says now."}</Heading>
      {open && <p className="mt-1 text-pretty text-sm text-quiet">{why}</p>}
      <ul role="list" className="divide-y divide-line">
        {lines.map((line) => <OneLine key={line.id} line={line} answer={answers[line.id] ?? null} now={last === line.id} keep={keep} onAnswer={(answer) => answered(line.id, answer)} onWriting={onWriting} />)}
      </ul>
      {open && <p className="text-xs text-quiet">Without an answer: {otherwise}</p>}
    </>
  );
}

function Row({ question, answer, onBegin, onChange }: { question: Asked; answer: QuestionAnswer | null; onBegin: () => void; onChange: (answer: QuestionAnswer | null) => void }) {
  const [problem, setProblem] = useState<string | null>(null);
  const undo = async () => {
    const { error } = await send("/api/questions", { id: question.id }, "DELETE");
    setProblem(error);
    if (!error) onChange(null);
  };
  const keys = useCommand(answer && { id: "undo", title: "Undo", key: "mod+z", run: undo });
  if (question.lines) return <li onInput={onBegin}><Lines question={question} onChange={onChange} /></li>;
  return (
    <li onInput={onBegin}>
      <p className="text-pretty font-medium">{question.what}</p>
      {answer ? (
        <div className="mt-1 flex flex-wrap items-baseline gap-x-4">
          <p ref={focusHere} tabIndex={-1} className="text-sm text-quiet outline-none"><span className="font-medium text-good">{ended(answer.words || answer.say)}</span> {answer.done}</p>
          <Press type="button" onClick={undo} aria-label={`Undo: ${question.what}`} aria-keyshortcuts={keys} className="link min-h-11 text-sm">Undo</Press>
        </div>
      ) : (
        <>
          {question.quote && <p className="mt-2 border-l-2 border-line pl-4 text-pretty">{question.quote}</p>}
          <p className={cn("mb-3 text-pretty text-sm text-quiet", question.quote ? "mt-2" : "mt-1")}>{question.why}{question.link && <> <Link href={question.href} className="link">{question.link}</Link></>}</p>
          <Answers question={question} onAnswer={onChange} />
          <p className="mt-3 text-xs text-quiet">Without an answer: {question.otherwise}</p>
        </>
      )}
      {problem && <p role="alert" className="mt-2 text-sm font-medium text-problem">{problem}</p>}
    </li>
  );
}

/** What only they can say, one at a time. One they have just answered stays where it is, so it can be taken back. `onToday`: as one part of the day. */
export function Questions({ questions, onToday, className }: { questions: Asked[]; onToday?: boolean; className?: string }) {
  const router = useRouter();
  const [answered, setAnswered] = useState<{ question: Asked; answer: QuestionAnswer; at: number }[]>([]);
  /** The one they have begun to answer. It stays while they write, also when the page is read again and asks another one first. */
  const [begun, begin] = useState<Asked | null>(null);
  const asked = begun ? [begun, ...questions.filter(({ id }) => id !== begun.id)] : questions;
  const rows: { question: Asked; answer: QuestionAnswer | null }[] = asked.filter(({ id }) => !answered.some((row) => row.question.id === id)).map((question) => ({ question, answer: null }));
  for (const row of answered) rows.splice(row.at, 0, row);
  if (!rows.length) return null;
  const open = rows.filter((row) => !row.answer).length;
  const shown = open ? rows.slice(0, rows.findIndex((row) => !row.answer) + 1) : rows;
  const title = open ? "A question for you" : "That is all I needed";
  const more = open > 1 ? `${open - 1} more` : null;
  const list = (
    <ul role="list" className={onToday ? "space-y-5 pt-1" : "rows"}>
      {shown.map(({ question, answer }, at) => (
        <Row key={question.id} question={question} answer={answer} onBegin={() => begin(question)} onChange={(next) => {
          if (!next) begin(question); // one they take back stands here before the page is read again
          setAnswered((before) => [...before.filter((row) => row.question.id !== question.id), ...(next ? [{ question, answer: next, at }] : [])].sort((a, b) => a.at - b.at));
          router.refresh();
        }} />
      ))}
    </ul>
  );
  return onToday ? <Part name={title} date={more && `${more} after it`} words>{list}</Part> : (
    <section aria-labelledby="questions" className={className}>
      <h2 id="questions" className="text-lg font-semibold">{title}</h2>
      {list}
      {more && <p className="text-sm text-quiet">{more}</p>}
    </section>
  );
}
