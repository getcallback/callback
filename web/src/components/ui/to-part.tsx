"use client";

import { useEffect } from "react";
import { partNamed } from "@/lib/opened.mjs";

/** A link to a part of a page goes there once the page has loaded, and opens it when it is folded. A part they can see already stays where it is. */
export function ToPart() {
  useEffect(() => {
    const go = (arrived: boolean) => {
      const el = document.getElementById(partNamed(location.hash));
      if (!el) return;
      const part = el.closest("details");
      let folded = false;
      for (let one = part; one; one = one.parentElement!.closest("details")) if (!one.open) folded = one.open = true; // a part can stand in another one
      // One row of a list can stand far below the name of its part.
      if (folded || (arrived && !scrollY && el.getBoundingClientRect().top > innerHeight / 2)) (part && el.tagName !== "LI" ? part : el).scrollIntoView();
    };
    const changed = () => go(false); // the browser goes to an open part by itself
    go(true);
    addEventListener("hashchange", changed);
    return () => removeEventListener("hashchange", changed);
  }, []);
  return null;
}
