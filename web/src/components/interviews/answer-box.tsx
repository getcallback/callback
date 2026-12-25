"use client";

import { useEffect } from "react";
import { Mic, Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/field";
import { cn } from "@/lib/cn";
import { clock } from "@/lib/interviews/words.mjs";
import type { useDictation } from "./use-dictation";

/** Say it or type it. The words land in the same box, so either can fix the other. `below` goes between the box and its buttons. */
export function AnswerBox({ label, describedBy, placeholder, value, onChange, dictation, onSend, below, className, children, note = true, autoFocus }: {
  label: string; /** What the box is an answer to. */ describedBy?: string; placeholder: string; value: string; onChange: (text: string) => void; dictation: ReturnType<typeof useDictation>; onSend?: () => void; below?: React.ReactNode; className?: string; children?: React.ReactNode;
  /** Off when where the sound goes has just been said. */
  note?: boolean; autoFocus?: boolean;
}) {
  const { supported, listening, seconds, problem, start, stop } = dictation;
  // Keep the newest words in view while they arrive.
  useEffect(() => {
    if (!listening) return;
    const box = document.querySelector<HTMLTextAreaElement>("textarea[data-listening]");
    if (box) box.scrollTop = box.scrollHeight;
  }, [listening, value]);
  return (
    <div>
      <div className={cn("relative", listening && "outline-3 outline-problem")}>
        {listening && (
          <p role="status" className="flex items-center justify-between bg-problem px-3 py-2 text-sm font-semibold text-page">
            <span>Listening. Take your time, pauses are fine.</span>
            <span className="tabular-nums" aria-hidden>{clock(seconds)}</span>
          </p>
        )}
        <Textarea
          autoFocus={autoFocus}
          aria-label={label}
          aria-describedby={describedBy}
          placeholder={listening ? "Your words appear here as you speak." : placeholder}
          value={value}
          readOnly={listening}
          data-listening={listening || undefined}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
              event.preventDefault();
              onSend?.();
            }
          }}
          className={cn("min-h-64", className)}
        />
      </div>
      {below}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {children}
        {supported && (listening
          ? <Button variant="secondary" onClick={stop}><Square aria-hidden className="size-4 fill-current" /> Stop listening</Button>
          : <Button variant="secondary" onClick={() => start(value)}><Mic aria-hidden className="size-4" /> {value.trim() ? "Add by speaking" : "Speak"}</Button>)}
      </div>
      {problem && <p role="alert" className="mt-3 text-sm font-medium text-problem">{problem}</p>}
      {note && supported && !listening && !problem && <p className="mt-3 text-xs text-quiet">Your browser turns speech into words. In Chrome that means the sound goes to Google.</p>}
    </div>
  );
}
