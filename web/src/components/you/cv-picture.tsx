"use client";
import { useEffect, useRef } from "react";
import { onOneRow } from "@/lib/cv-page/one-row.mjs";

/** The approved CV, small: 794px of paper in a frame of 160px, and of 256px beside the facts. Larger letters leave it as it is. No script runs inside it, so its contact details are put on one row from here. */
export function CvPicture() {
  const frame = useRef<HTMLIFrameElement>(null);
  const settle = () => {
    const doc = frame.current?.contentDocument;
    if (!doc) return;
    onOneRow(doc);
    void doc.fonts.ready.then(() => onOneRow(doc)); // its own type is wider or narrower than the one that stands in for it
  };
  useEffect(settle, []); // it can be there before React is
  return <iframe ref={frame} onLoad={settle} title="Your CV" src="/api/you/cv" tabIndex={-1} aria-hidden loading="lazy" className="pointer-events-none h-[1123px] w-[794px] origin-top-left scale-[0.2015] @two/page:scale-[0.3224] border-0 bg-white" />;
}
