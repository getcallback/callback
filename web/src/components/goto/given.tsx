"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowLeft } from "lucide-react";
import { askAgent } from "@/components/job-list/use-work";
import { BACK } from "@/components/ui/back";
import { Button } from "@/components/ui/button";
import { Note } from "@/components/ui/note";
import { draftKey, fillDraft } from "@/lib/use-draft";
import type { Given } from "./open";

/** A box of the app that is for it. `n`: the application it is about, at `company`. `job`: one they have. */
type Place = { to: "add" | "message" | "offer" | "call" | "work" | "application" | "job"; label: string; text: string; n?: string; company?: string; job?: string };
type Answer = { says: string; places: Place[]; text: string };

/** Where each box is, and the name under which it keeps what is written in it. `under`: notes are never thrown away for others, so new ones go under them. */
const BOXES: Record<Place["to"], (place: Place) => { href: string; keeps?: string; under?: boolean }> = {
  add: () => ({ href: "#add-job", keeps: "add-job" }),
  message: ({ n }) => (n ? { href: `/applications/${n}#wrote`, keeps: `wrote-${n}` } : { href: "/applications?wrote", keeps: "wrote-any" }),
  offer: ({ n }) => ({ href: `/applications/${n}`, keeps: `offer-${n}` }),
  call: ({ n }) => ({ href: `/applications/call${n ? `?n=${n}` : ""}#notes`, keeps: "call", under: true }),
  work: () => ({ href: "/you/work#add", keeps: "whats-new", under: true }),
  application: ({ n }) => ({ href: `/applications/${n}` }),
  job: ({ job }) => ({ href: `/jobs?job=${job}` }),
};
/** When I took it for something else. */
const OTHERWISE: Omit<Place, "text">[] = [
  { to: "message", label: "A company wrote it" }, { to: "add", label: "It is a job, or an alert with jobs" }, { to: "call", label: "They are my notes of a call" }, { to: "work", label: "It is about work of mine" },
];

/** The words that are in the box now and would go. */
function lost(place: Place) {
  const { keeps, under } = BOXES[place.to](place);
  const words = keeps && !under ? kept(keeps) : "";
  return words === place.text.trim() ? "" : words;
}
const kept = (name: string) => localStorage.getItem(draftKey(name))?.trim() ?? "";
/** Notes of a call with somebody else wait to be saved, and one box cannot be about two. */
const mixes = ({ to, n }: Place) => to === "call" && Boolean(n && kept("call") && kept("call-about") && kept("call-about") !== n);
/** What a company wrote about an application of theirs. I read it at once, wherever that one stands. */
const isRead = ({ to, n, company }: Place) => to === "message" && Boolean(n && company);
const beginning = (words: string) => (words.length > 60 ? `${words.slice(0, 60).trim()}…` : words);

/** What it is, in one sentence, and the one place for it, or two when I am not sure. The words go into the box there. Only what a company wrote I read at once, and everything else waits for the button of that box. */
export function GivenView({ given, onBack, onGo }: { given: Given; onBack: () => void; onGo: (href: string, words?: string) => void }) {
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const first = useRef<HTMLButtonElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const [going, setGoing] = useState(false);
  useEffect(() => {
    const [form, stop] = [new FormData(), new AbortController()];
    if (given.file) form.set("file", given.file);
    else { form.set("text", given.text!); form.set("html", given.html ?? ""); }
    fetch("/api/goto", { method: "POST", body: form, signal: stop.signal }).then(async (res) => {
      const data = (await res.json()) as Answer & { error?: string };
      if (res.ok) setAnswer(data);
      else setProblem(data.error ?? "I could not look at it.");
    }).catch((err: Error) => { if (err.name !== "AbortError") setProblem("I could not look at it. Is Callback still running?"); });
    return () => stop.abort();
  }, [given]);
  // Return goes there, and a screen reader hears the sentence with the button.
  useEffect(() => (first.current ?? back.current)?.focus(), [answer]);

  const put = async (place: Place) => {
    setGoing(true);
    // When I cannot begin, it waits in the box there, and the button of that box says why.
    const reading = isRead(place) && !(await askAgent("reply", place.n!, `${place.company}: read what they wrote`, { text: place.text, call: false }));
    given.placed?.();
    const { href, keeps, under } = BOXES[place.to](place);
    if (keeps) {
      const before = under ? kept(keeps) : "";
      fillDraft(keeps, before.includes(place.text) && before ? before : [before, place.text].filter(Boolean).join("\n\n"));
    }
    if (place.to === "call" && place.n) fillDraft("call-about", place.n); // without a name they are about the same call as those that wait
    if (reading) onGo(`/applications/${place.n}#next`);
    else onGo(href, keeps && place.text);
  };
  /** What waits in that box goes only once they have read here that it would. */
  const instead = (place: Place) => (lost(place) || mixes(place) ? setAnswer({ ...answer!, places: [place] }) : void put(place));
  const words = answer?.text ?? given.text ?? "";
  const places = answer?.places ?? [];
  const known = places.some(({ to }) => /^(?:application|job)$/.test(to));
  const others = OTHERWISE.filter(({ to }) => !places.some((place) => place.to === to));
  const waiting = places.map(lost).find(Boolean);
  return (
    <div className="p-5 strip:p-6">
      <button ref={back} type="button" onClick={onBack} className={BACK}><ArrowLeft aria-hidden className="size-4" />Back</button>
      <h2 id="given" className="letters text-pretty text-lg font-semibold">{answer?.says ?? (problem ? "I could not read this." : "I am looking at it.")}</h2>
      {given.more ? <p className="mt-1 text-sm text-quiet">I took the first of your {given.more + 1} files.</p> : null}
      {(words || given.file) && <p className="mt-3 line-clamp-3 whitespace-pre-line border-l-2 border-line pl-4 text-sm text-quiet wrap-anywhere">{given.file && <span className="font-medium">{given.file.name}{"\n"}</span>}{words.slice(0, 600).replace(/\n\s*\n/g, "\n")}</p>}
      {problem && <Note kind="problem" title={problem} className="mt-4" />}
      {places.length > 0 && <>
        {waiting && <p className="mt-4 text-sm">You began something else in {places.length > 1 ? "one of these boxes" : "that box"}: &ldquo;{beginning(waiting)}&rdquo; This takes its place.</p>}
        {places.some(mixes) && <p className="mt-4 text-sm">Your notes of another call are not saved yet, and this goes under them. When it is about somebody else, <button type="button" onClick={() => onGo("/applications/call#notes", kept("call"))} className="link">save those first</button>.</p>}
        <div className="mt-6 flex flex-wrap gap-2">
          {places.map((place, at) => <Button key={`${place.to} ${place.n}`} ref={at ? undefined : first} variant={at ? "secondary" : "primary"} aria-describedby="given" disabled={going} onClick={() => void put(place)}>{place.label}</Button>)}
        </div>
        {!known && <p className="mt-3 text-xs text-quiet">{places.every(isRead) ? "I read it at once and show you what it means. Nothing is sent." : places.some(isRead) ? "What they wrote I read at once. Notes wait in their box until you save them. Nothing is sent." : "I put it in the box there. Nothing is saved or sent until you press the button of that box."}</p>}
        {!known && (
          <details className="mt-3">
            <summary className="text-sm font-medium">It is something else</summary>
            <div className="flex flex-col items-start pl-2">{others.map((place) => <Button key={place.to} variant="ghost" size="sm" onClick={() => instead({ ...place, text: words })}>{place.label}</Button>)}</div>
          </details>
        )}
      </>}
    </div>
  );
}
