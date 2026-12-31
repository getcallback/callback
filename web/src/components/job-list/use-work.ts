"use client";

import { useEffect, useSyncExternalStore } from "react";
import { useRouter } from "@/lib/use-router";
import type { Work } from "@/lib/agent/types";
import { forget } from "@/lib/ahead";
import { IN_FRONT } from "@/lib/in-front";
import { STOPPED } from "@/lib/stopped";
import { isLook, newsIn } from "@/lib/work-result.mjs";
import { askWho } from "@/components/shell/use-account";

// One poller for the whole app: everything that shows the agent's work reads the same copy.
let work: Work[] = [];
let blocked: string | null | undefined; // undefined until I have asked
/** How often in a row the app did not answer. Once can be a moment in which it starts again. */
let missed = 0;
let timer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<() => void>();
const NONE: Work[] = [];

const waits = (list: Work[]) => list.filter((item) => item.status === "waiting").map((item) => item.endedAt).join();
const isLive = (item: Work) => item.status === "queued" || item.status === "running";

/** Look at the agent's work now, such as when an answer may have set some going. */
export async function refresh() {
  if (timer) clearTimeout(timer);
  timer = null;
  try {
    // While they have this page in front of them, no alert has to tell them of what stands on it.
    const res = await fetch("/api/work", { cache: "no-store", headers: document.hasFocus() ? { [IN_FRONT]: "yes" } : {} });
    if (res.ok) {
      const { work: next, blocked: why } = (await res.json()) as { work: Work[]; blocked: string | null };
      const back = missed > 1;
      missed = 0;
      if (back || why !== blocked || JSON.stringify(next) !== JSON.stringify(work)) {
        blocked = why;
        if (waits(next) !== waits(work)) askWho(); // it stopped for Claude, or Claude is back
        if (work.some((was) => isLive(was) && !next.some((now) => now.id === was.id && isLive(now)))) forget(); // what was read ahead does not have what I just finished
        work = next;
        listeners.forEach((tell) => tell());
      }
    }
  } catch {
    // The app is restarting, and the next poll finds it again, or it has stopped.
    missed += 1;
    if (missed === 2) listeners.forEach((tell) => tell());
  }
  if (listeners.size && isSeen()) timer = setTimeout(refresh, work.some(isLive) ? 2_000 : 15_000);
}

/** A page left open behind others asks for nothing, for days if need be, and at once when they are back at it. */
const isSeen = () => document.visibilityState === "visible";
const turned = () => {
  if (isSeen()) void refresh();
  else if (timer) clearTimeout(timer);
};

/** Something else found out first that the app does not answer. */
export function isGone() {
  missed = Math.max(missed, 2);
  listeners.forEach((tell) => tell());
}

function subscribe(tell: () => void) {
  listeners.add(tell);
  if (listeners.size === 1) {
    void refresh();
    document.addEventListener("visibilitychange", turned);
  }
  return () => {
    listeners.delete(tell);
    if (listeners.size) return;
    document.removeEventListener("visibilitychange", turned);
    if (timer) clearTimeout(timer);
    timer = null;
  };
}

export function useWork(): Work[] {
  return useSyncExternalStore(subscribe, () => work, () => NONE);
}

/** Why nothing I make can be saved now, in a sentence, or null. `known`: what the page was made with, which counts until I have asked. */
export function useBlocked(known: string | null = null) {
  const now = useSyncExternalStore(subscribe, () => blocked, () => undefined);
  return now === undefined ? known : now;
}

/** The app does not answer any more. */
export const useGone = () => useSyncExternalStore(subscribe, () => missed > 1, () => false);

export function useWorkItem(kind: string, subject: string): Work | undefined {
  return useWork().find((item) => item.kind === kind && item.subject === subject);
}

/** Reads the page again when some of this work ended after `at`, when the page was read. */
export function useNewer(at: string, ...items: (Work | undefined)[]) {
  const router = useRouter();
  const newer = items.map((item) => item?.endedAt ?? "").filter((ended) => ended > at).sort().at(-1);
  useEffect(() => { if (newer) router.refresh(); }, [newer, router]);
}

/** A job or an alert they gave me, or a job I had left out, that I am still reading. */
export const useAdding = () => useWork().some((item) => /^(add|alert|reread)$/.test(item.kind) && isLive(item));

/** The jobs whose application I am writing now, by the id each was asked for under. */
export const usePreparing = () => useWork().filter((item) => item.kind === "prepare" && isLive(item)).map((item) => item.subject);

/** What I finished for them, until they open it. */
export const useNews = () => newsIn(useWork());

/** The look for new jobs that is under way, if there is one. */
export function useLooking(): Work | undefined {
  return useWork().find(isLook);
}

/** They are on the page of something I finished, so it is news no longer, in this window or another. */
export async function markSeen(id: string) {
  await fetch(`/api/work?id=${encodeURIComponent(id)}`, { method: "PATCH" }).catch(() => null); // if this fails, it stays news
  await refresh();
}

/** Take a piece of work off the list. */
export async function dropWork(id: string) {
  await fetch(`/api/work?id=${encodeURIComponent(id)}`, { method: "DELETE" }).catch(() => null); // if this fails, Activity can still remove it
  await refresh();
}

/** Stop what is running. Resolves to an error sentence, or null once it has ended. */
export async function stopWork(id: string): Promise<string | null> {
  const res = await fetch(`/api/work?stop&id=${encodeURIComponent(id)}`, { method: "DELETE" }).catch(() => null);
  await refresh();
  if (!res) return STOPPED;
  return res.ok ? null : ((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? "I could not stop it. Try again.";
}

const asking = new Map<string, Promise<string | null>>();
/** Ask the agent to do something. Resolves to an error sentence, or null once it is queued. A second press while it is on its way is the same request. */
export function askAgent(kind: string, subject: string, label: string, input?: unknown): Promise<string | null> {
  const key = `${kind} ${subject}`;
  const asked = asking.get(key) ?? ask(kind, subject, label, input).finally(() => asking.delete(key));
  asking.set(key, asked);
  return asked;
}

async function ask(kind: string, subject: string, label: string, input: unknown): Promise<string | null> {
  try {
    const res = await fetch("/api/work", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind, subject, label, input }) });
    if (!res.ok) return ((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? "The agent could not start. Try again.";
    await refresh();
    return null;
  } catch {
    return STOPPED;
  }
}
