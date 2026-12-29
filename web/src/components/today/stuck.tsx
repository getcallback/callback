"use client";

import Link from "next/link";
import { useBlocked, useWork } from "@/components/job-list/use-work";
import { SwitchAccount } from "@/components/settings/claude";
import { useAccount } from "@/components/shell/use-account";
import { buttonVariants } from "@/components/ui/button";
import { Note } from "@/components/ui/note";
import type { Claude } from "@/lib/agent/claude-account";

const OUT = "Claude is signed out.";
const action = (label: string) => <Link href="/settings#claude" className={buttonVariants({ size: "sm", variant: "secondary" })}>{label}</Link>;

/**
 * What is holding me up. No Claude, or nobody signed in to it, goes first, because only they can change it. `claude` and `full`: what I knew of their Claude, and why nothing could be saved, when the page was made.
 * What I hear after that takes a note away or changes its words, and never brings one in: it would push down what they are reading. The menu says it at once.
 */
export function Stuck({ note, claude, full }: { note: { title: string; why: string } | null; claude: Claude; full: string | null }) {
  const live = useAccount();
  const blocked = useBlocked(full) && full;
  const held = useWork().some((item) => item.status === "waiting");
  if (blocked) return <Note kind="problem" title={blocked}>As soon as I can save again, I go on by myself. Everything I saved before is still here.</Note>;
  const out = note?.title === OUT;
  const fine = claude.signedIn && !out;
  const { installed, old, signedIn } = fine || !live ? { ...claude, signedIn: fine } : { ...live, signedIn: Boolean(live.email) };
  if (!installed) return <Note title="Claude Code is not on this computer." action={action("See how to install it")}>I need it to read and write for you. Everything I have written so far is here.</Note>;
  if (old) return <Note title="Claude Code has to be updated." action={action("See how to update it")}>I cannot read jobs or write for you until you update it, and then I continue by myself. Everything I have written so far is here to read and send.</Note>;
  if (!signedIn) return <Note title={OUT} action={action("Sign in")}>I cannot read jobs or write for you until you sign in, and then I continue by myself. Everything I have written so far is here to read and send.</Note>;
  return note && (!out || held) && <Note title={note.title} action={out ? action("Sign in") : /used up/.test(note.title) && <SwitchAccount />}>{note.why}</Note>;
}
