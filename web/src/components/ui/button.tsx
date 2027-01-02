import { cn } from "@/lib/cn";
import { Press } from "./press";

// `primary` is the one main action on a screen. Everything else is `secondary`, or `ghost` when it matters least.
const BASE = "press inline-flex shrink-0 items-center justify-center gap-2 rounded-xl max-w-full text-center text-sm wrap-anywhere font-medium disabled:cursor-default disabled:opacity-50 aria-disabled:cursor-default aria-disabled:opacity-50";
const VARIANTS = {
  primary: "lit bg-action font-semibold text-action-ink shadow-go not-disabled:not-aria-disabled:hover:bg-action-hover not-disabled:not-aria-disabled:active:translate-y-px not-disabled:not-aria-disabled:active:bg-action",
  secondary: "bg-key text-ink shadow-key not-disabled:not-aria-disabled:hover:bg-key-hover not-disabled:not-aria-disabled:active:translate-y-px not-disabled:not-aria-disabled:active:shadow-down",
  ghost: "text-quiet not-disabled:not-aria-disabled:hover:bg-fill not-disabled:not-aria-disabled:hover:text-ink",
};
const SIZES = { default: "min-h-10 px-4 py-2 finger:min-h-11", sm: "min-h-8 rounded-lg px-3 py-1 finger:min-h-11", icon: "size-10 finger:size-11" };
type Look = { variant?: keyof typeof VARIANTS; size?: keyof typeof SIZES; className?: string };
/** The look alone, for a link that is a button. */
export const buttonVariants = ({ variant = "primary", size = "default", className }: Look = {}) => cn(BASE, VARIANTS[variant], SIZES[size], className);

/** The buttons of one thing. The quiet ones keep together, and on a line of their own their words begin where all others do. */
export const Actions = ({ quiet, className, children }: { quiet?: React.ReactNode; className?: string; children: React.ReactNode }) => (
  <div className={cn("flex flex-wrap items-center gap-x-6 gap-y-2", className)}>
    <div className="flex max-w-full flex-wrap items-center gap-2 empty:hidden">{children}</div>
    {quiet && <div className="-ml-4 flex flex-wrap items-center gap-2 empty:hidden">{quiet}</div>}
  </div>
);

export function Button({ variant, size, className, type = "button", ...props }: React.ComponentProps<"button"> & Look) {
  return <Press type={type} className={buttonVariants({ variant, size, className })} {...props} />;
}
