import { IfSlow } from "@/components/ui/if-slow";
import { Skeleton } from "@/components/ui/skeleton";

/** The shape of one application: whose it is, what comes next, and its parts. */
export default function Loading() {
  return (
    <IfSlow><div role="status" aria-label="Loading" className="page-edge page-top"><div className="max-w-page">
      <Skeleton className="h-6 w-1/6" />
      <div className="mt-6 flex gap-4"><Skeleton className="size-14 rounded-2xl" /><div className="flex-1 space-y-3"><Skeleton className="h-8 w-2/5" /><Skeleton className="h-4 w-1/4" /></div></div>
      <Skeleton className="mt-10 h-64 rounded-2xl" />
      <div className="mt-10 space-y-6">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-6 w-1/4" />)}</div>
    </div></div></IfSlow>
  );
}
