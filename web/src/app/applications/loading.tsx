import { IfSlow } from "@/components/ui/if-slow";
import { Skeleton } from "@/components/ui/skeleton";

export default function Loading() {
  return (
    <IfSlow><div role="status" aria-label="Loading" className="page-edge page-top">
      <Skeleton className="h-8 w-1/4" />
      <div className="mt-10 space-y-6">{Array.from({ length: 9 }, (_, i) => <div key={i} className="flex gap-3"><Skeleton className="size-10" /><Skeleton className="mt-2 h-6" style={{ width: `${60 - (i % 3) * 12}%` }} /></div>)}</div>
    </div></IfSlow>
  );
}
