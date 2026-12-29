import { Skeleton } from "@/components/ui/skeleton";

/** What opens beside the list scrolls by itself, with all that is in it. */
export const PANE = "relative @max-two/page:pb-24 @two/page:h-full @two/page:overflow-y-auto";

/** The shape of one application beside the list: whose it is, what comes next, and its parts. */
export const PaneShape = () => (
  <div role="status" aria-label="Loading" className="page-edge pt-10"><div className="max-w-reading">
    <div className="flex gap-4"><Skeleton className="size-14 rounded-2xl" /><div className="flex-1 space-y-3"><Skeleton className="h-8 w-3/5" /><Skeleton className="h-4 w-2/5" /></div></div>
    <Skeleton className="mt-10 h-64 rounded-2xl" />
    <div className="mt-10 space-y-6">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-6 w-1/4" />)}</div>
  </div></div>
);
