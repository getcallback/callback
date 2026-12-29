import { TWO_PANES } from "./pick-list";
import { Skeleton } from "./skeleton";

/** The shape of a pick list and its reading pane while they load. */
export function ListLoading({ title, label }: { title: string; label: string }) {
  return (
    <div role="status" aria-label={label} className={TWO_PANES}>
      <div className="page-top border-line px-5 @two/page:overflow-hidden @two/page:border-r">
        <h1 className="text-2xl font-semibold finger:min-h-11 finger:content-center in-data-[window=mac]:sr-only">{title}</h1>
        <Skeleton className="mt-4 h-10 rounded-xl" />
        <div className="mt-6 space-y-6">
          {Array.from({ length: 9 }, (_, i) => <div key={i} className="flex gap-3"><Skeleton className="size-10 shrink-0" /><div className="flex-1 space-y-2 pt-1"><Skeleton className="h-4 w-4/5" /><Skeleton className="h-4 w-1/2" /></div></div>)}
        </div>
      </div>
      <div className="page-edge page-top @max-two/page:hidden">
        <div className="flex gap-4"><Skeleton className="size-14 rounded-2xl" /><div className="flex-1 space-y-3"><Skeleton className="h-8 w-3/5" /><Skeleton className="h-4 w-2/5" /></div></div>
        <Skeleton className="mt-6 h-10 w-1/2 rounded-xl" />
        <Skeleton className="mt-6 h-40 max-w-reading rounded-2xl" />
      </div>
    </div>
  );
}
