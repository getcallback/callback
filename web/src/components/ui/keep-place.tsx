"use client";

import { useLayoutEffect } from "react";

/** On a list whose rows are pages of their own: Back lands where they left it. A browser does that by itself, but not after they refresh the page they opened. */
export function KeepPlace() {
  useLayoutEffect(() => {
    const at = (window.history.state as { at?: number } | null)?.at;
    if (at) window.scrollTo(0, at);
    const keep = (event: MouseEvent) => { if ((event.target as Element).closest("a")) window.history.replaceState({ at: window.scrollY }, ""); };
    window.addEventListener("click", keep, true);
    return () => window.removeEventListener("click", keep, true);
  }, []);
  return null;
}
