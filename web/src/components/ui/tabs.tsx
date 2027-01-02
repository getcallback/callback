"use client";

import { useLayoutEffect, useRef } from "react";
import { cn } from "@/lib/cn";

/** A few views of one list, side by side. The one on show is a small raised key. The view is there at once, and the key slides to it, so the eye sees where it went. */
export function Tabs<Id extends string>({ label, value, options, onChange, className }: { label: string; value: Id; options: [Id, string][]; onChange: (id: Id) => void; className?: string }) {
  const thumb = useRef<HTMLSpanElement>(null);
  const was = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const [from, now] = [was.current, thumb.current?.parentElement ?? null];
    was.current = now;
    // Not to or from another row of them, where it would fly across a name.
    if (!from || !now || from === now || from.offsetTop !== now.offsetTop || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const left = from.offsetLeft - now.offsetLeft;
    thumb.current!.animate([{ left: `${left}px`, right: `${now.offsetWidth - from.offsetWidth - left}px` }, { left: "0px", right: "0px" }], { duration: 260, easing: "cubic-bezier(0.3, 1.2, 0.4, 1)" });
  }, [value]);
  return (
    <div role="group" aria-label={label} className={cn("isolate inline-flex flex-wrap gap-1 rounded-xl bg-fill p-1 shadow-well", className)}>
      {options.map(([id, name]) => (
        <button key={id} type="button" aria-pressed={id === value} onClick={() => onChange(id)} className={cn("relative min-h-8 rounded-lg px-3 text-sm font-medium finger:min-h-11", id === value ? "text-ink" : "press text-quiet hover:text-ink")}>
          {id === value && <span ref={thumb} aria-hidden className="absolute inset-0 -z-10 rounded-lg bg-key shadow-key" />}
          {name}
        </button>
      ))}
    </div>
  );
}
