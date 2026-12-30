"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { opened, sameQuery } from "./opened.mjs";
import { fits } from "./room";

const WRITE_AFTER_MS = 120;
/** A list and what it opens take turns on the screen. */
const onePane = () => !fits("two");

/** The list an open item covers on a phone: its address, and how far down it was. Kept on the item's own step in the history, so a reload keeps it. A job can also cover the comparison it was opened from, with the list `under` that. */
type List = { query?: string; at: number; under?: List };
const listBehind = () => (window.history.state as { list?: List } | null)?.list;

/**
 * What a list shows (its filters and the row that is open) lives in the address, so Back, a reload and a copied link all show the
 * same thing. The address follows a moment after the screen, because Safari allows only 100 changes in 30 seconds. On a phone, an
 * item opened from the list is a step of its own, so Back returns to the list where they left it.
 */
export function useAddress(path: string) {
  const params = useSearchParams();
  const [query, setQuery] = useState(() => params.toString());
  const waiting = useRef<{ timer: ReturnType<typeof setTimeout>; write: () => void } | null>(null);
  useEffect(() => {
    if (!waiting.current && sameQuery(params.toString(), window.location.search)) setQuery(params.toString());
  }, [params]);
  // Back in the same moment as a tap: the two cancel out before `params` has changed, so only the address knows.
  useEffect(() => {
    const back = () => {
      if (!waiting.current && window.location.pathname === path) setQuery(new URLSearchParams(window.location.search).toString());
    };
    window.addEventListener("popstate", back);
    return () => window.removeEventListener("popstate", back);
  }, [path]);
  // A link pressed right after a choice must still find that choice in the address when it comes back.
  const settle = useCallback(() => {
    if (!waiting.current) return;
    clearTimeout(waiting.current.timer);
    waiting.current.write();
  }, []);
  useEffect(() => {
    window.addEventListener("pointerdown", settle, true);
    window.addEventListener("keydown", settle, true);
    return () => {
      window.removeEventListener("pointerdown", settle, true);
      window.removeEventListener("keydown", settle, true);
      if (waiting.current) clearTimeout(waiting.current.timer);
      waiting.current = null;
    };
  }, [settle]);

  const list = useRef<List | null>(null);
  const item = opened(query);
  useLayoutEffect(() => {
    const left = list.current;
    if (!item && !left) return;
    const back = left?.query !== undefined && opened(left.query) === item;
    list.current = back ? left.under ?? null : item ? listBehind() ?? left ?? { at: 0 } : null;
    // The page itself scrolls on a phone: what they open starts at its top.
    if (onePane()) window.scrollTo(0, back ? left.at : 0);
  }, [item]);

  const change = useCallback((changes: Record<string, string | null>) => {
    const next = new URLSearchParams(query);
    for (const [name, value] of Object.entries(changes)) {
      if (value) next.set(name, value);
      else next.delete(name);
    }
    const text = next.toString();
    const href = `${path}${text ? `?${text}` : ""}${window.location.hash}`;
    const [was, now] = [opened(query), opened(text)];
    if (was && was !== now && list.current?.query !== undefined && now === opened(list.current.query) && onePane()) {
      if (waiting.current) clearTimeout(waiting.current.timer);
      waiting.current = null;
      setQuery(list.current.query);
      return window.history.back();
    }
    setQuery(text);
    const over = next.has("compare") && next.has("job") && was === next.get("compare"); // a job from the comparison, which stays under it
    if ((!was || over) && now && onePane()) {
      settle();
      list.current = { query, at: window.scrollY, under: list.current ?? undefined };
      return window.history.pushState({ list: list.current }, "", href);
    }
    if (waiting.current) clearTimeout(waiting.current.timer);
    const write = () => {
      waiting.current = null;
      window.history.replaceState(now && list.current?.query !== undefined ? { list: list.current } : null, "", href);
    };
    waiting.current = { write, timer: setTimeout(write, WRITE_AFTER_MS) };
  }, [path, query, settle]);
  return [new URLSearchParams(query), change] as const;
}
