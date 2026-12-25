import { clsx, type ClassValue } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

// The app's own names for a width and a corner, from globals.css, so that the last one given wins here too.
const merge = extendTailwindMerge({ extend: { theme: { container: ["field", "sentence", "reading", "page"], radius: ["paper"] } } });

/** Class joiner with Tailwind conflict resolution — same util as callback-docs. */
export function cn(...inputs: ClassValue[]): string {
  return merge(clsx(inputs));
}
