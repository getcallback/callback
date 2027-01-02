import { PagePicture } from "@/components/ui/page-picture";

/** The letter and the CV, laid on a panel as paper, at the right of its words. The panel is `overflow-hidden` and `@two/page:flex`, and at least `min-h-panel`. They are there to be recognised, and the words beside them say the same. */
export const Papers = ({ cv, letter }: { cv: string; letter: string | null }) => (
  <div aria-hidden className="pointer-events-none relative ml-auto hidden w-[25rem] shrink-0 self-stretch @two/page:block">
    {letter && <div className="as-a-cv absolute left-8 top-5 aspect-[210/297] w-[13.5rem] -rotate-[5deg] overflow-hidden rounded-paper bg-white px-5 py-6 text-[5.5px] leading-[1.7] text-[#3b4440] shadow-paper"><p className="whitespace-pre-line">{letter}</p></div>}
    <div className="absolute right-0 top-0 w-[14.5rem] rotate-[3.5deg] overflow-hidden rounded-paper opacity-0 shadow-paper transition-opacity has-data-drawn:opacity-100"><PagePicture src={cv} label="Your CV for this job" /></div>
  </div>
);
