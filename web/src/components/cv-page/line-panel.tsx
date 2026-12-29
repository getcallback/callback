"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, Textarea } from "@/components/ui/field";
import { Note } from "@/components/ui/note";
import { send } from "@/components/you/post";
import { cn } from "@/lib/cn";
import { canSay, getAt, holds, loose, setRuns, textAt, withoutFigure } from "@/lib/cv-page/edits.mjs";
import { lineHtml, plain, runsOf } from "@/lib/cv-page/paper.mjs";
import type { Check, Cv, Row, Way } from "@/lib/cv-page/types";
import { useDraft } from "@/lib/use-draft";
import { useRouter } from "@/lib/use-router";
import { nameOf } from "./paper";

const HOW = [["stronger", "Stronger"], ["shorter", "Shorter"], ["other", "Another way"]] as const;
type How = (typeof HOW)[number][0];
const SAID = /^(?:candidate\.title|summary)$|\.bullets\.|\.description$/;

/** The line they are in, as it stands on the page and in letters that a finger can work with. */
export function LineField({ cv, path, onChange, onLeave }: { cv: Cv; path: string; onChange: (cv: Cv, path: string) => void; onLeave: () => void }) {
  const field = useRef<HTMLDivElement>(null);
  const html = lineHtml(path, textAt(cv, path));
  const drawn = useRef<string | null>(null);
  useLayoutEffect(() => { if (html !== drawn.current) field.current!.innerHTML = html; drawn.current = html; }, [html]);
  const typed = () => {
    const next = setRuns(cv, path, runsOf(field.current!.innerHTML));
    drawn.current = lineHtml(path, textAt(next, path));
    if (textAt(next, path) !== textAt(cv, path)) onChange(next, path);
  };
  return (
    <div
      ref={field} contentEditable role="textbox" aria-label={nameOf(path, cv)} enterKeyHint="done" onInput={typed} onBlur={onLeave} onClick={(event) => event.preventDefault()}
      onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); event.currentTarget.blur(); } }}
      onPaste={(event) => { event.preventDefault(); document.execCommand("insertText", false, event.clipboardData.getData("text/plain").replace(/\s+/g, " ")); }}
      className="mb-4 hidden min-h-11 low:order-last low:mb-0 low:mt-4 rounded-xl border border-edge bg-page px-3 py-2 text-base finger:@max-two/page:block"
    />
  );
}

/** The line they are in: what it still lacks, other ways to say it, and a place to tell me more about that work. */
export function LinePanel({ n, cv, at, writing: typing, checks, onUse, onAdd, onBack }: { n: string | null; cv: Cv; at: { path: string; row: Row } | null; /** They write in it now, so what it lacks waits. */ writing: boolean; /** What stands in this line in new words. */ checks: Check[]; onUse: (path: string, text: string) => void; /** A part of this entry that has no line on the page yet. */ onAdd: (path: string) => void; onBack: (path: string) => void }) {
  const router = useRouter();
  const [busy, setBusy] = useState<How | "told" | `true:${string}` | null>(null);
  const [problem, setProblem] = useState<{ path: string; text: string } | null>(null);
  const [found, setFound] = useState<{ path: string; was: string; ways: Way[] } | null>(null);
  const [telling, setTelling] = useState<string | null>(null); // the line whose box is open
  const heading = useRef<HTMLHeadingElement>(null);
  const words = String((at && getAt(cv, at.path)) ?? "");
  const text = at && SAID.test(at.path) ? words : ""; // the lines that I can say in another way
  const more = at ? canSay(cv, at.path) : [];
  const add = more.length > 0 && <p className="mt-3 flex flex-wrap items-center gap-x-4 text-sm"><span className="text-quiet">Add</span>{more.map(({ path, say }) => <button key={path} type="button" onClick={() => onAdd(path)} className="link min-h-8 finger:min-h-11">{say}</button>)}</p>;
  if (!at || (!text.trim() && !checks.length)) return <section id="this-line" onKeyDown={(event) => { if (at && event.key === "Escape") onBack(at.path); }}><h2 ref={heading} tabIndex={-1} className="sr-only">This line</h2><p className="text-sm text-quiet">Choose a line of your work, or the headline, and I show you other ways to say it.</p>{add}</section>;

  const { path, row } = at;
  const here = found?.path === path && (found.was === text || found.ways.some((way) => way.text === text)) ? found : null;
  const options = here ? [{ text: here.was, unsure: false }, ...here.ways] : [];
  const bare = withoutFigure(cv).some((line) => line.path === path);
  const long = path === "candidate.title" ? plain(words).split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word)).length : 0;
  const writing = busy !== null && !busy.startsWith("true:");
  const early = path !== "candidate.title" && path !== "summary" && loose(row);

  /** Whether it went well. */
  const ask = async (how: How, told = "") => {
    if (busy) return false;
    setBusy(told ? "told" : how);
    setProblem(null);
    const { data, error } = await send<{ ways: Way[] }>("/api/cv-page/line", { n, cv, line: text, how, row, told }, "POST", "I could not do that. Try again.");
    setBusy(null);
    if (error !== null) setProblem({ path, text: error });
    else setFound({ path, was: text, ways: data.ways });
    return error === null;
  };
  const isTrue = async (id: string) => {
    setBusy(`true:${id}`);
    const { error } = await send("/api/questions", { id, value: "yes" });
    setBusy(null);
    if (error !== null) return setProblem({ path, text: error });
    heading.current?.focus(); // the button goes
    router.refresh();
  };
  return (
    <section id="this-line" aria-label="This line" onKeyDown={(event) => { if (event.key === "Escape") onBack(path); }} >
      <h2 ref={heading} tabIndex={-1} className="sr-only">This line</h2>
      {checks.map(({ id, line }) => (
        <Note key={id} title="Is this true of you?" className="mb-3" action={<Button size="sm" variant="secondary" aria-disabled={Boolean(busy)} onClick={() => !busy && void isTrue(id)}>{busy === `true:${id}` ? "Saving" : "Yes, it is true"}</Button>}>{!holds(line, words) && <span className="mb-1 block text-ink">“{line}”</span>}I put it in new words, and Your work does not say it clearly. If it is not true, change it on the page.</Note>
      ))}
      {problem?.path === path && <Note kind="problem" title={problem.text} className="mb-3" />}
      {text.trim() && (<>
        <div className="flex flex-wrap gap-2">
          {HOW.map(([how, label]) => <Button key={how} size="sm" variant="secondary" aria-disabled={Boolean(busy)} onClick={() => void ask(how)}>{busy === how ? "Writing" : label}</Button>)}
        </div>
        {(bare || early || long > 7) && !here && !typing && <p className="mt-3 text-sm text-careful">{[long > 7 && `It has ${long} words. Seven or fewer are read in one look.`, bare && "It has no number.", early && (row.rows > 1 ? "More than half of its second row is empty." : "Nearly half of its row is empty.")].filter(Boolean).join(" ")}</p>}
        <p role="status" className={cn("text-sm text-quiet", (writing || here?.ways.length === 0) && "mt-3")}>{writing ? "I write a few ways to say it, and check each against Your work. About ten seconds." : here?.ways.length ? <span className="sr-only">{here.ways.length === 1 ? "1 other way" : `${here.ways.length} other ways`} to pick from.</span> : here ? "I found no better way that Your work backs up. If there is more to this work, tell me." : ""}</p>
        {here && here.ways.length > 0 && (
          <fieldset className="mt-3">
            <legend className="sr-only">Pick one. It goes on the page at once.</legend>
            {options.map((way, i) => (
              <label key={way.text} className="row flex cursor-pointer gap-3 text-sm has-checked:bg-wash">
                <input type="radio" name="way" checked={way.text === text} onChange={() => onUse(path, way.text)} className="mt-1 size-4 shrink-0 accent-accent" />
                <span className="min-w-0">{plain(way.text)}<span className={cn("block text-xs", way.unsure ? "text-careful" : "text-quiet")}>{i === 0 ? "As it was" : way.unsure ? "New words: use it only if it is true" : null}</span></span>
              </label>
            ))}
          </fieldset>
        )}
        {telling === path ? <TellMore key={path} name={`line-more-${n ?? "approved"}-${path}`} label={bare ? "What changed because of this work, and by how much?" : "What else is true about this work?"} busy={busy} onTell={(words) => ask("stronger", words)} onClose={() => setTelling(null)} />
          : path !== "candidate.title" && <button type="button" onClick={() => setTelling(path)} className="link mt-2 min-h-8 text-sm finger:min-h-11">Tell me more about this work</button>}
      </>)}
      {add}
    </section>
  );
}

/** What they add about the work of one line. Each line has its own words, so what is meant for one never goes to another. */
function TellMore({ name, label, busy, onTell, onClose }: { name: string; label: string; busy: string | null; onTell: (words: string) => Promise<boolean>; onClose: () => void }) {
  const [words, setWords] = useDraft(name);
  const tell = async () => { if (words.trim() && await onTell(words.trim())) { setWords(""); onClose(); } };
  return (
    <form onSubmit={(event) => { event.preventDefault(); void tell(); }} onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); onClose(); } }} className="mt-4">
      <Field label={label} hint="How it was before, how many people used it, how you did it. Only what you know. I keep it under Your work.">
        <Textarea required rows={2} autoFocus readOnly={busy === "told"} value={words} onChange={(event) => setWords(event.target.value)} className="field-sizing-content min-h-0 text-sm" />
      </Field>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button type="submit" size="sm" variant="secondary" aria-disabled={Boolean(busy)}>{busy === "told" ? "Writing" : "Save, and write the line with it"}</Button>
        <Button size="sm" variant="ghost" onClick={onClose}>Cancel</Button>
      </div>
    </form>
  );
}

/** The lines I would ask about first. Each opens above, where they can tell me more. */
export function BareLines({ cv, onPick }: { cv: Cv; onPick: (path: string) => void }) {
  const bare = withoutFigure(cv);
  if (!bare.length) return null;
  return (
    <section className="pt-6">
      <h2 className="px-5 text-base font-semibold">Lines without a number</h2>
      <p className="px-5 text-sm text-quiet">A number is what a reader remembers. Open a line, and tell me more if you know one.</p>
      <ul role="list" className="mt-1 px-2">
        {bare.slice(0, 5).map(({ path, text }) => <li key={path}><button type="button" onClick={() => onPick(path)} className="row block w-full text-left text-sm"><span className="line-clamp-2">{plain(text)}</span></button></li>)}
      </ul>
    </section>
  );
}
