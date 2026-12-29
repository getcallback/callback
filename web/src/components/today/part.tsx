/** One part of a page that goes by days: when at the left, and what at its right. In a narrow pane the day stands above it. */
export const Part = ({ name, date, titleRef, children }: { name: React.ReactNode; /** The date under the name of the day. */ date?: string | null; titleRef?: React.Ref<HTMLHeadingElement>; children: React.ReactNode }) => (
  <section className="grid gap-x-6 gap-y-2 py-5 @two/page:grid-cols-names">
    <h2 ref={titleRef} tabIndex={titleRef ? -1 : undefined} className="pt-2 text-sm font-semibold outline-none">{name}{date && <span className="font-normal text-quiet @max-two/page:pl-2 @two/page:block"> {date}</span>}</h2>
    <div className="min-w-0">{children}</div>
  </section>
);
