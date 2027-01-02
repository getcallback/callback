"use client";

import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/cn";

/** What I am doing now, one line for each part, ticked as it is really done. A dot breathes at the part I am at, and a ring stands at what is not done. `done`: null when I have not begun it, or the rest of it is theirs. */
export function Steps({ steps, stopped, className }: { steps: { words: React.ReactNode; /** What I am on at this moment. */ more?: string | null; done: boolean | null }[]; stopped: boolean; className?: string }) {
  const shown = useRef(false);
  useEffect(() => { shown.current = true; }, []);
  return (
    <ul role="list" aria-live="polite" className={cn("mt-6", className)}>
      {steps.map(({ words, more, done }, i) => {
        const on = done === false && !stopped;
        return (
          <li key={i} aria-current={on ? "step" : undefined} className="relative flex gap-3 pb-3 last:pb-0">
            {/* The way from one part to the next, as far as I have come. */}
            {i < steps.length - 1 && <span aria-hidden className={cn("absolute bottom-0 left-[0.625rem] top-[1lh] w-px -translate-x-1/2", done ? "bg-accent/40" : "bg-line")} />}
            <span aria-hidden className="grid h-lh w-5 shrink-0 place-items-center">{done ? <Tick draws={shown.current} /> : on ? <span className="grid size-5 place-items-center rounded-full bg-accent/15"><span className="size-2 animate-breathe rounded-full bg-accent" /></span> : <span className="size-4 rounded-full border-2 border-edge" />}</span>
            <span className={cn("letters min-w-0", on ? "font-medium" : done !== false && "text-quiet")}>{words}{more && <span aria-live="off" className="block text-sm font-normal text-quiet">{more}</span>}{done === false && stopped && <span className="sr-only">, not done</span>}</span>
          </li>
        );
      })}
    </ul>
  );
}

/** It draws itself when a part is done while they look on, and stands there at once on a page that opens. */
function Tick({ draws }: { draws: boolean }) {
  const [drawn] = useState(draws);
  return (
    <svg viewBox="0 0 20 20" className="size-5" fill="none">
      <circle cx="10" cy="10" r="10" className="fill-accent/15" />
      <path d="m5.75 10.5 2.75 2.75 5.75-6.25" pathLength={1} strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" className={cn("stroke-accent", drawn && "draws")} />
    </svg>
  );
}
