"use client";

import { useCallback, useEffect, useState } from "react";
import { comesBack } from "./kept-words.mjs";

/** Words that take the place of saved ones. `from`: what was saved when they began. `closed`: they closed the box over them. */
type Kept = { text: string; from: string; closed?: boolean };
const keyOf = (name: string) => `callback:words:${name}`;

/** Words not saved yet stay in this browser until they are. */
export function keptWords(name: string): Kept | null {
  try { return JSON.parse(localStorage.getItem(keyOf(name)) ?? "null"); } catch { return null; }
}
export const keepWords = (name: string, kept: Kept) => localStorage.setItem(keyOf(name), JSON.stringify(kept));
/** Another window can have put words of its own there, and those stay. */
export const dropWords = (name: string, text: string) => { if (keptWords(name)?.text === text) localStorage.removeItem(keyOf(name)); };
/** What they belong to has another name now, and they go along. */
export function moveWords(name: string, to: string) {
  const kept = keptWords(name);
  localStorage.removeItem(keyOf(name));
  if (kept) keepWords(to, kept);
}

/** The ref for a box that can stand in a fold: the fold opens with it. Words that came back after a reload would be hidden in there. */
export const unfold = (box: HTMLElement | null) => { for (let fold = box?.closest("details"); fold; fold = fold.parentElement?.closest("details")) fold.open = true; };

/** One saved text, changed in a box with a Save button. Send `from` with it, so that nothing changed somewhere else is written over. The box opens by itself when unsaved words are in it. */
export function useRewrite(name: string, saved: string) {
  const [kept, setKept] = useState<Kept | null>(null);
  const [open, show] = useState(false);
  useEffect(() => { const before = keptWords(name); setKept(before); show(comesBack(before)); }, [name]);
  const setOpen = useCallback((next: boolean) => {
    const words = keptWords(name);
    if (words) keepWords(name, { ...words, closed: !next });
    show(next);
  }, [name]);
  const { text, from } = kept ?? { text: saved, from: saved };
  const write = useCallback((next: string) => {
    const words = next === from ? null : { text: next, from };
    if (words) keepWords(name, words);
    else localStorage.removeItem(keyOf(name));
    setKept(words);
  }, [name, from]);
  const drop = useCallback(() => { localStorage.removeItem(keyOf(name)); setKept(null); }, [name]);
  return { text, from, write, drop, open, setOpen };
}
