"use client";

import { Mic, Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/field";
import type { useDictation } from "@/components/ui/use-dictation";
import { cn } from "@/lib/cn";
import { clock } from "@/lib/interviews/words.mjs";
import { useCommand } from "@/lib/use-command";

type Dictation = Omit<ReturnType<typeof useDictation>, "start"> & { start: () => unknown };

/** The microphone beside the button that sends. Its two names take the same place. The keyboard stays in the box, so Undo takes the last words back too. `more`: there are words already. */
export function Speak({ dictation: { supported, listening, start, stop }, more }: { dictation: Dictation; more: boolean }) {
  const title = listening ? "Stop listening" : more ? "Add by speaking" : "Speak";
  const press = () => (listening ? stop() : void start());
  const keys = useCommand(supported && { id: "speak", title, key: "shift+mod+m", run: press });
  if (!supported) return null;
  return <Button variant="secondary" aria-keyshortcuts={keys} onMouseDown={(event) => listening && event.preventDefault()} onClick={press}>{listening ? <Square aria-hidden className="size-4 fill-current" /> : <Mic aria-hidden className="size-4" />} {title}</Button>;
}

/** Say it or type it. The words land in the same box, so either can fix the other. `children`: the buttons under it, when they stand there and not at the foot of the screen. */
export function AnswerBox({ label, describedBy, placeholder, value, onChange, dictation, onSend, className, children, note = true, autoFocus }: {
  label: string; /** What the box is an answer to. */ describedBy?: string; placeholder: string; value: string; onChange: (text: string) => void; dictation: Dictation; onSend?: () => void; className?: string; children?: React.ReactNode;
  /** Off when where the sound goes has just been said. */
  note?: boolean; autoFocus?: boolean;
}) {
  const { box, supported, listening, seconds, problem, way, where } = dictation;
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
        className={cn("field-sizing-content min-h-64 @max-reading:min-h-24", className)}
      />
      {children && <div className="mt-3 flex flex-wrap items-center gap-2">{children}<Speak dictation={dictation} more={Boolean(value.trim())} /></div>}
      {problem && <p role="alert" className="mt-3 text-sm font-medium text-problem">{problem}</p>}
      <p role="status" className={listening ? "mt-3 text-sm font-medium" : undefined}>
        {listening && (way === "getting" ? <>One moment. {where}</> : <>Listening. Take your time, pauses are fine. <span className="tabular-nums" aria-hidden>{clock(seconds)}</span></>)}
      </p>
      {note && supported && where && !listening && !problem && <p className="mt-3 text-xs text-quiet">{where}</p>}
    </div>
  );
}
