"use client";

import { useState } from "react";
import Link from "next/link";
import { LOOK } from "@/components/job-list/look-line";
import { askAgent, useBlocked, useWork, useWorkItem } from "@/components/job-list/use-work";
import { SwitchAccount } from "@/components/settings/claude";
import { useAccount } from "@/components/shell/use-account";
import { Button, buttonVariants } from "@/components/ui/button";
import { Note } from "@/components/ui/note";
import type { Claude } from "@/lib/agent/claude-account";
import { isPaused } from "@/lib/when-back.mjs";

const OUT = "Claude is signed out.";
const HERE = " What I have written is here to read and send.";
const small = buttonVariants({ size: "sm", variant: "secondary" });
const action = (label: string) => <Link href="/settings#claude" className={small}>{label}</Link>;

/**
 * What is holding me up. `written`: there is something of mine to read, so I say that it is here. No Claude, or nobody signed in to it, goes first, because only they can change it. `claude` and `full`: what I knew of their Claude, and why nothing could be saved, when the page was made. `said`: the one thing on top gives this reason already, so the note is only there when they can do something about it.
 * What I hear after that takes a note away or changes its words, and never brings one in: it would push down what they are reading. The menu says it at once.
 */
export function Stuck({ note, written, claude, full, said }: { note: { title: string; why: string } | null; written: boolean; claude: Claude; full: string | null; said: boolean }) {
  const live = useAccount();
  const blocked = useBlocked(full) && full;
  const work = useWork();
  const held = work.some((item) => item.status === "waiting");
  if (blocked) return <Note kind="problem" title={blocked}>I continue as soon as I can save again. Everything I saved before is still here.</Note>;
  const out = note?.title === OUT;
  const fine = claude.signedIn && !out;
  const { installed, old, signedIn } = fine || !live ? { ...claude, signedIn: fine } : { ...live, signedIn: Boolean(live.email) };
  if (!installed) return <Note title="Claude Code is not on this computer." action={action("See how to install it")}>I need it to read and write for you.{written && " What I have written is here."}</Note>;
  if (old) return <Note title="Claude Code has to be updated." action={action("See how to update it")}>Once it is updated, I continue by myself.{written && HERE}</Note>;
  if (!signedIn) return <Note title={OUT} action={action("Sign in")}>Once you sign in, I continue by myself.{written && HERE}</Note>;
  const theirs = /used up|paused my own/.test(note?.title ?? ""); // another account helps, or a word from them
  if (said && !out && !theirs) return null;
  if (isPaused(note?.title) && work.length > 0 && !held) return null; // they let me go on
  return note && (!out || held) && <Note title={note.title} action={out ? action("Sign in") : theirs ? <SwitchAccount /> : held ? <Link href="/activity" className={small}>See what waits</Link> : <LookNow />}>{note.why}</Note>;
}

/** This morning went wrong, and they may not want to wait for the next one. */
function LookNow() {
  const asked = useWorkItem(...LOOK);
  const [problem, setProblem] = useState<string | null>(null);
  if (asked && /^(queued|running|waiting)$/.test(asked.status)) return <span className="text-sm text-quiet">I am looking now.</span>;
  return <>{problem && <span role="alert" className="text-sm font-medium text-problem">{problem}</span>}<Button size="sm" variant="secondary" onClick={async () => setProblem(await askAgent(...LOOK, "Looking for new jobs"))}>Look now</Button></>;
}
