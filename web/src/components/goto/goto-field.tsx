"use client";

import { usePathname } from "next/navigation";
import { Search } from "lucide-react";
import { cn } from "@/lib/cn";
import { useMac } from "@/lib/use-mac";
import { KeyCaps } from "./key-caps";
import { openGoto } from "./open";

/** It looks like the field that it opens. */
export function GotoField({ className }: { className?: string }) {
  return (
    <button type="button" aria-haspopup="dialog" aria-label="Go to, or paste anything" onClick={() => openGoto()} className={cn("press flex min-h-9 w-full items-center gap-2 rounded-lg bg-fill px-2 text-left text-sm text-quiet hover:bg-fill-strong hover:text-ink finger:min-h-11 finger:rounded-xl finger:px-3", className)}>
      <Search aria-hidden className="size-4 shrink-0" />
      <span className="min-w-0 flex-1 truncate">Go to, or paste<span className="strip:hidden"> anything</span></span>
      <KeyCaps of="mod+k" mac={useMac()} className="max-strip:hidden" />
    </button>
  );
}

/** On a phone the menu is at the foot and has no room for it, so it stands over Today. */
export const OverToday = () => usePathname() === "/" && <div className="page-edge pt-4 strip:hidden"><GotoField /></div>;
