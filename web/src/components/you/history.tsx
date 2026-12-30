"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { DeleteButton } from "@/components/interviews/delete-button";
import { Button } from "@/components/ui/button";
import { Changed } from "@/components/ui/changed";
import { Fold } from "@/components/ui/fold";
import { Note } from "@/components/ui/note";
import { sends } from "@/components/ui/press";
import { onSaveKey } from "@/lib/use-mac";
import { useOpener } from "@/lib/use-opener";
import { unfold, useRewrite } from "@/lib/use-rewrite";
import { useRouter } from "@/lib/use-router";
import { fieldsOf, isJobs, NotLikeThat, withFields, wordsOf } from "@/lib/you/fields.mjs";
import { apart } from "@/lib/you/history.mjs";
import type { Old } from "@/lib/you/types";
import { Change } from "./change";
import { send } from "./post";
import { StillOld } from "./still-old";
import { WorkFields, type Shown } from "./work-fields";

type Item = { title: string; sub: string; text: string };
/** `still`: what the CV they approved says that their history does not say any more. `cvs`: how many are printed again. */
type Saved = { still: string[]; old: Old[]; cvs: number; /** They took it out. */ gone?: boolean };
/** Lines of the file as somebody reads them. */
const readable = (text: string, part: string) => fieldsOf(text, part).map(({ value }) => value).filter(Boolean).join("\n");

/** Everything in their history, part by part. Each thing opens where it stands, to change it or take it out. `shut`: I cannot read every letter of the file, so nothing here opens. `waits`: lines I found stand above and are looked at first, so their jobs start closed. */
export function History({ parts, shut, waits }: { parts: { name: string; items: Item[] }[]; shut: boolean; waits: boolean }) {
  const [saved, setSaved] = useState<Saved | null>(null);
  // The box they saved in was long, and what I say about it stands above it.
  const said = useRef<HTMLDivElement>(null);
  useEffect(() => { if (saved) said.current?.scrollIntoView({ block: "nearest" }); }, [saved]);
  const first = parts.find(({ name }) => isJobs(name));
  return (
    <>
      <div ref={said} role="status" className="scroll-mt-6">{saved && (
        <Note kind="good" className="mb-4 max-w-reading" title={saved.gone ? "Deleted." : "Saved."}>
          {saved.cvs > 0 && !saved.still.length && <p>I am {saved.gone ? "taking it off" : "putting it on"} {saved.cvs === 1 ? "your CV" : `your ${saved.cvs} unsent CVs`} now.</p>}
          {saved.still.length > 0 ? <p>The CV you start from still says “{wordsOf(saved.still[0])}”{saved.still.length > 1 ? " and more of it" : ""}. <Link href="/you/cv" className="link">Change it there too</Link></p> : saved.gone ? "I do not use it any more." : "I use the new words from now on."}
        </Note>
      )}</div>
      {saved && saved.old.length > 0 && <StillOld key={JSON.stringify(saved.old)} old={saved.old} className="mb-4 max-w-reading" />}
      {parts.map((part, n) => (
        <Fold key={`${part.name} ${parts.slice(0, n).filter(({ name }) => name === part.name).length}`} open={part === first && !waits} title={<h3>{part.name || "At the top of your file"}</h3>} side={part.items.length > 1 && part.items.length}>
          <ul role="list" className="rows max-w-reading">{part.items.map((item, i) => <Thing key={`${item.title} ${part.items.slice(0, i).filter(({ title }) => title === item.title).length}`} part={part.name} item={item} beside={apart(parts, part.name, item)} shut={shut} onSaved={setSaved} />)}</ul>
        </Fold>
      ))}
    </>
  );
}

/** `beside`: what tells it from the ones that look the same. */
function Thing({ part, item, beside: { nth, others, twin }, shut, onSaved }: { part: string; item: Item; beside: ReturnType<typeof apart>; shut: boolean; onSaved: (saved: Saved) => void }) {
  const router = useRouter();
  // Two jobs at one company have the same title, and each keeps its own words. The dot in `sub` is in the name of what they typed and did not save yet, so only the page says it with a comma.
  const { text, from, write, drop, open, setOpen } = useRewrite(`fields-${part}-${item.title}-${item.sub}${twin ? `-${twin}` : ""}`, item.text);
  const fields = text === from ? fieldsOf(from, part) : JSON.parse(text) as Shown[];
  const [state, setState] = useState<{ saving: boolean; problem?: string; now?: string }>({ saving: false });
  const edit = useOpener(open);
  /** Words typed while it saves would not be in what is saved, and the box closes over them. So they do not show either. The state comes too late for this: `sends` waits for the end. */
  const sending = useRef(false);
  const done = (saved?: Saved) => { drop(); setOpen(false); setState({ saving: false }); if (saved) onSaved(saved); router.refresh(); };
  const save = async (was = from) => {
    let next: string;
    try { next = withFields(from, fields, part); } catch (err) {
      if (!(err instanceof NotLikeThat)) throw err;
      return setState({ saving: false, problem: err.message });
    }
    if (next === was) return done();
    setState({ saving: true });
    sending.current = true;
    const { data, error, now } = await send<Saved>("/api/you/work", { part, title: item.title, was, text: next, exact: true, nth, others }, "PATCH");
    sending.current = false;
    if (data) done(data);
    else setState({ saving: false, problem: error, now });
  };
  if (!open || shut) {
    return (
      <li className="group flex items-baseline justify-between gap-6">
        <div className="min-w-0">
          <p className="line-clamp-2 font-medium wrap-anywhere">{item.title}</p>
          {item.sub && <p className="line-clamp-2 text-sm text-quiet wrap-anywhere">{item.sub.replaceAll(" · ", ", ")}</p>}
        </div>
        {!shut && <Change ref={edit} aria-label={`Edit: ${item.title}`} onClick={() => setOpen(true)}>Edit</Change>}
      </li>
    );
  }
  return (
    <li>
      <form ref={unfold} aria-label={item.title} onSubmit={sends(() => save())} onKeyDown={(event) => { const form = event.currentTarget; if (event.key === "Escape") setOpen(false); onSaveKey(event, () => { if (!state.saving) form.requestSubmit(); }); }} className="py-3">
        <WorkFields fields={fields} part={part} onChange={(now) => { if (!sending.current) write(JSON.stringify(now)); }} />
        {state.now !== undefined ? <Changed now={readable(state.now, part)} onMine={() => void save(state.now)} onOther={() => done()} /> : state.problem && <p role="alert" className="mt-4 text-sm font-medium text-problem">{state.problem}</p>}
        <div className="mt-4 flex flex-wrap gap-2">
          <Button type="submit" variant="secondary" disabled={state.saving}>{state.saving ? "Saving" : "Save"}</Button>
          <Button variant="ghost" onClick={() => { drop(); setOpen(false); setState({ saving: false }); }}>Cancel</Button>
          <DeleteButton url="/api/you/work" body={{ part, title: item.title, was: item.text, nth, others }} onDeleted={(answer) => done({ ...(answer as Saved), gone: true })} onProblem={(problem) => setState({ saving: false, problem })} />
        </div>
      </form>
    </li>
  );
}
