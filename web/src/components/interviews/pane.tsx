import { cn } from "@/lib/cn";
import { Head } from "@/components/ui/head";
import { Skeleton } from "@/components/ui/skeleton";

/** The header and the reading area under it, as on the Jobs screen. */
export function Pane({ title, tile, facts, actions, children }: { title: string; tile?: string; facts?: React.ReactNode; actions?: React.ReactNode; children: React.ReactNode }) {
  return (
    <article className="flex h-full min-h-0 flex-col">
      <Head level="h2" tile={tile} title={title} facts={facts}>{actions}</Head>
      <div className="reading page-edge"><div className="max-w-reading space-y-10">{children}</div></div>
    </article>
  );
}

export const PaneLoading = () => (
  <div role="status" aria-label="Loading" className="page-edge page-top space-y-10">
    <div className="flex gap-4"><Skeleton className="size-11 rounded-xl md:size-14 md:rounded-2xl" /><div className="flex-1 space-y-3"><Skeleton className="h-8 w-3/5" /><Skeleton className="h-4 w-2/5" /></div></div>
    <div className="max-w-reading space-y-4"><Skeleton className="h-6 w-4/5" /><Skeleton className="h-40 w-full" /></div>
  </div>
);

export function Points({ title, items }: { title: string; items: string[] }) {
  return (
    <section>
      <h3 className="text-lg font-semibold">{title}</h3>
      <ul className="rows">{items.map((item) => <li key={item}>{item}</li>)}</ul>
    </section>
  );
}

/** A line that opens to show the rest of it. */
export function FoldRow({ title, side, open, className, children }: { title: React.ReactNode; side?: React.ReactNode; open?: boolean; className?: string; children: React.ReactNode }) {
  return (
    <details open={open} className="group">
      <summary className="row -mx-3 flex items-baseline justify-between gap-x-6 py-3 pl-8 text-sm">
        <span className="line-clamp-2 font-medium group-open:line-clamp-none">{title}</span>
        {side && <span className="shrink-0">{side}</span>}
      </summary>
      <div className={cn("pb-6 pl-5 pt-1", className)}>{children}</div>
    </details>
  );
}
