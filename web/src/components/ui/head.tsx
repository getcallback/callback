import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { cn } from "@/lib/cn";
import { Fit } from "./fit";
import { Tile } from "./tile";

/** The way back, on every page that has one. */
export const BACK = "press -ml-2 mb-3 inline-flex min-h-8 items-center gap-2 rounded-lg px-2 text-sm font-medium text-quiet hover:bg-fill hover:text-ink max-md:min-h-11";
export const Back = ({ href, label }: { href: string; label: string }) => (
  <Link href={href} className={BACK}><ArrowLeft aria-hidden className="size-4" /> {label}</Link>
);

/** The top of anything about one job, company or conversation: what it is, how it scores, what you can do. */
export function Head({ back, tile, title, titleRef, level: Title = "h1", under, facts, score, words, children }: {
  back?: { href: string; label: string }; tile?: string; title: React.ReactNode; titleRef?: React.Ref<HTMLHeadingElement>; level?: "h1" | "h2"; under?: React.ReactNode; facts?: React.ReactNode;
  score?: number | null; words?: string | null; children?: React.ReactNode;
}) {
  const scored = score !== undefined;
  return (
    <header className={cn("page-edge", Title === "h1" ? "page-top" : "lg:pt-10")}><div className={Title === "h1" ? "max-w-page" : "max-w-reading"}>
      {back && <Back {...back} />}
      <div className="flex items-start gap-4">
        {tile && <Tile name={tile} className="size-11 rounded-xl text-lg md:size-14 md:rounded-2xl md:text-2xl" />}
        <div className="min-w-0 flex-1">
          <Title ref={titleRef} tabIndex={-1} className="max-w-reading text-xl font-semibold focus:outline-none md:text-2xl">{title}</Title>
          {under && <p className="mt-1 text-quiet">{under}</p>}
          {facts && <p className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-quiet">{facts}</p>}
          {scored && <p className="mt-2 sm:hidden"><Fit score={score} words={words} className="text-lg" /></p>}
        </div>
        {scored && <div className="shrink-0 text-right max-sm:hidden"><Fit score={score} className="text-2xl" /><span className="block text-xs text-quiet">{words}</span></div>}
      </div>
      {children && <div className="mt-6 flex flex-wrap items-center gap-2">{children}</div>}
    </div></header>
  );
}

/** What opens beside a list. Its top goes away with the text, and the row of buttons stays in reach. */
export function Reader({ head, actions, children }: { head: React.ReactNode; actions: React.ReactNode; children: React.ReactNode }) {
  return (
    <article className="lg:h-full lg:overflow-y-auto">
      <div className="pb-3">{head}</div>
      <div className="relative z-10 flex flex-wrap items-center gap-2 page-edge bg-page py-3 after:pointer-events-none after:absolute after:inset-x-0 after:top-full after:h-4 after:bg-linear-to-b after:from-page after:to-transparent lg:sticky lg:top-0">{actions}</div>
      <div className="page-edge pb-24 pt-4"><div className="max-w-reading space-y-10">{children}</div></div>
    </article>
  );
}
