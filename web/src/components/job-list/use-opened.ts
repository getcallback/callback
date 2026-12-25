"use client";

import { useSyncExternalStore } from "react";

const KEY = "callback:opened-jobs";
const MOST = 2000; // the oldest go first, long after their jobs have closed
const NONE: ReadonlySet<string> = new Set();
let opened: ReadonlySet<string> | null = null;
const listeners = new Set<() => void>();
const read = () => (opened ??= new Set(JSON.parse(localStorage.getItem(KEY) ?? "[]") as string[]));

/** They have opened this job, under any of its ids. */
export function markOpened(ids: string[]) {
  if (ids.every((id) => read().has(id))) return;
  opened = new Set([...read(), ...ids].slice(-MOST));
  localStorage.setItem(KEY, JSON.stringify([...opened]));
  listeners.forEach((tell) => tell());
}

const subscribe = (tell: () => void) => { listeners.add(tell); return () => { listeners.delete(tell); }; };

/** The jobs they have opened, kept in this browser. */
export const useOpened = () => useSyncExternalStore(subscribe, read, () => NONE);
