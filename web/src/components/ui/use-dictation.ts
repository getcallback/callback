"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { languageOf, macSpeech, problemWords, typist, whereWords } from "@/lib/dictation.mjs";

type Way = "mac" | "computer" | "getting" | "online";
type Recognition = {
  continuous: boolean; interimResults: boolean; lang: string; start(): void; stop(): void; abort(): void;
  /** On the computer, and with full stops and commas. Not every browser has these. */ processLocally?: boolean; unspokenPunctuation?: boolean;
  /** Only the Mac's own: it goes on until it is stopped, and says when it listens. */ lasting?: boolean; onready?: (ready: boolean) => void;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null; onend: (() => void) | null;
};
/** One press of the button. `closed`: it takes no more words, because the text has been sent. */
type Run = { recognition?: Recognition; closed?: boolean };
type Wanted = { langs: string[]; processLocally: true };
type Speech = { new (): Recognition; available?(wanted: Wanted): Promise<string>; install?(wanted: Wanted): Promise<boolean> };
type SpeechWindow = Window & { SpeechRecognition?: Speech; webkitSpeechRecognition?: Speech };

const browserSpeech = () => (window as SpeechWindow).SpeechRecognition ?? (window as SpeechWindow).webkitSpeechRecognition;
const speech = () => (macSpeech(window) as Speech | undefined) ?? browserSpeech();
const language = () => languageOf(Intl.DateTimeFormat().resolvedOptions().timeZone, navigator.language);
const wanted = (): Wanted => ({ langs: [language()], processLocally: true });

/** A browser that has not got its parts by then does not get them now. Some never answer. */
const PARTS_MS = 180_000;
/** Silence ends it after a while, and that is no problem. An end sooner than this is. */
const SILENCE_MS = 1_000;

/** How it is done here. The parts can come while the page is open, so it is asked again at each press. */
async function wayHere(): Promise<Way> {
  if (macSpeech(window)) return "mac";
  const state = await browserSpeech()?.available?.(wanted()).catch(() => null);
  return state === "available" ? "computer" : state === "downloadable" || state === "downloading" ? "getting" : "online";
}
let first: Promise<Way> | undefined;
/** The parts did not come. They were told where the sound goes then, and pressed again. */
let without = false;
/** One microphone, one box. */
let stopOther: (() => void) | undefined;

/** Writes as a hand does, so that the page hears of it and Undo works. A box they have left does not take the keyboard back. */
const into = (box: HTMLTextAreaElement) => (from: number, to: number, text: string) => {
  if (document.activeElement === box) {
    if (box.selectionStart !== from || box.selectionEnd !== to) box.setSelectionRange(from, to);
    if (document.execCommand(text ? "insertText" : "delete", false, text)) return;
  }
  box.setRangeText(text, from, to, "end");
  box.dispatchEvent(new Event("input", { bubbles: true }));
};

/** Turn speech into words in a box as they are said: give `box` to the text box. `atPress`: where the sound goes is said only at the press, so the browser is not asked before. A Chromium without a window crashes the page when it is asked. */
export function useDictation({ atPress = false } = {}) {
  const box = useRef<HTMLTextAreaElement>(null);
  const supported = useSyncExternalStore(() => () => {}, () => Boolean(speech()), () => false);
  const [listening, setListening] = useState(false);
  const [seconds, setSeconds] = useState(0);
  /** Words came. Without any, the box holds only what they typed. */
  const [heard, setHeard] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [way, setWay] = useState<Way | null>(null);
  const running = useRef<Run>(null);
  /** The one started last. After a stop its last words can still come. */
  const latest = useRef<Run>(null);
  /** While it puts what it heard in the box, so that a page can tell this from typing. */
  const writing = useRef(false);

  /** Stop. The last words can still come. */
  const stop = useCallback(() => {
    const run = running.current;
    running.current = null;
    run?.recognition?.stop();
    setListening(false);
  }, []);

  /** Stop, and take no more words: the text has been sent. */
  const finish = useCallback(() => {
    if (latest.current) latest.current.closed = true;
    stop();
  }, [stop]);

  const start = useCallback(async () => {
    const el = box.current;
    const Speech = speech();
    if (!el || !Speech || running.current) return;
    stopOther?.();
    stopOther = finish;
    const run: Run = {};
    latest.current = running.current = run;
    // A box they have not been in yet has its caret before the first word.
    const fresh = document.activeElement !== el && !el.selectionEnd;
    el.focus();
    const [from, to] = fresh ? [el.value.length, el.value.length] : [el.selectionStart, el.selectionEnd];
    // Away and back: Safari and our own window would otherwise undo what they typed just before together with the first words.
    el.setSelectionRange(0, 0);
    el.setSelectionRange(from, to);
    const { write, settle } = typist(el, into(el));
    const mac = Boolean(macSpeech(window));
    const fail = (error: string) => { if (running.current === run) { setProblem(problemWords(error, mac, navigator)); finish(); } };
    setProblem(null);
    setListening(true);

    let here = false;
    if (Speech.available && !without) {
      let now = await wayHere();
      if (now === "getting") {
        setWay(now);
        const got = await Promise.race([Speech.install!(wanted()), new Promise<boolean>((give) => setTimeout(give, PARTS_MS, false))]).catch(() => false);
        if (running.current !== run) return;
        // They were told that the sound stays here, so it goes nowhere else without another press.
        if (!got) { without = Boolean(whereWords("online", navigator)); return fail("parts"); }
        now = "computer";
      }
      here = now === "computer";
    }
    if (running.current !== run) return;
    setWay((known) => (mac ? known ?? "mac" : here ? "computer" : "online"));

    const recognition = new Speech();
    run.recognition = recognition;
    recognition.continuous = recognition.interimResults = recognition.unspokenPunctuation = true;
    if (here) recognition.processLocally = true;
    recognition.lang = language();
    let began = Date.now();
    recognition.onready = (ready) => setWay(ready ? "mac" : "getting");
    recognition.onresult = ({ results }) => {
      if (run.closed || el.readOnly || el.disabled) return;
      writing.current = true;
      write(Array.from(results, (result) => result[0].transcript.trim()).join(" "), running.current !== run);
      writing.current = false;
      setHeard(true);
    };
    recognition.onerror = ({ error }) => { if (error !== "no-speech" && (error !== "aborted" || Date.now() - began < SILENCE_MS)) fail(error); };
    // A browser stops by itself after a pause. Thinking in silence is part of it, so carry on.
    recognition.onend = () => {
      if (running.current !== run) return;
      if (recognition.lasting) return stop();
      settle();
      began = Date.now();
      recognition.start();
    };
    recognition.start();
  }, [finish, stop]);

  useEffect(() => { if (!atPress) void (first ??= wayHere()).then((now) => setWay((known) => known ?? now)); }, [atPress]);
  useEffect(() => {
    if (!listening) return;
    const timer = setInterval(() => setSeconds((n) => n + 1), 1_000);
    // Escape stops it wherever they are, and does nothing else then: in some places it closes what they are writing in.
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); stop(); }
      if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) finish(); // it sends, in some places without a form
    };
    const form = box.current?.form;
    document.addEventListener("keydown", onKey, true);
    window.addEventListener("pagehide", finish);
    form?.addEventListener("submit", finish);
    return () => {
      clearInterval(timer);
      document.removeEventListener("keydown", onKey, true);
      window.removeEventListener("pagehide", finish);
      form?.removeEventListener("submit", finish);
    };
  }, [listening, stop, finish]);
  useEffect(() => {
    const el = box.current;
    const typed = () => setProblem(null);
    if (problem) el?.addEventListener("input", typed);
    return () => el?.removeEventListener("input", typed);
  }, [problem]);
  useEffect(() => () => { const run = running.current; running.current = null; run?.recognition?.abort(); }, []);

  return { box, writing, supported, listening, seconds, heard, problem, way, /** Where the sound goes. */ where: way && whereWords(way, typeof navigator === "undefined" ? { userAgent: "" } : navigator), start, stop, finish };
}
