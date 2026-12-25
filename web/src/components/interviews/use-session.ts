"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Session } from "@/lib/interviews/types";
import { STOPPED } from "@/lib/stopped";
import { useOnce } from "@/lib/use-once";

/** Send something to the app. Resolves to its answer, or to the sentence that says what went wrong. `now`: nothing was saved, because the words are these since somebody changed them. */
export async function send<T>(url: string, body?: unknown, method = "POST"): Promise<{ data: T; error: null; now?: undefined } | { data: null; error: string; now?: string }> {
  try {
    const res = await fetch(url, body === undefined ? { method, cache: "no-store" } : { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const data = (await res.json().catch(() => null)) as (T & { error?: string; now?: string }) | null;
    if (res.ok && data) return { data, error: null };
    return { data: null, error: data?.error ?? "That did not work. Try again.", now: data?.now };
  } catch {
    return { data: null, error: STOPPED };
  }
}

/** How soon to look again, or null when nothing changes by itself. When Claude is away I go on by myself, and this is how the page hears of it. */
const pace = ({ working, problems }: Session) => (Object.values(working).some(Boolean) ? 1_000 : Object.values(problems).some((problem) => problem?.limit) ? 15_000 : null);

/** One saved session, read again while it changes. */
export function useSession<S extends Session>(initial: S) {
  const [session, setSession] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  // An older read that lands after a newer move would put the screen back a step.
  const moves = useRef(0);
  const every = pace(session);
  const { id } = session;
  useEffect(() => {
    if (!every) return;
    const timer = setInterval(async () => {
      const move = moves.current;
      const { data } = await send<{ session: S }>(`/api/interviews/${id}`, undefined, "GET");
      if (data && move === moves.current) setSession(data.session);
    }, every);
    return () => clearInterval(timer);
  }, [every, id]);

  // Two presses in a row are one answer, not one and a move the server no longer allows.
  const once = useOnce();
  const act = useCallback(async (body: Record<string, unknown>) => (await once(async () => {
    moves.current += 1;
    setError(null);
    const { data, error: wrong } = await send<{ session: S }>(`/api/interviews/${id}`, body);
    moves.current += 1;
    if (data) setSession(data.session);
    else setError(wrong);
    return !wrong;
  })) ?? false, [id, once]);
  return { session, error, act, setSession };
}
