"use client";

import { useId, useRef } from "react";
import { flushSync } from "react-dom";
import { X } from "lucide-react";
import { Field, Input, Textarea } from "@/components/ui/field";
import { Press } from "@/components/ui/press";
import { cn } from "@/lib/cn";
import { letterOn } from "@/lib/commands.mjs";
import { isJobs, type Field as One } from "@/lib/you/fields.mjs";

/** One field on the page. `gone`: they took this line out. It goes when they save. */
export type Shown = One & { gone?: boolean };
type At = { one: Shown; i: number };

const SHORT = ["company", "place", "role", "dates", "name", "kind", "part"];
const DEEP = ["", "pl-6", "pl-12"];
/** What each one is called, by the part of their history it stands in. */
function labelOf({ kind, name }: Shown, part: string) {
  if (kind === "about") return /skill|language/i.test(part) ? "What belongs to it" : "What it is";
  return name ?? { company: "Company", place: "Place", role: "Job title", dates: "Dates", name: "Name", kind: "Kind or year", part: "Another title or project there", line: "What it says", text: "In a sentence", raw: "Written another way in your file" }[kind];
}

/** One thing they did, in fields. Nobody has to know how the file writes it. `part`: the name of the part it stands in. */
export function WorkFields({ fields, part, onChange }: { fields: Shown[]; part: string; onChange: (fields: Shown[]) => void }) {
  const set = (i: number, value: string) => onChange(fields.map((one, at) => (at === i ? { ...one, value } : one)));
  // Lines that follow each other are one list.
  const groups = fields.reduce<At[][]>((all, one, i) => {
    if (one.kind === "line" && all.at(-1)?.[0].one.kind === "line") all.at(-1)!.push({ one, i });
    else all.push([{ one, i }]);
    return all;
  }, []);
  const job = isJobs(part) && fields[0]?.kind === "company";
  const headed = fields.length > 1 && fields[0]?.kind !== "line";
  return (
    <div className="grid grid-cols-1 gap-4 @sentence:grid-cols-2">
      {groups.map((group) => {
        const [{ one, i }] = group;
        const label = labelOf(one, part);
        if (one.kind === "line") return <Lines key={i} label={job ? "What you did" : headed ? "More about it" : label} more={headed} group={group} fields={fields} onChange={onChange} />;
        if (SHORT.includes(one.kind)) return <Field key={i} label={label} className={one.kind === "part" ? "@sentence:col-start-1" : undefined}><Input value={one.value} placeholder={one.kind === "dates" ? "Jan 2022 - Mar 2024" : undefined} onChange={(event) => set(i, event.target.value)} /></Field>;
        const raw = one.kind === "raw";
        return <Field key={i} label={label} hint={raw ? "I show this as it stands there, and keep it that way." : undefined} className="col-span-full"><Textarea value={one.value} onChange={(event) => set(i, event.target.value)} className={cn("min-h-0 field-sizing-content text-sm", raw && "code")} /></Field>;
      })}
      {job && !fields.some(({ kind }) => kind === "line") && <Lines label="What you did" more group={[]} fields={fields} onChange={onChange} />}
    </div>
  );
}

/** The lines of one list. Enter starts a new one, a list they paste becomes one line each, and Backspace in an empty one takes it away. */
function Lines({ label, more, group, fields, onChange }: { label: string; more: boolean; group: At[]; fields: Shown[]; onChange: (fields: Shown[]) => void }) {
  const id = useId();
  const list = useRef<HTMLUListElement>(null);
  const shown = group.filter(({ one }) => !one.gone);
  /** The first line of a thing with lines under it, such as a degree with its thesis, goes only with all of it. */
  const stays = (i: number) => shown.length < 2 || (i === 0 && Boolean(fields.slice(1).find(({ gone }) => !gone)?.deep));
  /** Change the lines and go to one of them, before the next key is read: what they type at once belongs to the new line. */
  const show = (row: number, now: Shown[]) => {
    flushSync(() => onChange(now));
    const box = list.current?.querySelectorAll("textarea")[Math.max(0, row)];
    box?.focus();
    box?.setSelectionRange(box.value.length, box.value.length);
  };
  /** A browser takes back letters, and knows nothing of a line that came or went. So ⌘Z right after that brings back the lines from before it. */
  const steps = useRef<{ was: Shown[]; row: number; now: string }[]>([]);
  const goTo = (row: number, now: Shown[]) => {
    const at = [...list.current!.children].findIndex((line) => line.contains(document.activeElement));
    steps.current.push({ was: fields, row: at < 0 ? shown.length - 1 : at, now: JSON.stringify(now) });
    show(row, now);
  };
  const takeBack = (event: React.KeyboardEvent) => {
    const last = steps.current.at(-1);
    if (letterOn(event) !== "z" || event.shiftKey || !(event.metaKey || event.ctrlKey) || last?.now !== JSON.stringify(fields)) return;
    event.preventDefault();
    steps.current.pop();
    show(last.row, last.was);
  };
  const write = (row: number, value: string) => {
    const { one, i } = shown[row];
    const [first, ...others] = value.split(/\r?\n/).map((line, at) => (at ? line.replace(/^\s*[-*+•]\s+/, "") : line));
    const now = fields.toSpliced(i, 1, { ...one, value: first }, ...others.map((line) => ({ at: null, kind: "line" as const, value: line, deep: one.deep })));
    if (others.length) goTo(row + others.length, now); else onChange(now);
  };
  const remove = (row: number) => {
    const { one, i } = shown[row];
    goTo(row - 1, one.at === null ? fields.toSpliced(i, 1) : fields.with(i, { ...one, value: "", gone: true }));
  };
  const add = () => goTo(shown.length, fields.toSpliced((group.at(-1)?.i ?? fields.length - 1) + 1, 0, { at: null, kind: "line", value: "", deep: shown.at(-1)?.one.deep }));
  return (
    <div role="group" aria-labelledby={id} onKeyDown={takeBack} className="col-span-full">
      <p id={id} className="text-sm font-medium">{label}</p>
      <div className="mt-2 rounded-xl border border-edge">
        <ul role="list" ref={list}>
          {shown.map(({ one, i }, row) => (
            <li key={i} className={cn("group flex items-start gap-1 border-b border-line p-1", !more && row === shown.length - 1 && "border-b-0", DEEP[one.deep ?? 0])}>
              {/* The microphone shows in the line they are in. In every line it would be a column of them. */}
              <div className="min-w-0 flex-1 not-focus-within:[&_button]:invisible">
                <Textarea aria-label={shown.length > 1 ? `${label}, line ${row + 1} of ${shown.length}` : label} rows={1} value={one.value} onChange={(event) => write(row, event.target.value)} onKeyDown={(event) => { if (event.key === "Backspace" && !one.value && !stays(i)) { event.preventDefault(); remove(row); } }} className="min-h-10 resize-none rounded-lg border-transparent bg-transparent px-3 py-2 field-sizing-content text-sm hover:border-transparent finger:min-h-11" />
              </div>
              {!stays(i) && <Press type="button" aria-label={`Remove line ${row + 1}`} onClick={() => remove(row)} className="press grid size-9 shrink-0 place-content-center rounded-lg text-quiet opacity-0 hover:bg-fill hover:text-ink focus-visible:opacity-100 group-focus-within:opacity-100 group-hover:opacity-100 finger:size-11 finger:opacity-100"><X aria-hidden className="size-4" /></Press>}
            </li>
          ))}
        </ul>
        {more && <button type="button" onClick={add} className="press block min-h-10 w-full rounded-xl px-4 text-left text-sm font-medium text-quiet hover:bg-fill hover:text-ink focus-visible:-outline-offset-2 finger:min-h-11">Add a line</button>}
      </div>
    </div>
  );
}
