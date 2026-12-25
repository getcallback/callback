"use client";

import { useEffect, useRef } from "react";

/** A ref for what takes the place of the button they pressed, so the keyboard goes on from there. */
export const focusHere = (element: HTMLElement | null) => element?.focus({ preventScroll: true });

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
