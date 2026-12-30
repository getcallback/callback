"use client";

import { useEffect, useRef } from "react";
import { cn } from "@/lib/cn";

/** Has a title stood here since the page loaded? */
let been = false;

/** The one thing this moment is about. It takes the focus the last button left behind. */
export function Title({ level: Level = "h1", children, className }: { level?: "h1" | "h2"; children: React.ReactNode; className?: string }) {
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const at = title.current;
    // A page that has just loaded lost no button, and a line beside its title would mark nothing.
    const arrives = !been && !navigator.userActivation?.hasBeenActive;
    setTimeout(() => { been = true; });
    if (arrives) return;
    if (!at || (document.activeElement && document.activeElement !== document.body)) return;
    at.focus({ preventScroll: true });
    if (!window.scrollY) return; // they see the page from its top, and what stands above the title with it
    // From the top of the page when there is room under it, and at the title when there is not.
    const down = at.getBoundingClientRect().top + window.scrollY;
    if (down < window.innerHeight * (window.innerWidth < 768 ? 0.35 : 0.6)) window.scrollTo(0, 0);
    else at.scrollIntoView({ block: "start" });
  }, []);
  return <Level ref={title} tabIndex={-1} className={cn("text-pretty font-semibold", Level === "h1" ? "text-2xl" : "text-xl", className)}>{children}</Level>;
}
