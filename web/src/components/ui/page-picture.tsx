"use client";

import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/cn";

/** The first page of a CV, as it will print. `data-drawn` tells the sheet around it that the words are there. */
export function PagePicture({ src, label }: { src: string; label: string }) {
  const image = useRef<HTMLImageElement>(null);
  const [state, setState] = useState<"loading" | "drawn" | "failed">("loading");
  // The picture can be here before this code is.
  useEffect(() => { if (image.current?.complete) setState(image.current.naturalWidth ? "drawn" : "failed"); }, [src]);
  return (
    <span data-drawn={state === "drawn" || undefined} className="relative block bg-white">
      {/* eslint-disable-next-line @next/next/no-img-element -- made to this size, on this computer */}
      <img ref={image} src={src} alt={label} onLoad={() => setState("drawn")} onError={() => setState("failed")} className={cn("block aspect-[auto_210/297] w-full transition-opacity", state !== "drawn" && "opacity-0")} />
      {state === "failed" && <span className="absolute inset-0 grid place-items-center p-6 text-center text-sm text-[#5c6662]">The preview did not load. Open the PDF instead.</span>}
    </span>
  );
}
