"use client";

import { startTransition, useState } from "react";
import { useFormStatus } from "react-dom";
import { useOnce } from "@/lib/use-once";

/**
 * A button whose second press waits for what the first one started, when `onClick` returns that. The button of a form waits for what `sends` was given.
 * Meanwhile it is `aria-busy`, and globals.css shows that. While it is `disabled` it does nothing and stays where the keyboard is.
 * The browser's own way takes the focus away, and leaves a screen reader on nothing.
 */
export function Press({ onClick, disabled, ...props }: React.ComponentProps<"button">) {
  const [waits, setWaits] = useState(false);
  const once = useOnce(setWaits);
  const sending = useFormStatus().pending && props.type === "submit";
  const off = disabled || props["aria-disabled"] === true;
  return <button {...props} aria-disabled={off || undefined} aria-busy={waits || sending || undefined} onClick={off || sending ? (event) => event.preventDefault() : onClick && ((event) => void once<unknown>(() => onClick(event)))} />;
}

/** For the `onSubmit` of a form: its button waits until `act` has ended. */
export const sends = (act: (form: HTMLFormElement) => unknown) => (event: React.FormEvent<HTMLFormElement>) => {
  event.preventDefault();
  const form = event.currentTarget;
  startTransition(async () => { await act(form); });
};
