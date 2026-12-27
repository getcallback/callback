"use client";

import Link from "next/link";
import { useBlocked, useWork } from "@/components/job-list/use-work";
import { SwitchAccount } from "@/components/settings/claude";
import { useAccount } from "@/components/shell/use-account";
import { buttonVariants } from "@/components/ui/button";
import { Note } from "@/components/ui/note";

const OUT = "Claude is signed out.";
const action = (label: string) => <Link href="/settings#claude" className={buttonVariants({ size: "sm", variant: "secondary" })}>{label}</Link>;

/** What is holding me up. No Claude, or nobody signed in to it, goes first, because only they can change it. `missing`: Claude Code is not on this computer. */
export function Stuck({ note, missing }: { note: { title: string; why: string } | null; missing: boolean }) {
  const account = useAccount();
  const blocked = useBlocked();
  const held = useWork().some((item) => item.status === "waiting");
  if (blocked) return <Note kind="problem" title={blocked}>As soon as I can save again, I go on by myself. Everything I saved before is still here.</Note>;
  if (account ? !account.installed : missing) return <Note title="Claude Code is not on this computer." action={action("See how to install it")}>I need it to read and write for you. Everything I have written so far is here.</Note>;
  if (account?.old) return <Note title="Claude Code has to be updated." action={action("See how to update it")}>I cannot read jobs or write for you until you update it, and then I continue by myself. Everything I have written so far is here to read and send.</Note>;
  const out = note?.title === OUT;
  if (account ? !account.email : out) return <Note title={OUT} action={action("Sign in")}>I cannot read jobs or write for you until you sign in, and then I continue by myself. Everything I have written so far is here to read and send.</Note>;
  return note && (!out || held) && <Note title={note.title} action={/used up/.test(note.title) && <SwitchAccount />}>{note.why}</Note>;
}
