import { extendTailwindMerge } from "tailwind-merge";

// The app's own names for a width and a corner, from globals.css, so that the last one given wins here too.
export const cn = extendTailwindMerge({ extend: { theme: { container: ["field", "sentence", "reading", "page"], radius: ["paper"] } } });
