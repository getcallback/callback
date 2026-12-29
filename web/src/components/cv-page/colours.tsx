"use client";

import { cn } from "@/lib/cn";
import { readable } from "@/lib/cv-page/design.mjs";

const NAMED = [["#008080", "Teal"], ["#0f5f47", "Green"], ["#1d4ed8", "Blue"], ["#1e3a5f", "Navy"], ["#6d28d9", "Violet"], ["#9d174d", "Berry"], ["#b42318", "Red"], ["#92500c", "Brown"], ["#4b5563", "Grey"], ["#111318", "Black"]];

/** A few colours that print well, and any other that can be read on white paper. */
export function Colours({ value, none, onPick }: { value: string | null; /** What "no colour" is called. */ none: string; /** `trying`: they still move over the colours. */ onPick: (color: string | null, trying?: boolean) => void }) {
  return (
    <div className="flex max-w-64 flex-wrap items-center gap-2 p-1">
      {NAMED.map(([color, name]) => (
        <button key={color} type="button" aria-label={name} title={name} aria-pressed={value === color} onMouseDown={(event) => event.preventDefault()} onClick={() => onPick(color)} className={cn("press size-8 rounded-full border-2 finger:size-11", value === color ? "border-ink" : "border-transparent")} style={{ background: color, boxShadow: "inset 0 0 0 2px var(--raised)" }} />
      ))}
      <label title="Another colour" className="press relative grid size-8 cursor-pointer place-items-center overflow-hidden rounded-full border border-edge text-sm finger:size-11">
        <span aria-hidden>+</span>
        {/* One that is too light for paper is not taken, and the last one stays. */}
        <input type="color" aria-label="Another colour" value={value ?? "#111318"} onChange={(event) => { if (readable(event.target.value)) onPick(event.target.value, true); }} className="absolute inset-0 size-full cursor-pointer opacity-0" />
      </label>
      <button type="button" onMouseDown={(event) => event.preventDefault()} onClick={() => onPick(null)} aria-pressed={value === null} className="press min-h-8 rounded-lg px-2 text-sm text-quiet hover:bg-fill hover:text-ink aria-pressed:bg-fill-strong aria-pressed:text-ink finger:min-h-11">{none}</button>
    </div>
  );
}
