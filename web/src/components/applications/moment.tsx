import { useEffect, useRef } from "react";
import { Button } from "@/components/ui/button";
import { unnamed } from "@/lib/applications.mjs";

/** The two buttons on a green panel. */
export const GREEN_MAIN = "bg-action-ink text-action not-disabled:not-aria-disabled:hover:bg-action-ink";
export const GREEN_QUIET = "text-inherit not-disabled:not-aria-disabled:hover:bg-white/12 not-disabled:not-aria-disabled:hover:text-inherit dark:not-disabled:not-aria-disabled:hover:bg-black/8";

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** They signed. It is the best moment of the whole search, and the only time the largest panel is green, so nothing else is on the page. `rests`: what was running has ended. */
export function Signed({ company, took, rests, saving, onUndo, onNext }: { company: string; took: { applications: number; conversations: number } | null; rests: boolean; saving: boolean; onUndo: () => void; onNext: () => void }) {
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => title.current?.focus(), []);
  return (
    <div className="panel moment flex min-h-panel flex-col justify-center bg-action text-action-ink">
      <h1 ref={title} tabIndex={-1} className="hyphens-auto text-balance break-words text-3xl [hyphenate-limit-chars:14_5_4] font-semibold focus-visible:outline-none!">{unnamed(`You signed with ${company}.`)}</h1>
      <p className="mt-3 max-w-sentence text-pretty">Congratulations.{took && ` It took ${plural(took.applications, "application")} and ${plural(took.conversations, "conversation")}.`} {rests ? "I have stopped looking, and I keep everything you have." : "I keep everything you have."}</p>
      <div className="mt-6 flex flex-wrap items-center gap-2">
        <Button className={GREEN_MAIN} onClick={onNext}>See what comes next</Button>
        <Button variant="ghost" disabled={saving} onClick={onUndo} className={GREEN_QUIET}>Undo</Button>
      </div>
    </div>
  );
}
