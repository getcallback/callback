"use client";

import { useEffect, useRef } from "react";

/** A ref for what takes the place of the button they pressed, so the keyboard goes on from there. */
export const focusHere = (element: HTMLElement | null) => element?.focus({ preventScroll: true });

/** A ref for what comes where they may not be looking. It is brought on the screen, and what is there already stays where it is. */
export const showHere = (element: HTMLElement | null) => element?.scrollIntoView({ block: "nearest" });

/** Something that opens in place of the button that opened it. Put the ref on that button, and the keyboard is back on it when it closes. */
export function useOpener<Opener extends HTMLElement = HTMLButtonElement>(open: boolean) {
  const opener = useRef<Opener>(null);
  const was = useRef(open);
  useEffect(() => {
    if (was.current && !open) opener.current?.focus();
    was.current = open;
  }, [open]);
  return opener;
}
