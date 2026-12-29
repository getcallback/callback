import { cn } from "@/lib/cn";
import { Head } from "@/components/ui/head";
import { Skeleton } from "@/components/ui/skeleton";

/** What stands beside the list. It scrolls as one, so the keys scroll it from its title on, and its top stays in sight. */
export const Beside = ({ name, head, children }: { name: string; head: React.ReactNode; children: React.ReactNode }) => (
  <article aria-label={name} className="lg:h-full lg:scroll-pt-40 lg:overflow-y-auto">
    <div className="bg-page lg:sticky lg:top-0 lg:z-10 lg:after:pointer-events-none lg:after:absolute lg:after:inset-x-0 lg:after:top-full lg:after:h-4 lg:after:bg-linear-to-b lg:after:from-page lg:after:to-transparent">{head}</div>
    <div className="page-edge pb-24 pt-6"><div className="max-w-reading space-y-10">{children}</div></div>
  </article>
);

/** The header and the reading area under it, as on the Jobs screen. */
export function Pane({ title, tile, facts, actions, children }: { title: string; tile?: string; facts?: React.ReactNode; actions?: React.ReactNode; children: React.ReactNode }) {
  return <Beside name={title} head={<Head level="h2" tile={tile} title={title} facts={facts}>{actions}</Head>}>{children}</Beside>;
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
