/** A part of a page that opens when they want it: its name, and the fact that matters at the far end. A link to it opens it, and the browser can do so before React is here: that is no mistake to report. */
export const Fold = ({ id, title, side, open, children }: { id?: string; title: React.ReactNode; side?: React.ReactNode; open?: boolean; children: React.ReactNode }) => (
  <details id={id} open={open} suppressHydrationWarning className="border-t border-line last:border-b">
    <summary className="flex flex-wrap items-baseline justify-between gap-x-6 py-4 text-lg font-semibold wrap-anywhere">{title}{side && <span className="text-sm font-normal text-quiet">{side}</span>}</summary>
    <div className="pb-10 pt-1">{children}</div>
  </details>
);
