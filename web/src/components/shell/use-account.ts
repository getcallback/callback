"use client";

import { useSyncExternalStore } from "react";
import type { Account } from "@/components/settings/claude";
import { askWhileSeen } from "@/lib/once.mjs";

// One answer for the whole app, so the menu, Today and Settings cannot disagree about who is signed in to Claude.
let account: Account | null = null;
let stop: (() => void) | null = null;
const listeners = new Set<() => void>();

export async function askAccount(): Promise<Account> {
  const res = await fetch("/api/account");
  if (!res.ok) throw new Error();
  account = (await res.json()) as Account;
  listeners.forEach((tell) => tell());
  return account;
}
export const askWho = () => void askAccount().catch(() => {}); // the app is restarting, and the next look finds it again

/** They may have signed in by hand a moment ago. */
const cameBack = () => { if (!account?.email) askWho(); };

function subscribe(tell: () => void) {
  listeners.add(tell);
  if (!stop) {
    askWho();
    stop = askWhileSeen(askAccount, 5 * 60_000);
    window.addEventListener("focus", cameBack);
  }
  return () => {
    listeners.delete(tell);
    if (listeners.size || !stop) return;
    stop();
    stop = null;
    window.removeEventListener("focus", cameBack);
  };
}

export const useAccount = () => useSyncExternalStore(subscribe, () => account, () => null);
