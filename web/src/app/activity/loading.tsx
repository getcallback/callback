import { IfSlow } from "@/components/ui/if-slow";
import { Page } from "@/components/ui/page";
import { Skeleton } from "@/components/ui/skeleton";

export default function Loading() {
  return (
    <IfSlow><Page title="Activity">
      <div className="space-y-4" aria-label="Loading the activity">{Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-11 w-full" />)}</div>
    </Page></IfSlow>
  );
}
