"use client";

import Link from "next/link";
import { useAccount } from "./use-account";

/** How much of the Claude plan is left. Quiet until it matters. */
export function AccountStatus() {
  const account = useAccount();
  const fullest = account?.limits?.rows.toSorted((a, b) => b.percent - a.percent)[0];
  const text = !account ? null
    : !account.installed ? "Claude Code is not installed"
    : !account.email ? "Claude is signed out. Sign in"
    : !fullest ? null
    : fullest.percent >= 100 ? `Claude is used up${fullest.resets ? ` until ${fullest.resets}` : ""}`
    : `Claude: ${100 - Math.round(fullest.percent)}% left ${/week/i.test(fullest.label) ? "this week" : "for now"}`;
  if (!text) return <div className="h-9" />;
  return <Link href="/settings#claude" className="press mx-3 block rounded-lg px-2 py-2 text-xs text-quiet hover:bg-fill hover:text-ink">{text}</Link>;
}
