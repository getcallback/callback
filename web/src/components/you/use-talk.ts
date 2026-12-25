"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { TalkView } from "@/lib/you/types";
import { send } from "./post";

/** The talk about their work, as it is on disk. `act` says whether it saved. */
export function useTalk(initial: TalkView | null) {
  const [view, setView] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // An older look that lands after a newer move would put the screen back a step.
  const moves = useRef(0);
  const every = !view ? 0 : view.planning || view.writing ? 2_000 : view.problem?.limit ? 15_000 : null;
  useEffect(() => {
    if (every === null) return;
    const look = async () => {
      const move = moves.current;
      const next = await fetch("/api/you/talk", { cache: "no-store" }).then((res) => (res.ok ? (res.json() as Promise<TalkView>) : null)).catch(() => null);
      if (next && move === moves.current) setView(next);
    };
    if (!every) { void look(); return; }
    const timer = setInterval(look, every);
    return () => clearInterval(timer);
  }, [every]);
  const act = useCallback(async (body: { do: string; id?: string; words?: string }) => {
    moves.current += 1;
    setBusy(true);
    setError(null);
    const { data, error: wrong } = await send<TalkView>("/api/you/talk", body);
    moves.current += 1;
    setBusy(false);
    setError(wrong ?? null);
    if (data) setView(data);
    return Boolean(data);
  }, []);
  return { view, setView, busy, error, act };
}
