import { cn } from "@/lib/cn";

/** One part of a page that goes by days: when at the left, and what at its right. In a narrow pane the day stands above it. `alone`: in a frame of its own. `words`: it begins with words and not with a logo, so its first line and the name stand on one line. */
export const Part = ({ name, date, words, alone, titleRef, children }: { name: React.ReactNode; alone?: boolean; /** The date under the name of the day. */ date?: string | null; words?: boolean; titleRef?: React.Ref<HTMLHeadingElement>; children: React.ReactNode }) => (
  <section className={cn("grid gap-x-6 gap-y-2 py-4 @two/page:grid-cols-names", alone && "frame", words && "@two/page:items-baseline")}>
    <h2 ref={titleRef} tabIndex={titleRef ? -1 : undefined} className="pt-2 text-sm font-semibold outline-none">{name}{date && <span className="font-normal text-quiet @max-two/page:pl-2 @two/page:block"> {date}</span>}</h2>
    <div className="min-w-0">{children}</div>
  </section>
);
