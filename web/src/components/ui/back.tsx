"use client";

import Link from "next/link";
import { ArrowLeft } from "lucide-react";

/**
 * A link to the page they came from does what the browser's Back does: that page is as they left it, and not at its top again.
 * A browser that cannot say what was before this page follows the link.
 */
export function stepBack(event: React.MouseEvent<HTMLAnchorElement>) {
  if (event.metaKey || event.ctrlKey || event.shiftKey || !("navigation" in window)) return;
  const { currentEntry } = window.navigation;
  if (!currentEntry || window.navigation.entries()[currentEntry.index - 1]?.url !== event.currentTarget.href) return;
  event.preventDefault();
  window.history.back();
}

/** The way back, on every page that has one. */
export const BACK = "press -ml-2 mb-3 inline-flex min-h-8 max-w-full items-center gap-2 rounded-lg px-2 text-sm font-medium text-quiet hover:bg-fill hover:text-ink finger:min-h-11";
/** The toolbar of the window on a Mac has Back, so a page there does not say it again. */
export const IN_WINDOW = "in-data-[window=mac]:hidden";
export const Back = ({ href, label }: { href: string; label: string }) => (
  <Link href={href} onClick={stepBack} className={`${BACK} ${IN_WINDOW}`}><ArrowLeft aria-hidden className="size-4 shrink-0" /><span className="truncate">{label}</span></Link>
);
