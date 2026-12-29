import { useEffect, useSyncExternalStore } from "react";
import { toFind, type Entry, type Item } from "./find.mjs";

/** Everything with a name, read once and kept while the app is open. */
let index: { entries: Entry[]; at: number } = { entries: [], at: -Infinity };
let reading: Promise<void> | null = null;
const listeners = new Set<() => void>();
/** A page they open and close again does not read it twice. */
const FRESH_MS = 5000;

/** Read it again when it may have changed. What is here is shown until then, so nobody waits. */
export function readIndex() {
  if (performance.now() - index.at < FRESH_MS) return;
  reading ??= fetch("/api/goto").then((res) => (res.ok ? (res.json() as Promise<{ items: Item[] }>) : null)).then((data) => {
    if (!data) return;
    index = { entries: toFind(data.items), at: performance.now() };
    listeners.forEach((tell) => tell());
  }, () => {}).finally(() => { reading = null; });
}

const subscribe = (tell: () => void) => { listeners.add(tell); return () => { listeners.delete(tell); }; };
const none: Entry[] = [];
export const useIndex = () => useSyncExternalStore(subscribe, () => index.entries, () => none);

/** Once the page has come to rest it is read ahead, so it is there with the first letter. */
export function useReadAhead() {
  useEffect(() => {
    const timer = setTimeout(readIndex, 1500);
    return () => clearTimeout(timer);
  }, []);
}
