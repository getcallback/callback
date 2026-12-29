"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "@/lib/use-router";
import { showHere } from "@/lib/use-opener";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Button } from "@/components/ui/button";
import { Changed } from "@/components/ui/changed";
import { Field, Input, Textarea } from "@/components/ui/field";
import { Note } from "@/components/ui/note";
import { isMissing, notOnCv } from "@/lib/interviews/words.mjs";
import type { Round, Story } from "@/lib/interviews/types";
import { noMarkdownImages } from "@/lib/markdown-options.mjs";
import { onSaveKey } from "@/lib/use-mac";
import { useOpener } from "@/lib/use-opener";
import { moveWords, useRewrite } from "@/lib/use-rewrite";
import { useCommand } from "@/lib/use-command";
import { DeleteButton } from "./delete-button";
import { Pane } from "./pane";
import { STOP } from "./round-pane";
import { send } from "./use-session";

const PARTS = [
  ["situation", "The situation", "What was it like before? Who had the problem, and how bad was it?"],
  ["task", "Your job", "What were you responsible for?"],
  ["action", "What you did", "What did you do yourself, step by step?"],
  ["result", "What changed", "What was different afterwards, and how do you know?"],
  ["reflection", "What you learned", "What would you do differently now?"],
] as const;
type Part = (typeof PARTS)[number][0];
const wordsOf = (title: string, part: Part) => `story-${title}-${part}`;

/** `round`: the one they tell it in. `onMoved`: the title it has now, or null once it is deleted. */
export function StoryPane({ story, round, problem, onStart, onMoved }: { story: Story; round: Round; problem: string | null; onStart: () => Promise<void>; onMoved: (title: string | null) => void }) {
  const [starting, setStarting] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const rename = useOpener(renaming);
  const [stuck, setStuck] = useState<string | null>(null);
  const missing = PARTS.filter(([part]) => isMissing(story[part]));
  const claims = notOnCv(story.unconfirmed);
  const practise = async () => { setStarting(true); await onStart(); setStarting(false); };
  const keys = useCommand({ id: "practise", title: "Practise telling it", main: true, run: practise });
  return (
    <Pane
      title={story.title}
      facts={story.tags.length > 0 && <span>Good for: {story.tags.join(", ")}</span>}
      actions={<>
        <Button variant="primary" disabled={starting} aria-keyshortcuts={keys} onClick={practise}>{starting ? "Starting" : "Practise telling it"}</Button>
        {!renaming && <Button ref={rename} variant="ghost" onClick={() => setRenaming(true)}>Rename</Button>}
      </>}
    >
      {/* The button that brought it can be far below. */}
      {(problem ?? stuck) && <div ref={showHere}><Note kind="problem" title={(problem ?? stuck)!} /></div>}
      <p>About {round.questions} questions on this one story, in about {round.minutes} minutes. {STOP}</p>
      {renaming && <Rename title={story.title} onClose={() => setRenaming(false)} onMoved={onMoved} />}
      {missing.length > 0 && <Note title={`${missing.map(([, name]) => name).join(" and ")} ${missing.length === 1 ? "is" : "are"} missing.`}>Interviewers ask for exactly this. Two honest sentences are enough.</Note>}
      {story.unconfirmed.length > 0 && <Note title={claims.title}>{claims.says} <Link href="/you/work" className="link">{claims.add}</Link>.</Note>}
      {PARTS.map(([part, name, ask]) => <StoryPart key={part} story={story} part={part} name={name} ask={ask} />)}
      <div className="-mx-4"><DeleteButton url="/api/interviews/stories" body={{ title: story.title }} onDeleted={() => onMoved(null)} onProblem={setStuck} /></div>
    </Pane>
  );
}

function Rename({ title, onClose, onMoved }: { title: string; onClose: () => void; onMoved: (title: string) => void }) {
  const [text, setText] = useState(title);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (text.trim() === title) return onClose();
    setSaving(true);
    const { data, error } = await send<{ title: string }>("/api/interviews/stories", { title, part: "title", text });
    if (data) {
      for (const [part] of PARTS) moveWords(wordsOf(title, part), wordsOf(data.title, part));
      // The story opens again under its new title, so this stays as it is until then.
      return onMoved(data.title);
    }
    setSaving(false);
    setProblem(error);
  };
  return (
    <form onSubmit={save} onKeyDown={(event) => { if (event.key === "Escape") onClose(); }}>
      <Field label="Title" error={problem ?? undefined}><Input autoFocus maxLength={200} value={text} onChange={(event) => setText(event.target.value)} /></Field>
      <div className="mt-4 flex gap-2"><Button type="submit" variant="secondary" disabled={!text.trim() || saving}>{saving ? "Saving" : "Save"}</Button><Button variant="ghost" onClick={onClose}>Cancel</Button></div>
    </form>
  );
}

function StoryPart({ story, part, name, ask }: { story: Story; part: Part; name: string; ask: string }) {
  const router = useRouter();
  const missing = isMissing(story[part]);
  const saved = missing ? "" : story[part];
  const { text, from, write, drop, open: editing, setOpen: setEditing } = useRewrite(wordsOf(story.title, part), saved);
  const [state, setState] = useState<{ saving: boolean; problem: string | null; now?: string }>({ saving: false, problem: null });
  const edit = useOpener(editing);
  const done = () => { drop(); setEditing(false); setState({ saving: false, problem: null }); router.refresh(); };
  const save = async (began = from) => {
    setState({ saving: true, problem: null });
    const { error, now } = await send("/api/interviews/stories", { title: story.title, part, text, from: began });
    if (error === null) done();
    else setState({ saving: false, problem: error, now });
  };
  return (
    <section>
      <div className="flex items-baseline justify-between gap-6">
        <h3 className="text-lg font-semibold">{name}</h3>
        {!editing && <button ref={edit} type="button" className="link-alone -my-2 shrink-0 text-sm" aria-label={`${missing ? "Write it" : "Edit"}: ${name}`} onClick={() => setEditing(true)}>{missing ? "Write it" : "Edit"}</button>}
      </div>
      {editing ? (
        <div className="mt-3" onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); setEditing(false); } onSaveKey(event, () => { if (text.trim() && !state.saving) void save(); }); }}>
          <Textarea autoFocus aria-label={name} placeholder={ask} value={text} onChange={(event) => write(event.target.value)} className="field-sizing-content" />
          {state.now !== undefined ? <Changed now={state.now} onMine={() => void save(state.now)} onOther={done} /> : state.problem && <p role="alert" className="mt-2 text-sm font-medium text-problem">{state.problem}</p>}
          <div className="mt-4 flex gap-2"><Button variant="secondary" onClick={() => save()} disabled={!text.trim() || state.saving}>{state.saving ? "Saving" : "Save"}</Button><Button variant="ghost" onClick={() => setEditing(false)}>Cancel</Button></div>
        </div>
      ) : <p className={missing ? "mt-3 text-quiet" : "mt-3 whitespace-pre-line"}>{missing ? ask : story[part]}</p>}
    </section>
  );
}

/** interview-prep/practice-plan.md, as the user keeps it. */
export function PlanFilePane({ plan }: { plan: string }) {
  const [, title = "Practice plan", body = plan] = plan.match(/^# (.+)\n([\s\S]*)$/) ?? [];
  return (
    <Pane title={title}>
      <div className="prose"><ReactMarkdown remarkPlugins={[remarkGfm]} {...noMarkdownImages}>{body}</ReactMarkdown></div>
    </Pane>
  );
}
