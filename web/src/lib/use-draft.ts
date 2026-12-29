"use client";

import { useCallback, useEffect, useState } from "react";
import { sentWords } from "./sent-words.mjs";

export const draftKey = (name: string) => `callback:draft:${name}`;

const FILLED = "callback:filled";
/** Put words in a box from somewhere else, also when that box is on the page already. */
export function fillDraft(name: string, text: string) {
  localStorage.setItem(draftKey(name), text);
  dispatchEvent(new CustomEvent(FILLED, { detail: draftKey(name) }));
}

/** Words not sent yet, kept on this computer until they are. With `status`, they go once the work they started is done. `initial` is what is there before they write. */
export function useDraft(name: string, status?: string, initial = "") {
  const key = draftKey(name);
  const [text, setText] = useState(initial);
  const write = useCallback((next: string) => {
    setText(next);
    if (next !== initial) localStorage.setItem(key, next);
    else localStorage.removeItem(key);
  }, [key, initial]);
  useEffect(() => {
    const read = () => setText(localStorage.getItem(key) ?? initial);
    const filled = (event: Event) => { if ((event as CustomEvent<string>).detail === key) read(); };
    read();
    addEventListener(FILLED, filled);
    return () => removeEventListener(FILLED, filled);
  }, [key, initial]);
  useEffect(() => {
    const [words, before] = [localStorage.getItem(key) ?? initial, localStorage.getItem(`${key}:sent`)];
    const { sent, spent } = sentWords(status, words, before);
    if (sent === null) localStorage.removeItem(`${key}:sent`);
    else if (sent !== before) localStorage.setItem(`${key}:sent`, sent);
    if (spent) write(initial);
  }, [status, write, key, initial]);
  return [text, write] as const;
}
