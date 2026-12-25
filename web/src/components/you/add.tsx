"use client";

import { useId, useRef, useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Field, Textarea } from "@/components/ui/field";
import { Note } from "@/components/ui/note";
import { cn } from "@/lib/cn";
import { CV_UPLOAD_ACCEPT } from "@/lib/cv/upload.mjs";
import { useDraft } from "@/lib/use-draft";
import type { Entry, Proposal } from "@/lib/you/types";
import { send } from "./post";

type Draft = Entry & { on: boolean };
/** What is on their CV now, and what is only in their history, because the page has no place for it. */
type Added = { added: string[]; kept: string[] };

/** What the CV should say and does not, found by the agent or told by the user. Only the user's press writes a line. `start`: the line a project was to end in, with its blanks. */
export function Add({ hasGithub = false, start }: { hasGithub?: boolean; start?: { skill: string; line: string } }) {
  const [text, setText] = useDraft(start ? `built-${start.skill}` : "whats-new", undefined, start?.line);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState<"reading" | "missing" | "answers" | "adding" | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Draft[] | null>(null);
  /** What only they can tell me, with their answers. Shown once the lines I found are dealt with. */
  const [questions, keep] = useDraft(start ? `asked-${start.skill}` : "asked");
  const asked = questions ? (JSON.parse(questions) as { question: string; answer: string }[]) : [];
  const setAsked = (next: typeof asked) => keep(next.length ? JSON.stringify(next) : "");
  const [added, setAdded] = useState<Added | null>(null);
  const [page, setPage] = useState<Proposal["page"]>(null);
  /** The questions came of a press just now, and were not kept from another day. */
  const here = useRef(false);
  const picker = useRef<HTMLInputElement>(null);
  const result = useRef<HTMLDivElement>(null);

  const propose = async (from: "reading" | "missing" | "answers") => {
    setBusy(from);
    here.current = true;
    setProblem(null);
    setAdded(null);
    let body: unknown = { answers: asked };
    if (from === "reading") {
      const form = new FormData();
      form.set("text", text);
      if (file) form.set("file", file);
      body = form;
    }
    const { data, error } = await send<Proposal>(from === "reading" ? "/api/you/add" : `/api/you/add?from=${from}`, body);
    setBusy(null);
    setProblem(error ?? data?.problem ?? null);
    if (!data) return;
    setDrafts(data.entries.map((entry) => ({ ...entry, on: true })));
    if (from !== "answers") setPage(data.page);
    setAsked(from === "answers" ? [] : data.questions.map((question) => ({ question, answer: "" })));
    requestAnimationFrame(() => result.current?.focus());
  };
  const add = async () => {
    setBusy("adding");
    const { data, error } = await send<Added>("/api/you/add", { entries: drafts!.filter((d) => d.on).map(({ section, role, title, entry, instead }) => ({ section, role, title, entry, instead })) }, "PUT");
    setBusy(null);
    setProblem(error ?? null);
    if (!data) return;
    setAdded(data);
    setDrafts(null);
    setText("");
    setFile(null);
  };
  const edit = (at: number, change: Partial<Draft>) => setDrafts((all) => all!.map((d, i) => (i === at ? { ...d, ...change } : d)));

  if (drafts?.length) {
    const picked = drafts.filter((d) => d.on).length;
    return (
      <div ref={result} tabIndex={-1} className="max-w-reading focus-visible:outline-none!">
        <p>These are the exact lines. Change any of them. I write nothing until you press the button.</p>
        <ol className="rows mt-1">{drafts.map((draft, i) => <Line key={i} draft={draft} onEdit={(change) => edit(i, change)} />)}</ol>
        {asked.length > 0 && <p className="mt-4 text-sm text-quiet">After this I have {asked.length === 1 ? "a question" : `${asked.length} questions`} for you, to say more.</p>}
        {problem && <Note kind="problem" title={problem} className="mt-4" />}
        <div className="mt-6 flex flex-wrap gap-2">
          <Button onClick={add} disabled={!picked || busy !== null}>{busy === "adding" ? "Adding" : "Add to my CV"}</Button>
          <Button variant="ghost" onClick={() => { setDrafts(null); setProblem(null); }}>Do not add anything</Button>
        </div>
        {page && <FirstScreen page={page} />}
      </div>
    );
  }
  const done = added && (
    <Note kind="good" className="mb-4" title={added.added.length ? `On your CV now: ${added.added.join(", ")}.` : added.kept.length ? `Kept with your history: ${added.kept.join(", ")}.` : "Your CV already says that, so I added nothing."} action={<Link href="/you/cv" className="min-h-8 link text-sm">{added.added.length ? "See it on your CV" : "Open your CV"}</Link>}>
      {added.added.length > 0 && `Every CV I write from now on starts from it. The ones I have already written stay as they are.${added.kept.length ? ` Your CV page has no place for this, so I keep it with your history and use it where a job asks for it: ${added.kept.join(", ")}.` : ""}`}
      {!added.added.length && added.kept.length > 0 && "Your CV page has no place for it. I use it in the CVs I write for a job that asks for it."}
    </Note>
  );
  if (start && added) return done;
  if (asked.length) {
    return (
      <form className="max-w-reading" onSubmit={(event) => { event.preventDefault(); void propose("answers"); }}>
        {done}
        <p>Only you know these. Answer any of them the way you would tell a friend, and I turn it into lines for you to check.</p>
        <div className="mt-4 space-y-4">
          {asked.map(({ question, answer }, i) => <Field key={question} label={question}><Textarea autoFocus={i === 0 && here.current} value={answer} rows={2} className="min-h-0" onChange={(e) => setAsked(asked.map((a, at) => (at === i ? { ...a, answer: e.target.value } : a)))} /></Field>)}
        </div>
        {problem && <Note kind="problem" title={problem} className="mt-4" />}
        <div className="mt-6 flex flex-wrap items-center gap-2">
          <Button type="submit" disabled={busy !== null || !asked.some((a) => a.answer.trim())}>{busy ? "Reading it" : "Show me the lines"}</Button>
          <Button variant="ghost" disabled={busy !== null} onClick={() => { setAsked([]); setProblem(null); }}>Not now</Button>
          <p role="status" className="text-sm text-quiet">{busy ? "Checking it against your CV. This takes less than a minute. Keep this page open." : ""}</p>
        </div>
        {page && <FirstScreen page={page} />}
      </form>
    );
  }
  return (
    <form className="max-w-reading" onSubmit={(event) => { event.preventDefault(); void propose("reading"); }}>
      {done}
      {drafts && !drafts.length && <Note className="mb-4" title="Your CV already covers this." />}
      {!start && (
        <>
          <p>I can compare your CV with {hasGithub ? "your public GitHub and " : ""}what jobs ask for, and ask you about work you never wrote down.</p>
          <Button variant="secondary" className="mt-4" disabled={busy !== null} onClick={() => void propose("missing")}>{busy === "missing" ? "Looking" : "Look for what is missing"}</Button>
          <p role="status" className="mt-3 min-h-lh text-sm text-quiet">{busy === "missing" ? "This takes less than a minute. Keep this page open." : ""}</p>
        </>
      )}
      <Field label={start ? "What did you build, and what did you find?" : "Or tell me what is new"} hint={start ? "Put what you counted where the brackets are, and take out what you did not measure. Change any word that is not true." : "A project you finished, a paper, a talk, a course, a new job. Say what you did and what changed."}>
        <Textarea autoFocus={Boolean(start)} value={text} onChange={(e) => setText(e.target.value)} placeholder="I finished a tool that…" className="field-sizing-content" />
      </Field>
      <div className="mt-2 flex flex-wrap items-center gap-x-4 text-sm">
        <input ref={picker} type="file" accept={CV_UPLOAD_ACCEPT} hidden onChange={(e) => { setFile(e.target.files?.[0] ?? null); e.target.value = ""; }} />
        {file ? <p className="min-w-0 truncate">{file.name} <button type="button" onClick={() => setFile(null)} className="min-h-11 pl-2 link">Remove</button></p>
          : <button type="button" onClick={() => picker.current?.click()} className="min-h-11 link">Choose a file</button>}
      </div>
      {problem && <Note kind="problem" title={problem} className="mt-4" />}
      <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2">
        <Button type="submit" variant={start ? "secondary" : "primary"} disabled={busy !== null || (!text.trim() && !file)}>{busy === "reading" ? "Reading it" : "Show me the lines"}</Button>
        <p role="status" className="text-sm text-quiet">{busy === "reading" ? "Checking it against your CV. This takes less than a minute. Keep this page open." : ""}</p>
      </div>
      {page && <FirstScreen page={page} />}
    </form>
  );
}

/** The one project page to put right before an employer opens it. */
const FirstScreen = ({ page: { name, url, lacks, first } }: { page: NonNullable<Proposal["page"]> }) => (
  <section className="mt-6 border-t border-line pt-6">
    <h3 className="font-semibold">Your CV names <a href={url} target="_blank" rel="noreferrer" className="link">{name}</a>, so an employer will open its page</h3>
    <p className="mt-1">{lacks}</p>
    <p className="mt-1">{first}</p>
  </section>
);

function Line({ draft, onEdit }: { draft: Draft; onEdit: (change: Partial<Draft>) => void }) {
  const id = useId();
  const [place, title, project] = draft.role?.split(" | ") ?? [];
  // The dash is how the file marks a line, and nothing they have to read or keep.
  const dash = draft.entry.match(/^- /)?.[0] ?? "";
  return (
    <li className="flex gap-3">
      <input id={id} type="checkbox" checked={draft.on} onChange={(e) => onEdit({ on: e.target.checked })} className="mt-1" />
      <div className={cn("min-w-0 flex-1", !draft.on && "opacity-55")}>
        <label htmlFor={id} className="block font-semibold">{draft.title} <span className="font-normal text-quiet">goes under {title ? `${project ?? title}, ${place.split(" -- ")[0]}` : draft.section}</span></label>
        <Textarea aria-label={`The lines for ${draft.title}`} value={draft.entry.slice(dash.length)} disabled={!draft.on} onChange={(e) => onEdit({ entry: dash + e.target.value })} rows={Math.min(12, Math.ceil(draft.entry.length / 62) + draft.entry.split("\n").length)} className="mt-2 min-h-0 field-sizing-content text-sm" />
        <details className="mt-1 text-sm">
          <summary className="font-medium text-link">Where each fact came from</summary>
          <ul className="space-y-2">{draft.facts.map((fact) => <li key={fact.fact}>{fact.fact}<q className="block border-l-2 border-line pl-3 text-quiet">{fact.quote}</q></li>)}</ul>
        </details>
      </div>
    </li>
  );
}
