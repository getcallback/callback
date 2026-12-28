"use client";

import { Mic, Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/field";
import type { useDictation } from "@/components/ui/use-dictation";
import { cn } from "@/lib/cn";
import { clock } from "@/lib/interviews/words.mjs";

/** Say it or type it. The words land in the same box, so either can fix the other. `below` goes between the box and its buttons. */
export function AnswerBox({ label, describedBy, placeholder, value, onChange, dictation, onSend, below, className, children, note = true, speakFirst = false, autoFocus }: {
  label: string; /** What the box is an answer to. */ describedBy?: string; placeholder: string; value: string; onChange: (text: string) => void; dictation: Omit<ReturnType<typeof useDictation>, "start"> & { start: () => unknown }; onSend?: () => void; below?: React.ReactNode; className?: string; children?: React.ReactNode;
  /** Off when where the sound goes has just been said. */
  note?: boolean; /** Speaking is the main thing to do now, so the button for it is the green one. */ speakFirst?: boolean; autoFocus?: boolean;
}) {
  const { box, supported, listening, seconds, problem, way, where, start, stop } = dictation;
  /** The keyboard stays in the box, so Undo takes the last words back too. */
  const stay = (event: React.MouseEvent) => event.preventDefault();
  return (
    <div>
      <Textarea
        ref={box}
        mic={false}
        autoFocus={autoFocus}
        aria-label={label}
        aria-describedby={describedBy}
        placeholder={listening ? "Your words appear here as you speak." : placeholder}
        value={value}
        data-listening={listening || undefined}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
            event.preventDefault();
            onSend?.();
          }
        }}
        className={cn("min-h-64 max-md:min-h-24", className)}
      />
      {below}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {children}
        {supported && (listening
          ? <Button variant="secondary" onMouseDown={stay} onClick={stop}><Square aria-hidden className="size-4 fill-current" /> Stop listening</Button>
          : <Button variant={speakFirst ? "primary" : "secondary"} onClick={() => void start()}><Mic aria-hidden className="size-4" /> {value.trim() ? "Add by speaking" : "Speak"}</Button>)}
      </div>
      {problem && <p role="alert" className="mt-3 text-sm font-medium text-problem">{problem}</p>}
      {/* Under the buttons, so that Stop is where Speak was. */}
      {listening && way === "getting" ? <p role="status" className="mt-3 text-sm font-medium">One moment. {where}</p>
        : listening && <p role="status" className="mt-3 text-sm font-medium">Listening. Take your time, pauses are fine. <span className="tabular-nums" aria-hidden>{clock(seconds)}</span></p>}
      {note && supported && where && !listening && !problem && <p className="mt-3 text-xs text-quiet">{where}</p>}
    </div>
  );
}
