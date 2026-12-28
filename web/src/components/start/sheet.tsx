import { PagePicture } from "@/components/ui/page-picture";
import { cn } from "@/lib/cn";

/** A CV as a sheet of paper on the desk. Without a picture it holds the place of one that is on its way. */
export const Sheet = ({ src, label, className }: { src: string | null; label: string; className?: string }) => (
  <div className={cn("self-start rounded-3xl bg-canvas p-6", className)}>
    <div className="overflow-hidden rounded-paper opacity-0 shadow-paper transition-opacity has-data-drawn:opacity-100">{src ? <PagePicture src={src} label={label} /> : <div className="aspect-[210/297]" />}</div>
  </div>
);
