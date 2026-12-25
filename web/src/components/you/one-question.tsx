"use client";

import { useState } from "react";
import { Say } from "@/components/start/say";
import { Title } from "@/components/start/title";
import { Button } from "@/components/ui/button";
import { Note } from "@/components/ui/note";
import { useDraft } from "@/lib/use-draft";
import type { TalkQuestion } from "@/lib/you/types";
import type { useTalk } from "./use-talk";

type Moves = Pick<ReturnType<typeof useTalk>, "busy" | "error" | "act">;

/** One question about their work: say it, type it, or skip it. `place`: how far they are. */
export function OneQuestion({ q, place, first, moved, level, busy, error, act, onBack, onward }: Moves & { q: TalkQuestion; place: string; first: boolean; /** They came here from another question. With a keyboard at hand, the box is then ready to type in. */ moved: boolean; level?: "h1" | "h2"; onBack?: () => void; onward: () => void }) {
  // Kept in this browser until it is saved, so a closed lid in the middle of a sentence loses nothing.
  const [said, setSaid] = useDraft(`talk-${q.id}`, undefined, q.said);
  const [reading, setReading] = useState(false);
  /** No words is "skip". */
  const next = async (words: string) => {
    // Nothing new to say to one they came back to.
    if (words === q.said && q.state !== "open") return onward();
    setReading(Boolean(words));
    const saved = await act({ do: "answer", id: q.id, words });
    setReading(false);
    if (!saved) return;
    setSaid(q.said);
    onward();
  };
  return (
    <div className="animate-settle">
      <div className="mb-3 flex min-h-8 items-center gap-1 text-sm text-quiet">
        {onBack && <Button size="sm" variant="ghost" className="-ml-3" disabled={busy} onClick={onBack}>Back</Button>}
        <span className="tabular-nums">{place}</span>
      </div>
      <Title level={level}>{q.ask}</Title>
      {q.quote && <p className="mt-3 border-l-2 border-line pl-4 text-pretty text-quiet">{q.quote}</p>}
      <div className="mt-4">
        <Say label={q.ask} placeholder="A rough answer is fine" value={said} onChange={setSaid} onSend={() => { if (said.trim() && !busy) void next(said.trim()); }} note={first} autoFocus={moved && matchMedia("(pointer: fine)").matches}>
          {(finish) => <>
            <Button disabled={busy || !said.trim()} onClick={() => { finish(); return next(said.trim()); }}>Next</Button>
            <Button variant="ghost" className="order-last" disabled={busy} onClick={() => { finish(); return next(""); }}>Skip</Button>
          </>}
        </Say>
      </div>
      <p role="status" className="mt-3 min-h-lh text-sm text-quiet">{reading ? "One moment. I am reading that." : ""}</p>
      {error && <Note kind="problem" title={error} className="mt-3" />}
    </div>
  );
}
