import { PagePicture } from "@/components/ui/page-picture";
import { Prose } from "@/components/ui/prose";
import { cn } from "@/lib/cn";

/** cv.md has "CV --" and one contact line under another; on screen those are a name, under the title of the page, and separate lines. */
export const asRead = (cv: string) => cv.replace(/^# (CV -- )?/m, "## ").replaceAll(" -- ", ", ").replace(/(\S)\n(?=\S)/g, "$1  \n");

/** The desk that a sheet of paper lies on. `under`: a line about it. */
export const Desk = ({ under, className, children }: { under?: React.ReactNode; className?: string; children: React.ReactNode }) => (
  <div className={cn("self-start", className)}>
    <div className="overflow-hidden rounded-3xl bg-canvas p-6"><div className="overflow-hidden rounded-paper bg-white shadow-paper">{children}</div></div>
    {under && <p className="mt-3 break-words px-6 text-center text-xs text-quiet">{under}</p>}
  </div>
);

/** A CV as a picture. Without one it is a blank sheet that waits for it. */
export const Picture = ({ src, label }: { src: string | null; label: string }) => (src ? <PagePicture src={src} label={label} /> : <div className="aspect-[210/297]" />);

/** Words as they lie on an A4 page, drawn small. They are there to be recognised, and what is beside them says the same, so nothing in them can be reached. `plain`: what somebody pasted, as it is. */
export const Text = ({ plain, children }: { plain?: boolean; children: string }) => (
  <div inert aria-hidden className="as-a-cv aspect-[210/297] overflow-hidden text-[#1d1d1f] [mask-image:linear-gradient(black_85%,transparent)] [&_*]:max-w-none! [&_*]:text-inherit!">
    <div style={{ zoom: 0.42 }} className="p-12">{plain ? <p className="whitespace-pre-line break-words text-sm">{children}</p> : <Prose>{children}</Prose>}</div>
  </div>
);
