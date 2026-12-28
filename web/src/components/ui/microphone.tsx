"use client";

import { useEffect, useState } from "react";
import { Mic, Square } from "lucide-react";
import { cn } from "@/lib/cn";
import { Press } from "./press";
import type { useDictation } from "./use-dictation";

const TOLD = "callback:sound";

/**
 * The small microphone in a text box, on the right, where the box leaves room for it. In a long box it stays on the screen.
 * The first time, and when it changes, it says where the sound goes. After that only a screen reader hears that it listens.
 */
export function Microphone({ listening, problem, way, where, start, stop, into }: ReturnType<typeof useDictation> & { /** The name of the box, because a page can have several. */ into?: string }) {
  const [news, setNews] = useState(false);
  useEffect(() => {
    if (!listening || !way) return setNews(false);
    if (localStorage.getItem(TOLD) === way) return;
    localStorage.setItem(TOLD, way);
    setNews(true);
  }, [listening, way]);
  const words = problem ?? (listening && way ? `${way === "getting" ? "One moment." : "Listening."} ${where}` : null);
  return (
    <>
      <span className="pointer-events-none absolute inset-y-0 right-2 finger:right-1">
        {/* The keyboard stays in the box, so the words go where the caret is. */}
        <Press type="button" aria-label={`${listening ? "Stop listening" : "Speak instead of typing"}${into ? `: ${into}` : ""}`} onMouseDown={(event) => event.preventDefault()} onClick={() => (listening ? stop() : void start())} className={cn("press pointer-events-auto sticky top-4 mt-2 grid size-9 place-content-center rounded-lg hover:bg-fill focus-visible:-outline-offset-2 finger:mt-1 finger:size-11", listening ? "text-problem" : "text-quiet hover:text-ink")}>
          {listening ? <Square aria-hidden className="size-4 fill-current" /> : <Mic aria-hidden className="size-4" />}
        </Press>
      </span>
      <span role="status" className={words && (problem || news) ? cn("pointer-events-none absolute right-0 top-full z-20 mt-1 hidden w-max max-w-full rounded-lg bg-raised px-3 py-2 text-xs shadow-float group-focus-within:block", problem && "font-medium text-problem") : "sr-only"}>{words}</span>
    </>
  );
}
