"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Changed } from "@/components/ui/changed";
import { Input, Textarea } from "@/components/ui/field";
import { useRouter } from "@/lib/use-router";
import { useOpener } from "@/lib/use-opener";
import { unfold, useRewrite } from "@/lib/use-rewrite";

type Value = string | string[];
/** Null when it is saved. `now`: what it is since it was changed somewhere else, and then nothing was saved. */
export type Refused = { error: string; now?: string } | null;

/** A long list reads better as a sentence than as a column. */
const COLUMN_MAX = 8;

/** One thing the agent knows, said in plain words and changed where it stands. `from`: what it said when they began. */
export function Fact({ says, hint, note, missing, value, long, children, save, onOpen }: {
  says: string; hint: string; note?: string; missing: string; value: Value; long?: boolean; children?: React.ReactNode; save: (value: Value, from: string) => Promise<Refused>; onOpen?: () => void;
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
    <div className="grid items-baseline gap-x-6 gap-y-1 sm:grid-cols-names">
      <dt className="text-sm text-quiet">
        {open ? <label htmlFor={id}>{says}</label> : says}
        {note && <span className="block text-xs">{note}</span>}
      </dt>
      <dd className="min-w-0">
        {open ? (
          <form ref={unfold} onSubmit={(e) => { e.preventDefault(); void submit(); }} onKeyDown={(e) => { if (e.key === "Escape") close(); }}>
            {list ? <Textarea {...field} rows={Math.min(14, Math.max(3, lines.length + 1))} className="field-sizing-content" /> : long ? <Textarea {...field} className="field-sizing-content" /> : <Input {...field} />}
            <p id={`${id}-hint`} className="mt-1 text-xs text-quiet">{hint}</p>
            {problem?.now !== undefined ? <Changed now={problem.now} onMine={() => void submit(problem.now)} onOther={() => { close(); router.refresh(); }} /> : problem && <p id={`${id}-wrong`} role="alert" className="mt-1 text-sm font-medium text-problem">{problem.error}</p>}
            <div className="mt-3 flex gap-2">
              <Button type="submit" variant="secondary" disabled={saving}>{saving ? "Saving" : "Save"}</Button>
              <Button variant="ghost" onClick={close}>Cancel</Button>
            </div>
          </form>
        ) : (
          <div className="flex items-baseline justify-between gap-6">
            {!lines.length ? <p className="text-quiet">{missing}</p>
              : lines.length > COLUMN_MAX ? <p className="min-w-0 break-words">{lines.join(", ")}</p>
              : <ul className="min-w-0 space-y-1 break-words">{lines.map((line) => <li key={line}>{line}</li>)}</ul>}
            <button ref={change} type="button" onClick={() => { onOpen?.(); setOpen(true); }} aria-label={`${lines.length ? "Change" : "Tell me"}: ${says}`} className="-my-2 min-h-11 link shrink-0 text-sm">
              {lines.length ? "Change" : "Tell me"}
            </button>
          </div>
        )}
        {!open && children}
      </dd>
    </div>
  );
}
