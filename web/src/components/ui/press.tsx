"use client";

import { useOnce } from "@/lib/use-once";

/**
 * A button whose second press waits for what the first one started, when `onClick` returns that.
 * While it is `disabled` it does nothing and stays where the keyboard is. The browser's own way takes the focus away, and leaves a screen reader on nothing.
 */
export function Press({ onClick, disabled, ...props }: React.ComponentProps<"button">) {
  const once = useOnce();
  const off = disabled || props["aria-disabled"] === true;
  return <button {...props} aria-disabled={off || undefined} onClick={off ? (event) => event.preventDefault() : onClick && ((event) => void once<unknown>(() => onClick(event)))} />;
}
