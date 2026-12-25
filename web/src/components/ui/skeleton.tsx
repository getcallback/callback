import { cn } from "@/lib/cn";
import type { CSSProperties } from "react";

/** A quiet block that holds the place of something still loading. */
export function Skeleton({ className, style }: { className?: string; style?: CSSProperties }) {
  return <div className={cn("skeleton", className)} style={style} aria-hidden="true" />;
}
