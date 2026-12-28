import { IfSlow } from "@/components/ui/if-slow";
import { Skeleton } from "@/components/ui/skeleton";
import { readUser } from "@/lib/you/server";
import FirstMeeting from "./start/loading";

/** The shape of Today: what is next, then two lists. Someone new goes on to the first meeting. */
export default function Loading() {
  if (readUser() === null) return <IfSlow><FirstMeeting /></IfSlow>;
  return (
    <IfSlow><div role="status" aria-label="Loading" className="page-edge page-top">
      <div className="max-w-page space-y-10">
        <div className="h-panel rounded-3xl bg-canvas" />
        {["h-10", "h-14"].map((row) => <div key={row} className="space-y-4"><Skeleton className="h-6 w-1/4" />{[1, 2, 3].map((i) => <Skeleton key={i} className={row} />)}</div>)}
      </div>
    </div></IfSlow>
  );
}
