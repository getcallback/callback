"use client";

import { useState } from "react";
import { useRouter } from "@/lib/use-router";
import { Answers } from "@/components/today/questions";
import { Button } from "@/components/ui/button";
import { Field, Textarea } from "@/components/ui/field";
import type { Question, Told } from "@/lib/agent/types";
import { ended } from "@/lib/typeset.mjs";
import { useDraft } from "@/lib/use-draft";
import { useOnce } from "@/lib/use-once";
import { send } from "./post";

const dayOf = (at: string) => new Date(at).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });

/** What they wrote in their own words, whole, to change a word of it. */
function Rewrite({ question: { id, words }, onSaved }: { question: Question; onSaved: () => void }) {
  const [typed, setTyped] = useDraft(`question-${id}`, undefined, words!.value);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const save = async () => {
    setSaving(true);
    const { error } = await send("/api/questions", { id, value: "", words: typed });
    setSaving(false);
    setProblem(error ?? null);
    if (error) return;
    setTyped(words!.value!);
    onSaved();
  };
  return (
    <form className="max-w-sentence" onSubmit={(event) => { event.preventDefault(); void save(); }}>
      <Field label={words!.label} error={problem ?? undefined}><Textarea autoFocus required maxLength={4000} value={typed} onChange={(event) => setTyped(event.target.value)} className="field-sizing-content" /></Field>
      <Button type="submit" variant="secondary" className="mt-2" disabled={saving}>{saving ? "Saving" : "Save"}</Button>
    </form>
  );
}

/** One thing they told me or I learned, with the day, changed or taken back where it stands. */
function Row({ question, asked, title, detail }: { question: Question; asked?: string; title: string; detail: string }) {
  const router = useRouter();
  const [changing, setChanging] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const once = useOnce();
  const remove = () => once(async () => {
    const { error } = await send("/api/questions", { id: question.id }, "DELETE");
    if (error) setProblem(error);
    else router.refresh();
  });
  const learned = question.learned && question.answer?.value === "yes";
  const done = () => { setChanging(false); router.refresh(); };
  return (
    <li>
      <div className="flex items-baseline justify-between gap-6">
        <div className="min-w-0">
          {asked && <p className="break-words text-sm text-quiet">{asked}</p>}
          <p className="break-words">{title}</p>
          <p className="break-words text-sm text-quiet">{detail}</p>
        </div>
        {learned ? <button type="button" onClick={remove} aria-label={`Remove: ${title}`} className="link -my-2 min-h-11 shrink-0 text-sm">Remove</button>
          : <button type="button" onClick={() => setChanging(!changing)} aria-expanded={changing} aria-label={`${question.answer ? "Change" : "Answer"}: ${question.what}`} className="link -my-2 min-h-11 shrink-0 text-sm">{changing ? "Close" : question.answer ? "Change" : "Answer"}</button>}
      </div>
      {changing && (
        <div className="mt-3" onKeyDown={(event) => { if (event.key === "Escape") setChanging(false); }}>
          {question.words?.type === "text" && question.words.value && !question.choices.length ? <Rewrite question={question} onSaved={done} /> : <Answers question={question} onAnswer={done} />}
          {question.answer && <Button variant="ghost" size="sm" className="-ml-3 mt-2" onClick={remove}>Take this answer back</Button>}
        </div>
      )}
      {problem && <p role="alert" className="mt-2 text-sm font-medium text-problem">{problem}</p>}
    </li>
  );
}

/** What I learned from what they do, what they told me, and what I stopped asking. Nothing I go by is kept from them. */
export const ToldMe = ({ learned, answers, unanswered }: Told) => (
  <div className="max-w-reading space-y-6">
    <p className="text-sm text-quiet">I ask each of these once, and go by your answer until you change it.</p>
    {learned.length > 0 && (
      <div>
        <h3 className="text-sm font-semibold">Learned from what you do</h3>
        <ul className="rows">{learned.map((q) => <Row key={q.id} question={q} title={q.rule!} detail={`${q.what.split(/(?<=[.!?]) /)[0]} You said yes on ${dayOf(q.answer!.at)}.`} />)}</ul>
      </div>
    )}
    {answers.length > 0 && (
      <div>
        {learned.length > 0 && <h3 className="text-sm font-semibold">Your answers</h3>}
        <ul className="rows">{answers.map((q) => <Row key={q.id} question={q} asked={q.kind === "talk" ? q.what : q.quote ?? q.what} title={`${ended(q.answer!.say)}${q.answer!.words ? ` ${q.answer!.words}` : ""}`} detail={dayOf(q.answer!.at)} />)}</ul>
      </div>
    )}
    {unanswered.length > 0 && (
      <div>
        <h3 className="text-sm font-semibold">Not answered, so I continued without it</h3>
        <ul className="rows">{unanswered.map((q) => <Row key={q.id} question={q} title={q.what} detail={q.otherwise} />)}</ul>
      </div>
    )}
  </div>
);
