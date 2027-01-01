import { IfSlow } from "@/components/ui/if-slow";
import { Skeleton } from "@/components/ui/skeleton";

export default function Loading() {
  return (
    <IfSlow><div className="page-edge page-top pb-24" aria-label="Loading your work"><div className="mx-auto max-w-reading">
      <Skeleton className="h-8 w-1/12" />
      <Skeleton className="mt-1 h-6 max-w-sentence" />
      <Skeleton className="mt-10 h-40 max-w-reading rounded-xl" />
      <div className="h-10" /><div className="rows max-w-reading">{Array.from({ length: 5 }, (_, i) => <div key={i}><Skeleton className="h-6 w-3/4" /></div>)}</div>
    </div></div></IfSlow>
  );
}
