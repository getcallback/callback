import { Room } from "@/components/start/room";
import { Desk, Picture } from "@/components/start/sheet";
import { IfSlow } from "@/components/ui/if-slow";
import { Skeleton } from "@/components/ui/skeleton";
import { readUser } from "@/lib/you/server";

/** The shape of the first meeting, without the menu from the start, so that does not show for a moment and go. Once I know them, it is the shape of their first job. */
export default function Loading() {
  const lines = <><Skeleton className="h-10 w-1/2" /><Skeleton className="mt-3 h-14" /><Skeleton className="mt-10 h-40" /></>;
  return (
    <IfSlow><div role="status" aria-label="Opening the first meeting">
      {readUser() === null ? <Room paper={<Desk><Picture src={null} label="" /></Desk>}>{lines}</Room> : <div className="page-edge page-top"><div className="max-w-reading">{lines}</div></div>}
    </div></IfSlow>
  );
}
