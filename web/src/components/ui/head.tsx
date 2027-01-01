import { cn } from "@/lib/cn";
import { Back } from "./back";
import { Fit } from "./fit";
import { Tile } from "./tile";

/** The top of anything about one job, company or conversation: what it is, how it scores, what you can do. */
export function Head({ back, tile, title, titleRef, level: Title = "h1", under, facts, score, words, children }: {
  back?: { href: string; label: string }; tile?: string; title: React.ReactNode; titleRef?: React.Ref<HTMLHeadingElement>; level?: "h1" | "h2"; under?: React.ReactNode; facts?: React.ReactNode;
  score?: number | null; words?: string | null; children?: React.ReactNode;
}) {
  const scored = score !== undefined;
  return (
    <header className={cn("page-edge", Title === "h1" ? "page-top" : "@two/page:pt-10")}><div className={Title === "h1" ? "mx-auto max-w-reading" : "max-w-reading"}>
      {back && <Back {...back} />}
      <div className="flex items-start gap-4">
        {tile && <Tile name={tile} className="size-11 rounded-xl text-lg @reading:size-14 @reading:rounded-2xl @reading:text-2xl" />}
        <div className="min-w-0 flex-1">
          <Title ref={titleRef} tabIndex={-1} className="max-w-reading text-xl font-semibold @reading:text-2xl">{title}</Title>
          {under && <p className="mt-1 text-quiet">{under}</p>}
          {facts && <p className="mt-1 flex max-w-none flex-wrap items-center gap-x-4 gap-y-1 text-sm text-quiet wrap-anywhere">{facts}</p>}
          {scored && <p className="mt-2 @sentence:hidden"><Fit score={score} words={words} className="text-lg" /></p>}
        </div>
        {scored && <div className="shrink-0 text-right @max-sentence:hidden"><Fit score={score} className="text-2xl" /><span className="block text-xs text-quiet">{words}</span></div>}
      </div>
      {children && <div className="mt-6 flex flex-wrap items-center gap-2">{children}</div>}
    </div></header>
  );
}

/** What opens beside a list. Its top goes away with the text, and the row of buttons stays in reach: at the top, or at the foot of a phone (`.buttons`). */
export function Reader({ name, head, actions, children }: { /** What is open, for a screen reader. */ name: string; head: React.ReactNode; actions: React.ReactNode; children: React.ReactNode }) {
  return (
    <article aria-label={name} className="flex flex-col @max-two/page:pb-24 @two/page:h-full @two/page:overflow-y-auto">
      <div className="pb-3">{head}</div>
      <div className="buttons flex flex-wrap items-center gap-2 page-edge bg-page py-3 strip:stays">{actions}</div>
      <div className="page-edge pb-6 pt-4 @two/page:pb-24"><div className="max-w-reading space-y-10">{children}</div></div>
    </article>
  );
}
