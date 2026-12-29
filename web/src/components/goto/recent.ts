"use client";

import { useEffect } from "react";
import { usePathname, useSearchParams } from "next/navigation";

/** Only addresses are kept, on this computer. The names come from what is there now. */
const KEY = "callback:opened-last";
const KEPT = 10;
/** Open for this long, and they did not only pass it in a list. */
const STAYED_MS = 1500;
/** What can be opened again: a job, a company, an application, or something on Interviews. */
const ITEM = /^\/(?:jobs\?job=|companies\?company=|applications\/\d+$|interviews\?(?:application|round|past)=)/;

/** The addresses of the last things they opened, the newest first. */
export function openedLast(): string[] {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(kept) ? kept.filter((one) => typeof one === "string") : [];
  } catch { return []; }
}
export function keepOpened(address: string) {
  if (ITEM.test(address)) localStorage.setItem(KEY, JSON.stringify([address, ...openedLast().filter((one) => one !== address)].slice(0, KEPT)));
}

/** The address of the item on this page, without what only filters the list. */
export function useHere() {
  const [path, search] = [usePathname(), useSearchParams()];
  const [name] = ["job", "company", "application", "round", "past"].filter((one) => search.has(one));
  return name ? `${path}?${new URLSearchParams({ [name]: search.get(name)! })}` : path;
}

export function useKeepOpened(here: string) {
  useEffect(() => {
    const timer = setTimeout(() => keepOpened(here), STAYED_MS);
    return () => clearTimeout(timer);
  }, [here]);
}
