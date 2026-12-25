"use client";

import { useEffect, useMemo, useRef, useTransition } from "react";
import { useRouter as useNextRouter } from "next/navigation";

/** The pages that were asked for and are not on the screen yet. */
const coming = new Set<Promise<void>>();
/** Resolves once every page asked for so far is on the screen. */
export const landed = () => Promise.all(coming);

/** Next's router, which also tells `landed` what it was asked for. */
export function useRouter() {
  const router = useNextRouter();
  const [pending, start] = useTransition();
  const tell = useRef<(() => void)[]>([]);
  useEffect(() => { if (!pending) for (const done of tell.current.splice(0)) done(); }, [pending]);
  // A screen that is gone never hears that its page came, so nobody waits for it.
  const here = useRef(false);
  useEffect(() => { here.current = true; return () => { here.current = false; for (const done of tell.current.splice(0)) done(); }; }, []);
  return useMemo(() => {
    const go = (move: () => void) => {
      if (!here.current) return move();
      const page = new Promise<void>((done) => { tell.current.push(done); });
      coming.add(page);
      void page.then(() => coming.delete(page));
      start(move);
    };
    return { ...router, refresh: () => go(() => router.refresh()), push: (href: string) => go(() => router.push(href)), replace: (href: string) => go(() => router.replace(href)) };
  }, [router, start]);
}
