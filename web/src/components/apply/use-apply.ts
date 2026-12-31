"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ApplyState } from "@/lib/apply/types";
import { STOPPED } from "@/lib/stopped";

type Action = { do: "ahead" | "open" | "fill" | "next" | "show" | "sent" | "leave" } | { do: "answer"; id: string; value: string };
/** When to look again. With the form in their hands, their own page can say at any moment that it was sent, or show its next page. */
const LOOK_MS: Partial<Record<ApplyState["phase"], number>> = { ready: 10_000, stopped: 10_000, filled: 2_000 };

const send = (n: string, action: Action) =>
  fetch(`/api/apply/${n}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(action), keepalive: action.do === "leave" });

/** They read an application that is ready, so I read its form meanwhile. Not for one that they only pass by. `n`: null when it is not its turn. */
export function useAhead(n: string | null) {
  useEffect(() => {
    if (!n) return;
    const timer = setTimeout(() => void send(n, { do: "ahead" }).catch(() => {}), 2_000); // without it, opening the form takes as long as ever
    return () => clearTimeout(timer);
  }, [n]);
}

/** Follows the form the server has open, and opens it when there is none. Leaving the page closes it. */
export function useApply(n: string) {
  const [state, setState] = useState<ApplyState | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const look = useRef(() => {});
  const done = useRef(false);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    let here = true;
    done.current = false;
    look.current = async () => {
      clearTimeout(timer);
      if (!here || done.current) return;
      let next: ApplyState | null = null;
      try {
        next = ((await (await fetch(`/api/apply/${n}`, { cache: "no-store" })).json()) as { state: ApplyState | null }).state;
        if (!next && here && !done.current) next = ((await (await send(n, { do: "open" })).json()) as { state: ApplyState | null }).state;
        if (here) {
          if (next) setState(next);
          setProblem((old) => (old === STOPPED ? null : old));
        }
      } catch {
        if (here) setProblem(STOPPED);
      }
      clearTimeout(timer);
      if (here && !done.current) timer = setTimeout(look.current, (next && LOOK_MS[next.phase]) ?? 1_000);
    };
    const leave = () => void send(n, { do: "leave" }).catch(() => {});
    const back = (event: PageTransitionEvent) => event.persisted && look.current();
    look.current();
    window.addEventListener("pagehide", leave);
    window.addEventListener("pageshow", back);
    return () => {
      here = false;
      clearTimeout(timer);
      window.removeEventListener("pagehide", leave);
      window.removeEventListener("pageshow", back);
      leave();
    };
  }, [n]);

  /** One at a time and in order, so an answer is saved before the form is filled. Resolves to what went wrong, or null. */
  const act = useCallback((action: Action): Promise<string | null> => {
    const turn = queue.current.then(async () => {
      if (action.do === "sent") done.current = true;
      try {
        const res = await send(n, action);
        const body = (await res.json()) as { state?: ApplyState | null; error?: string };
        if (!res.ok) return body.error ?? "That did not work. Try again.";
        if (body.state) setState(body.state);
        look.current();
        return null;
      } catch {
        return STOPPED;
      }
    });
    queue.current = turn;
    return turn;
  }, [n]);

  return { state, problem, setProblem, act };
}
