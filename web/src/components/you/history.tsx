"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { DeleteButton } from "@/components/interviews/delete-button";
import { Button } from "@/components/ui/button";
import { Changed } from "@/components/ui/changed";
import { Field, Textarea } from "@/components/ui/field";
import { Fold } from "@/components/ui/fold";
import { Note } from "@/components/ui/note";
import { useOpener } from "@/lib/use-opener";
import { unfold, useRewrite } from "@/lib/use-rewrite";
import { useRouter } from "@/lib/use-router";
import type { Old } from "@/lib/you/types";
import { send } from "./post";
import { StillOld } from "./still-old";

type Item = { title: string; sub: string; text: string };
/** `still`: what the CV they approved says that their history does not say any more. `cvs`: how many are printed again. */
type Saved = { still: string[]; old: Old[]; cvs: number; /** They took it out. */ gone?: boolean };

/** Everything in their history, part by part. Each thing opens where it stands, to change it or take it out. */
export function History({ parts }: { parts: { name: string; items: Item[] }[] }) {
  const [saved, setSaved] = useState<Saved | null>(null);
  // The box they saved in was long, and what I say about it stands above it.
  const said = useRef<HTMLDivElement>(null);
  useEffect(() => { if (saved) said.current?.scrollIntoView({ block: "nearest" }); }, [saved]);
  return (
    <>
      <div ref={said} role="status" className="scroll-mt-6">{saved && (
        <Note kind="good" className="mb-4 max-w-reading" title={saved.gone ? "Deleted." : "Saved."}>
          {saved.cvs > 0 && !saved.still.length && <p>I am {saved.gone ? "taking it off" : "putting it on"} {saved.cvs === 1 ? "your CV" : `your ${saved.cvs} unsent CVs`} now.</p>}
          {saved.still.length > 0 ? <p>The CV you start from still says “{saved.still[0]}”{saved.still.length > 1 ? " and more of it" : ""}. <Link href="/you/cv" className="link">Change it there too</Link></p> : saved.gone ? "I do not use it any more." : "I use the new words from now on."}
        </Note>
      )}</div>
      {saved && saved.old.length > 0 && <StillOld key={JSON.stringify(saved.old)} old={saved.old} className="mb-4 max-w-reading" />}
      {parts.map(({ name, items }) => (
        <Fold key={name} title={<h3>{name}</h3>} side={items.length}>
          <ul className="rows max-w-reading">{items.map((item, i) => <Thing key={`${item.title} ${items.slice(0, i).filter(({ title }) => title === item.title).length}`} part={name} item={item} onSaved={setSaved} />)}</ul>
        </Fold>
      ))}
    </>
  );
}

function Thing({ part, item, onSaved }: { part: string; item: Item; onSaved: (saved: Saved) => void }) {
  const router = useRouter();
  const { text, from, write, drop, open, setOpen } = useRewrite(`work-${part}-${item.title}`, item.text);
  const [state, setState] = useState<{ saving: boolean; problem?: string; now?: string }>({ saving: false });
  const edit = useOpener(open);
  const done = (saved?: Saved) => { drop(); setOpen(false); setState({ saving: false }); if (saved) onSaved(saved); router.refresh(); };
  const save = async (was = from) => {
    if (text.trim() === was.trim()) return done();
    setState({ saving: true });
    const { data, error, now } = await send<Saved>("/api/you/work", { part, title: item.title, was, text }, "PATCH");
    if (data) done(data);
    else setState({ saving: false, problem: error, now });
  };
  if (!open) {
    return (
      <li className="flex items-baseline justify-between gap-6">
        <div className="min-w-0">
          <p className="line-clamp-2 font-medium wrap-anywhere">{item.title}</p>
          {item.sub && <p className="line-clamp-2 text-sm text-quiet wrap-anywhere">{item.sub}</p>}
        </div>
        <button ref={edit} type="button" aria-label={`Edit: ${item.title}`} onClick={() => setOpen(true)} className="link-alone -my-1 shrink-0 text-sm">Edit</button>
      </li>
    );
  }
  return (
    <li ref={unfold} onKeyDown={(event) => { if (event.key === "Escape") setOpen(false); }}>
      <Field label={item.title} hint="Change the words, or add a line of your own. Leave the signs # and ** where they are.">
        <Textarea autoFocus value={text} onChange={(event) => write(event.target.value)} className="field-sizing-content text-sm" />
      </Field>
      {state.now !== undefined ? <Changed now={state.now} onMine={() => void save(state.now)} onOther={() => done()} /> : state.problem && <p role="alert" className="mt-2 text-sm font-medium text-problem">{state.problem}</p>}
      <div className="mt-4 flex flex-wrap gap-2">
        <Button variant="secondary" disabled={!text.trim() || state.saving} onClick={() => save()}>{state.saving ? "Saving" : "Save"}</Button>
        <Button variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
        <DeleteButton url="/api/you/work" body={{ part, title: item.title, was: item.text }} onDeleted={(answer) => done({ ...(answer as Saved), gone: true })} onProblem={(problem) => setState({ saving: false, problem })} />
      </div>
    </li>
  );
}
