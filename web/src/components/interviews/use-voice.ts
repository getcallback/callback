"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { pickVoice, spokenLines } from "@/lib/interviews/voice.mjs";

const KEY = "callback:aloud";
/** A little slower than a computer reads: an interviewer is in no hurry. */
const PACE = 0.95;
/** The last sound is still in the room when the browser says that it is over. */
const FADES_MS = 250;
const LOOK_MS = 50;

const region = () => (/Kolkata|Calcutta/.test(Intl.DateTimeFormat().resolvedOptions().timeZone) ? "en-IN" : /^en-/.test(navigator.language) ? navigator.language : "en-US");
/** Null where the browser has no voices at all. */
const speaker = () => ("speechSynthesis" in window ? window.speechSynthesis : null);

/** A voice on this computer that asks the questions. `can`: there is one. `on`: they want it, and that is remembered. `failed`: it could not say the last one. */
export function useVoice() {
  const [voice, setVoice] = useState<SpeechSynthesisVoice | null>(null);
  const [on, setOn] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [failed, setFailed] = useState(false);
  /** What is said now. Chrome forgets a sentence that nobody holds, and then never says that it ended. */
  const saying = useRef<SpeechSynthesisUtterance[]>([]);
  const next = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => {
    setOn(localStorage.getItem(KEY) !== null);
    const from = speaker();
    // Chrome has none when the page opens, and tells when they are there.
    const look = () => setVoice((now) => { const next = from && pickVoice(from.getVoices(), region()); return now && now.voiceURI === next?.voiceURI ? now : next; });
    look();
    from?.addEventListener?.("voiceschanged", look);
    return () => from?.removeEventListener?.("voiceschanged", look);
  }, []);

  /** Also what waited for the room to be quiet does not come any more. */
  const stop = useCallback(() => {
    clearTimeout(next.current);
    if (!saying.current.length) return;
    saying.current = [];
    speaker()!.cancel();
    setSpeaking(false);
  }, []);
  // A voice goes on after its page has gone.
  useEffect(() => {
    window.addEventListener("pagehide", stop);
    return () => { window.removeEventListener("pagehide", stop); stop(); };
  }, [stop]);

  // Escape stops it wherever they are, as it stops the microphone.
  useEffect(() => {
    if (!speaking) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") stop(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [speaking, stop]);

  const say = useCallback((words: string) => {
    stop();
    setFailed(false);
    if (!voice) return;
    const lines = spokenLines(words).map((line) => Object.assign(new SpeechSynthesisUtterance(line), { voice, lang: voice.lang, rate: PACE }));
    const over = () => { if (saying.current === lines) { saying.current = []; setSpeaking(false); } };
    for (const line of lines) line.onerror = () => { if (saying.current === lines) setFailed(true); over(); };
    lines.at(-1)!.onend = over;
    saying.current = lines;
    setSpeaking(true);
    // Chrome stays silent when it is asked to speak right after it was stopped.
    next.current = setTimeout(() => { for (const line of lines) speaker()!.speak(line); }, FADES_MS);
  }, [voice, stop]);

  /** Stop, and then do this once the room is quiet, so that the microphone does not hear the question. */
  const quietThen = useCallback((act: () => void) => {
    if (!saying.current.length) return act();
    stop();
    const look = () => { next.current = speaker()!.speaking ? setTimeout(look, LOOK_MS) : setTimeout(act, FADES_MS); };
    look();
  }, [stop]);

  const turn = useCallback((next: boolean) => {
    setOn(next);
    if (next) localStorage.setItem(KEY, "on");
    else { localStorage.removeItem(KEY); stop(); }
  }, [stop]);

  return { can: voice !== null, on: on && voice !== null, speaking, failed, say, stop, quietThen, turn };
}
