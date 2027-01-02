"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useAccount } from "./use-account";
import { LINE } from "./work-status";

/** What is wrong with their Claude account, or that its plan is nearly used up. Settings has the figures of every other day. */
export function useAccountSays() {
  const account = useAccount();
  const fullest = account?.limits?.rows.toSorted((a, b) => b.percent - a.percent)[0];
  const model = fullest?.label.match(/\((Haiku|Sonnet|Opus)/i)?.[1];
  return !account ? null
    : !account.installed ? "Claude Code is not installed"
    : account.old ? "Claude Code has to be updated"
    : account.no_plan ? "Your Claude plan is not one I can use"
    : !account.email ? "Claude is signed out. Sign in"
    : !fullest || fullest.percent < 85 ? null
    : fullest.percent >= 100 ? `Claude is used up${model ? ` for ${model}` : ""}${fullest.resets ? ` until ${fullest.resets}` : ""}`
    : `Claude: ${100 - Math.round(fullest.percent)}% left ${/week/i.test(fullest.label) ? "this week" : "for now"}`;
}

/** The version of Callback that waits for them. Today has a button for it, and Settings too. */
export function useUpdateSays() {
  const [newer, path] = [useAccount()?.newer, usePathname()];
  return newer && path !== "/" && path !== "/settings" ? { href: "/settings#update", title: `Version ${newer} is out`, line: "Update now" } : null;
}

export function AccountStatus() {
  const [text, update] = [useAccountSays(), useUpdateSays()];
  return <>
    {update && <Link href={update.href} className={LINE}><span className="block font-medium text-ink">{update.title}</span>{update.line}</Link>}
    {text && <Link href="/settings#claude" className={LINE}>{text}</Link>}
  </>;
}
