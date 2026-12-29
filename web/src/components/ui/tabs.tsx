"use client";

import { cn } from "@/lib/cn";

/** A few views of one list, side by side. The one on show is a small raised sheet. */
export function Tabs<Id extends string>({ label, value, options, onChange, className }: { label: string; value: Id; options: [Id, string][]; onChange: (id: Id) => void; className?: string }) {
  return (
    <div role="group" aria-label={label} className={cn("inline-flex flex-wrap gap-1 rounded-xl bg-fill p-1", className)}>
      {options.map(([id, name]) => (
        <button key={id} type="button" aria-pressed={id === value} onClick={() => onChange(id)} className={cn("press min-h-8 rounded-lg px-3 text-sm font-medium finger:min-h-11", id === value ? "bg-raised text-ink shadow-ring" : "text-quiet hover:text-ink")}>{name}</button>
      ))}
    </div>
  );
}
