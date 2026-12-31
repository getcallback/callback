import { cn } from "@/lib/cn";
import { Fold } from "@/components/ui/fold";
import { Head } from "@/components/ui/head";
import { Skeleton } from "@/components/ui/skeleton";

/** What stands beside the list. It scrolls as one, so the keys scroll it from its title on, and its top stays in sight. `aside`: what is needed less comes after the rest, or beside it where there is room for three. */
export const Beside = ({ name, head, aside, children }: { name: string; head: React.ReactNode; aside?: React.ReactNode; children: React.ReactNode }) => (
  <article aria-label={name} className="@two/page:h-full @two/page:scroll-pt-40 @two/page:overflow-y-auto">
    <div className="bg-page pb-3 @two/page:stays">{head}</div>
    <div className={cn("page-edge pb-24 pt-3", aside && "space-y-10 @three/page:grid @three/page:grid-cols-post @three/page:items-start @three/page:gap-12 @three/page:space-y-0")}>
      <div className="max-w-reading space-y-10">{children}</div>
      {aside && <div className="max-w-reading">{aside}</div>}
    </div>
  </article>
);

/** The header and the reading area under it, as on the Jobs screen. */
export function Pane({ title, tile, under, facts, actions, aside, children }: { title: string; tile?: string; under?: React.ReactNode; facts?: React.ReactNode; actions?: React.ReactNode; aside?: React.ReactNode; children: React.ReactNode }) {
  return <Beside name={title} head={<Head level="h2" tile={tile} title={title} under={under} facts={facts}>{actions}</Head>} aside={aside}>{children}</Beside>;
}

/** A part of what stands there, under its name. `fold`: it is needed less now, so it is one press away. */
export function Part({ title, heading, fold = false, open, children }: { title: string; heading?: React.Ref<HTMLHeadingElement>; fold?: boolean; open?: boolean; children: React.ReactNode }) {
  if (fold) return <Fold title={<h3 ref={heading}>{title}</h3>} open={open}>{children}</Fold>;
  return <section><h3 ref={heading} tabIndex={-1} className="mb-3 text-lg font-semibold">{title}</h3>{children}</section>;
}

export const PaneLoading = () => (
  <div role="status" aria-label="Loading" className="late page-edge page-top space-y-10">
    <div className="flex gap-4"><Skeleton className="size-11 rounded-xl @reading:size-14 @reading:rounded-2xl" /><div className="flex-1 space-y-3"><Skeleton className="h-8 w-3/5" /><Skeleton className="h-4 w-2/5" /></div></div>
    <div className="max-w-reading space-y-4"><Skeleton className="h-6 w-4/5" /><Skeleton className="h-40 w-full" /></div>
  </div>
);

export function Points({ title, items }: { title: string; items: string[] }) {
  return (
    <section>
      <h3 className="text-lg font-semibold">{title}</h3>
      <ul role="list" className="rows">{items.map((item) => <li key={item}>{item}</li>)}</ul>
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
