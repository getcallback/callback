"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { send as post } from "@/components/you/post";
import type { Session } from "@/lib/interviews/types";
import { useOnce } from "@/lib/use-once";

/** Send something to the app. Most of it is no saving, so it does not say that. */
export const DID_NOT_WORK = "That did not work. Try again.";
export const send = <T,>(url: string, body?: unknown, method = "POST") => post<T>(url, body, method, DID_NOT_WORK);

/** How soon to look again, or null when nothing changes by itself. When Claude is away I continue by myself, and this is how the page hears of it. */
const pace = ({ working, problems }: Session) => (Object.values(working).some(Boolean) ? 1_000 : Object.values(problems).some((problem) => problem?.limit) ? 15_000 : null);

/** One saved session, read again while it changes. `stay`: what is on the screen may not go yet, though this newer one came. */
export function useSession<S extends Session>(initial: S, stay?: (next: S, now: S) => boolean) {
  const [session, setSession] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  // Deleted in another window, so there is nothing to look for.
  const [gone, setGone] = useState(false);
  // An older read that lands after a newer move would put the screen back a step.
  const moves = useRef(0);
  const every = gone ? null : pace(session);
  const { id } = session;
  const waits = useRef(stay);
  useEffect(() => { waits.current = stay; });
  useEffect(() => {
    if (!every) return;
    const timer = setInterval(async () => {
      const move = moves.current;
      const { data, error: wrong, gone: deleted } = await send<{ session: S }>(`/api/interviews/${id}`, undefined, "GET");
      if (deleted) { setGone(true); setError(wrong); }
      if (data && move === moves.current) setSession((now) => (waits.current?.(data.session, now) ? now : data.session));
    }, every);
    return () => clearInterval(timer);
  }, [every, id]);

  // Two presses in a row are one answer, not one and a move the server no longer allows.
  const once = useOnce();
  const act = useCallback(async (body: Record<string, unknown>) => (await once(async () => {
    moves.current += 1;
    setError(null);
    const { data, error: wrong, gone: deleted } = await send<{ session: S }>(`/api/interviews/${id}`, body);
    moves.current += 1;
    if (deleted) setGone(true);
    if (data) setSession(data.session);
    else setError(wrong);
    return !wrong;
  })) ?? false, [id, once]);
  return { session, error, gone, act };
}
