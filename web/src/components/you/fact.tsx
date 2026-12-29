"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Changed } from "@/components/ui/changed";
import { Input, Textarea } from "@/components/ui/field";
import { useRouter } from "@/lib/use-router";
import { onSaveKey } from "@/lib/use-mac";
import { useOpener } from "@/lib/use-opener";
import { unfold, useRewrite } from "@/lib/use-rewrite";
import { Change } from "./change";

type Value = string | string[];
/** Null when it is saved. `now`: what it is since it was changed somewhere else, and then nothing was saved. */
export type Refused = { error: string; now?: string } | null;

/** One thing the agent knows, said in plain words and changed where it stands. `from`: what it said when they began. */
export function Fact({ says, hint, note, missing, value, long, names, children, save, onOpen }: {
  says: string; hint: string; note?: string; missing: string; value: Value; long?: boolean; /** Short names, which read as one sentence. */ names?: boolean; children?: React.ReactNode; save: (value: Value, from: string) => Promise<Refused>; onOpen?: () => void;
}) {
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<Refused>(null);
  const list = Array.isArray(value);
  const lines = list ? value : value ? [value] : [];
  const { text, from, write, drop, open, setOpen } = useRewrite(`fact-${says}`, lines.join("\n"));
  const router = useRouter();
  const change = useOpener(open);

  const close = () => { drop(); setOpen(false); setProblem(null); };
  const submit = async (began = from) => {
    setSaving(true);
    const refused = await save(list ? text.split("\n") : text, began);
    setSaving(false);
    if (refused) setProblem(refused);
    else close();
  };
  const id = `fact-${says.toLowerCase().replace(/\W+/g, "-")}`;
  const field = { id, autoFocus: true, value: text, "aria-describedby": problem ? `${id}-wrong ${id}-hint` : `${id}-hint`, "aria-invalid": problem ? true : undefined, onChange: (e: { target: { value: string } }) => write(e.target.value) };

  return (
    <div className="group grid items-baseline gap-x-6 gap-y-1 @sentence:grid-cols-names">
      <dt className="text-sm text-quiet">
        {open ? <label htmlFor={id}>{says}</label> : says}
        {note && <span className="ml-2 text-xs @sentence:ml-0 @sentence:block">{note}</span>}
      </dt>
      <dd className="min-w-0">
        {open ? (
          <form ref={unfold} onSubmit={(e) => { e.preventDefault(); void submit(); }} onKeyDown={(e) => { if (e.key === "Escape") close(); onSaveKey(e, () => { if (!saving) void submit(); }); }}>
            {list ? <Textarea {...field} rows={Math.min(14, Math.max(3, lines.length + 1))} className="field-sizing-content" /> : long ? <Textarea {...field} className="field-sizing-content" /> : <Input {...field} />}
            <p id={`${id}-hint`} className="mt-1 text-xs text-quiet">{hint}</p>
            {problem?.now !== undefined ? <Changed now={problem.now} onMine={() => void submit(problem.now)} onOther={() => { close(); router.refresh(); }} /> : problem && <p id={`${id}-wrong`} role="alert" className="mt-1 text-sm font-medium text-problem">{problem.error}</p>}
            <div className="mt-3 flex gap-2">
              <Button type="submit" variant="secondary" disabled={saving}>{saving ? "Saving" : "Save"}</Button>
              <Button variant="ghost" onClick={close}>Cancel</Button>
            </div>
          </form>
        ) : (
          <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-3">
            {!lines.length ? <p className="text-quiet">{missing}</p>
              : names ? <p className="min-w-0 flex-1 basis-40 break-words">{lines.join(lines.some((line) => line.includes(",")) ? "; " : ", ")}</p>
              : <ul role="list" className="min-w-0 flex-1 basis-40 space-y-1 break-words">{lines.map((line) => <li key={line}>{line}</li>)}</ul>}
            <Change ref={change} onClick={() => { onOpen?.(); setOpen(true); }} aria-label={`${lines.length ? "Change" : "Tell me"}: ${says}`}>{lines.length ? "Change" : "Tell me"}</Change>
          </div>
        )}
        {!open && children}
      </dd>
    </div>
  );
}
