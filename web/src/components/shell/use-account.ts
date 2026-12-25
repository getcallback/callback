"use client";

import { useSyncExternalStore } from "react";
import type { Account } from "@/components/settings/claude";

// One answer for the whole app, so the menu, Today and Settings cannot disagree about who is signed in to Claude.
let account: Account | null = null;
let timer: ReturnType<typeof setInterval> | null = null;
const listeners = new Set<() => void>();

export async function askAccount(): Promise<Account> {
  const res = await fetch("/api/account");
  if (!res.ok) throw new Error();
  account = (await res.json()) as Account;
  listeners.forEach((tell) => tell());
  return account;
}
export const askWho = () => void askAccount().catch(() => {}); // the app is restarting, and the next look finds it again

/** They may have signed in from Terminal a moment ago. */
const cameBack = () => { if (!account?.email) askWho(); };

function subscribe(tell: () => void) {
  listeners.add(tell);
  if (!timer) {
    askWho();
    timer = setInterval(askWho, 5 * 60_000);
    window.addEventListener("focus", cameBack);
  }
  return () => {
    listeners.delete(tell);
    if (listeners.size || !timer) return;
    clearInterval(timer);
    timer = null;
    window.removeEventListener("focus", cameBack);
  };
}

export const useAccount = () => useSyncExternalStore(subscribe, () => account, () => null);
