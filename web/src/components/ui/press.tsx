"use client";

import { startTransition, useState } from "react";
import { useFormStatus } from "react-dom";
import { useOnce } from "@/lib/use-once";

/** What has ended by then was no wait. So a button that is off keeps its words for that long after a press, and nothing beside it moves for a blink. */
const BLINK_MS = 300;

/**
 * A button whose second press waits for what the first one started, when `onClick` returns that. The button of a form waits for what `sends` was given.
 * Meanwhile it is `aria-busy`, and globals.css shows that. While it is `disabled` it does nothing and stays where the keyboard is.
 * The browser's own way takes the focus away, and leaves a screen reader on nothing.
 */
export function Press({ onClick, disabled, children, ...props }: React.ComponentProps<"button">) {
  const [waits, setWaits] = useState(false);
  const once = useOnce(setWaits);
  const sending = useFormStatus().pending && props.type === "submit";
  const off = disabled || props["aria-disabled"] === true;
  const [before, setBefore] = useState<{ words: React.ReactNode } | null>(null);
  const press = (event: React.MouseEvent<HTMLButtonElement>) => {
    setBefore({ words: children });
    setTimeout(() => setBefore(null), BLINK_MS);
    if (onClick) void once<unknown>(() => onClick(event));
  };
  return <button {...props} aria-disabled={off || undefined} aria-busy={waits || sending || undefined} onClick={off || sending ? (event) => event.preventDefault() : press}>{before && off ? before.words : children}</button>;
}

/** Words that change after a press, as wide as `most` from the start, so that nothing beside them moves. */
export const AsWide = ({ most, children }: { most: string; children: React.ReactNode }) => <span data-most={most} className="inline-grid after:invisible after:h-0 after:overflow-hidden after:content-[attr(data-most)]">{children}</span>;

/** For the `onSubmit` of a form: its button waits until `act` has ended. */
export const sends = (act: (form: HTMLFormElement) => unknown) => (event: React.FormEvent<HTMLFormElement>) => {
  event.preventDefault();
  const form = event.currentTarget;
  startTransition(async () => { await act(form); });
};
