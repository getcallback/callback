"use client";

import { useEffect } from "react";

/** A link to a part of a page goes there once the page has loaded, and opens it when it is folded. A part they can see already stays where it is. */
export function ToPart() {
  useEffect(() => {
    const go = (arrived: boolean) => {
      const el = location.hash && document.getElementById(decodeURIComponent(location.hash.slice(1)));
      if (!el) return;
      const part = el.closest("details");
      const folded = part && !part.open;
      if (folded) part.open = true;
      if (folded || (arrived && !scrollY && el.getBoundingClientRect().top > innerHeight / 2)) (part ?? el).scrollIntoView();
    };
    const changed = () => go(false); // the browser goes to an open part by itself
    go(true);
    addEventListener("hashchange", changed);
    return () => removeEventListener("hashchange", changed);
  }, []);
  return null;
}
