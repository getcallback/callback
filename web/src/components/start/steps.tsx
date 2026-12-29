import { Check } from "lucide-react";
import { cn } from "@/lib/cn";

/** What I am doing now, one line for each part, ticked as it is really done. A dot breathes beside the part I am at, and a ring stands beside what is not done. `done`: null when the rest of it is theirs. */
export function Steps({ steps, stopped, className }: { steps: { words: React.ReactNode; done: boolean | null }[]; stopped: boolean; className?: string }) {
  return (
    <ul role="list" aria-live="polite" className={cn("mt-6 space-y-3", className)}>
      {steps.map(({ words, done }, i) => (
        <li key={i} className="flex gap-3">
          <span aria-hidden className="grid h-lh w-5 shrink-0 place-items-center">{done ? <Check className="size-5 text-good" /> : done === false && !stopped ? <span className="size-2 animate-breathe rounded-full bg-accent" /> : <span className="size-4 rounded-full border-2 border-edge" />}</span>
          <span className={cn("letters min-w-0", done && "text-quiet")}>{words}{done === false && stopped && <span className="sr-only">, not done</span>}</span>
        </li>
      ))}
    </ul>
  );
}
