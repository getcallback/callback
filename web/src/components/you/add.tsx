"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Field, Textarea } from "@/components/ui/field";
import { Note } from "@/components/ui/note";
import { CV_UPLOAD_ACCEPT } from "@/lib/cv/upload.mjs";
import { useDraft } from "@/lib/use-draft";
import type { Proposal } from "@/lib/you/types";
import { AddedNote, Lines, type Added } from "./lines";
import { send } from "./post";

/** What the CV should say and does not, told by the user or found on their GitHub. Only the user's press writes a line. `start`: the line a project was to end in, with its blanks. */
export function Add({ hasGithub = false, start }: { hasGithub?: boolean; start?: { skill: string; line: string } }) {
  const [text, setText] = useDraft(start ? `built-${start.skill}` : "whats-new", undefined, start?.line);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState<"reading" | "missing" | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [found, setFound] = useState<Proposal | null>(null);
  const [added, setAdded] = useState<Added | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const result = useRef<HTMLDivElement>(null);

  const propose = async (from: "reading" | "missing") => {
    setBusy(from);
    setProblem(null);
    setAdded(null);
    const form = new FormData();
    form.set("text", text);
    if (file) form.set("file", file);
    const { data, error } = await send<Proposal>(from === "reading" ? "/api/you/add" : "/api/you/add?from=missing", from === "reading" ? form : {});
    setBusy(null);
    setProblem(error ?? data?.problem ?? null);
    if (!data) return;
    setFound(data);
    requestAnimationFrame(() => result.current?.focus());
  };
  const asks = found?.questions.length ?? 0;
  const some = asks === 1 ? "a question" : `${asks} questions`;
  const more = asks > 0 && <p>I have {some} about it, because only you know the rest. <Link href="/you/talk" className="link">Answer {asks === 1 ? "it" : "them"}</Link></p>;

  if (found?.entries.length) {
    return (
      <div ref={result} tabIndex={-1} className="max-w-reading focus-visible:outline-none!">
        <Lines entries={found.entries} onNone={() => setFound({ ...found, entries: [] })} onAdded={(now) => { setAdded(now); setFound({ ...found, entries: [] }); setText(""); setFile(null); }}>{asks > 0 && <p className="mt-4 text-sm text-quiet">After this I have {some} for you about it.</p>}</Lines>
        {found.page && <FirstScreen page={found.page} />}
      </div>
    );
  }
  if (start && added) return <><AddedNote added={added} />{more}</>;
  return (
    <form className="max-w-reading" onSubmit={(event) => { event.preventDefault(); void propose("reading"); }}>
      <div ref={result} tabIndex={-1} className="focus-visible:outline-none!">
        {added && <AddedNote added={added} />}
        {found && !added && !more && <Note className="mb-4" title="Your CV already covers this." />}
        {more && <div className="mb-6">{more}</div>}
      </div>
      {hasGithub && !start && (
        <>
          <p>I can compare your CV with your public GitHub.</p>
          <Button variant="secondary" className="mt-4" disabled={busy !== null} onClick={() => void propose("missing")}>{busy === "missing" ? "Looking" : "Look for what is missing"}</Button>
          <p role="status" className="mt-3 min-h-lh text-sm text-quiet">{busy === "missing" ? "This takes less than a minute. Keep this page open." : ""}</p>
        </>
      )}
      <Field label={start ? "What did you build, and what did you find?" : hasGithub ? "Or tell me what is new" : "Tell me what is new"} hint={start ? "Put what you counted where the brackets are, and take out what you did not measure. Change any word that is not true." : "A project you finished, a paper, a talk, a course, a new job. Say what you did and what changed."}>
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
      {found?.page && <FirstScreen page={found.page} />}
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
