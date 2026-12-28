"use client";

import { use, useState, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { waitFor } from "@/lib/soon.mjs";

/**
 * The shape of the next page, once it is slow to come. React keeps a shape on the screen for 300 ms, and that would hold back a page that is there sooner.
 * Until then they see the page they were on, with the bar at the top. The first page has none before it, so its shape is sent at once.
 */
export function IfSlow({ children }: { children: ReactNode }) {
  const path = usePathname();
  const [wait] = useState(() => (typeof window === "undefined" ? null : waitFor(path)));
  if (wait) use(wait);
  return children;
}
