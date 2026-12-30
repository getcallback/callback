import { cn } from "@/lib/cn";
import { Back } from "./back";
import { ToPart } from "./to-part";

/** A page that reads from top to bottom: title, one line about it, and at most one main action. */
export function Page({ back, title, intro, action, children }: {
  back?: { href: string; label: string }; title: string; intro?: React.ReactNode; action?: React.ReactNode; children: React.ReactNode;
}) {
  return (
    <div className="page-edge page-top pb-24"><div className="max-w-page">
      <ToPart />
      {back && <Back {...back} />}
      <header className="mb-10 flex flex-wrap items-start justify-between gap-x-6 gap-y-4">
        <div className="max-w-reading">
          <h1 className="text-2xl font-semibold finger:min-h-11 finger:content-center in-data-[window=mac]:sr-only">{title}</h1>
          {intro && <p className="mt-1 text-quiet">{intro}</p>}
        </div>
        {action}
      </header>
      {children}
    </div></div>
  );
}

export function Section({ id, title, intro, action, children, className }: {
  id?: string; title: string; intro?: React.ReactNode; action?: React.ReactNode; children: React.ReactNode; className?: string;
}) {
  return (
    <section id={id} className={cn("border-t border-line py-10 first-of-type:border-t-0 first-of-type:pt-0", className)}>
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2">
        <h2 className="text-lg font-semibold">{title}</h2>
        {action}
      </div>
      {intro && <p className="-mt-2 mb-3 text-sm text-quiet">{intro}</p>}
      {children}
    </section>
  );
}
