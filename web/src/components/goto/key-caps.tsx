import { cn } from "@/lib/cn";
import { keyWords } from "./keys.mjs";

/** One key, or more pressed together, as the menus of this computer write them. */
export function KeyCaps({ of, mac, className }: { of: string; mac: boolean; className?: string }) {
  const { shown, said } = keyWords(of, mac);
  return <kbd className={cn("shrink-0 whitespace-nowrap font-sans text-xs text-quiet", className)}><span className="sr-only">{said}</span><span aria-hidden>{shown}</span></kbd>;
}
