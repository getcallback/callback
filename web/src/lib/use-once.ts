"use client";

import { useCallback, useRef } from "react";
import { landed } from "./use-router";

/**
 * One press does one thing: another one is ignored until the first has ended and the page that came of it is on the screen.
 * What answers at once, such as opening a form, is never held back.
 */
export function useOnce() {
  const running = useRef(false);
  return useCallback(async <T,>(act: () => T | Promise<T>): Promise<T | undefined> => {
    if (running.current) return undefined;
    const going = act();
    if (!(going instanceof Promise)) return going;
    running.current = true;
    try { return await going; } finally { void landed().then(() => { running.current = false; }); }
  }, []);
}
