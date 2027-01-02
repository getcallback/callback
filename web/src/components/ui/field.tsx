"use client";

import { createContext, useContext, useEffect, useImperativeHandle, useId, useRef } from "react";
import { ChevronDown, Search as SearchIcon } from "lucide-react";
import { cn } from "@/lib/cn";
import { useCommand } from "@/lib/use-command";
import { Microphone } from "./microphone";
import { useDictation } from "./use-dictation";

/** For a list that saves what they pick at once. On a Mac one letter changes a list that is closed, so a slip of the hand would be saved. Open, it still finds by letters. */
export const noLetters = (event: React.KeyboardEvent) => { if (event.key.length === 1 && event.key !== " " && !event.metaKey && !event.ctrlKey && !event.altKey) event.preventDefault(); };

/** A list that waits for what was picked stays where the keyboard is, and takes no other choice until then. */
const waits = ({ disabled, onChange }: React.SelectHTMLAttributes<HTMLSelectElement>) => ({ "aria-disabled": disabled || undefined, onChange: disabled ? () => {} : onChange });

const control = "press w-full rounded-xl border border-edge bg-soft px-3 text-base text-ink placeholder:text-quiet hover:border-quiet focus-visible:border-accent focus-visible:outline-4 focus-visible:outline-offset-0 focus-visible:outline-accent/20 disabled:opacity-60 aria-disabled:opacity-60 aria-invalid:border-problem";

/** What stands around a control. Its label alone names it: a hint, an error or a button inside the same label would make a name of many lines. */
const Around = createContext<{ label: string; /** The ids of the label, and of the error and the hint. */ name: string; about?: string; wrong: boolean } | null>(null);

type Said = Pick<React.AriaAttributes, "aria-label" | "aria-describedby" | "aria-invalid">;
/** The name of a control in a field, then what is wrong with it, then its hint. What the control says for itself goes first. */
function useAround(own: Said): React.AriaAttributes {
  const field = useContext(Around);
  if (!field) return {};
  return { "aria-labelledby": own["aria-label"] ? undefined : field.name, "aria-describedby": [own["aria-describedby"], field.about].filter(Boolean).join(" ") || undefined, "aria-invalid": own["aria-invalid"] ?? field.wrong };
}

/** `empty`: the error is only that nothing is there. The keyboard goes to the field itself, which says it, so it is not said on its own as well. */
export function Field({ label, hint, error, empty, children, className }: { label: string; hint?: string; error?: string; empty?: boolean; children: React.ReactNode; className?: string }) {
  const id = useId();
  return (
    <label className={cn("block", className)}>
      <span id={id} className="block text-sm font-medium">{label}</span>
      {hint && <span id={`${id}hint`} className="letters block text-xs text-quiet">{hint}</span>}
      <Around value={{ label, name: id, about: [error && `${id}error`, hint && `${id}hint`].filter(Boolean).join(" "), wrong: Boolean(error) }}><span className="mt-2 block">{children}</span></Around>
      {error && <span id={`${id}error`} role={empty ? undefined : "alert"} className="letters mt-1 block text-xs font-medium text-problem">{error}</span>}
    </label>
  );
}

export function Input({ className, ...props }: React.ComponentProps<"input">) {
  return <input className={cn(control, "h-11", className)} {...props} {...useAround(props)} />;
}

/** They can speak in it. `mic` is off where text is pasted, and where the page has a larger button for it. */
export function Textarea({ ref, className, mic = true, onBlur, ...props }: React.ComponentProps<"textarea"> & { mic?: boolean }) {
  const around = useContext(Around);
  const dictation = useDictation({ atPress: true });
  const { finish } = dictation;
  useImperativeHandle(ref, () => dictation.box.current!); // a page that wants the box gets it from here, because the microphone needs it too
  // With every letter React writes the text into the box once more, as what it began with, and a browser forgets what belongs together: ⌘Z took back one letter at a time.
  useEffect(() => { const el = dictation.box.current!; Object.defineProperty(el, "defaultValue", { configurable: true, get: () => el.value, set: () => {} }); }, [dictation.box]);
  const shut = Boolean(props.readOnly || props.disabled);
  // The button goes away then, so the microphone must not stay open.
  useEffect(() => { if (shut) finish(); }, [shut, finish]);
  const box = <textarea ref={dictation.box} onBlur={onBlur} className={cn(control, "block min-h-24 resize-y py-3 data-listening:border-problem! data-listening:outline-problem/20!", className, mic && !props.readOnly && "pr-12")} data-listening={dictation.listening || undefined} {...props} {...useAround(props)} />;
  if (!mic) return box;
  return (
    // They went on to something else, so it stops. Another window in front is not that: the keyboard comes back to the box.
    <span className="group relative block" onBlur={(event) => { if (dictation.listening && document.activeElement !== dictation.box.current && !event.currentTarget.contains(event.relatedTarget)) dictation.stop(); }}>
      {box}
      {dictation.supported && !shut && <Microphone {...dictation} into={props["aria-label"] ?? around?.label} />}
    </span>
  );
}

export function Select({ className, disabled, onChange, ...props }: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <span className="relative block">
      <select className={cn(control, "h-11 cursor-pointer appearance-none truncate pr-10", className)} {...props} {...useAround(props)} {...waits({ disabled, onChange })} />
      <ChevronDown aria-hidden className="pointer-events-none absolute right-3 top-1/2 size-4 -translate-y-1/2 text-quiet" />
    </span>
  );
}

/** The search box over a list. The list answers while they type, so on a phone Enter only puts the keyboard away, which covers it. */
export function Search({ className, ...props }: React.InputHTMLAttributes<HTMLInputElement>) {
  const box = useRef<HTMLInputElement>(null);
  const keys = useCommand({ id: "search", title: props["aria-label"] ?? "Search this list", key: "alt+mod+f", run: () => box.current?.select() });
  return (
    <span className={cn("relative block", className)}>
      <SearchIcon aria-hidden className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-quiet" />
      <input ref={box} type="search" aria-keyshortcuts={keys} enterKeyHint="search" onKeyDown={(event) => { if (event.key === "Enter" && matchMedia("(pointer: coarse)").matches) event.currentTarget.blur(); }} className="press h-10 w-full rounded-xl bg-fill pl-10 pr-3 text-sm shadow-well placeholder:text-quiet hover:bg-fill-strong focus:bg-soft focus:hover:bg-soft focus-visible:outline-4 focus-visible:outline-offset-0 focus-visible:outline-accent/20 focus-visible:shadow-[inset_0_0_0_1px_var(--accent)] finger:h-11" {...props} />
    </span>
  );
}

/** A choice no wider than its words. It turns green while it is narrowing a list. `wide` is as tall as the button beside it. */
export function Filter({ on = false, wide = false, className, disabled, onChange, ...props }: React.SelectHTMLAttributes<HTMLSelectElement> & { on?: boolean; wide?: boolean }) {
  return (
    <span className={cn("relative inline-block min-w-0 max-w-full", on ? "text-link" : wide ? "text-ink" : "text-quiet", className)}>
      <select className={cn("press field-sizing-content h-8 max-w-full cursor-pointer appearance-none truncate rounded-lg pl-3 pr-8 text-sm font-medium finger:h-11", wide && "h-10 rounded-xl pl-4 pr-8", on ? "bg-wash hover:bg-[color-mix(in_srgb,var(--accent)_12%,var(--wash))]" : wide ? "bg-key shadow-key hover:bg-key-hover" : "hover:bg-fill hover:text-ink")} {...props} {...waits({ disabled, onChange })} />
      <ChevronDown aria-hidden className="pointer-events-none absolute right-2 top-1/2 size-4 -translate-y-1/2" />
    </span>
  );
}
