import { IfSlow } from "@/components/ui/if-slow";
import { Skeleton } from "@/components/ui/skeleton";

export default function Loading() {
  return (
    <IfSlow><div className="page-edge page-top pb-24" aria-label="Loading what I know about you"><div className="mx-auto max-w-page">
      <Skeleton className="h-8 w-1/12" />
      <Skeleton className="mt-1 h-6 max-w-sentence" />
      <div className="mt-10 grid gap-x-12 gap-y-10 @two/page:grid-cols-ends">
        <div className="rows max-w-reading">{Array.from({ length: 7 }, (_, i) => <div key={i} className="grid grid-cols-names gap-6"><Skeleton className="h-6 w-3/4" /><Skeleton className="h-6" /></div>)}</div>
        <Skeleton className="aspect-[210/297] w-[160px] rounded-paper @two/page:w-[256px]" />
      </div>
    </div></div></IfSlow>
  );
}
