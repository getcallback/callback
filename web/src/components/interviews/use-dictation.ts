"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";

type Recognition = {
  continuous: boolean; interimResults: boolean; lang: string; start(): void; stop(): void; abort(): void;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null; onend: (() => void) | null;
};
type SpeechWindow = Window & { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition };
const speech = () => (window as SpeechWindow).SpeechRecognition ?? (window as SpeechWindow).webkitSpeechRecognition;

const PROBLEMS: Record<string, string> = {
  "not-allowed": "The microphone is blocked for this page. Allow it in the address bar, or type your answer.",
  "service-not-allowed": "This browser will not turn speech into words here. Type your answer.",
  "audio-capture": "I cannot find a microphone. Plug one in, or type your answer.",
  network: "The browser could not reach its speech service. Check your connection, or type your answer.",
};

/** Turn speech into words as they are said. `onWords` gets the whole text each time, with what was there before in front. */
export function useDictation(onWords: (text: string) => void) {
  const supported = useSyncExternalStore(() => () => {}, () => Boolean(speech()), () => false);
  const [listening, setListening] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [problem, setProblem] = useState<string | null>(null);
  const running = useRef<Recognition | null>(null);
  /** The one started last. After a stop its last word can still come. */
  const latest = useRef<Recognition | null>(null);
  const words = useRef("");
  const tell = useRef(onWords);
  useEffect(() => { tell.current = onWords; }, [onWords]);

  const stop = useCallback(() => {
    const recognition = running.current;
    running.current = null;
    recognition?.stop();
    setListening(false);
  }, []);

  /** Stop, and take no more words: the text has been sent. */
  const finish = useCallback(() => {
    if (latest.current) latest.current.onresult = null;
    stop();
  }, [stop]);

  const start = useCallback((before: string) => {
    const Speech = speech();
    if (!Speech || running.current) return;
    words.current = before.trim();
    setProblem(null);
    const recognition = new Speech();
    let base = words.current;
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = /Kolkata|Calcutta/.test(Intl.DateTimeFormat().resolvedOptions().timeZone) ? "en-IN" : navigator.language;
    recognition.onresult = (event) => {
      const said = Array.from(event.results, (result) => result[0].transcript.trim()).join(" ");
      words.current = [base, said].filter(Boolean).join(" ");
      tell.current(words.current);
    };
    recognition.onerror = ({ error }) => {
      if (!PROBLEMS[error]) return; // silence and our own stop; `onend` decides what happens next
      setProblem(PROBLEMS[error]);
      stop();
    };
    // The browser stops by itself after a pause. Thinking in silence is part of an interview, so carry on.
    recognition.onend = () => {
      if (running.current !== recognition) return;
      base = words.current;
      recognition.start();
    };
    if (latest.current) latest.current.onresult = null;
    latest.current = running.current = recognition;
    recognition.start();
    setListening(true);
  }, [stop]);

  useEffect(() => {
    if (!listening) return;
    const timer = setInterval(() => setSeconds((n) => n + 1), 1_000);
    return () => clearInterval(timer);
  }, [listening]);
  useEffect(() => () => { const recognition = running.current; running.current = null; recognition?.abort(); }, []);

  return { supported, listening, seconds, problem, start, stop, finish };
}
