import { cn } from "@/lib/cn";

/** The way into one row, at its far end. A page has many of these, so they stay quiet until the pointer is on the row (a `group`) or the keyboard is on them. */
export const QUIET = "press -my-3 min-h-11 shrink-0 text-sm font-medium text-quiet hover:text-link focus-visible:text-link group-hover:text-link";

export const Change = ({ className, ...props }: React.ComponentProps<"button">) => <button type="button" className={cn(QUIET, className)} {...props} />;
