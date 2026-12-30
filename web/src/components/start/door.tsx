"use client";

import { useState } from "react";
import Link from "next/link";
import { Button, buttonVariants } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/field";
import { Note } from "@/components/ui/note";
import { atWords, today } from "@/components/applications/band";
import { onDay } from "@/lib/interviews/words.mjs";
import { useCommand } from "@/lib/use-command";
import { useDraft } from "@/lib/use-draft";
import { useRouter } from "@/lib/use-router";
import { Choice, Line } from "./ask";
import type { Act } from "./first-meeting";
import { isAhead, type DoorKind } from "./looking";
import { Foot, InView, Room } from "./room";
import { Title } from "./title";
import type { Door } from "./types";

export type Rounds = { id: string; name: string }[];

const dayAfter = (day: string) => { const next = new Date(`${day}T12:00`); next.setDate(next.getDate() + 1); return next.toLocaleDateString("en-CA"); };

/** What they came with, asked before anything else: the interview that is coming, or the job they want. */
export function AskDoor({ kind, door, rounds, busy, error, act, onNext, onBack }: { kind: DoorKind; door: Door | null; rounds: Rounds; busy: boolean; error: string | null; act: Act; onNext: (view: Awaited<ReturnType<Act>>) => void; onBack: () => void }) {
  const had = door?.kind === kind ? door : null;
  const [company, setCompany] = useDraft("first-door-company", undefined, had?.company);
  const [title, setTitle] = useDraft("first-door-title", undefined, had?.title);
  const [on, setOn] = useDraft("first-door-day", undefined, had?.on ?? "");
  const [time, setTime] = useDraft("first-door-time", undefined, had?.time ?? "");
  const [round, setRound] = useDraft("first-door-round", undefined, had?.round ?? "");
  const [post, setPost] = useDraft(`first-door-${kind}`, undefined, had?.post);
  const [now] = useState(today);
  const soon = [now, dayAfter(now)];
  const [other, setOther] = useState(false);
  const picks = other || (on !== "" && !soon.includes(on));
  const ready = kind === "job" ? post.trim() !== "" : Boolean(company.trim() && title.trim() && on);
  const save = async () => {
    if (busy || !ready) return;
    const next = await act({ do: "door", kind, ...(kind === "interview" && { company, title, on, time, round }), post });
    if (next) onNext(next);
  };
  const postBox = <Line autoFocus={kind === "job"} mic={false} aria-label="The post" placeholder="Paste its link, or the whole post" value={post} readOnly={busy} onChange={(event) => setPost(event.target.value)} onSend={() => void save()} />;
  return (
    <Room>
      <form className="flex flex-1 flex-col" onSubmit={(event) => { event.preventDefault(); void save(); }}>
        <Title className="text-3xl">{kind === "job" ? "Which job do you want?" : "Tell me about the interview"}</Title>
        <p className="mt-3 text-pretty text-lg text-quiet">{kind === "job" ? "I read it first, and it is the one I write your CV and letter for." : "I prepare you for it as soon as I have read your CV. Everything else can wait."}</p>
        {kind === "job" ? <div className="mt-6">{postBox}</div> : (
          <div className="mt-6 space-y-5">
            <div className="grid gap-4 @sentence:grid-cols-2">
              <Field label="The company"><Input autoFocus maxLength={120} autoComplete="off" value={company} readOnly={busy} onChange={(event) => setCompany(event.target.value)} /></Field>
              <Field label="The title of the job"><Input maxLength={120} autoComplete="off" value={title} readOnly={busy} onChange={(event) => setTitle(event.target.value)} /></Field>
            </div>
            <fieldset>
              <legend className="mb-2 text-sm font-medium">When is it?</legend>
              <div className="flex flex-wrap gap-2">
                {soon.map((day) => <Choice key={day} on={!picks && on === day} aria-disabled={busy} onClick={() => { setOther(false); setOn(day); }}>{day === now ? "Today" : "Tomorrow"}</Choice>)}
                <Choice on={picks} aria-disabled={busy} onClick={() => { setOther(true); if (soon.includes(on)) setOn(""); }}>Another day</Choice>
              </div>
              {picks && <Input type="date" autoFocus={other} aria-label="The day of the interview" min={now} value={on} onChange={(event) => setOn(event.target.value)} className="mt-3 max-w-field" />}
            </fieldset>
            <div className="grid gap-4 @sentence:grid-cols-2">
              <Field label="At what time?" hint="If you know it."><Input type="time" value={time} onChange={(event) => setTime(event.target.value)} /></Field>
              <Field label="Which round?" hint="I work out the likely one if you do not know."><Select value={round} onChange={(event) => setRound(event.target.value)}><option value="">I do not know</option>{rounds.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}</Select></Field>
            </div>
            <Field label="The job post, if you have it" hint="With it I find out how they interview and what they ask.">{postBox}</Field>
          </div>
        )}
        {error && <InView key={error} className="mt-4"><Note kind="problem" title={error} /></InView>}
        <Foot>
          <Button type="submit" disabled={busy || !ready}>{busy ? "Saving it" : "Continue"}</Button>
          <Button variant="ghost" disabled={busy} onClick={onBack}>Back</Button>
          {had && <Button variant="ghost" disabled={busy} onClick={async () => { const next = await act({ do: "door", kind: null }); if (next) onNext(next); }}>{kind === "job" ? "Go on without it" : "I have no interview"}</Button>}
        </Foot>
      </form>
    </Room>
  );
}

const practise = ({ n }: Door) => `/interviews?application=${n}`;
/** While they tell me what they look for, the interview they came with stays one press away. No `Link`: Back from there has to read again where this meeting is. */
export const Coming = ({ door }: { door: Door }) => (
  <p className="mb-6 text-pretty text-sm text-quiet">Your interview with {door.company} is {onDay(door.on!)}{door.time && ` at ${atWords(door.time)}`}. <a href={practise(door)} className="link">Prepare for it</a></p>
);

/** They come back with an interview set up and the rest of the meeting still open. The interview goes first for as long as it is ahead. */
export function AtDoor({ door, busy, act, onRest }: { door: Door; busy: boolean; act: Act; onRest: () => void }) {
  const router = useRouter();
  const [ahead] = useState(() => isAhead(door));
  const href = practise(door);
  const main = ahead && door.n ? "prepare" : "rest";
  const keys = useCommand(!busy && { id: "open", title: main === "prepare" ? "Prepare for it" : "Tell me what you look for", main: true, run: () => (main === "prepare" ? router.push(href) : onRest()) });
  return (
    <>
      <Title className="text-3xl">Your interview with {door.company} {ahead ? "is" : "was"} {onDay(door.on!)}{door.time && ` at ${atWords(door.time)}`}</Title>
      {door.n ? <p className="mt-3 text-pretty text-lg text-quiet">{ahead ? "It comes first. What you look for next can wait until it is over." : "Now tell me what you look for next, and I start looking."}</p>
        : <Note kind="problem" title={door.problem!} className="mt-4" action={<Button size="sm" variant="secondary" disabled={busy} onClick={() => void act({ do: "retry" })}>Try again</Button>}>I could not set it up yet.</Note>}
      <Foot>
        {door.n && <Link href={href} aria-keyshortcuts={main === "prepare" ? keys : undefined} className={buttonVariants({ variant: main === "prepare" ? "primary" : "ghost", className: main === "prepare" ? undefined : "order-last" })}>{ahead ? "Prepare for it" : "Go over the interview"}</Link>}
        <Button variant={main === "rest" ? "primary" : "ghost"} aria-keyshortcuts={main === "rest" ? keys : undefined} disabled={busy} onClick={onRest}>Tell me what you look for</Button>
      </Foot>
    </>
  );
}
