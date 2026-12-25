"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { sameQuery } from "@/lib/opened.mjs";
import { keepFocus, onSay } from "@/lib/keep-focus";

type ProgressState = "idle" | "loading" | "done";

const START_EVENT = "callback:route-progress:start";

/** Start the navigation indicator before a route transition begins. */
function startRouteProgress() {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(START_EVENT));
  }
}

/**
 * App Router does not expose the old router event API. This small client
 * indicator listens for internal link clicks and completes when the committed
 * pathname or query string changes, while route-level `loading.tsx` supplies
 * the detailed skeleton underneath it.
 */
export function RouteProgress() {
  useEffect(keepFocus, []);
  /** The last thing said. It goes after a while, so that nobody comes across it later. */
  const [said, setSaid] = useState("");
  useEffect(() => {
    let timer: number;
    let next: string[] = [];
    // Empty first, so that the same words can be said again. What comes in one moment is said together.
    const stop = onSay((words) => { setSaid(""); if (!next.includes(words)) next.push(words); window.clearTimeout(timer); timer = window.setTimeout(() => { setSaid(next.join(" ")); next = []; timer = window.setTimeout(() => setSaid(""), 10_000); }, 100); });
    return () => { stop(); window.clearTimeout(timer); };
  }, []);
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const locationKey = `${pathname}?${searchParams.toString()}`;
  const [state, setState] = useState<ProgressState>("idle");
  const doneTimer = useRef<number | undefined>(undefined);
  const safetyTimer = useRef<number | undefined>(undefined);
  const activeLocation = useRef(locationKey);

  useEffect(() => {
    const onStart = () => {
      window.clearTimeout(doneTimer.current);
      window.clearTimeout(safetyTimer.current);
      setState("loading");
      setSaid("");
      // Same-route clicks and cancelled navigations must not leave a bar stuck.
      safetyTimer.current = window.setTimeout(() => setState("idle"), 8000);
    };

    const onClick = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const target = event.target;
      if (!(target instanceof Element)) return;
      const anchor = target.closest("a");
      if (!anchor || anchor.target === "_blank" || anchor.hasAttribute("download")) return;
      const href = anchor.getAttribute("href");
      if (!href || href.startsWith("#")) return;

      let url: URL;
      try {
        url = new URL(anchor.href, window.location.href);
      } catch {
        return;
      }
      if (url.origin !== window.location.origin) return;
      if (url.pathname === window.location.pathname && sameQuery(url.search, window.location.search)) return;
      startRouteProgress();
    };

    window.addEventListener(START_EVENT, onStart);
    document.addEventListener("click", onClick, true);
    return () => {
      window.removeEventListener(START_EVENT, onStart);
      document.removeEventListener("click", onClick, true);
    };
  }, []);

  useEffect(() => {
    if (locationKey === activeLocation.current) return;
    activeLocation.current = locationKey;
    window.clearTimeout(safetyTimer.current);
    setState((current) => (current === "loading" ? "done" : current));
    doneTimer.current = window.setTimeout(() => setState("idle"), 500);
    return () => window.clearTimeout(doneTimer.current);
  }, [locationKey]);

  return (
    <>
      <div className="sr-only" role="status" aria-live="polite">
        {state === "loading" ? "Loading page" : said}
      </div>
      <div aria-hidden="true" className="pointer-events-none fixed inset-x-0 top-0 z-[100] h-[2px]">
        <div data-state={state} className="route-bar h-full w-full rounded-r-full" />
      </div>
    </>
  );
}
