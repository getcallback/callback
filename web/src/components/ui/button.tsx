import { cn } from "@/lib/cn";
import { Press } from "./press";

// `primary` is the one main action on a screen. Everything else is `secondary`, or `ghost` when it matters least.
const BASE = "press inline-flex shrink-0 items-center justify-center gap-2 rounded-xl max-w-full text-center text-sm wrap-anywhere font-medium active:scale-[0.98] disabled:cursor-default disabled:opacity-50 aria-disabled:cursor-default aria-disabled:opacity-50 aria-disabled:active:scale-100 disabled:active:scale-100";
const VARIANTS = {
  primary: "bg-action font-semibold text-action-ink not-disabled:not-aria-disabled:hover:bg-action-hover not-disabled:not-aria-disabled:hover:shadow-[0_8px_20px_-8px_var(--action)] not-disabled:not-aria-disabled:active:bg-action",
  secondary: "bg-fill text-ink not-disabled:not-aria-disabled:hover:bg-fill-strong",
  ghost: "text-quiet not-disabled:not-aria-disabled:hover:bg-fill not-disabled:not-aria-disabled:hover:text-ink",
};
const SIZES = { default: "min-h-10 px-4 py-2 finger:min-h-11", sm: "min-h-8 rounded-lg px-3 py-1 finger:min-h-11", icon: "size-10 finger:size-11" };
type Look = { variant?: keyof typeof VARIANTS; size?: keyof typeof SIZES; className?: string };
/** The look alone, for a link that is a button. */
export const buttonVariants = ({ variant = "primary", size = "default", className }: Look = {}) => cn(BASE, VARIANTS[variant], SIZES[size], className);

export function Button({ variant, size, className, type = "button", ...props }: React.ComponentProps<"button"> & Look) {
  return <Press type={type} className={buttonVariants({ variant, size, className })} {...props} />;
}
