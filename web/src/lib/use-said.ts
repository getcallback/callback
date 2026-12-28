import { useEffect, useEffectEvent, useRef } from "react";
import { say } from "./keep-focus";

/** They stop typing before I say what I found. */
const TYPED_MS = 800;

/** When what is shown is another one, a screen reader hears `words` once, and not again for every letter they type. */
export function useSaid(shown: string, words: () => string) {
  const heard = useRef(shown);
  const tell = useEffectEvent(() => say(words()));
  useEffect(() => {
    if (heard.current === shown) return;
    const timer = setTimeout(() => { heard.current = shown; tell(); }, TYPED_MS);
    return () => clearTimeout(timer);
  }, [shown]);
}
