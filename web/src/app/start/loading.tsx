import { Wordmark } from "@/components/shell/wordmark";
import { IfSlow } from "@/components/ui/if-slow";
import { Skeleton } from "@/components/ui/skeleton";
import { readUser } from "@/lib/you/server";

/** The shape of the first meeting. Without the menu from the start, so it does not show for a moment and go. */
export default function Loading() {
  return (
    <IfSlow><div data-meeting={readUser() === null || undefined} role="status" className="page-edge page-top pb-24" aria-label="Opening the first meeting"><div className="mx-auto max-w-sentence">
      <Wordmark />
      <Skeleton className="mt-10 h-8 w-1/2" />
      <Skeleton className="mt-3 h-14" />
      <Skeleton className="mt-10 h-64" />
    </div></div></IfSlow>
  );
}
