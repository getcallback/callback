import { IfSlow } from "@/components/ui/if-slow";
import { Skeleton } from "@/components/ui/skeleton";

export default function Loading() {
  return (
    <IfSlow><div className="page-edge page-top pb-24" aria-label="Loading the settings">
      <Skeleton className="h-8 w-1/6" />
      <div className="mt-10 max-w-reading space-y-4"><Skeleton className="h-6 w-1/6" /><Skeleton className="h-6 w-1/2" /><Skeleton className="h-14" /><Skeleton className="h-14" /><Skeleton className="mt-10 h-6 w-1/4" /><Skeleton className="h-11" /><Skeleton className="h-64" /></div>
    </div></IfSlow>
  );
}
