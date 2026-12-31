"use client";

import Link from "next/link";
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

export function AccountStatus() {
  const text = useAccountSays();
  return text && <Link href="/settings#claude" className={LINE}>{text}</Link>;
}
