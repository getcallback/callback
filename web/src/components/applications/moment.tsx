import { useEffect, useRef } from "react";
import { Button } from "@/components/ui/button";
import { unnamed } from "@/lib/applications.mjs";

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** They signed. It is the best moment of the whole search, so nothing else is on the page. `rests`: what was running has ended. */
export function Signed({ company, took, rests, saving, onUndo, onNext }: { company: string; took: { applications: number; conversations: number } | null; rests: boolean; saving: boolean; onUndo: () => void; onNext: () => void }) {
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => title.current?.focus(), []);
  return (
    <div className="panel moment flex min-h-panel flex-col justify-center">
      <h2 ref={title} tabIndex={-1} className="hyphens-auto text-balance break-words text-3xl [hyphenate-limit-chars:14_5_4] font-semibold">{unnamed(`You signed with ${company}.`)}</h2>
      <p className="mt-3 text-pretty text-quiet">Congratulations.{took && ` It took ${plural(took.applications, "application")} and ${plural(took.conversations, "conversation")}.`} {rests ? "I have stopped looking. Everything stays here." : "Everything stays here."}</p>
      <div className="mt-6 flex flex-wrap items-center gap-2">
        <Button onClick={onNext}>See what comes next</Button>
        <Button variant="ghost" disabled={saving} onClick={onUndo}>Undo</Button>
      </div>
    </div>
  );
}
