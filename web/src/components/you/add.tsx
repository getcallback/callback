"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Field, Textarea } from "@/components/ui/field";
import { Note } from "@/components/ui/note";
import { CV_UPLOAD_ACCEPT, cvUploadError } from "@/lib/cv/upload.mjs";
import { useDraft } from "@/lib/use-draft";
import { placeIn } from "@/lib/you/found.mjs";
import type { Proposal } from "@/lib/you/types";
import { AddedNote, Lines, type Added } from "./lines";
import { send } from "./post";

/**
 * What they did, in their words, behind a link or in a file. I work out what it is, and only their press writes a line. `start`: the line a project was to end in, with its blanks.
 * `quiet`: something else on the page is the main thing now. `onPlace`: what they gave is a folder or a file on this computer. `onChange`: there is something new on their CV, or a new story waits.
 */
export function Add({ start, quiet = false, onPlace, onChange }: { start?: { skill: string; line: string }; quiet?: boolean; onPlace?: (place: string) => void; onChange?: () => void }) {
  const [text, setText] = useDraft(start ? `built-${start.skill}` : "whats-new", undefined, start?.line);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [found, setFound] = useState<(Proposal & { /** They wanted none of its lines. */ left?: boolean }) | null>(null);
  const [added, setAdded] = useState<Added | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const result = useRef<HTMLDivElement>(null);

  const pick = (picked?: File) => {
    if (!picked) return;
    const wrong = cvUploadError(picked);
    setProblem(wrong);
    setFile(wrong ? null : picked);
  };
  const propose = async () => {
    const place = onPlace && !file && placeIn(text);
    if (place) { setText(""); onPlace(place); return; }
    setBusy(true);
    setProblem(null);
    setAdded(null);
    setFound(null); // what I said about the last thing is not about this one
    const form = new FormData();
    form.set("text", text);
    if (file) form.set("file", file);
    const { data, error } = await send<Proposal>("/api/you/add", form);
    setBusy(false);
    setProblem(error ?? data?.problem ?? null);
    if (!data) return;
    setFound(data);
    if (data.stories) onChange?.();
    requestAnimationFrame(() => result.current?.focus());
  };
  const asks = found?.questions.length ?? 0;
  const some = asks === 1 ? "a question" : `${asks} questions`;
  const tale = found?.stories ? <p>It also gives you {found.stories === 1 ? "a story" : `${found.stories} stories`} for your interviews. {onChange ? "Read it at the top of this page." : <Link href="/you/work" className="link">Read it</Link>}</p> : null;
  const more = asks > 0 && <p>I have {some} about it, because only you know the rest. <Link href="/you/talk" className="link">Answer {asks === 1 ? "it" : "them"}</Link></p>;

  if (found?.entries.length) {
    return (
      <div ref={result} tabIndex={-1} className="max-w-reading focus-visible:outline-none!">
        {problem && <Note kind="problem" title={problem} className="mb-4" />}
        <Lines entries={found.entries} onNone={() => setFound({ ...found, entries: [], left: true })} onAdded={(now) => { setAdded(now); setFound({ ...found, entries: [] }); setText(""); setFile(null); onChange?.(); }}>{asks > 0 && <p className="mt-4 text-sm text-quiet">After this I have {some} for you about it.</p>}{tale && <div className="mt-4 text-sm text-quiet">{tale}</div>}</Lines>
        {found.page && <FirstScreen page={found.page} />}
      </div>
    );
  }
  if (start && added) return <><AddedNote added={added} />{more}</>;
  const shown = start || busy || file || text.trim();
  return (
    <form className="max-w-reading" onSubmit={(event) => { event.preventDefault(); void propose(); }}>
      <div ref={result} tabIndex={-1} className="focus-visible:outline-none!">
        {added && <AddedNote added={added} />}
        {found && !found.left && !added && !more && !tale && <Note className="mb-4" title="Your CV already covers this." />}
        {(more || tale) && <div className="mb-6 space-y-2">{tale}{more}</div>}
      </div>
      <Field label={start ? "What did you build, and what did you find?" : "Tell me about it, or paste a link"} hint={start ? "Put what you counted where the brackets are, and take out what you did not measure. Change any word that is not true." : "New or old: a job, a project, a paper, a course, a story from work. I work out which it is."}>
        <Textarea autoFocus={Boolean(start)} value={text} onChange={(e) => setText(e.target.value)} rows={2} placeholder="I built a tool that…" className="min-h-0 field-sizing-content" />
      </Field>
      <div className="mt-2 flex flex-wrap items-center gap-x-4 text-sm">
        <input ref={picker} type="file" accept={CV_UPLOAD_ACCEPT} hidden onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ""; }} />
        {file ? <p className="min-w-0 truncate">{file.name} <button type="button" onClick={() => setFile(null)} className="min-h-11 pl-2 link">Remove</button></p>
          : <button type="button" onClick={() => picker.current?.click()} className="min-h-11 link">Choose a file</button>}
      </div>
      {problem && <Note kind="problem" title={problem} className="mt-4" />}
      {/* With nothing to read yet there is nothing to press, also not for the keyboard. */}
      <div className={shown ? "mt-2 flex flex-wrap items-center gap-x-4 gap-y-2" : "sr-only"}>
        {shown && <Button type="submit" variant={start || quiet ? "secondary" : "primary"} disabled={busy || (!text.trim() && !file)}>{busy ? "Reading it" : "Show me the lines"}</Button>}
        <p role="status" className="text-sm text-quiet">{busy ? "Checking it against your CV. This takes less than a minute. Keep this page open." : ""}</p>
      </div>
      {found?.page && <FirstScreen page={found.page} />}
    </form>
  );
}

/** The one project page to put right before an employer opens it. */
export const FirstScreen = ({ page: { name, url, lacks, first } }: { page: NonNullable<Proposal["page"]> }) => (
  <section className="mt-6 border-t border-line pt-6">
    <h3 className="font-semibold">Your CV names <a href={url} target="_blank" rel="noreferrer" className="link">{name}</a>, so an employer will open its page</h3>
    <p className="mt-1">{lacks}</p>
    <p className="mt-1">{first}</p>
  </section>
);
