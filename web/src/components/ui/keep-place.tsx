"use client";

import { useEffect, useLayoutEffect, useRef } from "react";
import { fits } from "@/lib/room";

/** On a list whose rows are pages of their own: Back lands where they left it. A browser does that by itself, but not after they refresh the page they opened. */
export function KeepPlace() {
  useLayoutEffect(() => {
    const at = (window.history.state as { at?: number } | null)?.at;
    if (at) {
      const back = () => window.scrollTo(0, at);
      back();
      requestAnimationFrame(() => setTimeout(back)); // the browser puts the page where it remembers it at the end of the next frame, and after a slow page that is the top
    }
    const keep = (event: MouseEvent) => { if ((event.target as Element).closest("a")) window.history.replaceState({ at: window.scrollY }, ""); };
    window.addEventListener("click", keep, true);
    return () => window.removeEventListener("click", keep, true);
  }, []);
  return null;
}

/** What somebody reads or writes, one after the other down a pane. */
const LINES = "h2, h3, p, li, dt, summary, label";

/**
 * They make the window smaller or larger, and a pane comes or goes. What they were reading stays where it was on the screen.
 * `open`: they were reading in the pane without having picked its row, and now only one of the two has room.
 */
export function useSamePlace(pane: React.RefObject<HTMLElement | null>, open: () => void) {
  const pick = useRef(open);
  useEffect(() => { pick.current = open; });
  useEffect(() => {
    const main = document.getElementById("main-content")!;
    let two = fits("two");
    let reading = false;
    let seen: Element | undefined;
    let off = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const look = () => {
      const top = Math.max(0, pane.current!.getBoundingClientRect().top);
      seen = [...pane.current!.querySelectorAll(LINES)].find((line) => line.getBoundingClientRect().bottom > top + 8 && line.checkVisibility()); // what is folded away has a place too
      off = seen ? seen.getBoundingClientRect().top - top : 0;
    };
    const moved = (event: Event) => {
      if (!pane.current) return; // nothing to pick from yet
      reading = pane.current.contains(event.target as Node) || (event.target === document && pane.current.offsetParent !== null);
      clearTimeout(timer);
      if (reading) timer = setTimeout(look, 100);
    };
    const back = () => {
      const line = pane.current?.contains(document.activeElement) && document.activeElement!.matches("input, textarea, select") ? document.activeElement! : seen;
      if (!line?.isConnected) return;
      line.scrollIntoView({ block: "start" });
      (fits("two") ? line.closest("article") ?? window : window).scrollBy(0, line === seen ? -off : -96);
    };
    const room = new ResizeObserver(() => {
      if (two === fits("two")) return;
      two = !two;
      clearTimeout(timer);
      if (!reading) return;
      if (pane.current!.offsetParent === null) pick.current();
      requestAnimationFrame(back);
    });
    const kinds = ["scroll", "pointerdown", "keydown"] as const;
    for (const kind of kinds) document.addEventListener(kind, moved, { capture: true, passive: true });
    room.observe(main);
    return () => {
      clearTimeout(timer);
      room.disconnect();
      for (const kind of kinds) document.removeEventListener(kind, moved, { capture: true });
    };
  }, [pane]);
}
