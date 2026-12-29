"use client";

import { useKeys } from "@/lib/use-command";

/** The keys of every command on the page, in a browser and in the window. */
export function Keys() {
  useKeys();
  return null;
}
