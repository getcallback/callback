"use client";

import { Button } from "@/components/ui/button";
import { ReportHere } from "@/components/settings/report";
import { Wordmark } from "@/components/shell/wordmark";
import { cn } from "@/lib/cn";
import { showHere } from "@/lib/use-opener";

/**
 * One quiet page of the first meeting. There is no menu yet. At the left is what I ask, and at the right lies their CV as a sheet of paper, from the moment they give it.
 * Both are as high as that sheet, so the buttons at the foot of the left one stand at the same height in every step. In a narrow window the sheet goes, unless `lies` says that it is where they give me the CV.
 * `after` is what can wait. It stands under what I ask, and in a narrow window under that sheet.
 */
export function Room({ first, paper, lies, after, children }: { /** Above both. */ first?: React.ReactNode; paper?: React.ReactNode; lies?: boolean; after?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div data-meeting className="page-edge page-top pb-10 [--floor:0px]"><div className={cn("mx-auto max-w-sentence", paper && "@beside/page:max-w-page")}>
      <header className="mb-10"><Wordmark /></header>
      {first}
      <div className={cn(paper && "@beside/page:grid @beside/page:grid-cols-aside @beside/page:gap-x-12", after && "@beside/page:grid-rows-[auto_1fr]")}>
        <div className="flex min-w-0 flex-col">{children}</div>
        {paper && <div className={cn("min-w-0", lies ? "mt-10 @beside/page:mt-0" : "hidden @beside/page:block", after && "@beside/page:row-span-2")}>{paper}</div>}
        {after && <div className="min-w-0">{after}</div>}
      </div>
      <ReportHere />
    </div></div>
  );
}

/** How far they are, and the way back. */
export const Place = ({ nth, busy, onBack }: { nth: string; busy?: boolean; onBack?: () => void }) => (
  <div className={cn("mb-3 flex min-h-8 items-center gap-1 text-sm text-quiet", onBack && "-ml-3")}>
    {onBack && <Button size="sm" variant="ghost" disabled={busy} onClick={onBack}>Back</Button>}
    <span className="tabular-nums">{nth}</span>
  </div>
);

/** The second click of a double click was meant for the page before. It answers nothing on the one that came in between. */
export const once = (event: React.MouseEvent) => { if (event.detail > 1) { event.preventDefault(); event.stopPropagation(); } };

/** The buttons of a step, as low as the sheet beside them, and in view for as long as the step is read. */
export const Foot = ({ children }: { children: React.ReactNode }) => (
  <>
    <div aria-hidden className="min-h-6 flex-1" />
    <div onClickCapture={once} className="foot-text flex flex-wrap items-center gap-2">{children}</div>
  </>
);

/** What went wrong, brought into view above those buttons when it comes. */
export const InView = ({ className, children }: { className?: string; children: React.ReactNode }) => <div ref={showHere} className={cn("scroll-mb-24", className)}>{children}</div>;
