import { Check } from "lucide-react";
import { cn } from "@/lib/cn";

/** What I am doing now, one line for each part, ticked as it is really done. A dot breathes beside the part I am at. `done`: null when the rest of it is theirs. */
export function Steps({ steps, stopped, className }: { steps: { words: React.ReactNode; done: boolean | null }[]; stopped: boolean; className?: string }) {
  return (
    <ul aria-live="polite" className={cn("mt-6 space-y-3", className)}>
      {steps.map(({ words, done }, i) => (
        <li key={i} className="flex gap-3">
          <span aria-hidden className="grid h-lh w-5 shrink-0 place-items-center">{done ? <Check className="size-5 text-good" /> : done === false && !stopped && <span className="size-2 animate-breathe rounded-full bg-accent" />}</span>
          <span className={cn("min-w-0", done && "text-quiet")}>{words}</span>
        </li>
      ))}
    </ul>
  );
}
