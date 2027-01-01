"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { askAgent, useNewer, useWorkItem } from "@/components/job-list/use-work";
import { useAccount } from "@/components/shell/use-account";
import { Button, buttonVariants } from "@/components/ui/button";
import { Note } from "@/components/ui/note";
import { send } from "@/components/you/post";
import type { Gmail as State } from "@/lib/agent/types";
import { clockAt } from "@/lib/applications.mjs";
import { dayWords } from "@/lib/interviews/words.mjs";
import { say } from "@/lib/keep-focus";
import { useRouter } from "@/lib/use-router";

type Connection = "on" | "asleep" | "off";
const ask = async (): Promise<Connection | null> => {
  const res = await fetch("/api/you/gmail", { cache: "no-store" }).catch(() => null);
  return res?.ok ? ((await res.json()) as { connection: Connection }).connection : null;
};
const LOOK_EVERY_MS = 4_000;
/** Most are done by then. After it I say what can be in the way. */
const LONG_MS = 60_000;

/** They are on Claude's page and press Connect there. I look until it is done, and then I begin: nothing is left for them to press here. */
function Waiting({ page, onConnected, onCancel }: { page: string; onConnected: () => Promise<void>; onCancel: () => void }) {
  const email = useAccount()?.email;
  const [long, setLong] = useState(false);
  useEffect(() => {
    let [over, timer] = [false, 0];
    const began = Date.now();
    const look = async () => {
      if (await ask() === "on") { if (!over) await onConnected(); return; }
      if (over) return;
      setLong(Date.now() - began > LONG_MS);
      timer = window.setTimeout(look, LOOK_EVERY_MS);
    };
    timer = window.setTimeout(look, LOOK_EVERY_MS);
    return () => { over = true; clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one wait, from when they opened the page
  }, []);
  return (
    <div className="space-y-3 rounded-2xl bg-page px-5 py-4 shadow-ring">
      <ol className="list-decimal space-y-1 pl-5">
        <li>On the page that opened, press <span className="font-medium">Connect</span>.</li>
        <li>Choose your Gmail, and say yes to what Google asks.</li>
      </ol>
      <p data-said className="at-work text-sm">I notice it by myself, and then I begin.</p>
      {email && <p className="text-sm text-quiet">The page has to show the Claude account that I use, {email}.</p>}
      {long && <Note title="Nothing has come yet.">If the page shows another Claude account, sign out there and in with this one. If it says Request where Connect should be, the company that pays for this Claude decides, so save emails in a folder for me instead.</Note>}
      <div className="flex flex-wrap gap-2">
        <a href={page} target="_blank" rel="noreferrer" className={buttonVariants({ variant: "secondary" })}>Open the page again</a>
        <Button variant="ghost" onClick={onCancel}>Not now</Button>
      </div>
    </div>
  );
}

/** `at`: when this page was read. */
export function Gmail({ gmail: { on, away, looked, more, asks, read, connect }, at }: { gmail: State; at: string }) {
  const router = useRouter();
  const work = useWorkItem("gmail", "look");
  useNewer(at, work);
  const looking = work?.status === "queued" || work?.status === "running";
  // Somebody who connected it for Claude before has nothing left to do there.
  const [there, setThere] = useState<Connection | null>(null);
  const [waiting, setWaiting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const isNew = !on || away;
  useEffect(() => { if (isNew) void ask().then(setThere); }, [isNew]);
  const save = async (body: { on: boolean } | { letter: string; n?: string }, done: string) => {
    setBusy(true);
    const { error } = await send<State>("/api/you/gmail", body);
    setBusy(false);
    setProblem(error);
    if (error) return;
    setWaiting(false);
    router.refresh();
    say(done);
  };
  const begin = () => save({ on: true }, "Your Gmail is connected. I am looking for answers.");
  const connectIt = there === "on" ? <Button disabled={busy} onClick={begin}>Look in my Gmail</Button>
    : <a href={connect} target="_blank" rel="noreferrer" onClick={() => setWaiting(true)} className={buttonVariants({ variant: "primary" })}>{away ? "Connect it again" : "Connect Gmail"}</a>;
  const when = looked && `${dayWords(looked)} at ${clockAt(looked)}`;
  return (
    <div className="space-y-4">
      {!on ? <p>When a company writes to you, I see it, tell you what it means and write your reply. The reply waits in your Gmail drafts, and you press Send. This is the newest part of Callback, so please read my first drafts with care.</p>
        : away ? <Note kind="problem" title="I cannot reach your Gmail any more.">Google or Claude ended the connection. Connect it again, and I go on where I stopped.</Note>
        : <p>I look in your Gmail every two hours while Callback runs, and every morning. My reply to an email waits in your drafts there, and you press Send.</p>}
      <ul role="list" className="space-y-1 text-sm text-quiet">
        <li>I search only for companies where you applied or have an application ready. Every other email stays closed.</li>
        <li>What these companies wrote goes to Claude to be read, like an email you paste here.</li>
        <li>I send, move and delete nothing.</li>
      </ul>
      {isNew && (waiting ? <Waiting page={connect} onConnected={begin} onCancel={() => setWaiting(false)} /> : <div className="flex flex-wrap gap-2">{connectIt}{on && <Button variant="ghost" disabled={busy} onClick={() => save({ on: false }, "I look in your Gmail no longer.")}>Stop looking there</Button>}</div>)}
      {problem && <Note kind="problem" title={problem} />}
      <p role="status" className="text-sm empty:hidden">
        {!on || away ? null : looking ? <span className="at-work">{looked ? "I am looking now." : "I am looking for the first time. That takes about a minute."}</span>
          : work?.status === "waiting" ? "I look as soon as Claude is there again."
          : when ? <span suppressHydrationWarning>Last look: {when}. {more ? `${more === 1 ? "One more email waits" : `${more} more emails wait`} for my next look, so that a full mailbox does not use up your Claude plan.` : read.length ? "" : "No company where you applied has written to you yet."}</span> : null}
      </p>
      {on && !away && work?.status === "failed" && <Note kind="problem" title="My last look did not work.">{(work.error ?? "It stopped without saying why.").replace(/ Try again\.$/, "")} I look again by myself, two hours after it.</Note>}
      {asks.map(({ id, says, link, choices }) => (
        <section key={id} aria-label={says} className="rounded-2xl bg-page px-5 py-4 shadow-ring">
          <p className="text-pretty">{says}</p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {choices.map(({ n, title }) => <Button key={n} size="sm" variant="secondary" disabled={busy} className="max-w-full whitespace-normal text-left" onClick={() => save({ letter: id, n }, "I am reading it.")}>{title}</Button>)}
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => save({ letter: id }, "I leave that one.")}>None of these</Button>
            {link && <a href={link} target="_blank" rel="noreferrer" className="link px-3 text-sm">See it in Gmail</a>}
          </div>
        </section>
      ))}
      {on && read.length > 0 && (
        <section aria-labelledby="gmail-read">
          <h4 id="gmail-read" className="text-sm font-medium">What I found last</h4>
          <ul role="list" className="mt-1 divide-y divide-line">
            {read.map((one) => (
              <li key={one.id} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1 py-3 text-sm">
                <span className="min-w-0 flex-1 basis-64"><span className="block text-pretty">{one.says}</span><span className="block text-xs text-quiet" suppressHydrationWarning>{dayWords(one.at)}</span></span>
                <Link href={`/applications/${one.n}`} aria-label={`See the application. ${one.says}`} className="link-alone">See the application</Link>
              </li>
            ))}
          </ul>
        </section>
      )}
      {on && !away && <div className="flex flex-wrap gap-2"><Button variant="secondary" disabled={busy || looking} onClick={() => void askAgent("gmail", "look", "Look for answers in your Gmail").then(setProblem)}>Look now</Button><Button variant="ghost" disabled={busy} onClick={() => save({ on: false }, "I look in your Gmail no longer.")}>Stop looking there</Button></div>}
    </div>
  );
}
